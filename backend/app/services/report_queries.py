"""Authorized report read models shared by summary, employee and CSV routes."""

from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID
from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session
from app.models import AdminUser, Employee, TimeAdjustmentRequest, WorkSession
from app.services.attendance import accountable_idle_totals
from app.services.employee_archive import current_employee_clause
from app.services.team_scope import apply_employee_scope


def report_employee_options(
    db: Session, *, current_admin: AdminUser, team_id: UUID | None, page: int, page_size: int
):
    statement = select(Employee.id, Employee.name).where(
        Employee.company_id == current_admin.company_id, current_employee_clause()
    )
    statement = apply_employee_scope(statement, db, current_admin, Employee.id, team_id)
    total = db.scalar(select(func.count()).select_from(statement.subquery())) or 0
    rows = db.execute(
        statement.order_by(Employee.name, Employee.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    return [{"id": str(eid), "name": name} for eid, name in rows], total


def employee_report_rows(
    db: Session,
    *,
    current_admin: AdminUser,
    team_id: UUID | None = None,
    employee_id: UUID | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
):
    session_join = WorkSession.employee_id == Employee.id
    if date_from is not None:
        session_join = and_(
            session_join,
            WorkSession.started_at >= datetime.combine(date_from, time.min, tzinfo=UTC),
        )
    if date_to is not None:
        session_join = and_(
            session_join,
            WorkSession.started_at
            < datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=UTC),
        )
    statement = (
        select(
            Employee.id,
            Employee.name,
            Employee.email,
            func.coalesce(func.sum(WorkSession.active_seconds), 0),
        )
        .outerjoin(WorkSession, session_join)
        .where(Employee.company_id == current_admin.company_id)
        .group_by(Employee.id, Employee.name, Employee.email)
        .order_by(Employee.name)
    )
    if employee_id is not None:
        statement = statement.where(Employee.id == employee_id)
    else:
        statement = statement.where(current_employee_clause())
    statement = apply_employee_scope(statement, db, current_admin, Employee.id, team_id)
    rows = db.execute(statement).all()
    idle_by_employee = accountable_idle_totals(
        db,
        company_id=current_admin.company_id,
        employee_ids={row[0] for row in rows},
        start_date=date_from,
        end_date=date_to,
    )
    adjustment_statement = (
        select(
            TimeAdjustmentRequest.employee_id,
            func.coalesce(func.sum(TimeAdjustmentRequest.approved_seconds), 0),
        )
        .where(
            TimeAdjustmentRequest.company_id == current_admin.company_id,
            TimeAdjustmentRequest.status == "approved",
            TimeAdjustmentRequest.request_type != "delayed_break",
        )
        .group_by(TimeAdjustmentRequest.employee_id)
    )
    if employee_id is not None:
        adjustment_statement = adjustment_statement.where(
            TimeAdjustmentRequest.employee_id == employee_id
        )
    if date_from is not None:
        adjustment_statement = adjustment_statement.where(
            TimeAdjustmentRequest.requested_date >= date_from
        )
    if date_to is not None:
        adjustment_statement = adjustment_statement.where(
            TimeAdjustmentRequest.requested_date <= date_to
        )
    adjustment_statement = apply_employee_scope(
        adjustment_statement, db, current_admin, TimeAdjustmentRequest.employee_id, team_id
    )
    adjustments = {row[0]: int(row[1]) for row in db.execute(adjustment_statement).all()}
    return [
        {
            "employee_id": str(row[0]),
            "name": row[1],
            "email": row[2],
            "active_seconds": int(row[3]) + adjustments.get(row[0], 0),
            "idle_seconds": idle_by_employee.get(row[0], 0),
            "total_seconds": int(row[3])
            + adjustments.get(row[0], 0)
            + idle_by_employee.get(row[0], 0),
        }
        for row in rows
    ]
