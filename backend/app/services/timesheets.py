"""Attendance-backed timesheet projections shared by HTTP use cases."""

from datetime import UTC, date, datetime, time, timedelta
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.domain.timekeeping.calendar import (
    clip_to_workday as _clip_to_workday,
    employee_local_date as _employee_local_date,
    normalize_utc as _utc,
    workday_bounds as _workday_bounds,
)
from app.domain.timekeeping.paid_rest import paid_rest_seconds
from app.domain.timekeeping.manual_overtime import OVERTIME_RECOVERY_REQUEST
from app.services.team_scope import apply_employee_scope, ensure_employee_access
from app.models import (
    AdminUser,
    AttendanceCorrection,
    DailyAttendance,
    Employee,
    EmployeeWorkProfile,
    LeaveRequest,
    Screenshot,
    TeamMember,
    TimeAdjustmentRequest,
    WorkSession,
)
from app.services.employee_archive import current_employee_clause
from app.services.activity_timeline import (
    build_workday_timelines,
    company_workday_rules,
    local_today,
    session_observation_bounds,
)
from app.services.attendance import (
    accountable_idle_seconds,
    cached_daily_attendance,
    calculate_daily_attendance,
    calculate_daily_attendance_bulk,
)
from app.services.schedules import (
    profile_schedule_audits_by_employee,
    profile_schedule_history_applies,
)

ACTIVE_SESSION_STATUSES = {"active", "idle", "locked", "sleeping"}


@dataclass(frozen=True)
class TimesheetAttendanceProjection:
    """An exact, transient result supplied by the current read use case.

    This is not a cache: the caller must use the same observation timestamp,
    company, employee, device, date and timezone. Incompatible inputs fall back
    to the canonical calculation, including corrections and real zeroes.
    """

    company_id: UUID
    employee_id: UUID
    device_id: UUID | None
    work_date: date
    timezone: str
    observed_at: datetime
    attendance: DailyAttendance
    timeline: dict


def _empty_timesheet_item(
    employee_id: UUID,
    employee_name: str,
    timezone_name: str | None,
    work_date: date,
) -> dict:
    return {
        "employee_id": str(employee_id),
        "employee_name": employee_name,
        "timezone": timezone_name or "UTC",
        "date": work_date.isoformat(),
        "start_time": None,
        "end_time": None,
        "leave_status": None,
        "leave_type": None,
        "_start_at": None,
        "_latest_end_at": None,
        "_last_signal_at": None,
        "_has_open_session": False,
        "_tracking_status": None,
        "_has_attendance_projection": False,
        "_attendance_start_at": None,
        "_attendance_end_at": None,
        "_sessions": [],
        "_session_count": 0,
        "active_seconds": 0,
        "idle_seconds": 0,
        "_observed_idle_seconds": 0,
        "recorded_overtime_seconds": 0,
        "deducted_seconds": 0,
        "adjustment_seconds": 0,
        "payable_seconds": 0,
        "paid_break_seconds": 0,
        "paid_rest_seconds": 0,
        "paid_late_allowance_seconds": 0,
        "approved_delayed_break_seconds": 0,
        "approved_meeting_seconds": 0,
        "pending_meeting_seconds": 0,
        "financial_policy_active": False,
    }


