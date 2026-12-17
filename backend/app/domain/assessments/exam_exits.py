"""Spec 021: leaving the exam page. Pure rules, no I/O.

An exit is reported by the exam page with the client's ``left_at`` and
``returned_at``. The server clamps both to the attempt's own window
(``started_at`` .. ``now``, and the deadline when it has passed) and counts
the exit when the person was away for at least the threshold.

The page's wall clock may be wrong by minutes. Newer pages also send
``away_ms`` (measured with the page's monotonic clock) and ``sent_at`` (the
page's wall clock when the request left): the seconds away come from
``away_ms`` and both times are moved by (server receipt - ``sent_at``), so a
fast or slow computer clock changes neither the count nor where the exit sits.
"""

from datetime import datetime, timedelta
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


def place_exit(
    left_at: datetime,
    returned_at: datetime,
    started_at: datetime,
    until: datetime,
    *,
    away_ms: int | None = None,
    sent_at: datetime | None = None,
    received_at: datetime | None = None,
) -> tuple[datetime, datetime, Decimal]:
    """Where the exit sits on the server's clock and how long it lasted.

    ``sent_at`` with ``received_at``: the client times are shifted by the
    difference (the page's clock error plus the network delay). ``away_ms``:
    the seconds away, capped to the attempt's own span, with the return kept
    inside the window and the departure ``away_ms`` before it. Without
    ``away_ms`` (older pages) the clamped client times decide (``clamp_exit``).
    """
    if sent_at is not None and received_at is not None:
        shift = received_at - sent_at
        left_at, returned_at = left_at + shift, returned_at + shift
    if away_ms is None:
        return clamp_exit(left_at, returned_at, started_at, until)
    if until < started_at:
        until = started_at
    away = min(timedelta(milliseconds=max(0, away_ms)), until - started_at)
    returned = min(max(returned_at, started_at + away), until)
    left = returned - away
    whole_ms = away // timedelta(milliseconds=1)
    seconds = (Decimal(whole_ms) / 1000).quantize(Decimal("0.1"), rounding=ROUND_DOWN)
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


# ---- spec 022: tracker windows shown during an exam ---------------------------------

# A focus event the tracker never closed (crash, lost upload) is treated as
# open until now, but never for longer than this, so one stale event cannot
# make every later exit uncounted.
OPEN_FOCUS_EVENT_MAX = timedelta(minutes=30)
# Tracker and page clocks are both corrected to the server, but loosely.
FOCUS_MARGIN = timedelta(seconds=5)
FOCUS_EVENT_KINDS = ("idle_alert", "update", "tracking_start", "pause_reminder", "other")


def focus_event_end(shown_at: datetime, hidden_at: datetime | None, now: datetime) -> datetime:
    """End of a tracker window: hidden_at (or now while open), never earlier
    than shown_at and never more than ``OPEN_FOCUS_EVENT_MAX`` after it, so no
    stored event (open or closed) covers more than 30 minutes."""
    end = hidden_at if hidden_at is not None else now
    return max(shown_at, min(end, shown_at + OPEN_FOCUS_EVENT_MAX))


def overlaps_focus_event(
    left_at: datetime,
    returned_at: datetime,
    shown_at: datetime,
    hidden_at: datetime | None,
    now: datetime,
) -> bool:
    """True when the exit [left, returned] overlaps the tracker window
    [shown, hidden or now], within ``FOCUS_MARGIN``. Such an exit is stored
    with ``tracker_window`` and never counted."""
    end = focus_event_end(shown_at, hidden_at, now)
    return shown_at - FOCUS_MARGIN <= returned_at and end + FOCUS_MARGIN >= left_at
