"""Read-only policy comparison. Not used for live attendance, sync or approvals."""

from collections import defaultdict
from dataclasses import replace
from datetime import datetime
from types import SimpleNamespace

from app.domain.timekeeping.workday_preview import Work, carry_window, split_seconds
from app.services.attendance import DailyAttendanceInputs


def _end(item, now):
    return datetime.fromisoformat(item["ended_at"]) if item.get("ended_at") else now


def work_of(inputs, now):
    return [
        Work(
            datetime.fromisoformat(item["started_at"]), _end(item, now), str(item.get("session_id"))
        )
        for item in inputs.timeline["intervals"]
        if item["type"] == "worked"
    ]


def compare_boundary(day, previous, current, policy, now):
    if previous.timezone != current.timezone:
        return []
    return carry_window(
        day,
        current.timezone,
        work_of(previous, now),
        work_of(current, now),
        policy,
        flexible=previous.schedule.get("flexible") or current.schedule.get("flexible"),
        new_shift=current.schedule.get("start_at"),
        night_shift_ends=previous.schedule.get("end_at"),
    )


def _project_interval(item, start, end, current):
    return {
        **item,
        "started_at": start.isoformat(),
        "ended_at": None if current else end.isoformat(),
        "duration_seconds": int((end - start).total_seconds()),
        "is_current": current,
    }


def _rows(rows, seconds):
    """Only for in-memory projections. No ORM state is mutated or re-used for a write."""
    result, earlier, flags = [], [], set()
    for row in rows:
        moved = seconds.get(str(row.work_session_id), 0)
        if not moved:
            result.append(row)
            continue
        take, credit, ambiguous = split_seconds(
            row.recorded_extra_seconds, row.approved_seconds, moved
        )
        if ambiguous:
            flags.add("partial approval")
        attrs = dict(
            id=row.id,
            work_session_id=row.work_session_id,
            overtime_enabled_snapshot=row.overtime_enabled_snapshot,
            status=row.status,
        )
        if take:
            earlier.append(
                SimpleNamespace(**attrs, recorded_extra_seconds=take, approved_seconds=credit)
            )
        left = row.recorded_extra_seconds - take
        if left:
            result.append(
                SimpleNamespace(
                    **attrs,
                    recorded_extra_seconds=left,
                    approved_seconds=row.approved_seconds - credit,
                )
            )
    return result, earlier, flags


def projection(
    inputs: DailyAttendanceInputs,
    next_inputs: DailyAttendanceInputs | None,
    out: list[Work],
    incoming: list[Work],
    now: datetime,
):
    """Project a single day. Original times, session IDs, and statuses remain available for audit."""
    if not (out or incoming):
        return inputs, set()
    retained = []
    remaining = {(item.session, item.start): item.end for item in out}
    outgoing_seconds = defaultdict(int)
    for item in inputs.timeline["intervals"]:
        start, end = datetime.fromisoformat(item["started_at"]), _end(item, now)
        session = str(item.get("session_id"))
        stop = remaining.get((session, start)) if item["type"] == "worked" else None
        if stop is None:
            retained.append(item)
            continue
        # Preserve rounding on the original interval if the cutoff splits it.
        outgoing_seconds[session] += int((end - start).total_seconds()) - int(
            (end - stop).total_seconds()
        )
        if stop < end:
            retained.append(_project_interval(item, stop, end, bool(item.get("is_current"))))
    rows, _, flags = _rows(inputs.overtime_rows, outgoing_seconds)
    extra = defaultdict(int)
    if incoming and next_inputs:
        originals = {
            (str(i.get("session_id")), datetime.fromisoformat(i["started_at"])): i
            for i in next_inputs.timeline["intervals"]
            if i["type"] == "worked"
        }
        for piece in incoming:
            item = originals[piece.session, piece.start]
            end = _end(item, now)
            extra[piece.session] += int((end - piece.start).total_seconds()) - int(
                (end - piece.end).total_seconds()
            )
            retained.append(
                _project_interval(
                    item, piece.start, piece.end, bool(item.get("is_current")) and end == piece.end
                )
            )
        _, transferred, warnings = _rows(next_inputs.overtime_rows, extra)
        rows.extend(transferred)
        flags.update(warnings)
    for source in (inputs, next_inputs if incoming else None):
        if source and (
            source.correction or source.timeline.get("deducted_seconds") or source.adjustments
        ):
            flags.add("adjustment or correction")
    if any(item.start.tzinfo is None for item in incoming + out):
        raise ValueError("Work timestamps must be absolute")
    retained.sort(key=lambda item: datetime.fromisoformat(item["started_at"]))
    timeline = {
        **inputs.timeline,
        "intervals": retained,
        "preview_sent": sum(outgoing_seconds.values()),
        "preview_received": sum(extra.values()),
        "preview_split_remainder": sum(extra.values())
        - sum(int((w.end - w.start).total_seconds()) for w in incoming),
        "first_started_at": None,
        "continued_from_previous_day": False,
        "continued_session_started_at": None,
    }
    timeline["worked_seconds"] = sum(
        int((_end(i, now) - datetime.fromisoformat(i["started_at"])).total_seconds())
        for i in retained
        if i["type"] == "worked"
    )
    if incoming:
        timeline["worked_seconds"] += timeline["preview_split_remainder"]
        timeline["day_ended_at"] = incoming[-1].end.isoformat()
    return replace(inputs, timeline=timeline, overtime_rows=rows), flags
