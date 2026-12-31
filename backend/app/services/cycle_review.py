"""Bounded staff ledger for HR. Opening a cycle never creates a pay run."""

from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import DateTime, Uuid, and_, column, func, or_, select, values
from sqlalchemy.orm import Session, load_only

from app.core.exceptions import ApiError
from app.domain.timekeeping.cycle_review import instant, review_day, summarize
from app.models import (
    ActivityEvent,
    AdminUser,
    AttendanceCorrection,
    AuditLog,
    DailyAttendance,
    Employee,
    EmployeeWorkProfile,
    LeaveRequest,
    MeetingRecord,
    OvertimeRecord,
    PayrollEntry,
    PayrollRun,
    Team,
    TeamMember,
    TimeAdjustmentRequest,
    WorkScheduleOverride,
    WorkSession,
)
from app.services.attendance import (
    attendance_timezones_bulk,
    calculate_daily_attendance_bulk,
)
from app.services.cycle_deductions import attach_deductions, cycle_deductions
from app.services.employee_archive import cap_to_employment_end, staff_clause
from app.services.financial_policy import company_financial_policy_periods, financial_policy_active
from app.services.schedules import (
    _profile_schedule_values_as_of,
    _schedule_from_override,
    profile_schedule_audits_by_employee,
    timezone_for,
)
from app.services.team_scope import accessible_team_ids_statement, apply_employee_scope

PAGE = 25


def _schedules(db, company, people, profiles, teams, dates, pairs, *, terminal=False):
    # Office terminal days are always Cairo dates. Never consult tracker history here.
    zones = {} if terminal else attendance_timezones_bulk(db, company_id=company, requests=pairs)
    audits = profile_schedule_audits_by_employee(db, people)
    overrides = {}
    team_ids = {tid for memberships in teams.values() for tid in memberships}
    for item in db.scalars(
        select(WorkScheduleOverride)
        .where(
            WorkScheduleOverride.company_id == company,
            WorkScheduleOverride.permanent.is_(False),
            WorkScheduleOverride.effective_date.between(dates[0], dates[-1]),
            or_(
                WorkScheduleOverride.employee_id.in_(profiles.keys()),
                WorkScheduleOverride.team_id.in_(team_ids),
                and_(
                    WorkScheduleOverride.scope == "company",
                    WorkScheduleOverride.employee_id.is_(None),
                    WorkScheduleOverride.team_id.is_(None),
                ),
            ),
        )
        .order_by(WorkScheduleOverride.created_at.desc())
    ):
        overrides.setdefault(item.effective_date, []).append(item)

    schedules = {}
    for person, day in pairs:
        pid = person.id
        zone = "Africa/Cairo" if terminal else timezone_for(person, zones[pid, day]).key
        profile = profiles[pid]
        values = _profile_schedule_values_as_of(
            person, profile, day, audits.get(pid), timezone_name=zone
        )
        choices = overrides.get(day, [])
        override = (
            next((o for o in choices if o.employee_id == pid), None)
            or next((o for o in choices if o.team_id in teams[pid]), None)
            or next((o for o in choices if o.employee_id is None and o.team_id is None), None)
        )
        schedule = _schedule_from_override(
            person, profile, day, override, profile_values=values, timezone_name=zone
        )
        schedules[pid, day] = schedule
    return schedules


