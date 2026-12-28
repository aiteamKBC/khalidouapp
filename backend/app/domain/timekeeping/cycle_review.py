"""Read-only attendance classifications. No monetary or overtime decisions."""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo


def instant(value):
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def review_day(
    day: date,
    schedule: dict,
    row,
    *,
    today: date,
    leave: str | None,
    grace_minutes: int,
    has_session: bool,
) -> dict:
    """Only a scheduled arrival can participate in punctuality.

    A rest-day count is unique by local date, regardless of the number of sessions.
    A corrected zero or idle-only connection must not grant a day.
    """
    zone = ZoneInfo(schedule["timezone"])
    start = instant(schedule["start_at"])
    end = instant(schedule["end_at"])
    scheduled = schedule["scheduled_day"]
    flexible = schedule["flexible"]
    target = (
        (
            schedule["required_seconds"]
            if flexible
            else int((end - start).total_seconds())
            if start and end
            else 0
        )
        if scheduled
        else 0
    )
    sources = (row.calculation_sources or {}) if row else {}
    issues = {item["code"]: item.get("seconds", 0) for item in (row.issues or [])} if row else {}
    review = []
    first = instant(row.actual_first_activity_at) if row else None
    last = instant(row.actual_last_activity_at) if row else None
    checkout = instant(row.actual_sign_out_at) if row else None
    worked = sources.get("worked_seconds")
    if row and worked is None:
        review.append("Missing work evidence")
    worked = int(worked or 0)
    actual = bool(
        worked
        or (row and (row.approved_manual_seconds or row.approved_overtime_seconds))
        or sources.get("approved_meeting_seconds")
    )
    off = not scheduled or bool(leave)
    rest_work = off and actual
    raw = row.raw_late_seconds if row and not (off or flexible) else 0
    late = row.deductible_late_seconds if row and not (off or flexible) else 0
    if day > today:
        status = "future"
    elif rest_work:
        status = "rest_work"
    elif leave:
        status = "leave"
    elif not scheduled:
        status = "off"
    elif not start or not end:
        status = "unknown"
        review.append("Missing shift")
    elif not row or row.status in {"absent", "not_started"}:
        if actual or has_session or "tracking_evidence_review_required" in issues:
            status = "unknown"
            review.append("Check missing attendance")
        else:
            status = "absent" if day < today else "open"
    elif flexible:
        status = "flex"
    elif not first:
        status = "manual"
        review.append("No verified arrival")
    elif late:
        status = "late"
    elif raw:
        status = "grace"
    else:
        status = "on_time"

    if row:
        if "tracking_evidence_review_required" in issues:
            review.append("Check tracking evidence")
        if sources.get("attendance_correction_id"):
            review.append("Corrected attendance")
        if row.pending_manual_seconds or sources.get("pending_meeting_seconds"):
            review.append("Pending time request")
        if issues.get("overtime_pending"):
            review.append("Pending overtime")
        if day < today and has_session and not checkout:
            review.append("Missing sign-out")
        if not has_session and actual:
            review.append("Credited without a session")
        if status == "absent" and (row.total_payable_seconds or row.pending_manual_seconds):
            status = "unknown"
            review.append("Check absence")
    if status == "absent" or status == "late":
        review.append("Absence" if status == "absent" else "Late arrival")
    if row and row.early_leave_seconds:
        review.append("Early departure")
    if rest_work:
        review.append("Rest day worked")

    def stamp(value):
        return value.astimezone(zone).isoformat() if value else None

    return {
        "date": day.isoformat(),
        "status": status,
        "review": review,
        "start": stamp(start),
        "end": stamp(instant(row.scheduled_end_at) if flexible and row else end),
        "first": stamp(first),
        "last": stamp(last),
        "checkout": stamp(checkout),
        "from": datetime.combine(day, time.min, zone).isoformat(),
        "until": datetime.combine(day + timedelta(days=1), time.min, zone).isoformat(),
        "zone": zone.key,
        "scheduled": scheduled,
        "flexible": flexible,
        "leave": leave,
        "expected": target,
        "grace": grace_minutes,
        "raw": raw,
        "late": late,
        "worked": worked,
        "normal": row.normal_worked_seconds if row else 0,
        "payable": row.total_payable_seconds if row else 0,
        "early": row.early_leave_seconds if row else 0,
        "idle": row.idle_seconds if row else 0,
        "paid_break": row.paid_break_seconds if row else 0,
        "unpaid_break": row.unpaid_break_seconds if row else 0,
        "before": row.pre_shift_extra_seconds if row and not off else 0,
        "after": row.post_shift_extra_seconds if row and not off else 0,
        "extra": (row.pre_shift_extra_seconds + row.post_shift_extra_seconds)
        if row and not off
        else 0,
        "recorded": row.recorded_overtime_seconds if row else 0,
        "approved": row.approved_overtime_seconds if row else 0,
        "pending": issues.get("overtime_pending", 0),
        "rejected": issues.get("overtime_rejected", 0),
        "recorded_only": issues.get("overtime_recorded_only", 0),
        "short": max(
            0, target - (row.total_payable_seconds - row.approved_overtime_seconds if row else 0)
        )
        if day < today and scheduled and not leave and status != "unknown"
        else 0,
    }


def summarize(days: list[dict], payroll: dict | None = None) -> dict:
    totals = {
        key: sum(day.get(key, 0) for day in days)
        for key in (
            "expected",
            "worked",
            "normal",
            "payable",
            "raw",
            "late",
            "early",
            "idle",
            "paid_break",
            "unpaid_break",
            "before",
            "after",
            "recorded",
            "approved",
            "pending",
            "rejected",
            "recorded_only",
            "short",
        )
    }
    counts = {
        status: sum(day["status"] == status for day in days)
        for status in (
            "on_time",
            "grace",
            "late",
            "absent",
            "rest_work",
            "manual",
            "flex",
            "unknown",
        )
    }
    punctual = counts["on_time"] + counts["grace"]
    arrivals = punctual + counts["late"]
    totals.update(
        scheduled=sum(bool(d.get("scheduled")) for d in days),
        present=arrivals + counts["manual"] + counts["flex"],
        absent=counts["absent"],
        on_time=counts["on_time"],
        grace=counts["grace"],
        late_days=counts["late"],
        rest_days=counts["rest_work"],
        early_days=sum(d.get("early", 0) > 0 for d in days),
        paid_leave=sum(
            bool(d.get("scheduled") and d.get("leave") and d["leave"] != "unpaid") for d in days
        ),
        unpaid_leave=sum(bool(d.get("scheduled") and d.get("leave") == "unpaid") for d in days),
        punctuality=round(100 * punctual / arrivals, 1) if arrivals else None,
        extra=totals["before"] + totals["after"],
        unknown=counts["unknown"],
    )
    review = sorted({reason for day in days for reason in day.get("review", [])})
    if payroll:
        for key, label in (
            ("absent", "absence"),
            ("payable", "payable hours"),
            ("approved", "approved overtime"),
            ("late", "lateness"),
        ):
            value = totals[key] // 60 if key == "late" else totals[key]
            if payroll[key] != value:
                review.append("Payroll mismatch: " + label)
    return {"totals": totals, "review": review}
