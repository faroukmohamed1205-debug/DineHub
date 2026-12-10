import json
import os
import shutil
import subprocess
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import FastAPI

from backend import main
from backend.repository import DEVELOPMENT_PII_KEY, pii_key
from backend.security import DEVELOPMENT_SECRET, signing_secret

TEST_SECRETS = {
    "JWT_SECRET": "fake-jwt-signing-key-for-production-tests",
    "PII_KEY": "fake-pii-encryption-key-for-production-tests",
}
DEVELOPMENT_KEYS = {"JWT_SECRET": DEVELOPMENT_SECRET, "PII_KEY": DEVELOPMENT_PII_KEY}
# Production Compose needs the administrator password for the database container
# and the separate runtime password it hands only to the API.
COMPOSE_PASSWORDS = {
    "POSTGRES_PASSWORD": "fake-postgres-test-password",
    "POSTGRES_API_PASSWORD": "fake-postgres-api-test-password",
}
ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def production_env(monkeypatch):
    monkeypatch.setenv("DINEHUB_ENV", "production")
    for setting, value in TEST_SECRETS.items():
        monkeypatch.setenv(setting, value)


@pytest.mark.asyncio
@pytest.mark.parametrize("setting", TEST_SECRETS)
@pytest.mark.parametrize("case", ["missing", "empty", "blank", "development"])
async def test_invalid_production_secret_stops_startup(production_env, monkeypatch, setting, case):
    if case == "missing":
        monkeypatch.delenv(setting)
    else:
        value = {"empty": "", "blank": " \t", "development": DEVELOPMENT_KEYS[setting]}[case]
        monkeypatch.setenv(setting, value)
    create_pool = AsyncMock()
    redis_from_url = MagicMock()
    monkeypatch.setattr(main.asyncpg, "create_pool", create_pool)
    monkeypatch.setattr(main.Redis, "from_url", redis_from_url)
    app = FastAPI(lifespan=main.lifespan)

    with pytest.raises(RuntimeError, match=rf"^{setting} must be set to a non-development value in production\.$"):
        async with app.router.lifespan_context(app):
            pytest.fail("Application started with an invalid production secret.")

    create_pool.assert_not_called()
    redis_from_url.assert_not_called()


@pytest.mark.asyncio
async def test_valid_production_secrets_allow_startup(production_env, monkeypatch):
    pool = MagicMock(close=AsyncMock())
    conn = MagicMock(execute=AsyncMock())
    pool.acquire.return_value.__aenter__.return_value = conn
    redis = MagicMock(ping=AsyncMock(), aclose=AsyncMock())
    create_pool = AsyncMock(return_value=pool)
    monkeypatch.setattr(main.asyncpg, "create_pool", create_pool)
    monkeypatch.setattr(main.Redis, "from_url", MagicMock(return_value=redis))
    monkeypatch.setattr(main, "background", AsyncMock())
    app = FastAPI(lifespan=main.lifespan)

    async with app.router.lifespan_context(app):
        assert signing_secret() == TEST_SECRETS["JWT_SECRET"]
        assert pii_key() == TEST_SECRETS["PII_KEY"]
        create_pool.assert_awaited_once()
        redis.ping.assert_awaited_once()

    pool.close.assert_awaited_once()
    redis.aclose.assert_awaited_once()


def test_local_development_uses_defaults_without_configured_secrets(monkeypatch):
    for setting in ("DINEHUB_ENV", *TEST_SECRETS):
        monkeypatch.delenv(setting, raising=False)
    assert signing_secret() == DEVELOPMENT_SECRET
    assert pii_key() == DEVELOPMENT_PII_KEY


@pytest.fixture
def compose_config(tmp_path):
    docker = shutil.which("docker")
    env = {"PATH": os.defpath + os.pathsep + os.environ.get("PATH", "")}
    if not docker or subprocess.run(
        [docker, "compose", "version"], env=env, capture_output=True, timeout=15,
    ).returncode:
        pytest.skip("Docker Compose is unavailable.")
    env_file = tmp_path / "empty.env"
    env_file.touch()

    def render(overrides):
        # A None value removes the setting from the environment entirely, so both
        # "unset" and "empty" can be exercised for any required setting.
        rendered = {**env, "DINEHUB_ENV": "development", "DINEHUB_DOMAIN": "example.test",
                    **COMPOSE_PASSWORDS}
        for setting, value in overrides.items():
            if value is None:
                rendered.pop(setting, None)
            else:
                rendered[setting] = value
        return subprocess.run(
            [docker, "compose", "--env-file", str(env_file), "-f", str(ROOT / "docker-compose.prod.yml"),
             "config", "--format", "json"],
            cwd=ROOT,
            env=rendered,
            capture_output=True,
            text=True,
            timeout=30,
        )

    return render


def test_compose_passes_production_secrets_to_api(compose_config):
    result = compose_config(TEST_SECRETS)
    if result.returncode:
        pytest.fail("Production Compose could not render with test settings.")
    api_env = json.loads(result.stdout)["services"]["api"]["environment"]
    for setting, expected in {"DINEHUB_ENV": "production", **TEST_SECRETS}.items():
        if api_env.get(setting) != expected:
            pytest.fail(f"Production Compose did not pass {setting} correctly to the API.")
    # The API connects as the runtime login, never as the administrator.
    runtime = {"PGUSER": "dinehub_api", "PGPASSWORD": COMPOSE_PASSWORDS["POSTGRES_API_PASSWORD"]}
    for setting, expected in runtime.items():
        if api_env.get(setting) != expected:
            pytest.fail(f"Production Compose did not pass {setting} correctly to the API.")


@pytest.mark.parametrize("setting", TEST_SECRETS)
@pytest.mark.parametrize("case", ["missing", "empty"])
def test_compose_requires_each_production_secret(compose_config, setting, case):
    settings = TEST_SECRETS.copy()
    settings[setting] = "" if case == "empty" else None
    result = compose_config(settings)
    if result.returncode == 0 or f"{setting} is required" not in result.stderr:
        pytest.fail(f"Production Compose did not reject the {case} {setting} setting.")


@pytest.mark.parametrize("case", ["missing", "empty"])
def test_compose_requires_the_runtime_database_password(compose_config, case):
    settings = {**TEST_SECRETS, "POSTGRES_API_PASSWORD": "" if case == "empty" else None}
    result = compose_config(settings)
    if result.returncode == 0 or "POSTGRES_API_PASSWORD" not in result.stderr:
        pytest.fail(f"Production Compose did not reject the {case} POSTGRES_API_PASSWORD setting.")
