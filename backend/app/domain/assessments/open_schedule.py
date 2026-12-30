"""Open-track schedule rules (spec 013 section 1, track B). Pure, stdlib only.

- Staff survey: opens on the 10th for seven days (survey_anonymity constants).
- Everything else opens when its assignment or schedule says so (spec 024). The
  codes below only recognise a check-in for its notice and the screenshot pause.
- Screenshots pause only while the survey or the check-in is open.
"""

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

WELLBEING_CODES = frozenset({"MWB", "WELLBEING"})
CHECKIN_CODES = frozenset({"PSY", "RCL", "CPC"}) | WELLBEING_CODES
CHECKIN_KINDS = frozenset({"checkin", "wellbeing"})
ONCE_CODES = frozenset({"BFT"})
# Months between cycles for instruments that repeat; others are assigned once.
REPEAT_MONTHS = {"PSY": 1, "RCL": 1, "CPC": 1, "MWB": 1, "WELLBEING": 1, "PCO": 3}
ROLLOUT_KINDS = frozenset({"questionnaire", "conduct", "checkin", "wellbeing", "reasoning"})
OPENING_HOUR = 9

PAUSE_TTL_SECONDS = 120
PAUSE_RENEW_SECONDS = 60
PAUSE_REASONS = frozenset({"survey", "wellbeing"})


def is_checkin(code: str, kind: str | None = None) -> bool:
    return code in CHECKIN_CODES or kind in CHECKIN_KINDS


def is_wellbeing(code: str, kind: str | None = None) -> bool:
    return kind == "wellbeing" or (code or "").upper() in WELLBEING_CODES


def repeat_months(code: str) -> int | None:
    return REPEAT_MONTHS.get(code)


def first_of_month(value: date) -> date:
    return value.replace(day=1)


def add_months(period: date, months: int) -> date:
    absolute = period.year * 12 + period.month - 1 + months
    year, month = divmod(absolute, 12)
    return date(year, month + 1, 1)


def month_window(period: date, day: int, days: int, timezone: str) -> tuple[datetime, datetime]:
    """Opening at 09:00 local on ``day`` of ``period``'s month, for ``days`` calendar days."""
    if not 1 <= day <= 28 or not 1 <= days <= 27:
        raise ValueError("Use an opening day 1-28 and a window of 1-27 days.")
    zone = ZoneInfo(timezone)
    opens = datetime(period.year, period.month, day, OPENING_HOUR, tzinfo=zone)
    # Calendar days in local time, so a clock change does not move the closing hour.
    closes = opens + timedelta(days=days)
    return opens.astimezone(UTC), closes.astimezone(UTC)


def current_or_next_window(
    current: datetime, day: int, days: int, timezone: str
) -> tuple[date, datetime, datetime]:
    """This month's window while it has not closed yet, otherwise next month's."""
    if current.tzinfo is None:
        raise ValueError("Use an aware reference time.")
    local = current.astimezone(ZoneInfo(timezone))
    period = date(local.year, local.month, 1)
    opens, closes = month_window(period, day, days, timezone)
    if current >= closes:
        period = add_months(period, 1)
        opens, closes = month_window(period, day, days, timezone)
    return period, opens, closes


def start_of_local_day(value: date, timezone: str) -> datetime:
    zone = ZoneInfo(timezone)
    return datetime(value.year, value.month, value.day, tzinfo=zone).astimezone(UTC)


def end_of_local_day(value: date, timezone: str) -> datetime:
    zone = ZoneInfo(timezone)
    return datetime(value.year, value.month, value.day, 23, 59, tzinfo=zone).astimezone(UTC)


def pause_until(current: datetime) -> datetime:
    return current + timedelta(seconds=PAUSE_TTL_SECONDS)


def pause_grant(
    current: datetime,
    last_until: datetime | None,
    granted_seconds: int,
    cap_seconds: int,
) -> tuple[datetime, int] | None:
    """Extend a capped screenshot pause to ``current + TTL``.

    Only the time not already covered by the previous grant is charged, and
    never past the cap. Returns ``(until, charged_seconds)``, or None when the
    cap is used up and nothing is still covered.
    """
    if current.tzinfo is None:
        raise ValueError("Use an aware reference time.")
    start = max(current, last_until) if last_until is not None else current
    wanted = current + timedelta(seconds=PAUSE_TTL_SECONDS)
    if wanted <= start:
        return start, 0
    remaining = max(0, cap_seconds - max(0, granted_seconds))
    if remaining <= 0:
        return (start, 0) if start > current else None
    until = min(wanted, start + timedelta(seconds=remaining))
    return until, int((until - start).total_seconds())
