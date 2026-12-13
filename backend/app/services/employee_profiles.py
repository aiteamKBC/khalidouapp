"""Canonical HR professional facts shared by assessment consumers.

Reads do not create metadata. A primary team is a current membership, never an
inference from a title, an assessor selection or a viewer's partial team scope.
"""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import AdminUser, Employee, Team, TeamMember
from app.schemas.employee_profile import EmployeeProfileUpdate
from app.services.employee_archive import staff_clause
from app.services.audit import record_audit_log
from app.services.permissions import has_company_data_scope, require_capability
from app.services.team_scope import accessible_team_ids_statement, apply_employee_scope


def resolved_team_expression():
    memberships = (
        select(Team.id)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(
            TeamMember.employee_id == Employee.id,
            TeamMember.status == "active",
            Team.company_id == Employee.company_id,
            Team.status == "active",
        )
        .correlate(Employee)
    )
    explicit = memberships.where(Team.id == Employee.primary_team_id).exists()
    count = memberships.with_only_columns(
        func.count(), maintain_column_froms=True
    ).scalar_subquery()
    single = memberships.order_by(Team.id).limit(1).scalar_subquery()
    return case((explicit, Employee.primary_team_id), (count == 1, single), else_=None)


def profile_source(admin: AdminUser, *, active_only: bool = True):
    resolved = resolved_team_expression()
    visible = Team.id.in_(accessible_team_ids_statement(admin))
    statement = (
        select(
            Employee.id,
            Employee.name,
            Employee.employee_code,
            Employee.job_title,
            Employee.status,
            case((visible, Team.id), else_=None).label("department_id"),
            case((visible, Team.name), else_=None).label("department_name"),
            case((visible, Team.status == "active"), else_=None).label("department_active"),
            Employee.professional_specialization.label("specialization"),
            Employee.professional_seniority.label("seniority"),
            Employee.professional_stack.label("stack"),
            Employee.professional_revision.label("revision"),
            Employee.professional_updated_at.label("updated_at"),
        )
        .outerjoin(Team, (Team.id == resolved) & (Team.company_id == Employee.company_id))
        .where(
            Employee.company_id == admin.company_id,
            # Spec 014: a candidate never has a staff professional profile.
            staff_clause(),
        )
    )
    return statement.where(Employee.status == "active") if active_only else statement


def profile_data(row, *, detail: bool = False):
    keys = ("name", "employee_code", "job_title", "status", "department_name", "department_active")
    result = {key: getattr(row, key) for key in keys}
    result.update(
        id=str(row.id), department_id=str(row.department_id) if row.department_id else None
    )
    if detail:
        result.update(
            specialization=row.specialization,
            seniority=row.seniority,
            stack=row.stack,
            revision=row.revision or 0,
            updated_at=row.updated_at.isoformat() if row.updated_at else None,
        )
    return result


def read_source(db: Session, admin: AdminUser, employee_id: UUID, *, active_only=True):
    statement = apply_employee_scope(
        profile_source(admin, active_only=active_only).where(Employee.id == employee_id),
        db,
        admin,
        Employee.id,
    )
    row = db.execute(statement).one_or_none()
    if row is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "Employee profile was not found in your scope.", 404)
    return profile_data(row, detail=True)


def read_profile(db: Session, admin: AdminUser, employee_id: UUID):
    require_capability(admin, "people.view")
    result = read_source(db, admin, employee_id, active_only=False)
    result["source"] = "hr_employee"
    result["can_choose_primary_team"] = has_company_data_scope(admin)
    return result


def list_memberships(
    db: Session, admin: AdminUser, employee_id: UUID, search: str, page: int, page_size: int
):
    require_capability(admin, "people.view")
    read_source(db, admin, employee_id, active_only=False)
    statement = (
        select(Team.id, Team.name)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(
            Team.company_id == admin.company_id,
            Team.status == "active",
            TeamMember.employee_id == employee_id,
            TeamMember.status == "active",
            Team.id.in_(accessible_team_ids_statement(admin)),
        )
    )
    if search:
        statement = statement.where(Team.name.icontains(search, autoescape=True))
    total = db.scalar(statement.with_only_columns(func.count(), maintain_column_froms=True)) or 0
    rows = db.execute(
        statement.order_by(Team.name, Team.id).offset((page - 1) * page_size).limit(page_size)
    )
    return [{"id": str(row.id), "name": row.name} for row in rows], {
        "page": page,
        "page_size": page_size,
        "total": total,
        "total_pages": (total + page_size - 1) // page_size,
    }


def commit(db: Session):
    db.commit()


def save_profile(db: Session, admin: AdminUser, employee_id: UUID, payload: EmployeeProfileUpdate):
    require_capability(admin, "people.manage")
    require_capability(admin, "people.view")
    statement = apply_employee_scope(
        select(Employee).where(
            Employee.id == employee_id,
            Employee.company_id == admin.company_id,
            Employee.status == "active",
        ),
        db,
        admin,
        Employee.id,
    )
    # NO KEY UPDATE must remain compatible with tracker foreign-key KEY SHARE.
    employee = db.scalar(statement.with_for_update(of=Employee, key_share=True))
    if employee is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "Employee profile was not found in your scope.", 404)
    if employee.professional_revision != payload.expected_revision:
        raise ApiError(
            "EMPLOYEE_PROFILE_CONFLICT",
            "This profile changed. Load the latest version before saving.",
            409,
        )
    if (
        "primary_team_id" in payload.model_fields_set
        and payload.primary_team_id != employee.primary_team_id
    ):
        if not has_company_data_scope(admin):
            raise ApiError(
                "EMPLOYEE_PRIMARY_TEAM_SCOPE",
                "Company scope is required to change the primary team.",
                403,
            )
        if payload.primary_team_id is not None:
            team = db.scalar(
                select(Team)
                .join(TeamMember, TeamMember.team_id == Team.id)
                .where(
                    Team.id == payload.primary_team_id,
                    Team.company_id == admin.company_id,
                    Team.status == "active",
                    TeamMember.employee_id == employee.id,
                    TeamMember.status == "active",
                )
                .with_for_update(of=Team, key_share=True)
            )
            if team is None:
                raise ApiError(
                    "EMPLOYEE_INVALID_PRIMARY_TEAM",
                    "Choose an existing active HR team membership.",
                    422,
                )
        employee.primary_team_id = payload.primary_team_id
    fields = {
        "specialization": "professional_specialization",
        "seniority": "professional_seniority",
        "stack": "professional_stack",
    }
    for key, column in fields.items():
        if key in payload.model_fields_set:
            value = getattr(payload, key)
            setattr(employee, column, value.strip() or None if isinstance(value, str) else value)
    employee.professional_revision += 1
    employee.professional_updated_at = datetime.now(UTC)
    record_audit_log(
        db,
        admin,
        "employee.professional_profile.updated",
        "employee",
        entity_id=employee.id,
        details={
            "revision": employee.professional_revision,
            "changed_fields": sorted(payload.model_fields_set - {"expected_revision"}),
        },
    )
    commit(db)
    return read_profile(db, admin, employee_id)
