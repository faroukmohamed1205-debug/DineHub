"""Branch-local weekly service windows, Monday through Sunday."""
import json
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from .core import Problem


def schedule(branch):
    hours = branch["service_hours"]
    return json.loads(hours) if hours is not None else None


def check_service_hours(branch, start, end):
    hours = schedule(branch)
    if hours is None:
        return
    zone = ZoneInfo(branch["time_zone"])
    day = start.astimezone(zone).date()
    # An early-morning booking can belong to yesterday's overnight service.
    for date in (day - timedelta(days=1), day):
        interval = hours[date.weekday()]
        if interval is None:
            continue
        opens = time.fromisoformat(interval["opensAt"])
        closes = time.fromisoformat(interval["closesAt"])
        finish = date + timedelta(days=closes <= opens)
        opening = datetime.combine(date, opens, zone).astimezone(UTC)
        closing = datetime.combine(finish, closes, zone).astimezone(UTC)
        if opening <= start < end <= closing:
            return
    raise Problem("OUTSIDE_SERVICE_HOURS", "The entire sitting must fit inside the branch's service hours.")
