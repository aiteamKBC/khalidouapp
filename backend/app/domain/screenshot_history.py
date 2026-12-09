"""Employee-local, half-open calendar ranges (including DST transitions)."""
import re
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def screenshot_history_bounds(day: date | None, month: str | None, timezone: str):
    try:
        zone = ZoneInfo(timezone)
    except ZoneInfoNotFoundError:
        zone = ZoneInfo("UTC")
    if day is not None and month is not None:
        raise ValueError("Choose either a day or a calendar month.")
    if month is not None:
        if not re.fullmatch(r"\d{4}-\d{2}", month):
            raise ValueError("Month must use YYYY-MM.")
        first = date.fromisoformat(f"{month}-01")
        last = (first.replace(day=28) + timedelta(days=4)).replace(day=1)
    else:
        first = day or datetime.now(zone).date()
        last = first + timedelta(days=1)
    return (
        datetime.combine(first, time.min, zone).astimezone(UTC),
        datetime.combine(last, time.min, zone).astimezone(UTC),
        zone.key,
    )
