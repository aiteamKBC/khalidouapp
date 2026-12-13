from datetime import date, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin, get_current_employee
from app.api.v1.team_auth import accessible_employee_ids_statement, ensure_employee_access
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.database.session import get_db
from app.models import (
    AdminUser,
    Company,
    Employee,
    EmployeeWorkProfile,
    LatenessDeductionPolicy,
    PayrollEntry,
    PayrollRun,
)
from app.schemas.deductions import LatenessPolicyCreate
from app.services.employee_archive import staff_clause
from app.services.activity_timeline import local_today
from app.services.attendance import calculate_daily_attendance_bulk
from app.services.audit import record_audit_log
from app.services.deductions import (
    attendance_deductions,
    company_policies,
    deduction_summary,
    serialize_policy,
)
from app.services.financial_policy import company_today
from app.services.payroll import FROZEN_RUN_STATUSES, payroll_period_bounds
from app.services.permissions import has_company_data_scope, has_hr_authority, require_capability
from app.services.work_profiles import get_or_create_work_profile

router = APIRouter(tags=["deductions"])


def require_deductions_access(admin: AdminUser, *, manage: bool = False):
    require_capability(admin, "payroll.manage" if manage else "payroll.view")
    if not has_hr_authority(admin):
        raise ApiError("DEDUCTIONS_FORBIDDEN", "HR authority is required.", 403)


@router.get("/deductions/policies")
def policies(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_deductions_access(current_admin)
    return success_response(
        [serialize_policy(p) for p in company_policies(db, current_admin.company_id)]
    )


@router.post("/deductions/policies")
def create_policy(
    payload: LatenessPolicyCreate,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_deductions_access(current_admin, manage=True)
    if not has_company_data_scope(current_admin):
        raise ApiError(
            "COMPANY_SCOPE_REQUIRED",
            "Company-wide access is required to change deduction rules.",
            403,
        )
    if payload.starts_on < company_today(db, current_admin.company_id):
        raise ApiError("PAST_POLICY_DATE", "New rules must start today or later.", 400)
    db.scalar(select(Company).where(Company.id == current_admin.company_id).with_for_update())
    policy = LatenessDeductionPolicy(
        company_id=current_admin.company_id,
        created_by_admin_user_id=current_admin.id,
        starts_on=payload.starts_on,
        enabled=payload.enabled,
        brackets=[b.model_dump(mode="json") for b in payload.brackets],
    )
    db.add(policy)
    db.flush()
    record_audit_log(
        db,
        current_admin,
        "created",
        "lateness_deduction_policy",
        entity_id=policy.id,
        details=serialize_policy(policy),
        request=request,
    )
    data = serialize_policy(policy)
    db.commit()
    return success_response(data)


def period_deductions(
    db: Session, *, company_id: UUID, employees: list[Employee], start_date: date, end_date: date
) -> dict:
    if end_date < start_date or (end_date - start_date).days > 92:
        raise ApiError(
            "INVALID_DATE_RANGE", "Choose an ordered date range of at most 93 days.", 400
        )
    if not employees:
        return deduction_summary([])
    rules = company_policies(db, company_id)
    employee_ids = [e.id for e in employees]
    # Frozen payroll is the authoritative record, including zero-charge days.
    frozen: dict[UUID, list[tuple[date, date, dict]]] = {}
    entries = db.execute(
        select(PayrollEntry, PayrollRun)
        .join(PayrollRun, PayrollRun.id == PayrollEntry.payroll_run_id)
        .where(
            PayrollEntry.company_id == company_id,
            PayrollEntry.employee_id.in_(employee_ids),
            PayrollRun.status.in_(FROZEN_RUN_STATUSES),
        )
    ).all()
    result = []
    for entry, run in entries:
        first, last = (
            (run.period_start, run.period_end)
            if run.period_start and run.period_end
            else payroll_period_bounds(run.month)
        )
        if last < start_date or first > end_date:
            continue
        snapshot = entry.calculation_snapshot or {}
        frozen.setdefault(entry.employee_id, []).append((first, last, snapshot))
        for row in snapshot.get("automatic_lateness_deductions", []):
            if start_date.isoformat() <= row["date"] <= end_date.isoformat():
                result.append(row)
    profiles = {
        p.employee_id: p
        for p in db.scalars(
            select(EmployeeWorkProfile).where(
                EmployeeWorkProfile.company_id == company_id,
                EmployeeWorkProfile.employee_id.in_(employee_ids),
            )
        ).all()
    }
    requests = []
    for employee in employees:
        if employee.id not in profiles:
            profiles[employee.id] = get_or_create_work_profile(db, employee)
        cursor = max(start_date, employee.start_date) if employee.start_date else start_date
        last = min(end_date, local_today(employee.timezone))
        if employee.last_working_day:
            last = min(last, employee.last_working_day)
        while cursor <= last:
            if (
                rules
                and any(p.starts_on <= cursor for p in rules)
                and not any(a <= cursor <= b for a, b, _ in frozen.get(employee.id, []))
            ):
                requests.append((employee, cursor))
            cursor += timedelta(days=1)
    calculated = calculate_daily_attendance_bulk(
        db, company_id=company_id, requests=requests, profiles=profiles, persist=False
    )
    by_employee: dict[UUID, list] = {}
    for (employee_id, _), (row, _) in calculated.items():
        by_employee.setdefault(employee_id, []).append(row)
    for employee in employees:
        result.extend(
            attendance_deductions(
                employee, profiles[employee.id], by_employee.get(employee.id, []), rules
            )
        )
    unique_rows = {row["id"]: row for row in result}
    return deduction_summary(
        sorted(unique_rows.values(), key=lambda r: (r["date"], r["employee_name"]), reverse=True)
    )


@router.get("/deductions")
def list_deductions(
    start_date: date,
    end_date: date,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    employee_id: UUID | None = None,
):
    require_deductions_access(current_admin)
    query = select(Employee).where(
        Employee.company_id == current_admin.company_id,
        Employee.status != "deleted",
        staff_clause(),
    )
    scope = accessible_employee_ids_statement(db, current_admin)
    if scope is not None:
        query = query.where(Employee.id.in_(scope))
    if employee_id:
        ensure_employee_access(db, current_admin, employee_id)
        query = query.where(Employee.id == employee_id)
    data = period_deductions(
        db,
        company_id=current_admin.company_id,
        employees=list(db.scalars(query).all()),
        start_date=start_date,
        end_date=end_date,
    )
    db.commit()
    return success_response(data)


@router.get("/employee-portal/deductions")
def my_deductions(
    start_date: date,
    end_date: date,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    data = period_deductions(
        db,
        company_id=current_employee.company_id,
        employees=[current_employee],
        start_date=start_date,
        end_date=end_date,
    )
    db.commit()
    return success_response(data)