def _evidence(db, company, ids, dates, schedules, now):
    """Find changed ledger sources without loading heartbeats for the whole company."""
    first, last = dates[0], dates[-1]
    revisions = {}

    def touch(key, when):
        revisions[key] = max(revisions.get(key, instant(when)), instant(when))

    for model, date_column in (
        (AttendanceCorrection, AttendanceCorrection.work_date),
        (MeetingRecord, MeetingRecord.work_date),
        (OvertimeRecord, OvertimeRecord.work_date),
        (TimeAdjustmentRequest, TimeAdjustmentRequest.requested_date),
    ):
        for pid, day, updated in db.execute(
            select(model.employee_id, date_column, model.updated_at).where(
                model.company_id == company,
                model.employee_id.in_(ids),
                date_column.between(first, last),
            )
        ):
            touch((pid, day), updated)
    leaves = {}
    for pid, start, end, kind, status, updated in db.execute(
        select(
            LeaveRequest.employee_id,
            LeaveRequest.start_date,
            LeaveRequest.end_date,
            LeaveRequest.leave_type,
            LeaveRequest.status,
            LeaveRequest.updated_at,
        ).where(
            LeaveRequest.company_id == company,
            LeaveRequest.employee_id.in_(ids),
            LeaveRequest.start_date <= last,
            LeaveRequest.end_date >= first,
        )
    ):
        for day in dates:
            if start <= day <= end:
                if status == "approved":
                    leaves[pid, day] = kind
                touch((pid, day), updated)

    lower = datetime.combine(first - timedelta(days=1), time.min, UTC)
    upper = datetime.combine(last + timedelta(days=2), time.min, UTC)
    sessions = db.execute(
        select(
            WorkSession.employee_id,
            WorkSession.id,
            WorkSession.started_at,
            WorkSession.ended_at,
            WorkSession.updated_at,
        ).where(
            WorkSession.company_id == company,
            WorkSession.employee_id.in_(ids),
            WorkSession.started_at < upper,
            or_(WorkSession.ended_at.is_(None), WorkSession.ended_at > lower),
        )
    ).all()
    # Closed session counters and end-state changes advance WorkSession.updated_at.
    # Historical heartbeat replay deliberately leaves the session untouched,
    # but records a transactionally coupled audit per changed session. Read
    # those revisions instead of scanning a month's raw heartbeat payloads.
    replays = (
        dict(
            db.execute(
                select(AuditLog.entity_id, func.max(AuditLog.created_at))
                .where(
                    AuditLog.company_id == company,
                    AuditLog.action == "heartbeat_history_replayed",
                    AuditLog.entity_type == "work_session",
                    AuditLog.entity_id.in_([s.id for s in sessions]),
                )
                .group_by(AuditLog.entity_id)
            ).all()
        )
        if sessions
        else {}
    )
    connected = set()
    for pid, sid, start, end, updated in sessions:
        start, end = instant(start), instant(end) or now
        for day in dates:
            schedule = schedules.get((pid, day))
            if (
                not schedule
                or day < start.date() - timedelta(days=1)
                or day > end.date() + timedelta(days=1)
            ):
                continue
            zone = ZoneInfo(schedule["timezone"])
            if start < datetime.combine(
                day + timedelta(days=1), time.min, zone
            ) and end > datetime.combine(day, time.min, zone):
                connected.add((pid, day))
                touch((pid, day), max(instant(updated), instant(replays.get(sid) or updated)))
    return revisions, leaves, connected


def _changed_today(db, company, rows):
    """Check one set of day windows. Session revisions are already in _evidence."""
    if not rows:
        return set()
    windows = []
    for _, day, row in rows:
        zone = ZoneInfo(row.timezone)
        windows.append(
            (
                row.id,
                row.employee_id,
                instant(row.calculated_at),
                datetime.combine(day, time.min, zone).astimezone(UTC),
                datetime.combine(day + timedelta(days=1), time.min, zone).astimezone(UTC),
            )
        )
    changed = (
        values(
            column("row_id", Uuid),
            column("pid", Uuid),
            column("as_of", DateTime(timezone=True)),
            column("lo", DateTime(timezone=True)),
            column("hi", DateTime(timezone=True)),
        )
        .data(windows)
        .cte("review_windows")
    )
    # No event payloads. Recompute conservatively even for events the canonical
    # timeline may ultimately exclude, e.g. outside a closed session.
    seen = (
        select(ActivityEvent.id)
        .where(
            ActivityEvent.company_id == company,
            ActivityEvent.employee_id == changed.c.pid,
            ActivityEvent.event_timestamp >= changed.c.lo,
            ActivityEvent.event_timestamp < changed.c.hi,
            ActivityEvent.created_at > changed.c.as_of,
        )
        .exists()
    )
    return set(db.scalars(select(changed.c.row_id).where(seen)))


