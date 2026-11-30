"""Employee-local calendar boundaries, including 23/25-hour DST days."""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def normalize_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def timezone_or_utc(timezone_name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(timezone_name or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def employee_local_date(value: datetime, timezone_name: str | None) -> date:
    return normalize_utc(value).astimezone(timezone_or_utc(timezone_name)).date()


def workday_bounds(work_date: date, timezone_name: str | None) -> tuple[datetime, datetime]:
    zone = timezone_or_utc(timezone_name)
    day_start = datetime.combine(work_date, time.min, tzinfo=zone).astimezone(UTC)
    day_end = datetime.combine(work_date + timedelta(days=1), time.min, tzinfo=zone).astimezone(UTC)
    return day_start, day_end


def clip_to_workday(value: datetime, work_date: date, timezone_name: str | None) -> datetime:
    day_start, day_end = workday_bounds(work_date, timezone_name)
    return min(max(normalize_utc(value), day_start), day_end)
