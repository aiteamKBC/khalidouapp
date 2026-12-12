"""Task-time read models using canonical, schedule-scoped activity evidence."""

from datetime import UTC, date, datetime, time, timedelta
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
from app.services.task_history_cache import closed_history_revision, closed_task_idle_cache, expire_history_inputs


def _canonical_idle_by_day(db, *, employee, task_ids, idle_days, now):
    """Keep the same schedule/timeline assembler for both cached and live work."""
    if not idle_days:
        return {}
    profile = get_or_create_work_profile(db, employee)
    schedules = effective_schedules_for_range(
        db, employee, profile, min(idle_days), max(idle_days), timezone_name=employee.timezone,
    )
    days_by_month: dict[tuple[int, int], list[date]] = {}
    for work_date in sorted(idle_days):
        days_by_month.setdefault((work_date.year, work_date.month), []).append(work_date)
    results = {}
    for days in days_by_month.values():
        timelines = build_workday_timelines(
            db, company_id=employee.company_id,
            requests=[(employee.id, schedules[day]["timezone"], day) for day in days], now=now,
        )
        for work_date in days:
            schedule = schedules[work_date]
            raw_timeline = timelines[(employee.id, work_date)]
            schedule = apply_flexible_cutoff(schedule, raw_timeline["intervals"], now=now)
            timeline = scope_timeline_to_schedule(
                raw_timeline, shift_start=schedule["start_at"], shift_end=schedule["end_at"],
                scheduled_breaks=schedule["breaks"], now=now,
            )
            idle = {}
            for interval in timeline["intervals"]:
                if interval["type"] != "idle" or not interval.get("task_id"):
                    continue
                task_id = UUID(interval["task_id"])
                if task_id in task_ids:
                    idle[task_id] = idle.get(task_id, 0) + int(interval["duration_seconds"])
            results[work_date] = idle
    return results


def _sum_idle(days):
    result = {}
    for idle in days:
        for task_id, seconds in idle.items():
            result[task_id] = result.get(task_id, 0) + seconds
    return result


def employee_task_time_totals(
    db: Session,
    *,
    company_id: UUID,
    employee_id: UUID,
    task_ids: list[UUID] | None = None,
) -> dict[UUID, dict[str, int]]:
    clean_session = not (db.new or db.dirty or db.deleted)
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
    idle_sessions = db.scalars(idle_session_statement.execution_options(populate_existing=clean_session)).all()
    if not idle_sessions:
        return totals

    employee = db.scalar(select(Employee).where(Employee.id == employee_id, Employee.company_id == company_id)
                         .execution_options(populate_existing=clean_session))
    if employee is None:
        return totals
    try:
        zone = ZoneInfo(employee.timezone or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo("UTC")
    now = datetime.now(UTC)
    today = now.astimezone(zone).date()
    today_start = datetime.combine(today, time.min, tzinfo=zone).astimezone(UTC)
    if clean_session:
        db.info.get("_tracking_settings_cache", {}).pop(company_id, None)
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
    historical_days = {day for day in idle_days if day < today}
    revision = None
    scope = None
    selected_tasks = None if task_ids is None else tuple(sorted(set(task_ids)))
    if (clean_session and historical_days and len(historical_days) <= 366
            and (max(historical_days) - min(historical_days)).days < 366
            and len(totals) <= closed_task_idle_cache.max_tasks
            and (selected_tasks is None or len(selected_tasks) <= closed_task_idle_cache.max_tasks)):
        window_start = datetime.combine(min(historical_days), time.min, tzinfo=zone).astimezone(UTC)
        window_end = datetime.combine(max(historical_days) + timedelta(days=1), time.min, tzinfo=zone).astimezone(UTC)
        scope = (db.get_bind().engine, company_id, employee_id, selected_tasks, zone.key,
                 tuple(sorted(historical_days)), today_start)
        revision = closed_history_revision(db, company_id=company_id, employee_id=employee_id,
            window_start=window_start, window_end=window_end, today_start=today_start)
    cached = (closed_task_idle_cache.get(scope, revision.digest)
              if revision is not None and revision.cacheable else None)
    live_days = idle_days - historical_days
    if clean_session and (cached is None or live_days):
        # Even a verified historical hit must not let its live portion consult
        # stale policy/correction/other-task ORM objects in a reused Session.
        expire_history_inputs(db, company_id=company_id, employee_id=employee_id)
    if cached is not None:
        # Current/future days always rebuild, even when their history is a hit.
        live = _canonical_idle_by_day(db, employee=employee, task_ids=totals,
            idle_days=live_days, now=now)
        idle_totals = _sum_idle([cached, *live.values()])
    else:
        by_day = _canonical_idle_by_day(db, employee=employee, task_ids=totals, idle_days=idle_days, now=now)
        idle_totals = _sum_idle(by_day.values())
        if revision is not None and revision.cacheable and not (db.new or db.dirty or db.deleted):
            verified = closed_history_revision(db, company_id=company_id, employee_id=employee_id,
                window_start=window_start, window_end=window_end, today_start=today_start)
            if verified == revision:
                history = _sum_idle(by_day[day] for day in historical_days)
                closed_task_idle_cache.put(scope, revision.digest, history)
    for task_id, seconds in idle_totals.items():
        if task_id in totals:
            totals[task_id]["idle_seconds"] += seconds
            totals[task_id]["tracked_seconds"] += seconds
    return totals
