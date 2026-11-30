from datetime import UTC, datetime, timedelta
from typing import Any, Protocol


class PaidRestAttendance(Protocol):
    """Only the accepted attendance facts needed to label paid rest."""

    calculation_sources: dict[str, Any] | None
    paid_break_seconds: int | None
    actual_first_activity_at: datetime | None
    actual_last_activity_at: datetime | None


def paid_rest_seconds(attendance: PaidRestAttendance) -> int:
    sources = attendance.calculation_sources or {}
    worked_overlap = (
        0
        if sources.get("financial_policy_active")
        else int(sources.get("worked_paid_break_seconds", sources.get("worked_break_seconds", 0)))
    )
    return max(0, int(attendance.paid_break_seconds or 0) - worked_overlap) + int(
        sources.get("approved_delayed_break_seconds", 0)
    )


def mark_paid_rest(timeline: dict, attendance: PaidRestAttendance) -> dict:
    """Label paid rest for display without changing worked/idle or payroll totals."""
    flexible = (attendance.calculation_sources or {}).get("schedule_type") == "flexible"
    remaining = max(
        0,
        paid_rest_seconds(attendance)
        - int((attendance.calculation_sources or {}).get("approved_delayed_break_seconds", 0)),
    )
    coverage: dict[int, tuple[datetime, datetime]] = {}
    intervals = timeline.get("intervals", [])
    # Flexible break banks pay manual pauses first, then automatic idle.
    order = (
        sorted(
            range(len(intervals)),
            key=lambda i: (
                intervals[i].get("source") != "manual_pause",
                intervals[i]["started_at"],
            ),
        )
        if flexible
        else range(len(intervals))
    )
    for index in order:
        item = intervals[index]
        eligible = (
            item["type"] == "idle"
            if flexible
            else item["type"] == "break" and item.get("break_paid", False)
        )
        if not eligible or not remaining:
            continue
        start = datetime.fromisoformat(item["started_at"])
        end = (
            datetime.fromisoformat(item["ended_at"])
            if item.get("ended_at")
            else start + timedelta(seconds=int(item["duration_seconds"]))
        )
        if not flexible:
            if attendance.actual_first_activity_at:
                first = attendance.actual_first_activity_at
                start = max(start, first.replace(tzinfo=UTC) if first.tzinfo is None else first)
            if attendance.actual_last_activity_at:
                last = attendance.actual_last_activity_at
                end = min(end, last.replace(tzinfo=UTC) if last.tzinfo is None else last)
        seconds = min(remaining, max(0, int((end - start).total_seconds())))
        if seconds:
            coverage[index] = (start, start + timedelta(seconds=seconds))
            remaining -= seconds
    marked = []
    for index, item in enumerate(intervals):
        if index not in coverage:
            marked.append({**item, "paid_rest": bool(item.get("saved_break_cover"))})
            continue
        start = datetime.fromisoformat(item["started_at"])
        end = (
            datetime.fromisoformat(item["ended_at"])
            if item.get("ended_at")
            else start + timedelta(seconds=int(item["duration_seconds"]))
        )
        paid_start, paid_end = coverage[index]
        boundaries = sorted({start, paid_start, paid_end, end})
        for first, last in zip(boundaries, boundaries[1:]):
            current = bool(item.get("is_current")) and last == end
            marked.append(
                {
                    **item,
                    "started_at": first.isoformat(),
                    "ended_at": None if current else last.isoformat(),
                    "duration_seconds": int((last - first).total_seconds()),
                    "is_current": current,
                    "paid_rest": paid_start <= first and last <= paid_end,
                }
            )
    return {**timeline, "intervals": marked}
