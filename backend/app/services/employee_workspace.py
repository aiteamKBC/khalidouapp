"""Employee workspace use cases; no dependency on HTTP route modules."""

from datetime import UTC, date, datetime, timedelta
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.models import Employee, TimeAdjustmentRequest
from app.services.timesheets import timesheet_rows
from app.services.attendance import calculate_daily_attendance, serialize_daily_attendance
from app.domain.timekeeping.paid_rest import mark_paid_rest, paid_rest_seconds
from app.domain.timekeeping.reporting_periods import reporting_month_bounds

def period_summary(rows: list[dict], manual_status_seconds: dict[str, int] | None = None) -> dict:
    active_seconds = sum(int(row["active_seconds"]) for row in rows)
    idle_seconds = sum(int(row["idle_seconds"]) for row in rows)
    approved_manual_seconds = sum(int(row["adjustment_seconds"]) for row in rows)
    manual_status_seconds = manual_status_seconds or {}
    return {
        "active_seconds": active_seconds,
        "tracked_active_seconds": max(0, active_seconds - approved_manual_seconds),
        "idle_seconds": idle_seconds,
        "tracked_seconds": active_seconds + idle_seconds,
        "paid_break_seconds": sum(int(row.get("paid_break_seconds", 0)) for row in rows),
        "paid_rest_seconds": sum(
            int(row.get(
                "paid_rest_seconds",
                int(row.get("paid_break_seconds", 0))
                + int(row.get("approved_delayed_break_seconds", 0)),
            ))
            for row in rows
        ),
        "adjustment_seconds": approved_manual_seconds,
        "manual_approved_seconds": approved_manual_seconds,
        "manual_pending_seconds": int(manual_status_seconds.get("pending", 0)),
        "manual_rejected_seconds": int(manual_status_seconds.get("rejected", 0)),
        "deducted_seconds": sum(int(row.get("deducted_seconds", 0)) for row in rows),
        "screenshot_count": sum(int(row["screenshot_count"]) for row in rows),
        "points": round(active_seconds / 3600, 2),
    }


def reconcile_today_summary_with_timeline(summary: dict, timeline: dict) -> dict:
    """Keep today's totals monotonic when a desktop restart creates a new session."""
    reconciled = dict(summary)
    tracked_active_seconds = max(
        int(reconciled.get("tracked_active_seconds", 0)),
        int(timeline.get("worked_seconds", 0)),
    )
    if "uncorrected_first_started_at" in timeline or timeline.get("workday_allocation"):
        tracked_active_seconds = max(0, int(timeline.get("worked_seconds", 0)))
    approved_manual_seconds = int(reconciled.get("manual_approved_seconds", 0))
    reconciled["tracked_active_seconds"] = tracked_active_seconds
    reconciled["active_seconds"] = tracked_active_seconds + approved_manual_seconds
    reconciled["tracked_seconds"] = reconciled["active_seconds"] + int(
        reconciled.get("idle_seconds", 0)
    )
    reconciled["points"] = round(reconciled["active_seconds"] / 3600, 2)
    return reconciled


def manual_request_status_seconds(
    db: Session,
    employee: Employee,
    start_date: date,
    end_date: date,
) -> dict[str, int]:
    rows = db.scalars(
        select(TimeAdjustmentRequest).where(
            TimeAdjustmentRequest.company_id == employee.company_id,
            TimeAdjustmentRequest.employee_id == employee.id,
            TimeAdjustmentRequest.request_type.notin_(("early_leave", "delayed_break")),
            TimeAdjustmentRequest.requested_date >= start_date,
            TimeAdjustmentRequest.requested_date <= end_date,
        )
    ).all()
    result = {"pending": 0, "rejected": 0}
    for row in rows:
        if row.status in result:
            result[row.status] += int(row.requested_seconds)
    return result



def build_employee_summary(
    db: Session,
    employee: Employee,
    *,
    today: date,
    now: datetime,
    day_ribbon_enabled: bool = False,
) -> dict:
    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)
    month_start, month_end = reporting_month_bounds(today)
    # One shared range avoids three scans, repeated screenshot aggregation and
    # repeated current-day refreshes. Each period still gets only its own days.
    rows = timesheet_rows(
        db, employee.company_id,
        min(week_start, month_start), max(week_end, month_end), employee.id,
    )
    daily_rows = [row for row in rows if row["date"] == today.isoformat()]
    weekly_rows = [
        row for row in rows if week_start.isoformat() <= row["date"] <= week_end.isoformat()
    ]
    monthly_rows = [
        row for row in rows if month_start.isoformat() <= row["date"] <= month_end.isoformat()
    ]
    attendance, timeline = calculate_daily_attendance(db, employee=employee, work_date=today, now=now)
    for row in daily_rows:
        row["paid_break_seconds"] = int(attendance.paid_break_seconds or 0)
        row["paid_rest_seconds"] = paid_rest_seconds(attendance)
        row["approved_delayed_break_seconds"] = int(
            (attendance.calculation_sources or {}).get("approved_delayed_break_seconds", 0)
        )
    result = {
        "today": reconcile_today_summary_with_timeline(
            period_summary(daily_rows, manual_request_status_seconds(db, employee, today, today)),
            timeline,
        ),
        "week": period_summary(
            weekly_rows, manual_request_status_seconds(db, employee, week_start, week_end),
        ),
        "month": period_summary(
            monthly_rows, manual_request_status_seconds(db, employee, month_start, month_end),
        ),
        "month_start": month_start.isoformat(),
        "month_end": month_end.isoformat(),
        "days": sorted(
            {row["date"]: row for row in weekly_rows+monthly_rows}.values(),
            key=lambda row: row["date"],
        ),
        "today_timeline": mark_paid_rest(timeline, attendance),
        "daily_attendance": serialize_daily_attendance(attendance),
        "points_rule": "1 hour of approved active work = 1 point",
        "server_now": datetime.now(UTC).isoformat(),
        "features": {"day_ribbon": day_ribbon_enabled},
    }
    db.commit()
    return result
