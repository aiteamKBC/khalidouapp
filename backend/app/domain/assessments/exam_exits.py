"""Spec 021: leaving the exam page. Pure rules, no I/O.

An exit is reported by the exam page with the client's ``left_at`` and
``returned_at``. The server clamps both to the attempt's own window
(``started_at`` .. ``now``, and the deadline when it has passed) and counts
the exit when the person was away for at least the threshold.
"""

from datetime import datetime
from decimal import ROUND_DOWN, Decimal

SUBMIT_REASONS = ("person", "time_up", "forced")
SUBMIT_REASON_LABELS = {
    "person": "Person",
    "time_up": "Time ran out",
    "forced": "Forced: left the exam page",
}


def clamp_exit(
    left_at: datetime, returned_at: datetime, started_at: datetime, until: datetime
) -> tuple[datetime, datetime, Decimal]:
    """Both times inside [started_at, until], returned >= left; seconds cut to 0.1 (2.99 s is 2.9)."""
    if until < started_at:
        until = started_at
    left = min(max(left_at, started_at), until)
    returned = min(max(returned_at, left), until)
    seconds = Decimal(str((returned - left).total_seconds())).quantize(
        Decimal("0.1"), rounding=ROUND_DOWN
    )
    return left, returned, seconds


def is_counted(seconds_away: Decimal, threshold_seconds: float) -> bool:
    return seconds_away >= Decimal(str(threshold_seconds))


def final_warning(used: int, limit: int | None) -> bool:
    return limit is not None and used == limit - 1


def must_force(used: int, limit: int | None) -> bool:
    return limit is not None and used >= limit


def rule_en(limit: int) -> str:
    times = "1 time" if limit == 1 else f"{limit} times"
    return f"If you leave this page {times}, your exam is submitted automatically."


def rule_ar(limit: int) -> str:
    if limit == 1:
        times = "مرة واحدة"
    elif limit == 2:
        times = "مرتين"
    elif limit <= 10:
        times = f"{limit} مرات"
    else:
        times = f"{limit} مرة"
    return f"إذا غادرت هذه الصفحة {times}، يُسلَّم اختبارك تلقائياً."
