"""Task-time read models using canonical, schedule-scoped activity evidence."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Employee, WorkSession
from app.services.activity_timeline import (
    build_workday_timelines,
    scope_timeline_to_schedule,
    session_observation_bounds,
)
from app.services.schedules import apply_flexible_cutoff, effective_schedules_for_range
from app.services.work_profiles import get_or_create_work_profile


def employee_task_time_totals(
    db: Session,
    *,
    company_id: UUID,
    employee_id: UUID,
    task_ids: list[UUID] | None = None,
) -> dict[UUID, dict[str, int]]:
    statement = (
        select(
            WorkSession.task_id,
            func.coalesce(func.sum(WorkSession.active_seconds), 0),
            func.coalesce(func.sum(WorkSession.idle_seconds), 0),
            func.coalesce(func.sum(WorkSession.deducted_seconds), 0),
        )
        .where(
            WorkSession.company_id == company_id,
            WorkSession.employee_id == employee_id,
            WorkSession.task_id.is_not(None),
        )
        .group_by(WorkSession.task_id)
    )
    if task_ids is not None:
        if not task_ids:
            return {}
        statement = statement.where(WorkSession.task_id.in_(task_ids))

    totals: dict[UUID, dict[str, int]] = {}
    for task_id, raw_active, _raw_idle, deducted in db.execute(statement).all():
        active = max(0, int(raw_active or 0) - int(deducted or 0))
        totals[task_id] = {
            "active_seconds": active,
            "idle_seconds": 0,
            "tracked_seconds": active,
        }

    # Session idle is a device counter and older agents could include time
    # outside the paid shift. Rebuild only days that contain idle and attribute
    # the schedule-scoped intervals back to their task.
    idle_session_statement = select(WorkSession).where(
        WorkSession.company_id == company_id,
        WorkSession.employee_id == employee_id,
        WorkSession.task_id.is_not(None),
        WorkSession.idle_seconds > 0,
    )
    if task_ids is not None:
        idle_session_statement = idle_session_statement.where(WorkSession.task_id.in_(task_ids))
    idle_sessions = db.scalars(idle_session_statement).all()
    if not idle_sessions:
        return totals

    employee = db.get(Employee, employee_id)
    if employee is None:
        return totals
    try:
        zone = ZoneInfo(employee.timezone or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo("UTC")
    now = datetime.now(UTC)
    observations = session_observation_bounds(
        db,
        company_id=company_id,
        sessions=idle_sessions,
        now=now,
    )
    idle_days: set[date] = set()
    # An overnight session can contain valid idle on its next local day. Use
    # observed ends so an abandoned open session does not extend up to today.
    for session in idle_sessions:
        start = session.started_at
        if start.tzinfo is None:
            start = start.replace(tzinfo=UTC)
        # Observation bounds already cap open sessions at now. Preserve the
        # canonical endpoint of accepted closed facts when the read clock differs.
        end = observations[session.id]["effective_end_at"]
        if end <= start:
            continue
        cursor = start.astimezone(zone).date()
        last_day = (end - timedelta(microseconds=1)).astimezone(zone).date()
        while cursor <= last_day:
            idle_days.add(cursor)
            cursor += timedelta(days=1)
    if not idle_days:
        return totals
    profile = get_or_create_work_profile(db, employee)
    schedules = effective_schedules_for_range(
        db,
        employee,
        profile,
        min(idle_days),
        max(idle_days),
        timezone_name=employee.timezone,
    )
    # Bound each evidence read to one calendar month, even for years of history.
    days_by_month: dict[tuple[int, int], list[date]] = {}
    for work_date in sorted(idle_days):
        days_by_month.setdefault((work_date.year, work_date.month), []).append(work_date)
    for days in days_by_month.values():
        timelines = build_workday_timelines(
            db,
            company_id=company_id,
            requests=[(employee_id, schedules[day]["timezone"], day) for day in days],
            now=now,
        )
        for work_date in days:
            schedule = schedules[work_date]
            raw_timeline = timelines[(employee_id, work_date)]
            schedule = apply_flexible_cutoff(schedule, raw_timeline["intervals"], now=now)
            timeline = scope_timeline_to_schedule(
                raw_timeline,
                shift_start=schedule["start_at"],
                shift_end=schedule["end_at"],
                scheduled_breaks=schedule["breaks"],
                now=now,
            )
            for interval in timeline["intervals"]:
                if interval["type"] != "idle" or not interval.get("task_id"):
                    continue
                interval_task_id = UUID(interval["task_id"])
                if interval_task_id not in totals:
                    continue
                idle_seconds = int(interval["duration_seconds"])
                totals[interval_task_id]["idle_seconds"] += idle_seconds
                totals[interval_task_id]["tracked_seconds"] += idle_seconds
    return totals