def timesheet_rows(
    db: Session,
    company_id,
    start_day: date,
    end_day: date,
    employee_id: UUID | None = None,
    team_id: UUID | None = None,
    current_admin: AdminUser | None = None,
    device_id: UUID | None = None,
    refresh_current_attendance: bool = True,
    include_screenshot_counts: bool = True,
    include_empty_roster: bool = False,
    *,
    now: datetime | None = None,
    current_projection: TimesheetAttendanceProjection | None = None,
):
    # Employees can be up to a calendar day ahead of or behind UTC. Fetch a
    # safe UTC envelope, then assign every row to the employee's local date.
    # SQL func.date(timestamp) silently put Cairo sessions after midnight on
    # the previous UTC day, which made "Today" appear empty in Timesheets.
    start = datetime.combine(start_day - timedelta(days=1), time.min, tzinfo=UTC)
    end = datetime.combine(end_day + timedelta(days=2), time.min, tzinfo=UTC)
    session_statement = (
        select(
            WorkSession,
            Employee.id,
            Employee.name,
            Employee.timezone,
        )
        .join(WorkSession, WorkSession.employee_id == Employee.id)
        .where(
            Employee.company_id == company_id,
            WorkSession.started_at < end,
            or_(WorkSession.ended_at.is_(None), WorkSession.ended_at > start),
        )
        .order_by(WorkSession.started_at.desc(), Employee.name)
    )
    if current_admin is not None:
        session_statement = apply_employee_scope(
            session_statement, db, current_admin, Employee.id, team_id
        )
    if employee_id:
        if current_admin is not None:
            ensure_employee_access(db, current_admin, employee_id, team_id)
        session_statement = session_statement.where(Employee.id == employee_id)
    elif current_admin is not None:
        # Admin roster views hide archived (fired/resigned) employees; a
        # direct per-employee lookup still returns their history.
        session_statement = session_statement.where(current_employee_clause())
    if device_id:
        session_statement = session_statement.where(WorkSession.device_id == device_id)

    session_rows = db.execute(session_statement).all()
    calculation_now = _utc(now or datetime.now(UTC))
    observations_by_session = (
        session_observation_bounds(
            db,
            company_id=company_id,
            sessions=[row[0] for row in session_rows],
            now=calculation_now,
        )
        if session_rows else {}
    )
    overnight_keys: set[tuple[UUID, date]] = set()
    result_by_key: dict[tuple[UUID, date], dict] = {}
    for row in session_rows:
        session, row_employee_id, employee_name, timezone_name = row
        first_day = _employee_local_date(session.started_at, timezone_name)
        observed_end = observations_by_session[session.id]["effective_end_at"]
        last_day = _employee_local_date(
            max(_utc(session.started_at), observed_end - timedelta(microseconds=1)),
            timezone_name,
        )
        overnight = first_day != last_day
        work_date = max(first_day, start_day)
        while work_date <= min(last_day, end_day):
            key = (row_employee_id, work_date)
            item = result_by_key.setdefault(
                key,
                _empty_timesheet_item(row_employee_id, employee_name, timezone_name, work_date),
            )
            started_at = _clip_to_workday(session.started_at, work_date, timezone_name)
            item["_sessions"].append(session)
            item["_session_count"] += 1
            item["_start_at"] = min(
                value for value in (item["_start_at"], started_at) if value is not None
            )
            if overnight:
                overnight_keys.add(key)
            else:
                item["active_seconds"] += max(
                    0, int(session.active_seconds) - int(session.deducted_seconds)
                )
                item["idle_seconds"] += int(session.idle_seconds)
                item["_observed_idle_seconds"] += int(session.idle_seconds)
                item["deducted_seconds"] += int(session.deducted_seconds)
            work_date += timedelta(days=1)

    # Cumulative counters belong to a whole session. For midnight-spanning
    # sessions use the canonical per-day evidence instead of copying the same
    # counter into both days (or assigning everything to the start date).
    timelines = {}
    if overnight_keys:
        timelines = build_workday_timelines(
            db,
            company_id=company_id,
            device_id=device_id,
            now=calculation_now,
            requests=[
                (eid, str(result_by_key[(eid, day)]["timezone"]), day)
                for eid, day in overnight_keys
            ],
        )
        for key, timeline in timelines.items():
            item = result_by_key[key]
            item["deducted_seconds"] = int(timeline.get("deducted_seconds", 0))
            item["active_seconds"] = max(
                0, int(timeline["worked_seconds"]) - item["deducted_seconds"]
            )
            item["idle_seconds"] = item["_observed_idle_seconds"] = int(timeline["idle_seconds"])

    if include_empty_roster:
        roster_statement = select(
            Employee.id,
            Employee.name,
            Employee.timezone,
        ).where(
            Employee.company_id == company_id,
            Employee.status == "active",
        )
        if current_admin is not None:
            roster_statement = apply_employee_scope(
                roster_statement,
                db,
                current_admin,
                Employee.id,
                team_id,
            )
        if employee_id:
            roster_statement = roster_statement.where(Employee.id == employee_id)

        for row_employee_id, employee_name, timezone_name in db.execute(
            roster_statement.order_by(Employee.name)
        ).all():
            result_by_key.setdefault(
                (row_employee_id, start_day),
                _empty_timesheet_item(
                    row_employee_id,
                    employee_name,
                    timezone_name,
                    start_day,
                ),
            )

    leave_statement = (
        select(
            Employee.id,
            Employee.name,
            Employee.timezone,
            LeaveRequest.start_date,
            LeaveRequest.end_date,
            LeaveRequest.leave_type,
        )
        .join(Employee, Employee.id == LeaveRequest.employee_id)
        .where(
            LeaveRequest.company_id == company_id,
            LeaveRequest.status == "approved",
            LeaveRequest.start_date <= end_day,
            LeaveRequest.end_date >= start_day,
        )
        .order_by(LeaveRequest.start_date, Employee.name)
    )
    if current_admin is not None:
        leave_statement = apply_employee_scope(
            leave_statement,
            db,
            current_admin,
            Employee.id,
            team_id,
        )
    if employee_id:
        leave_statement = leave_statement.where(Employee.id == employee_id)
    elif current_admin is not None:
        leave_statement = leave_statement.where(current_employee_clause())

    for row in db.execute(leave_statement).all():
        leave_start = max(start_day, row[3])
        leave_end = min(end_day, row[4])
        leave_day = leave_start
        while leave_day <= leave_end:
            key = (row[0], leave_day)
            item = result_by_key.setdefault(
                key,
                _empty_timesheet_item(row[0], row[1], row[2], leave_day),
            )
            item["leave_status"] = "approved"
            item["leave_type"] = row[5]
            leave_day += timedelta(days=1)

    sessions = [
        session
        for item in result_by_key.values()
        for session in item["_sessions"]
    ]
    if sessions:
        for item in result_by_key.values():
            work_date = date.fromisoformat(item["date"])
            timezone_name = str(item["timezone"])
            for session in item["_sessions"]:
                observation = observations_by_session[session.id]
                effective_end_at = observation["effective_end_at"]
                clipped_end_at = _clip_to_workday(
                    effective_end_at,
                    work_date,
                    timezone_name,
                )
                clipped_signal_at = _clip_to_workday(
                    observation["last_signal_at"],
                    work_date,
                    timezone_name,
                )
                item["_last_signal_at"] = max(
                    value for value in (item["_last_signal_at"], clipped_signal_at)
                    if value is not None
                )
                is_fresh_open = (
                    session.ended_at is None
                    and session.status in ACTIVE_SESSION_STATUSES
                    and bool(observation["is_fresh"])
                    and work_date == local_today(timezone_name, calculation_now)
                )
                item["_has_open_session"] = item["_has_open_session"] or is_fresh_open
                if is_fresh_open:
                    live_status_priority = {
                        "sleeping": 1,
                        "locked": 2,
                        "idle": 3,
                        "active": 4,
                    }
                    current_status = item.get("_tracking_status")
                    if live_status_priority.get(session.status, 0) > live_status_priority.get(
                        current_status, 0
                    ):
                        item["_tracking_status"] = session.status
                if not is_fresh_open:
                    item["_latest_end_at"] = max(
                        value
                        for value in (item["_latest_end_at"], clipped_end_at)
                        if value is not None
                    )

    for item in result_by_key.values():
        item["start_time"] = (
            item["_start_at"].isoformat() if item["_start_at"] else None
        )
        item["end_time"] = (
            None
            if item["_has_open_session"]
            else item["_latest_end_at"].isoformat()
            if item["_latest_end_at"]
            else None
        )

    employee_ids = {key[0] for key in result_by_key}
    stored_attendance_by_key: dict[tuple[UUID, date], DailyAttendance] = {}
    correction_keys = set()
    correction_present_keys = set()
    if employee_ids:
        # Union the keys first so corrections without a cached attendance row
        # are included, while both sources still use one bounded database read.
        day_keys = select(DailyAttendance.employee_id, DailyAttendance.work_date).where(
            DailyAttendance.company_id == company_id,
            DailyAttendance.employee_id.in_(employee_ids),
            DailyAttendance.work_date.between(start_day, end_day),
        ).union(select(AttendanceCorrection.employee_id, AttendanceCorrection.work_date).where(
            AttendanceCorrection.company_id == company_id,
            AttendanceCorrection.employee_id.in_(employee_ids),
            AttendanceCorrection.work_date.between(start_day, end_day),
        )).subquery()

        def matches_day(model):
            return and_(model.company_id == company_id,
                model.employee_id == day_keys.c.employee_id,
                model.work_date == day_keys.c.work_date)

        for attendance, correction in db.execute(
            select(DailyAttendance, AttendanceCorrection).select_from(day_keys)
            .outerjoin(DailyAttendance, matches_day(DailyAttendance))
            .outerjoin(AttendanceCorrection, matches_day(AttendanceCorrection))
        ).all():
            if attendance is not None:
                stored_attendance_by_key[(attendance.employee_id, attendance.work_date)] = attendance
            if correction is not None:
                correction_present_keys.add((correction.employee_id, correction.work_date))
            if correction is not None and (
                correction.corrected_start_at or correction.corrected_end_at or correction.excluded_intervals
            ):
                correction_keys.add((correction.employee_id, correction.work_date))

    employees_by_id: dict[UUID, Employee] = {}
    reused_key = None
    if current_projection is not None:
        supplied = current_projection
        key = (supplied.employee_id, supplied.work_date)
        item = result_by_key.get(key)
        row = supplied.attendance
        if (
            refresh_current_attendance
            and supplied.company_id == company_id == row.company_id
            and supplied.employee_id == employee_id == row.employee_id
            and supplied.device_id == device_id
            and supplied.work_date == row.work_date
            and supplied.work_date == local_today(supplied.timezone, calculation_now)
            and _utc(supplied.observed_at) == calculation_now
            and item is not None
            and supplied.timezone == item["timezone"] == row.timezone
            # HR may edit correction facts between the two reads even when
            # they share one observation timestamp. Corrected days deliberately
            # take the canonical path; a timestamp is not a fact revision.
            and key not in correction_present_keys
            and not (row.calculation_sources or {}).get("attendance_correction_id")
        ):
            reused_key = key
            stored_attendance_by_key[key] = row
    # Correction facts outrank a missing/stale projection. Rebuild only these
    # employee-days in one batch; ordinary historical reads retain their cache.
    for key, cached in stored_attendance_by_key.items():
        sources = cached.calculation_sources or {}
        if sources.get("attendance_bounds_corrected") or sources.get("attendance_excluded_intervals"):
            correction_keys.add(key)
    correction_keys.intersection_update(result_by_key)
    correction_timelines = {key: timelines[key] for key in correction_keys if key in timelines}
    missing_corrections = correction_keys - correction_timelines.keys()
    if missing_corrections:
        correction_timelines.update(build_workday_timelines(db, company_id=company_id,
            device_id=device_id, now=calculation_now,
            requests=[(eid, str(result_by_key[(eid, day)]["timezone"]), day) for eid, day in missing_corrections]))
    for key, corrected in correction_timelines.items():
        item = result_by_key[key]
        item["deducted_seconds"] = int(corrected.get("deducted_seconds", 0))
        item["active_seconds"] = max(0, int(corrected["worked_seconds"]) - item["deducted_seconds"])
        item["idle_seconds"] = item["_observed_idle_seconds"] = int(corrected["idle_seconds"])
    from app.domain.timekeeping.workday_preview import policy_for

    rules = company_workday_rules(db, company_id) if employee_ids else []
    policy_keys = {
        key for key in result_by_key if rules and (
            policy_for(rules, key[1]) or policy_for(rules, key[1] - timedelta(days=1))
        )
    }
    profiles_by_employee_id: dict[UUID, EmployeeWorkProfile] = {}
    if employee_ids and (refresh_current_attendance or policy_keys):
        employees_by_id = {
            employee.id: employee
            for employee in db.scalars(
                select(Employee)
                .options(
                    selectinload(Employee.work_profile) if policy_keys else selectinload(Employee.work_profile).load_only(
                        EmployeeWorkProfile.id,
                        EmployeeWorkProfile.employee_id,
                        EmployeeWorkProfile.shift_start,
                        EmployeeWorkProfile.shift_end,
                        EmployeeWorkProfile.working_days,
                        EmployeeWorkProfile.weekly_off_days,
                        EmployeeWorkProfile.break_rules,
                        EmployeeWorkProfile.late_grace_minutes,
                    )
                )
                .where(
                    Employee.company_id == company_id,
                    Employee.id.in_(employee_ids),
                )
            ).all()
        }
        profiles_by_employee_id = {
            employee_id: employee.work_profile
            for employee_id, employee in employees_by_id.items()
            if employee.work_profile is not None
        }
    elif stale_candidate_ids := {
        attendance.employee_id
        for attendance in stored_attendance_by_key.values()
    }:
        # Historical repair needs only employees with a previously scheduled
        # projection. Load each employee and profile together in one query so
        # the normal list path keeps its bounded query count.
        for employee, profile in db.execute(
            select(Employee, EmployeeWorkProfile)
            .join(EmployeeWorkProfile, EmployeeWorkProfile.employee_id == Employee.id)
            .where(
                Employee.company_id == company_id,
                Employee.id.in_(stale_candidate_ids),
            )
        ).all():
            employees_by_id[employee.id] = employee
            profiles_by_employee_id[employee.id] = profile

    # Read only once for all potentially carried dates. Do not let session
    # counters put carried seconds back onto the calendar day.
    projections = calculate_daily_attendance_bulk(
        db, company_id=company_id, persist=False, now=calculation_now,
        requests=[(employees_by_id[eid], day) for eid, day in policy_keys
                  if eid in profiles_by_employee_id],
        profiles=profiles_by_employee_id, device_id=device_id,
        timezone_overrides={key: str(result_by_key[key]["timezone"]) for key in policy_keys},
        existing_by_key=stored_attendance_by_key,
    ) if policy_keys else {}
    moved_windows = {}
    for (eid, day), (projected, _) in projections.items():
        sc = (projected.calculation_sources or {}).get("workday_allocation", {})
        if sc.get("incoming"):
            moved_windows[eid, day + timedelta(days=1)] = sc["incoming"]
        if sc.get("outgoing"):
            moved_windows[eid, day] = sc["outgoing"]

    profile_audits_by_employee = (
        profile_schedule_audits_by_employee(db, list(employees_by_id.values()))
        if stored_attendance_by_key and employees_by_id
        else {}
    )

    # Raw session idle is a device state, not necessarily attendance idle.
    # Broad daily/weekly/monthly reads deliberately reuse materialized
    # attendance so they never rebuild a timeline per employee. Callers that
    # opt into refresh create missing projections and refresh the current day.
    attendance_now = calculation_now
    repaired_stale_attendance = False
    for (row_employee_id, work_date), item in result_by_key.items():
        timezone_name = str(item["timezone"])
        attendance = stored_attendance_by_key.get((row_employee_id, work_date))
        reuse_current = (row_employee_id, work_date) == reused_key
        timeline = current_projection.timeline if reuse_current else None
        if (row_employee_id, work_date) in projections:
            attendance, timeline = projections[row_employee_id, work_date]
            reuse_current = True
        employee = employees_by_id.get(row_employee_id)
        profile = profiles_by_employee_id.get(row_employee_id)
        is_explicit_weekly_off = bool(
            profile is not None
            and work_date.weekday() in set(profile.weekly_off_days or [])
        )
        needs_profile_history_repair = bool(
            not reuse_current
            and attendance is not None
            and employee is not None
            and profile is not None
            and not (attendance.calculation_sources or {}).get(
                "profile_history_applied", False
            )
            and profile_schedule_history_applies(
                employee,
                profile,
                work_date,
                profile_audits_by_employee.get(row_employee_id),
                timezone_name=timezone_name,
            )
        )
        if (
            not reuse_current
            and attendance is not None
            and (
                needs_profile_history_repair
                or (attendance.scheduled_start_at is not None and is_explicit_weekly_off)
            )
            and employee is not None
        ):
            # Repair historical projections produced before schedule history
            # and explicit weekly-off precedence were enforced.
            attendance, timeline = calculate_daily_attendance(
                db,
                employee=employee,
                work_date=work_date,
                now=attendance_now,
                timezone_name=timezone_name,
                device_id=device_id,
                existing_attendance=attendance,
                profile=profile,
            )
            stored_attendance_by_key[(row_employee_id, work_date)] = attendance
            repaired_stale_attendance = True
        if not reuse_current and refresh_current_attendance and (
            attendance is None
            or work_date == local_today(timezone_name, attendance_now)
        ):
            if employee is None:
                continue
            attendance, timeline = cached_daily_attendance(
                db,
                employee=employee,
                work_date=work_date,
                now=attendance_now,
                max_age_seconds=30,
                device_id=device_id,
                timezone_name=timezone_name,
                existing_attendance=attendance,
                profile=employee.work_profile,
            )
            stored_attendance_by_key[(row_employee_id, work_date)] = attendance

        if attendance is not None:
            calculation_sources = attendance.calculation_sources or {}
            item["_has_attendance_projection"] = True
            item["payable_seconds"] = max(0, int(attendance.total_payable_seconds))
            item["paid_break_seconds"] = max(0, int(attendance.paid_break_seconds))
            item["paid_rest_seconds"] = paid_rest_seconds(attendance)
            item["paid_late_allowance_seconds"] = max(
                0, int(calculation_sources.get("paid_late_allowance_seconds", 0))
            )
            item["approved_delayed_break_seconds"] = max(
                0, int(calculation_sources.get("approved_delayed_break_seconds", 0))
            )
            item["approved_meeting_seconds"] = max(
                0, int(calculation_sources.get("approved_meeting_seconds", 0))
            )
            item["pending_meeting_seconds"] = max(
                0, int(calculation_sources.get("pending_meeting_seconds", 0))
            )
            item["financial_policy_active"] = bool(
                calculation_sources.get("financial_policy_active", False)
            )
            item["idle_seconds"] = accountable_idle_seconds(attendance)
            # The scoped attendance timeline excludes idle/locked/sleeping
            # device state outside the scheduled shift. Once that projection
            # exists it is authoritative; taking max(raw, scoped) used to put
            # hours of post-shift/overtime idle back into the timesheet.
            item["_observed_idle_seconds"] = max(
                0,
                int(
                    calculation_sources.get(
                        "observed_idle_seconds",
                        accountable_idle_seconds(attendance),
                    )
                ),
            )
            item["recorded_overtime_seconds"] = max(
                0,
                int(attendance.recorded_overtime_seconds),
            )
            attendance_start_at = (
                _clip_to_workday(
                    attendance.actual_first_activity_at,
                    work_date,
                    timezone_name,
                )
                if attendance.actual_first_activity_at
                else None
            )
            item["_attendance_start_at"] = attendance_start_at
            item["start_time"] = attendance_start_at.isoformat() if attendance_start_at else None
            is_running = (
                work_date == local_today(timezone_name, attendance_now)
                and bool(item["_has_open_session"])
            )
            attendance_end = (
                attendance.actual_sign_out_at or attendance.actual_last_activity_at
            )
            clipped_attendance_end = (
                _clip_to_workday(attendance_end, work_date, timezone_name)
                if attendance_end
                else None
            )
            # The latest device signal may be idle liveness, not employee
            # activity. Once attendance has been calculated, its bounded work
            # evidence is authoritative for the displayed end.
            allocation = calculation_sources.get("workday_allocation")
            resolved_end = _utc(attendance_end) if allocation and attendance_end else clipped_attendance_end
            if allocation:
                item["_carry"] = allocation
                is_running = bool(calculation_sources.get("is_running"))
            item["_attendance_end_at"] = resolved_end
            item["end_time"] = (
                None
                if is_running
                else resolved_end.isoformat()
                if resolved_end
                else None
            )

            # A live session can have authoritative activity events before its
            # cumulative counters are persisted by the next heartbeat. Reconcile
            # the raw session counter against the interval-reconstructed worked
            # total so this endpoint reports the same worked seconds as the desktop
            # summary, timeline, and attendance overtime — even when no timeline
            # was rebuilt on this request (the daily view runs without a refresh),
            # in which case the persisted worked_seconds carries the same figure.
            # Older attendance rows predating this field fall back to 0, leaving
            # the counter untouched until the next recalculation (D7).
            worked_evidence_seconds = (
                int(correction_timelines[(row_employee_id, work_date)]["worked_seconds"])
                if not allocation and (row_employee_id, work_date) in correction_timelines
                else int(timeline["worked_seconds"])
                if timeline is not None
                else int(calculation_sources.get("worked_seconds", 0))
            )
            if (
                allocation or (row_employee_id, work_date) in correction_timelines
                or calculation_sources.get("attendance_bounds_corrected", False)
                or calculation_sources.get("attendance_excluded_intervals")
            ):
                # A confirmed correction may reduce work all the way to zero.
                # Raw cumulative counters must not restore the excluded hours.
                item["active_seconds"] = max(
                    0, worked_evidence_seconds - int(item["deducted_seconds"]),
                )
            elif worked_evidence_seconds > 0:
                item["active_seconds"] = max(
                    int(item["active_seconds"]),
                    max(
                        0,
                        worked_evidence_seconds - int(item["deducted_seconds"]),
                    ),
                )

    adjustment_statement = (
        select(
            Employee.id,
            Employee.name,
            Employee.timezone,
            TimeAdjustmentRequest.requested_date,
            func.coalesce(func.sum(TimeAdjustmentRequest.approved_seconds), 0),
            TimeAdjustmentRequest.request_type,
        )
        .join(Employee, Employee.id == TimeAdjustmentRequest.employee_id)
        .where(
            TimeAdjustmentRequest.company_id == company_id,
            TimeAdjustmentRequest.status == "approved",
            TimeAdjustmentRequest.request_type.notin_(("early_leave", "delayed_break")),
            TimeAdjustmentRequest.requested_date >= start_day,
            TimeAdjustmentRequest.requested_date <= end_day,
        )
        .group_by(
            Employee.id,
            Employee.name,
            Employee.timezone,
            TimeAdjustmentRequest.requested_date,
            TimeAdjustmentRequest.request_type,
        )
        .order_by(TimeAdjustmentRequest.requested_date.desc(), Employee.name)
    )
    if current_admin is not None:
        adjustment_statement = apply_employee_scope(
            adjustment_statement, db, current_admin, Employee.id, team_id
        )
    if employee_id:
        adjustment_statement = adjustment_statement.where(Employee.id == employee_id)
    elif current_admin is not None:
        adjustment_statement = adjustment_statement.where(current_employee_clause())
    if device_id:
        adjustment_statement = adjustment_statement.where(or_(
            TimeAdjustmentRequest.request_type != OVERTIME_RECOVERY_REQUEST,
            TimeAdjustmentRequest.device_id == device_id,
        ))

    for row in db.execute(adjustment_statement).all():
        work_date = row[3]
        key = (row[0], work_date)
        if key not in result_by_key:
            result_by_key[key] = _empty_timesheet_item(
                row[0],
                row[1],
                row[2],
                work_date,
            )
        credit = int(row[4])
        if row[5] == OVERTIME_RECOVERY_REQUEST:
            attendance = stored_attendance_by_key.get(key)
            if attendance is None:
                recovery_employee = db.get(Employee, row[0])
                if recovery_employee is None or recovery_employee.company_id != company_id:
                    continue
                attendance, _ = calculate_daily_attendance(
                    db, employee=recovery_employee, work_date=work_date,
                    device_id=device_id, persist=False,
                )
                stored_attendance_by_key[key] = attendance
            credit = int((attendance.calculation_sources or {}).get("approved_manual_overtime_seconds", 0))
            result_by_key[key]["payable_seconds"] = int(attendance.total_payable_seconds)
            result_by_key[key]["recorded_overtime_seconds"] = int(attendance.recorded_overtime_seconds)
        result_by_key[key]["adjustment_seconds"] += credit
        result_by_key[key]["active_seconds"] += credit

    employee_ids = {key[0] for key in result_by_key}
    team_by_employee: dict[UUID, str] = {}
    if employee_ids:
        for member_employee_id, member_team_id in db.execute(
            select(TeamMember.employee_id, TeamMember.team_id).where(
                TeamMember.employee_id.in_(employee_ids),
                TeamMember.status == "active",
            )
        ).all():
            team_by_employee.setdefault(member_employee_id, str(member_team_id))

    screenshot_counts: dict[tuple[UUID, date], int] = {}
    if employee_ids and include_screenshot_counts:
        timezone_by_employee = {
            row_employee_id: str(result_by_key[(row_employee_id, work_date)]["timezone"])
            for row_employee_id, work_date in result_by_key
        }
        screenshot_statement = (
            select(
                Screenshot.employee_id,
                Screenshot.captured_at,
            )
            .where(
                Screenshot.company_id == company_id,
                Screenshot.employee_id.in_(employee_ids),
                Screenshot.captured_at >= start,
                Screenshot.captured_at < (end + timedelta(days=1) if moved_windows else end),
                Screenshot.deleted_at.is_(None),
            )
        )
        if device_id:
            screenshot_statement = screenshot_statement.where(Screenshot.device_id == device_id)
        screenshot_rows = db.execute(screenshot_statement).all()
        for screenshot_employee_id, captured_at in screenshot_rows:
            normalized_date = _employee_local_date(
                captured_at,
                timezone_by_employee.get(screenshot_employee_id),
            )
            windows = moved_windows.get((screenshot_employee_id, normalized_date), ())
            if any(datetime.fromisoformat(first) <= _utc(captured_at) < datetime.fromisoformat(last)
                   for first, last in windows):
                normalized_date -= timedelta(days=1)
            if normalized_date < start_day or normalized_date > end_day:
                continue
            key = (screenshot_employee_id, normalized_date)
            screenshot_counts[key] = screenshot_counts.get(key, 0) + 1

    result = []
    for (row_employee_id, work_date), item in sorted(
        result_by_key.items(),
        key=lambda entry: (entry[0][1], entry[1]["employee_name"]),
        reverse=True,
    ):
        screenshot_count = screenshot_counts.get((row_employee_id, work_date), 0)
        day_start, day_end = _workday_bounds(work_date, str(item["timezone"]))
        workday_capacity_seconds = max(0, int((day_end - day_start).total_seconds()))
        workday_capacity_seconds += int(item.get("_carry", {}).get("received_seconds", 0))
        active_seconds = min(
            workday_capacity_seconds,
            max(0, int(item["active_seconds"])),
        )
        idle_seconds = min(
            max(0, workday_capacity_seconds - active_seconds),
            max(0, int(item["idle_seconds"])),
        )
        observed_idle_seconds = min(
            max(0, workday_capacity_seconds - active_seconds),
            max(0, int(item.get("_observed_idle_seconds", idle_seconds))),
        )
        if item.get("_has_attendance_projection"):
            # Attendance bounds stop at the last in-shift state or proven
            # overtime work. A later idle heartbeat must not lengthen the
            # employee's workday span.
            first_observed_at = item.get("_attendance_start_at")
            last_observed_at = item.get("_attendance_end_at")
        else:
            first_observed_at = item.get("_start_at")
            last_observed_at = max(
                (
                    value
                    for value in (
                        item.get("_latest_end_at"),
                        item.get("_last_signal_at"),
                    )
                    if value is not None
                ),
                default=None,
            )
        raw_observed_span_seconds = (
            max(0, int((last_observed_at - first_observed_at).total_seconds()))
            if first_observed_at is not None and last_observed_at is not None
            else active_seconds + observed_idle_seconds
        )
        observed_tracked_seconds = active_seconds + observed_idle_seconds
        observed_span_seconds = min(
            workday_capacity_seconds,
            max(raw_observed_span_seconds, observed_tracked_seconds),
        )
        untracked_seconds = max(0, observed_span_seconds - observed_tracked_seconds)
        result.append(
            {
                "employee_id": item["employee_id"],
                "employee_name": item["employee_name"],
                "team_id": str(team_id) if team_id else team_by_employee.get(row_employee_id),
                "date": item["date"],
                "start_time": item["start_time"],
                "end_time": item["end_time"],
                "last_signal_at": (
                    item.get("_last_signal_at").isoformat()
                    if item.get("_last_signal_at")
                    else None
                ),
                "tracking_status": item.get("_tracking_status"),
                "leave_status": item.get("leave_status"),
                "leave_type": item.get("leave_type"),
                "session_count": int(item.get("_session_count", 0)),
                "total_tracked_seconds": active_seconds + idle_seconds,
                "observed_tracked_seconds": observed_tracked_seconds,
                "observed_span_seconds": observed_span_seconds,
                "untracked_seconds": untracked_seconds,
                "active_seconds": active_seconds,
                "idle_seconds": idle_seconds,
                "observed_idle_seconds": observed_idle_seconds,
                "recorded_overtime_seconds": max(
                    0,
                    int(item["recorded_overtime_seconds"]),
                ),
                "adjustment_seconds": int(item["adjustment_seconds"]),
                "payable_seconds": int(item["payable_seconds"]),
                "paid_break_seconds": int(item["paid_break_seconds"]),
                "paid_rest_seconds": int(item["paid_rest_seconds"]),
                "paid_late_allowance_seconds": int(item["paid_late_allowance_seconds"]),
                "approved_delayed_break_seconds": int(
                    item["approved_delayed_break_seconds"]
                ),
                "approved_meeting_seconds": int(item["approved_meeting_seconds"]),
                "pending_meeting_seconds": int(item["pending_meeting_seconds"]),
                "financial_policy_active": bool(item["financial_policy_active"]),
                "deducted_seconds": int(item["deducted_seconds"]),
                "points": round(active_seconds / 3600, 2),
                "screenshot_count": int(screenshot_count),
            }
        )
    if refresh_current_attendance or repaired_stale_attendance:
        db.commit()
    return result


