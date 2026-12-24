import asyncio
import os
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from uuid import uuid4

import asyncpg
import jwt
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from redis.asyncio import Redis
from redis.exceptions import RedisError
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

from . import auth, dashboard, orders, payments, platform_api, reservations, theme, transfers, websocket
from .catalogue import router as catalogue_router
from .authorization import AuthorizationMiddleware, load_enforcer
from .config import is_production
from .directory import listings, router as directory_router
from .core import Problem, error_response, log
from . import accounts, email_members
from .middleware import TenantMiddleware
from .onboarding import router as onboarding_router
from .receipt_retention import retention_days
from .repository import TenantRepository, pii_key
from .security import signing_secret
from .tenancy import TenantDirectory
from .management import router as management_router
from .worker import background


@asynccontextmanager
async def lifespan(app):
    app.state.receipt_retention_days = retention_days()
    if is_production():
        signing_secret()
        pii_key()

    app.state.db = await asyncpg.create_pool(os.getenv("DATABASE_URL"), min_size=1, max_size=15, command_timeout=15)
    app.state.redis = Redis.from_url(os.getenv("REDIS_URL", "redis://localhost:6379/0"), socket_timeout=3)
    app.state.tenants = TenantDirectory(app.state.db)
    app.state.enforcer = load_enforcer()
    app.state.repo_for = lambda tenant, principal=None: TenantRepository(app.state.db, tenant, principal)
    jwks = os.getenv("IDENTITY_JWKS_URL")
    app.state.jwks = jwt.PyJWKClient(jwks, timeout=5) if jwks else None
    worker = None
    try:
        await app.state.redis.ping()
        async with app.state.db.acquire() as db, db.transaction():
            await db.execute(Path(__file__).with_name("runtime.sql").read_text())
        worker = asyncio.create_task(background(app))
        yield
    finally:
        if worker:
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker
        await app.state.redis.aclose()
        await app.state.db.close()


def create_app(*, dev_auth: bool = False) -> FastAPI:
    """Build the ASGI application.

    ``dev_auth`` registers the local demo login. It is a parameter rather than a
    module-level environment read so a test can build the demo app beside the
    shipped one. Reloading this module to flip DEV_AUTH rebinds
    ``backend.main.app`` to a second app, and closing that app's lifespan left
    every later test that reached the app through the module holding a closed
    connection pool.
    """
    application = FastAPI(
        lifespan=lifespan, redirect_slashes=False, docs_url=None, redoc_url=None, openapi_url=None,
    )
    for router in (
        accounts.router, email_members.router,
        reservations.router, orders.router, payments.router, transfers.router, theme.router,
        auth.router, platform_api.router, websocket.router, dashboard.router,
    ):
        application.include_router(router)

    # Brand assets live beside the code rather than in either client, so one mark
    # serves the guest app, the staff dashboard and the API alike. They are public:
    # see PUBLIC_PREFIXES in tenancy.py.
    application.mount("/assets", StaticFiles(directory=Path(__file__).with_name("assets")), name="assets")
    application.include_router(catalogue_router)
    application.include_router(directory_router)
    application.state.directory_listings = listings
    application.include_router(onboarding_router)

    # Tenant resolution wraps every request; the single ABAC check runs inside it.
    # The last middleware added is the outermost, so Tenant is added after Authorization.
    application.include_router(management_router)
    application.add_middleware(AuthorizationMiddleware)
    application.add_middleware(TenantMiddleware)

    if dev_auth:
        if is_production():
            raise RuntimeError("DEV_AUTH cannot be enabled in production.")

        from . import demo

        application.include_router(demo.router)
        application.add_middleware(
            CORSMiddleware,
            allow_origins=["http://localhost:8000", "http://localhost:3100", "http://localhost:8080"],
            allow_methods=["GET", "POST", "PATCH", "DELETE"],
            allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
        )

    @application.get("/health")
    async def health():
        try:
            async with asyncio.timeout(4):
                await application.state.db.fetchval("SELECT 1")
                await application.state.redis.ping()
        except (asyncpg.PostgresError, RedisError, OSError, TimeoutError):
            return JSONResponse({"status": "unavailable"}, status_code=503)
        return {"status": "ok"}

    @application.exception_handler(Problem)
    async def contract_error(request, exc):
        return error_response(exc, getattr(request.state, "request_id", str(uuid4())))

    @application.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        return await contract_error(request, Problem("INVALID_REQUEST", "The request does not match the contract."))

    @application.exception_handler(HTTPException)
    async def http_error(request, exc):
        code, message = {
            404: ("NOT_FOUND", "The resource was not found."),
            405: ("METHOD_NOT_ALLOWED", "This method is unsupported for the resource."),
        }.get(exc.status_code, ("INTERNAL_ERROR", "The request could not be completed."))
        return error_response(Problem(code, message), getattr(request.state, "request_id", str(uuid4())), exc.headers)

    @application.exception_handler(RedisError)
    @application.exception_handler(asyncpg.PostgresConnectionError)
    @application.exception_handler(asyncpg.TransactionRollbackError)
    @application.exception_handler(TimeoutError)
    async def dependency_error(request, exc):
        return await contract_error(request, Problem("SERVICE_UNAVAILABLE", "A required service is temporarily unavailable."))

    @application.exception_handler(Exception)
    async def unexpected_error(request, exc):
        log.exception("Unhandled request failure", exc_info=exc)
        return await contract_error(request, Problem("INTERNAL_ERROR", "An unexpected error occurred."))

    return application


app = create_app(dev_auth=os.getenv("DEV_AUTH") == "1")
