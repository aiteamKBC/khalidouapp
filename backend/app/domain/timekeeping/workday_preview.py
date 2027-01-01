"""Allocate evidenced intervals without changing midnight or session ownership.

Projection uses half-open UTC intervals. Only evidenced work can bridge midnight.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

from app.domain.timekeeping.calendar import normalize_utc, timezone_or_utc, workday_bounds


@dataclass(frozen=True)
class CarryPolicy:
    cutoff: time = time(5)
    max_gap: timedelta | None = timedelta(minutes=30)

    def __post_init__(self):
        if self.max_gap is not None and self.max_gap < timedelta(0):
            raise ValueError("Negative gap")


@dataclass(frozen=True)
class Work:
    start: datetime
    end: datetime
    session: str


def carry_window(
    day: date,
    zone: str,
    previous: list[Work],
    current: list[Work],
    policy: CarryPolicy,
    *,
    flexible=False,
    new_shift=None,
    night_shift_ends=None,
) -> list[Work]:
    """Work from calendar 'day' assigned to its predecessor in the comparison.

    With no maximum gap, simulate the proposal based only on prior-day activity.
    In continuity mode a new scheduled shift takes precedence. A night shift
    is handled by its schedule rather than by inventing extra work after 05:00.
    """
    if flexible or not previous or policy.cutoff == time.min:
        return []
    lower, upper = workday_bounds(day, zone)
    yesterday, _ = workday_bounds(day - timedelta(days=1), zone)
    last = max(
        (
            min(lower, p.end)
            for p in previous
            if p.start < lower and p.end > yesterday and p.end > p.start
        ),
        default=None,
    )
    if not last:
        return []
    boundary = carry_limit(day, zone, policy, new_shift, night_shift_ends)
    result = []
    for item in sorted(current, key=lambda w: w.start):
        start, end = max(item.start, lower), min(item.end, boundary)
        if start >= end:
            continue
        if policy.max_gap is not None and start - last > policy.max_gap:
            break
        result.append(Work(start, end, item.session))
        last = max(last, end)
    return result


def after_arrival(intervals, arrival):
    """Remove idle before the first qualifying arrival from attendance calculations."""
    for item, start, end in intervals:
        if item["type"] == "idle":
            if not arrival or end <= arrival:
                continue
            start = max(start, arrival)
        yield item, start, end


def split_seconds(recorded: int, approved: int, moved: int) -> tuple[int, int, bool]:
    """Transfer only proven recorded seconds. Flag ambiguous partial approvals.

    Reserve the unambiguous minimum on the earlier day, leaving all other
    approvals on the original date. Never create an extra approval.
    """
    take = min(recorded, max(0, moved))
    approved = max(0, min(approved, recorded))
    minimum = max(0, approved - (recorded - take))
    return take, minimum, minimum < min(approved, take)


def policy_for(rules, day):
    """Use the policy active on the work date, including its continuation."""
    key = day.isoformat()
    for rule in reversed(rules):
        if rule["effective_from"] <= key:
            return CarryPolicy(
                cutoff=time.fromisoformat(rule["cutoff"]),
                max_gap=timedelta(minutes=rule["gap_minutes"]),
            )
    return None


def carry_limit(day, zone, policy, new_shift=None, night_shift_ends=None):
    lower, upper = workday_bounds(day, zone)
    boundary = datetime.combine(day, policy.cutoff, timezone_or_utc(zone)).astimezone(UTC)
    if policy.max_gap is not None:
        if night_shift_ends and normalize_utc(night_shift_ends) > lower:
            boundary = normalize_utc(night_shift_ends)
        if new_shift:
            boundary = min(boundary, normalize_utc(new_shift))
    boundary = min(upper, boundary)
    return boundary
