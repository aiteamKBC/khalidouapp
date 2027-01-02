"""Project immutable calendar-day facts into dated attendance inputs."""

from __future__ import annotations
from datetime import timedelta
from typing import TYPE_CHECKING

from app.domain.timekeeping.workday_preview import policy_for

from collections import defaultdict
from dataclasses import replace
from datetime import datetime
from types import SimpleNamespace

from app.domain.timekeeping.workday_preview import Work, carry_limit, carry_window, split_seconds

if TYPE_CHECKING:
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
        if not moved and not getattr(row, "date_decisions", None):
            result.append(row)
            continue
        take, credit, ambiguous = split_seconds(
            row.recorded_extra_seconds, row.approved_seconds, moved
        )
        decisions = getattr(row, "date_decisions", None)
        if ambiguous and not decisions:
            flags.add("partial approval")
        attrs = dict(
            id=row.id,
            work_session_id=row.work_session_id,
            overtime_enabled_snapshot=row.overtime_enabled_snapshot,
            status=row.status,
        )

        def part(amount, default_approved, shift, *, row=row, attrs=attrs, decisions=decisions):
            if not decisions:
                return SimpleNamespace(
                    **attrs, recorded_extra_seconds=amount, approved_seconds=default_approved
                )
            day = (row.work_date - timedelta(days=shift)).isoformat()
            entry = decisions.get(day, {})
            status = entry.get(
                "status", "pending" if row.overtime_enabled_snapshot else "recorded_not_counted"
            )
            return SimpleNamespace(
                **{**attrs, "status": status},
                recorded_extra_seconds=amount,
                approved_seconds=min(amount, entry.get("approved", 0))
                if status == "approved"
                else 0,
            )

        if take:
            earlier.append(part(take, credit, 1))
        left = row.recorded_extra_seconds - take
        if left:
            result.append(part(left, row.approved_seconds - credit, 0))
    return result, earlier, flags


def projection(
    inputs: DailyAttendanceInputs,
    next_inputs: DailyAttendanceInputs | None,
    out: list[Work],
    incoming: list[Work],
    now: datetime,
):
    """Project a single day. Original times, session IDs, and statuses remain available for audit."""
    if not (
        out or incoming or any(getattr(r, "date_decisions", None) for r in inputs.overtime_rows)
    ):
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


def context_pairs(requests, rules):
    """At most one extra day either side of a contiguous range, never persisted."""
    if not rules:
        return requests
    all_pairs = {(employee.id, day): (employee, day) for employee, day in requests}
    for employee, day in requests:
        for delta in (-1, 1):
            other = day + timedelta(days=delta)
            policy = policy_for(rules, min(day, other))
            if policy and policy.cutoff.hour + policy.cutoff.minute:
                all_pairs.setdefault((employee.id, other), (employee, other))
    return list(all_pairs.values())


def allocate_days(inputs, rules, now):
    """Decide each boundary once against the ORIGINAL neighbouring inputs.

    Neither the caller's cached intervals nor any ORM overtime record is modified.
    """
    flows = {}
    for (owner, day), right in inputs.items():
        yesterday = day - timedelta(days=1)
        left = inputs.get((owner, yesterday))
        policy = policy_for(rules, yesterday)
        if left and policy:
            flows[owner, day] = compare_boundary(day, left, right, policy, now)
    result = {}
    for key, current in inputs.items():
        owner, day = key
        tomorrow = owner, day + timedelta(days=1)
        outgoing, incoming = flows.get(key, []), flows.get(tomorrow, [])
        day_inputs, flags = projection(current, inputs.get(tomorrow), outgoing, incoming, now)
        policy = policy_for(rules, day)
        if (
            not policy
            and not outgoing
            and not any(getattr(r, "date_decisions", None) for r in current.overtime_rows)
        ):
            result[key] = current
            continue
        summary = {
            "arrival_rule": bool(policy),
            "received_seconds": day_inputs.timeline.get("preview_received", 0),
            "sent_seconds": day_inputs.timeline.get("preview_sent", 0),
            "overtime": {
                str(row.id): row.recorded_extra_seconds for row in day_inputs.overtime_rows
            },
            "rejected": sum(
                row.recorded_extra_seconds
                for row in day_inputs.overtime_rows
                if row.status == "rejected"
            ),
            "review": sorted(flags),
            "incoming": [[part.start.isoformat(), part.end.isoformat()] for part in incoming],
            "outgoing": [[part.start.isoformat(), part.end.isoformat()] for part in outgoing],
        }
        timeline = {**day_inputs.timeline, "workday_allocation": summary}
        if incoming or outgoing:
            # Never show a carried midnight session as the next day's arrival.
            # Corrected timestamps are applied separately by attendance.
            for field in ("uncorrected_first_started_at", "uncorrected_last_activity_at"):
                timeline.pop(field, None)
            remaining = [i for i in timeline["intervals"] if i["type"] == "worked"]
            timeline["is_running"] = any(i.get("is_current") for i in timeline["intervals"])
            timeline["first_started_at"] = remaining[0]["started_at"] if remaining else None
            timeline["last_activity_at"] = (
                _end(remaining[-1], now).isoformat() if remaining else None
            )
            timeline["last_ended_at"] = (
                timeline["last_activity_at"] if remaining and not timeline["is_running"] else None
            )
        if outgoing and not timeline["worked_seconds"]:
            prev = day - timedelta(days=1)
            before = inputs[owner, prev]
            rule = policy_for(rules, prev)
            until = carry_limit(
                day,
                current.timezone,
                rule,
                current.schedule.get("start_at"),
                before.schedule.get("end_at"),
            )
            if rule.max_gap is not None:
                until = min(until, outgoing[-1].end + max(timedelta(seconds=1), rule.max_gap))
            if until > now:
                timeline["continuation_until"] = until.isoformat()
        result[key] = replace(day_inputs, timeline=timeline)
    return result


def arrival_display(timeline, first_at, intervals):
    """Keep a visible gap before arrival without assigning any idle credit to it."""
    kept = []
    for item, start, end in intervals:
        if item["type"] != "idle" or (first_at and start >= first_at):
            kept.append(item)
            continue
        if not first_at:
            continue
        clipped = min(end, first_at)
        kept.append(
            {
                **item,
                "type": "untracked",
                "source": "not_arrived",
                "is_current": False,
                "ended_at": clipped.isoformat(),
                "duration_seconds": int((clipped - start).total_seconds()),
            }
        )
        if end > first_at:
            kept.append(
                {
                    **item,
                    "started_at": first_at.isoformat(),
                    "duration_seconds": int((end - first_at).total_seconds()),
                }
            )
    return {
        **timeline,
        "intervals": kept,
        "idle_seconds": sum(i["duration_seconds"] for i in kept if i["type"] == "idle"),
        "untracked_seconds": sum(i["duration_seconds"] for i in kept if i["type"] == "untracked"),
        "is_running": any(i.get("is_current") for i in kept),
    }
