from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo


def following_cycle(
    reference: datetime, months: int, timezone: str, anchor_day: int | None = None
) -> datetime:
    if reference.tzinfo is None or months not in {1, 3, 12}:
        raise ValueError("Choose a supported calendar period and an aware reference time.")
    zone = ZoneInfo(timezone)
    local = reference.astimezone(zone)
    absolute = local.year * 12 + local.month - 1 + months
    year, month = divmod(absolute, 12)
    month += 1
    absolute_after = year * 12 + month
    next_year, next_month = divmod(absolute_after, 12)
    last_day = (datetime(next_year, next_month + 1, 1) - timedelta(days=1)).day
    result = local.replace(year=year, month=month, day=min(anchor_day or local.day, last_day))
    if result.replace(fold=0).utcoffset() != result.replace(fold=1).utcoffset():
        raise ValueError(
            "Choose a recurring local time outside an ambiguous or missing clock-change hour."
        )
    if result.astimezone(UTC).astimezone(zone).replace(tzinfo=None) != result.replace(tzinfo=None):
        raise ValueError(
            "The recurring local time falls in a clock-change gap; choose an unambiguous valid time."
        )
    return result.astimezone(UTC)