def _projections(db, company, profiles, pairs, dates, schedules, now):
    revisions, leaves, connected = _evidence(db, company, list(profiles), dates, schedules, now)
    stored = {
        (r.employee_id, r.work_date): r
        for r in db.scalars(
            select(DailyAttendance).where(
                DailyAttendance.company_id == company,
                DailyAttendance.employee_id.in_(profiles.keys()),
                DailyAttendance.work_date.between(dates[0], dates[-1]),
            )
        )
    }
    policies = company_financial_policy_periods(db, company)
    stale = defaultdict(list)
    closed_today = []
    for person, day in pairs:
        key = person.id, day
        schedule = schedules[key]
        today = now.astimezone(ZoneInfo(schedule["timezone"])).date()
        row = stored.get(key)
        if day > today or (row is None and key not in revisions):
            stored.pop(key, None)
            continue
        src = (row.calculation_sources or {}) if row else {}
        if (
            not row
            or src.get("is_running")
            or "worked_seconds" not in src
            or row.timezone != schedule["timezone"]
            or instant(row.scheduled_start_at) != schedule["start_at"]
            or (not schedule["flexible"] and instant(row.scheduled_end_at) != schedule["end_at"])
            or src.get("schedule_override_id") != schedule["override_id"]
            or row.leave_status != leaves.get(key)
            or bool(src.get("financial_policy_active")) != financial_policy_active(policies, day)
            # Match payroll's invalidation even when the bounds are identical.
            # Edits to paid breaks can change both idle and payable time.
            or instant(row.calculated_at) < instant(profiles[person.id].updated_at)
            or "worked_paid_break_seconds" not in src
            or (key in revisions and instant(row.calculated_at) < revisions[key])
        ):
            stale[(day - dates[0]).days // 7].append((person, day))
        elif today == day:
            # A completed shift with unchanged inputs does not need today's
            # entire heartbeat stream. Crossing shift end can change early leave.
            end = instant(row.scheduled_end_at)
            if (end and instant(row.calculated_at) < end <= now) or not src.get("tracking_refresh"):
                stale[(day - dates[0]).days // 7].append((person, day))
            else:
                closed_today.append((person, day, row))

    # An offline client can deliver events without touching the session row.
    # One bounded EXISTS batch covers all current-day candidates on this page.
    newer = _changed_today(db, company, closed_today)
    for person, day, row in closed_today:
        if row.id in newer:
            stale[(day - dates[0]).days // 7].append((person, day))

    # The timeline assembler reads the bounding interval, so never pass sparse
    # days spanning a month or retain the heavy timelines after each batch.
    for requests in stale.values():
        batch = calculate_daily_attendance_bulk(
            db,
            company_id=company,
            requests=requests,
            now=now,
            profiles=profiles,
            existing_by_key=stored,
            persist=False,
            prepared_schedules=schedules,
        )
        stored.update((key, value[0]) for key, value in batch.items())
        del batch
    return stored, leaves, connected


def _comparisons(db, company, ids, first, last):
    return {
        pid: dict(absent=absent, payable=payable, approved=approved, late=late)
        for pid, absent, payable, approved, late in db.execute(
            select(
                PayrollEntry.employee_id,
                PayrollEntry.absence_days,
                PayrollEntry.total_payable_seconds,
                PayrollEntry.approved_overtime_seconds,
                PayrollEntry.late_minutes,
            )
            .join(PayrollRun, PayrollRun.id == PayrollEntry.payroll_run_id)
            .where(
                PayrollRun.company_id == company,
                PayrollEntry.company_id == company,
                PayrollEntry.employee_id.in_(ids),
                PayrollRun.period_start == first,
                PayrollRun.period_end == last,
            )
        )
    }


def cycle_page(
    db: Session,
    admin: AdminUser,
    first: date,
    last: date,
    *,
    after: UUID | None = None,
    selected: list[UUID] | None = None,
    arrivals: bool = False,
) -> dict:
    if arrivals:
        from app.services.terminal_roster import require_access

        require_access(admin)
    if first.year < 1900 or last.year > 2200 or last < first or (last - first).days > 61:
        raise ApiError("INVALID_RANGE", "Choose a period of 1 to 62 days.", 400)
    dates = [first + timedelta(days=i) for i in range((last - first).days + 1)]
    now = datetime.now(UTC)
    company = admin.company_id
    query = (
        select(Employee)
        .options(
            load_only(
                Employee.id,
                Employee.company_id,
                Employee.name,
                Employee.job_title,
                Employee.timezone,
                Employee.status,
                Employee.start_date,
                Employee.last_working_day,
            )
        )
        .where(
            Employee.company_id == company,
            staff_clause(),
            Employee.status != "deleted",
            or_(Employee.start_date.is_(None), Employee.start_date <= last),
            or_(Employee.status != "archived", Employee.last_working_day >= first),
        )
    )
    query = apply_employee_scope(query, db, admin, Employee.id)
    if after:
        query = query.where(Employee.id > after)
    if selected is not None:
        query = query.where(Employee.id.in_(selected))
    people = db.scalars(query.order_by(Employee.id).limit(PAGE + 1)).all()
    result: dict[str, Any] = {"rows": [], "next": str(people[PAGE - 1].id) if len(people) > PAGE else None}
    if not people:
        return result
    result["rows"] = _review_people(
        db, company, people[:PAGE], dates, now, admin, arrivals=arrivals
    )
    return result


def _review_people(
    db, company, people, dates, now, admin: AdminUser | None, *, details=True, arrivals=False
):
    """Only admin reports compare payroll. Self-service uses the same deduction rules."""
    first, last = dates[0], dates[-1]
    rows = []
    ids = [p.id for p in people]
    teams, profiles, pairs, schedules = schedule_context(db, company, people, dates, admin)
    stored, leaves, connected = _projections(db, company, profiles, pairs, dates, schedules, now)
    comparisons = _comparisons(db, company, ids, first, last) if admin else {}
    deductions = (
        cycle_deductions(db, company, people, pairs, stored, first, last) if details else {}
    )
    for person in people:
        pid = person.id
        days = []
        for day in dates:
            key = pid, day
            if pid not in profiles:
                days.append(
                    {
                        "date": day.isoformat(),
                        "status": "unknown",
                        "review": ["Missing work profile"],
                    }
                )
            elif key not in schedules:
                days.append({"date": day.isoformat(), "status": "outside", "review": []})
            else:
                schedule = schedules[key]
                days.append(
                    review_day(
                        day,
                        schedule,
                        stored.get(key),
                        today=now.astimezone(ZoneInfo(schedule["timezone"])).date(),
                        leave=leaves.get(key),
                        grace_minutes=profiles[pid].late_grace_minutes or 0,
                        has_session=key in connected,
                    )
                )
        summary = summarize(days, comparisons.get(pid))
        if details:
            attach_deductions(summary, days, pid, deductions)
        rows.append(
            {
                "id": str(pid),
                "name": person.name,
                "job": person.job_title,
                "teams": list(teams[pid].values()),
                "days": days,
                "comparison": comparisons.get(pid),
                **summary,
            }
        )
    if arrivals:
        from app.services.punch_report import attach_arrivals

        attach_arrivals(db, company, people, dates, rows, profiles, schedules, leaves)
    return rows


def employee_cycle_days(
    db: Session, employee: Employee, dates: list[date], *, details=False, arrivals=False
) -> dict:
    return _review_people(
        db,
        employee.company_id,
        [employee],
        dates,
        datetime.now(UTC),
        None,
        details=details,
        arrivals=arrivals,
    )[0]


def schedule_context(db, company, people, dates, admin=None, *, terminal=False):
    """Batch effective shifts and exceptions for an already scoped roster."""
    last = dates[-1]
    ids = [p.id for p in people]
    teams: defaultdict[UUID, dict[UUID, str]] = defaultdict(dict)
    for pid, tid, name in db.execute(
        select(TeamMember.employee_id, Team.id, Team.name)
        .join(Team, Team.id == TeamMember.team_id)
        .where(
            TeamMember.status == "active",
            TeamMember.employee_id.in_(ids),
            Team.company_id == company,
            Team.id.in_(accessible_team_ids_statement(admin))
            if admin
            else Team.status != "deleted",
        )
        .order_by(Team.name)
    ):
        teams[pid][tid] = name
    profiles = {
        p.employee_id: p
        for p in db.scalars(
            select(EmployeeWorkProfile)
            .options(
                load_only(
                    EmployeeWorkProfile.employee_id,
                    EmployeeWorkProfile.updated_at,
                    EmployeeWorkProfile.shift_start,
                    EmployeeWorkProfile.shift_end,
                    EmployeeWorkProfile.working_days,
                    EmployeeWorkProfile.weekly_off_days,
                    EmployeeWorkProfile.break_rules,
                    EmployeeWorkProfile.late_grace_minutes,
                    EmployeeWorkProfile.schedule_type,
                    EmployeeWorkProfile.flexible_window_start,
                    EmployeeWorkProfile.flexible_window_end,
                    EmployeeWorkProfile.required_daily_minutes,
                    EmployeeWorkProfile.overtime_enabled,
                    raiseload=True,
                )
            )
            .where(
                EmployeeWorkProfile.company_id == company, EmployeeWorkProfile.employee_id.in_(ids)
            )
        )
    }
    pairs = [
        (p, day)
        for p in people
        if p.id in profiles
        for day in dates
        if (not p.start_date or p.start_date <= day) and day <= cap_to_employment_end(p, last)
    ]
    schedules = _schedules(db, company, people, profiles, teams, dates, pairs, terminal=terminal)
    return teams, profiles, pairs, schedules
