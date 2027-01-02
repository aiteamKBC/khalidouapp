"""Cairo wall time. The selected minute belongs to the worker, as does a date-only day."""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

CAIRO = ZoneInfo("Africa/Cairo")


def local_day(now: datetime) -> date:
    return (now.replace(tzinfo=UTC) if now.tzinfo is None else now).astimezone(CAIRO).date()


def instant(day: date, clock: str | None) -> datetime:
    return datetime.combine(day, time.fromisoformat(clock or "23:59"), CAIRO).replace(fold=1)


def on_time(at: datetime, day: date, clock: str | None, calendar) -> bool:
    if not clock:
        return calendar.day_at(at) <= day
    when = at if at.tzinfo else at.replace(tzinfo=UTC)
    return when < instant(day, clock).astimezone(UTC) + timedelta(minutes=1)


def following(day: date, cadence: str, anchor: int) -> date:
    if cadence == "monthly":
        year, month = day.year + (day.month == 12), day.month % 12 + 1
        start = date(year, month, 1)
        last = (start + timedelta(days=32)).replace(day=1) - timedelta(days=1)
        return start.replace(day=min(anchor, last.day))
    return day + timedelta(days=7 if cadence == "weekly" else 1)
