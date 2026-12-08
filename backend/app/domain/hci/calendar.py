from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo


def next_opening(after: datetime, kind: str, timezone: str = "Europe/London") -> dict:
    if after.tzinfo is None or kind not in {
        "monthly_anonymous",
        "monthly_confidential",
        "quarterly_pco",
        "annual_asp",
    }:
        raise ValueError("Use a supported schedule and an aware reference time.")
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
        day = 10 if kind == "monthly_anonymous" else 20 if kind == "monthly_confidential" else 1
        opens = datetime(year, month, day, 9, tzinfo=zone)
        if opens <= after:
            continue
        # Calendar days, not 168 UTC hours; weekends are intentionally retained.
        closes = opens + timedelta(days=7)
        return {
            "opens_at": opens.astimezone(UTC).isoformat(),
            "closes_at": closes.astimezone(UTC).isoformat(),
            "timezone": timezone,
        }
    raise ValueError("No opening exists in the bounded planning horizon.")
