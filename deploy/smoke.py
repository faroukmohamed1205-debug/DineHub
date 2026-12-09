#!/usr/bin/env python3
"""Exercise the seeded demo branch using existing customer and staff sessions."""

import json
import os
import sys
from datetime import UTC, datetime, timedelta
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4


BRANCH = "20000000-0000-4000-8000-000000000001"
MENU = "40000000-0000-4000-8000-000000000001"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def smoke(origin, customer, staff):
    http = build_opener(NoRedirect())

    def request(path, *, method="GET", expected=200, token=None, body=None):
        headers = {"Accept": "application/json"}
        data = None
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode()
        if method == "POST":
            headers["Idempotency-Key"] = str(uuid4())
        try:
            with http.open(Request(origin + path, data, headers, method=method), timeout=15) as response:
                if response.status != expected:
                    raise RuntimeError(f"{method} {path.split('?')[0]} returned HTTP {response.status}, expected {expected}")
                return json.load(response)
        except HTTPError as exc:
            raise RuntimeError(f"{method} {path.split('?')[0]} returned HTTP {exc.code}, expected {expected}") from exc

    if request("/health") != {"status": "ok"}:
        raise RuntimeError("API health check failed")

    # Keep the order outside the kitchen release window while the test runs.
    start = datetime.now(UTC).replace(microsecond=0) + timedelta(hours=1)
    slot = {"startAt": start.isoformat(), "endAt": (start + timedelta(minutes=30)).isoformat()}
    availability = f"/v1/branches/{BRANCH}/availability?" + urlencode({**slot, "partySize": 2, "limit": 100})
    tables = request(availability)["items"]
    if not tables:
        raise RuntimeError("No table is free in the seeded demo branch")
    table = tables[0]["id"]
    booking = request("/v1/reservations", method="POST", expected=201, token=customer,
                      body={"tableId": table, "partySize": 2, "slot": slot})
    path = f"/v1/reservations/{booking['id']}"
    try:
        if any(entry["id"] == table for entry in request(availability)["items"]):
            raise RuntimeError("Reserved table still appears in availability")
        request(path + "/payments", method="POST", expected=201, token=staff,
                body={"purpose": "deposit", "method": "cash"})
        order = request(path + "/orders", method="POST", expected=201, token=customer,
                        body={"items": [{"menuItemId": MENU, "quantity": 1}]})
        if order.get("status") != "placed" or not order.get("id"):
            raise RuntimeError("Expected a placed order")
    finally:
        active_failure = sys.exc_info()[0] is not None
        try:
            cancelled = request(path, method="PATCH", token=customer, body={"status": "cancelled"})
            if cancelled.get("status") != "cancelled":
                raise RuntimeError("Expected a cancelled reservation")
        except (RuntimeError, URLError, ValueError) as exc:
            print(f"Cleanup failed for reservation {booking['id']}: {exc}", file=sys.stderr)
            if not active_failure:
                raise
    print("Health, reservation, availability, cash deposit, order and cancellation passed.")


def main():
    if len(sys.argv) != 2:
        raise ValueError("Usage: python3 deploy/smoke.py https://dinehub.example.com")
    origin = sys.argv[1].rstrip("/")
    url = urlsplit(origin)
    if url.scheme != "https" or not url.hostname or url.username or url.path or url.query or url.fragment:
        raise ValueError("Supply one HTTPS origin without a path, query or credentials")
    smoke(origin, os.environ["SMOKE_CUSTOMER_TOKEN"], os.environ["SMOKE_STAFF_TOKEN"])


if __name__ == "__main__":
    try:
        main()
    except (KeyError, RuntimeError, URLError, ValueError) as exc:
        sys.exit(f"Smoke test failed: {exc}")
