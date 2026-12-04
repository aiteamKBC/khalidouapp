"""Explicit approved recovery credit; never synthesize sensor/work facts."""

from datetime import datetime, timedelta
from typing import Iterable

OVERTIME_RECOVERY_REQUEST = "overtime_recovery"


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
        available = [(start, end)]
        for blocked_start, blocked_end in occupied:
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
