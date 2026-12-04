"""Explicit approved recovery credit; never synthesize sensor/work facts."""

from datetime import datetime, timedelta
from typing import Iterable
from app.domain.timekeeping.calendar import normalize_utc

OVERTIME_RECOVERY_REQUEST = "overtime_recovery"


def _outside(start, end, blocked):
    available = [(start, end)]
    for blocked_start, blocked_end in blocked:
        following = []
        for begin, finish in available:
            if blocked_end <= begin or blocked_start >= finish:
                following.append((begin, finish))
            else:
                if begin < blocked_start:
                    following.append((begin, blocked_start))
                if blocked_end < finish:
                    following.append((blocked_end, finish))
        available = following
    return available


def allocate_overtime_recovery(
    requests: Iterable[tuple[str, datetime, datetime, int]],
    *, lower: datetime, upper: datetime,
    blocked: Iterable[tuple[datetime, datetime]],
) -> dict[str, list[tuple[datetime, datetime]]]:
    """Allocate reviewed seconds outside settled/excluded time, once per interval."""
    occupied = list(blocked)
    credits: dict[str, list[tuple[datetime, datetime]]] = {}
    for request_id, start, end, seconds in requests:
        start, end = max(start, lower), min(end, upper)
        if seconds <= 0 or end <= start or request_id in credits:
            continue
        available = _outside(start, end, occupied)
        remaining = timedelta(seconds=seconds)
        allocated = []
        for begin, finish in available:
            take = min(finish - begin, remaining)
            if take <= timedelta(0):
                break
            occupied.append((begin, begin + take))
            allocated.append((begin, begin + take))
            remaining -= take
        credits[request_id] = allocated
    return credits


def mark_overtime_recovery(timeline, allocations, *, worked, manual_seconds, now):
    """Show approved credit separately from raw work and remaining uncertainty."""
    manual = [(request_id, begin, finish)
              for request_id, spans in allocations.items() for start, end in spans
              for begin, finish in _outside(start, end, worked)]
    if not manual:
        return timeline
    occupied = [(begin, finish) for _, begin, finish in manual]
    intervals = []
    for item in timeline["intervals"]:
        if item["type"] == "worked":
            intervals.append(item)
            continue
        start = normalize_utc(datetime.fromisoformat(item["started_at"]))
        end = normalize_utc(datetime.fromisoformat(item["ended_at"])) if item.get("ended_at") else now
        for begin, finish in _outside(start, end, occupied):
            current = bool(item.get("is_current")) and finish == end
            intervals.append({**item, "started_at": begin.isoformat(),
                "ended_at": None if current else finish.isoformat(),
                "duration_seconds": int((finish-begin).total_seconds()), "is_current": current})
    for request_id, begin, finish in manual:
        intervals.append({"type":"manual", "source":OVERTIME_RECOVERY_REQUEST,
            "request_id":request_id, "started_at":begin.isoformat(), "ended_at":finish.isoformat(),
            "duration_seconds":int((finish-begin).total_seconds()), "is_current":False,
            "session_id":None, "task_id":None, "project_id":None, "task_name":None,
            "project_name":None, "break_name":None, "break_paid":None, "work_category":"extra"})
    intervals.sort(key=lambda item: item["started_at"])
    return {**timeline, "intervals":intervals,
        "manual_seconds":int(timeline.get("manual_seconds",0))+manual_seconds,
        "untracked_seconds":sum(item["duration_seconds"] for item in intervals if item["type"]=="untracked")}
