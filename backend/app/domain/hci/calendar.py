from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo


def next_opening(
    after: datetime,
    kind: str,
    timezone: str = "Europe/London",
    *,
    organisation_day: int = 10,
    development_day: int = 20,
    completion_days: int = 7,
) -> dict:
    if after.tzinfo is None or kind not in {
        "monthly_anonymous",
        "monthly_confidential",
        "quarterly_pco",
        "annual_asp",
    }:
        raise ValueError("Use a supported schedule and an aware reference time.")
    if (
        not 1 <= organisation_day <= 28
        or not 1 <= development_day <= 28
        or not 1 <= completion_days <= 31
    ):
        raise ValueError("Use bounded reviewed opening days and a completion window.")
    zone = ZoneInfo(timezone)
    local = after.astimezone(zone)
    for offset in range(0, 25):
        absolute = local.year * 12 + local.month - 1 + offset
        year, month = divmod(absolute, 12)
        month += 1
        if kind == "quarterly_pco" and month not in (1, 4, 7, 10):
            continue
        if kind == "annual_asp" and month != 1:
            continue
        day = (
            organisation_day
            if kind == "monthly_anonymous"
            else development_day
            if kind == "monthly_confidential"
            else 1
        )
        opens = datetime(year, month, day, 9, tzinfo=zone)
        if opens <= after:
            continue
        # Calendar days, not 168 UTC hours; weekends are intentionally retained.
        closes = opens + timedelta(days=completion_days)
        return {
            "opens_at": opens.astimezone(UTC).isoformat(),
            "closes_at": closes.astimezone(UTC).isoformat(),
            "timezone": timezone,
        }
    raise ValueError("No opening exists in the bounded planning horizon.")


def notification_schedule(
    opens: datetime, deadline: datetime, current: datetime, timezone: str, reminder_days: list[int]
) -> tuple[str | None, datetime | None]:
    if (
        any(value.tzinfo is None for value in (opens, deadline, current))
        or len(reminder_days) > 7
        or any(type(day) is not int or not 1 <= day <= 31 for day in reminder_days)
    ):
        raise ValueError("Use aware times and a bounded reviewed reminder schedule.")
    zone = ZoneInfo(timezone)
    events = [(opens, "available")]
    for day in sorted(set(reminder_days), reverse=True):
        threshold = (deadline.astimezone(zone) - timedelta(days=day)).astimezone(UTC)
        events.append((max(opens, threshold), "due_soon" if day == 1 else f"due_{day}_days"))
    due = [kind for when, kind in sorted(events, key=lambda event: event[0]) if when <= current]
    future = [when for when, _ in events if when > current]
    return (due[-1] if due else None), (min(future) if future else None)
