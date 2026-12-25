"""Finish live employee-day projections after disconnects and late uploads."""

from datetime import date, datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, exists, func, or_, select, tuple_, update
from sqlalchemy.orm import Session, load_only

from app.models import (
    AttendanceCorrection,
    Company,
    DailyAttendance,
    Employee,
    EmployeeWorkProfile,
    PayrollRun,
    WorkSession,
)
from app.services.activity_timeline import local_today, session_observation_bounds
from app.services.attendance import (
    _utc,
    attendance_with_new_tracking,
    calculate_daily_attendance_bulk,
)


Cursor = tuple[UUID, date, UUID]
PAGE_SIZE = 12
QUIET_PERIOD = timedelta(minutes=5)
LOOKBACK_DAYS = 7


def _editable():
    day = DailyAttendance.work_date
    correction = exists().where(
        AttendanceCorrection.company_id == DailyAttendance.company_id,
        AttendanceCorrection.employee_id == DailyAttendance.employee_id,
        AttendanceCorrection.work_date == day,
    )
    # Legacy runs without explicit bounds cover the named calendar month.
    frozen = exists().where(
        PayrollRun.company_id == DailyAttendance.company_id,
        PayrollRun.status != "draft",
        or_(
            day.between(PayrollRun.period_start, PayrollRun.period_end),
            and_(
                or_(PayrollRun.period_start.is_(None), PayrollRun.period_end.is_(None)),
                func.extract("year", PayrollRun.month) == func.extract("year", day),
                func.extract("month", PayrollRun.month) == func.extract("month", day),
            ),
        ),
    )
    return and_(~correction, ~frozen)


def refresh_tracking_page(
    db: Session, *, now: datetime, after: Cursor | None = None
) -> tuple[Cursor | None, int]:
    """One bounded company/day batch per tick. The caller owns the transaction."""
    now = _utc(now)
    if db.get_bind().dialect.name == "postgresql" and not db.scalar(
        select(func.pg_try_advisory_xact_lock(0x6174, 1))
    ):
        return after, 0

    row = DailyAttendance
    keys = (row.company_id, row.work_date, row.id)
    page = (
        select(*keys)
        .join(Company, Company.id == row.company_id)
        .where(
            Company.status == "active",
            row.work_date.between(
                now.date() - timedelta(days=LOOKBACK_DAYS), now.date() + timedelta(days=1)
            ),
            row.calculated_at <= now - QUIET_PERIOD,
            row.calculation_sources["tracking_refresh"].as_boolean().is_(True),
        )
    )
    if after is not None:
        page = page.where(tuple_(*keys) > after)
    ids = db.execute(page.order_by(*keys).limit(PAGE_SIZE)).all()
    if not ids:
        return None, 0
    company_id, day, _ = ids[0]
    selected = [i for cid, d, i in ids if (cid, d) == (company_id, day)]
    cursor = (company_id, day, selected[-1])
    records = db.execute(
        select(row, Employee, EmployeeWorkProfile)
        .join(Employee, and_(Employee.id == row.employee_id, Employee.company_id == company_id))
        .join(
            EmployeeWorkProfile,
            and_(
                EmployeeWorkProfile.employee_id == row.employee_id,
                EmployeeWorkProfile.company_id == company_id,
            ),
        )
        .options(
            load_only(
                Employee.id,
                Employee.company_id,
                Employee.timezone,
                Employee.status,
                Employee.archived_at,
                Employee.created_at,
                Employee.start_date,
                Employee.last_working_day,
            )
        )
        .where(
            row.company_id == company_id,
            row.work_date == day,
            row.id.in_(selected),
            row.calculated_at <= now - QUIET_PERIOD,
            row.calculation_sources["tracking_refresh"].as_boolean().is_(True),
            Employee.status == "active",
            Employee.archived_at.is_(None),
            _editable(),
        )
    ).all()
    # A reconnect can have no non-zero current interval yet. Check the actual
    # last signal before using the timeline to decide if the device is offline.
    today_ids = [e.id for r, e, _ in records if day == local_today(r.timezone, now)]
    if today_ids:
        sessions = db.scalars(
            select(WorkSession).where(
                WorkSession.company_id == company_id,
                WorkSession.employee_id.in_(today_ids),
                WorkSession.ended_at.is_(None),
            )
        ).all()
        bounds = session_observation_bounds(db, company_id=company_id, sessions=sessions, now=now)
        online = {s.employee_id for s in sessions if bounds[s.id]["is_fresh"]}
        records = [item for item in records if item[1].id not in online]
    # A running cache expires even without a terminal packet. Also revisit a
    # completed day once the shift ends (early leave) and after offline replay.
    stale = attendance_with_new_tracking(db, [stored for stored, _, _ in records])
    pending = [
        (stored, employee, profile)
        for stored, employee, profile in records
        if stored.id in stale
        or (
            stored.scheduled_end_at is not None
            and _utc(stored.calculated_at) < _utc(stored.scheduled_end_at) <= now
        )
    ]
    if not pending:
        return cursor, 0

    projections = calculate_daily_attendance_bulk(
        db,
        company_id=company_id,
        now=now,
        persist=False,
        requests=[(employee, day) for _, employee, _ in pending],
        profiles={e.id: p for _, e, p in pending},
        existing_by_key={(e.id, day): stored for stored, e, _ in pending},
    )
    refreshed = 0
    for stored, employee, _ in pending:
        projection, timeline = projections[employee.id, day]
        if timeline["is_running"] or projection.calculation_sources["attendance_correction_id"]:
            continue
        # Never hold a row lock during the timeline build. A more recent
        # dashboard/HR write wins, and incoming events after the read started
        # remain newer than our watermark for the next pass.
        values = {
            c.key: getattr(projection, c.key)
            for c in row.__table__.columns
            if c.key
            not in {"id", "company_id", "employee_id", "work_date", "created_at", "updated_at"}
        }
        values["calculated_at"] = now
        result = db.execute(
            update(row.__table__)
            .where(
                row.company_id == company_id,
                row.id == stored.id,
                row.employee_id == employee.id,
                row.work_date == day,
                row.calculated_at == stored.calculated_at,
                row.updated_at == stored.updated_at,
                _editable(),
            )
            .values(**values)
        )
        refreshed += result.rowcount
        db.expire(stored)
    return cursor, refreshed
