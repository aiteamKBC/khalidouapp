"""Pure rules of named questionnaire schedules (spec 024, phase 1). Stdlib only.

A schedule opens on one day of a month, in the company timezone, stays open for
some days, and repeats every N months from its first month to an optional last
month. A window belongs to the month it opens in, also when it closes in the
next one.
"""

from dataclasses import dataclass
from datetime import date, datetime
from math import gcd
from zoneinfo import ZoneInfo

from app.domain.assessments.open_schedule import add_months, first_of_month, month_window

MAX_REPEAT_MONTHS = 36


def month_index(value: date) -> int:
    return value.year * 12 + value.month - 1


def month_of(index: int) -> date:
    return date(index // 12, index % 12 + 1, 1)


def period_key(value: date) -> str:
    return f"{value.year:04d}-{value.month:02d}"


def parse_period(value: str) -> date:
    """``YYYY-MM`` to the first day of that month. Raises ValueError."""
    year, month = value.split("-")
    return date(int(year), int(month), 1)


def month_label(value: date) -> str:
    return f"{value:%B} {value.year}"


def local_date(current: datetime, timezone: str) -> date:
    return current.astimezone(ZoneInfo(timezone)).date()


def local_month(current: datetime, timezone: str) -> date:
    return first_of_month(local_date(current, timezone))


@dataclass(frozen=True)
class Plan:
    open_day: int
    open_days: int
    first_month: date
    repeat_months: int | None = None  # None: one month only
    last_month: date | None = None


@dataclass(frozen=True)
class Window:
    period: date
    opens: datetime
    closes: datetime

    @property
    def key(self) -> str:
        return period_key(self.period)

    def is_open(self, current: datetime) -> bool:
        return self.opens <= current < self.closes


def opens_in(plan: Plan, period: date) -> bool:
    steps = month_index(period) - month_index(plan.first_month)
    if plan.repeat_months is None:
        return steps == 0
    if steps < 0 or steps % plan.repeat_months:
        return False
    return plan.last_month is None or period <= plan.last_month


def window_in(plan: Plan, period: date, timezone: str) -> Window | None:
    if not opens_in(plan, period):
        return None
    return Window(period, *month_window(period, plan.open_day, plan.open_days, timezone))


def windows(plan: Plan, current: datetime, timezone: str, count: int = 1) -> list[Window]:
    """The window open now, if any, then the ones after it, oldest first."""
    # A window that opened last month may still be open.
    period = max(plan.first_month, add_months(local_month(current, timezone), -1))
    found: list[Window] = []
    for _ in range(MAX_REPEAT_MONTHS * count + 2):
        if len(found) == count or (plan.last_month is not None and period > plan.last_month):
            break
        window = window_in(plan, period, timezone)
        if window is not None and window.closes > current:
            found.append(window)
        period = add_months(period, 1)
    return found


@dataclass(frozen=True)
class Months:
    """The months an assignment covers: ``first``, then every ``step`` to ``last``."""

    first: date
    step: int = 0  # 0: the first month only
    last: date | None = None

    def bounds(self) -> tuple[int, int | None]:
        first = month_index(self.first)
        if not self.step:
            return first, first
        return first, None if self.last is None else month_index(self.last)

    def has(self, index: int) -> bool:
        first, last = self.bounds()
        if index < first or (last is not None and index > last):
            return False
        return (index - first) % (self.step or 1) == 0


def shared_month(left: Months, right: Months) -> date | None:
    """The first month both cover, or None."""
    (left_first, left_last), (right_first, right_last) = left.bounds(), right.bounds()
    start = max(left_first, right_first)
    steps = left.step or 1, right.step or 1
    # The pattern of two repeats starts again after their least common multiple.
    end = start + steps[0] * steps[1] // gcd(*steps)
    ends = [value for value in (left_last, right_last, end) if value is not None]
    for index in range(start, min(ends) + 1):
        if left.has(index) and right.has(index):
            return month_of(index)
    return None
