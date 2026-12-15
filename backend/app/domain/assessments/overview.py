"""Pure rules for the spec 019 Assessments overview statistics (no I/O).

Periods are calendar days in the company time zone, ``date_to`` inclusive.
The previous period has the same number of days and ends the day before
``date_from``. Rates are percentages with one decimal, ``None`` when nothing
was taken (never a fake 0).
"""

from datetime import date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

DEFAULT_DAYS = 30
# Period presets (contract section 5): the last N days ending today, or the
# calendar year to today.
PRESET_DAYS = {"7d": 7, "30d": 30, "90d": 90}
PRESETS = (*PRESET_DAYS, "year")
# Longest period one call may cover; bounds the weekly columns of one query.
MAX_PERIOD_DAYS = 366
SCORE_BUCKETS = 10
BY_TEST_LIMIT = 20
RECENT_LIMIT = 10


class PeriodError(ValueError):
    """A period the overview refuses (the service maps it to a 400)."""


def resolve_period(
    today: date, date_from: date | None, date_to: date | None, preset: str | None = None
) -> tuple[date, date]:
    """The requested period, with the defaults: the last ``DEFAULT_DAYS`` days
    ending today, or ``DEFAULT_DAYS`` days ending ``date_to``.

    ``preset`` (``7d``, ``30d``, ``90d``, ``year``) applies only when neither
    explicit date is given: explicit dates win.
    """
    if preset is not None and date_from is None and date_to is None:
        if preset == "year":
            return date(today.year, 1, 1), today
        if preset not in PRESET_DAYS:
            raise PeriodError(f"preset must be one of {', '.join(PRESETS)}.")
        return today - timedelta(days=PRESET_DAYS[preset] - 1), today
    end = date_to or today
    start = date_from or (end - timedelta(days=DEFAULT_DAYS - 1))
    if start > end:
        raise PeriodError("date_from must not be after date_to.")
    if (end - start).days + 1 > MAX_PERIOD_DAYS:
        raise PeriodError(f"The period can cover at most {MAX_PERIOD_DAYS} days.")
    return start, end


def previous_period(start: date, end: date) -> tuple[date, date]:
    """The same number of days immediately before ``start``."""
    days = (end - start).days + 1
    previous_to = start - timedelta(days=1)
    return previous_to - timedelta(days=days - 1), previous_to


def day_start(day: date, zone: ZoneInfo) -> datetime:
    """Midnight starting ``day`` in the company zone (``assessment_people.day_bounds``)."""
    return datetime.combine(day, time.min, zone)


def week_starts(start: date, end: date) -> list[date]:
    """Monday of every ISO week touching the period, oldest first."""
    monday = start - timedelta(days=start.weekday())
    weeks = []
    while monday <= end:
        weeks.append(monday)
        monday += timedelta(days=7)
    return weeks


def bucket_bounds(index: int) -> tuple[int | None, int | None]:
    """Score bucket ``index`` as ``[low, high)``; the first has no low (any
    score below 1), the last has no high (9 to 10 inclusive, and above)."""
    low = index if index > 0 else None
    high = index + 1 if index < SCORE_BUCKETS - 1 else None
    return low, high


def _one_decimal(value: Decimal) -> float:
    return float(value.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def rate(passes: int, judged: int) -> float | None:
    """``passes`` of ``judged`` as a percentage with one decimal; None without data."""
    if not judged:
        return None
    return _one_decimal(Decimal(passes) * 100 / Decimal(judged))


def average(value) -> float | None:
    """A database average (Decimal or float) with one decimal; None without data."""
    if value is None:
        return None
    return _one_decimal(Decimal(str(value)))


def shared_pass_mark(lowest, highest, without_mark: int, taken: int):
    """The one pass mark shared by every test taken in the period, else None
    (nothing taken, tests with different pass marks, or a test without one)."""
    if not taken or without_mark or lowest is None or lowest != highest:
        return None
    return lowest
