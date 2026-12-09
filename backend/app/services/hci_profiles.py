from uuid import UUID

from types import SimpleNamespace

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import Employee, Team, TeamMember
from app.schemas.hci_profile import ProfileUpdate
from app.services.hci_access import HciContext
from app.services.hci_foundation import paged, revision_matches
from app.schemas.employee_profile import EmployeeProfileUpdate
from app.services.employee_profiles import (
    profile_source,
    profile_data,
    read_source,
    save_profile as save_hr_profile,
)
from app.services.permissions import require_capability
from app.services.team_scope import apply_employee_scope


def _read_statement(context: HciContext):
    return profile_source(context.admin)


def _row(row, *, detail: bool = False) -> dict:
    return profile_data(row, detail=detail)


def list_profiles(
    db: Session,
    context: HciContext,
    search: str,
    department_id: UUID | None,
    unassigned: bool,
    page: int,
    page_size: int,
):
    context.require("hci.profiles.view")
    source = _read_statement(context).subquery()
    statement = apply_employee_scope(select(source), db, context.admin, source.c.id)
    if search:
        statement = statement.where(
            or_(
                source.c.name.icontains(search, autoescape=True),
                source.c.employee_code.icontains(search, autoescape=True),
            )
        )
    if department_id is not None:
        statement = statement.where(source.c.department_id == department_id)
    if unassigned:
        statement = statement.where(source.c.department_id.is_(None))
    rows, meta = paged(db, statement.order_by(source.c.name, source.c.id), page, page_size)
    return [_row(row) for row in rows], meta


def read_profile(db: Session, context: HciContext, employee_id: UUID) -> dict:
    context.require("hci.profiles.view")
    statement = apply_employee_scope(
        _read_statement(context).where(Employee.id == employee_id), db, context.admin, Employee.id
    )
    row = db.execute(statement).one_or_none()
    if row is None:
        raise ApiError(
            "HCI_PROFILE_NOT_FOUND", "Employee profile was not found in your scope.", 404
        )
    return _row(row, detail=True)


def save_profile(
    db: Session, context: HciContext, employee_id: UUID, payload: ProfileUpdate
) -> dict:
    context.require("hci.profiles.manage")
    statement = apply_employee_scope(
        select(Employee).where(
            Employee.id == employee_id,
            Employee.company_id == context.admin.company_id,
            Employee.status == "active",
        ),
        db,
        context.admin,
        Employee.id,
    )
    require_capability(context.admin, "people.manage")
    employee = db.scalar(statement.with_for_update(of=Employee, key_share=True))
    if employee is None:
        raise ApiError(
            "HCI_PROFILE_NOT_FOUND", "Employee profile was not found in your scope.", 404
        )
    current = read_source(db, context.admin, employee_id)
    profile = SimpleNamespace(
        **{
            **current,
            "department_id": UUID(current["department_id"]) if current["department_id"] else None,
        }
    )
    revision_matches(profile.revision, payload.expected_revision)
    primary = payload.department_id
    if primary is not None:
        member = db.scalar(
            select(Team.id)
            .join(TeamMember, TeamMember.team_id == Team.id)
            .where(
                Team.id == primary,
                Team.company_id == context.admin.company_id,
                Team.status == "active",
                TeamMember.employee_id == employee_id,
                TeamMember.status == "active",
            )
        )
        if member is None:
            raise ApiError(
                "HCI_INVALID_DEPARTMENT", "Update the employee's HR team membership first.", 422
            )
    # Existing legacy selections may be retained until reviewed, but cannot confer
    # technical exam eligibility. New selections require explicit department policy.
    if payload.specialization and (
        payload.specialization != profile.specialization
        or payload.department_id != profile.department_id
    ):
        from app.services.hci_configuration import policy_for

        policy = policy_for(db, context.admin.company_id, payload.department_id)
        from app.services.hci_governance import active_track

        if (
            not policy
            or not policy.technical_enabled
            or payload.specialization not in policy.specializations
            or not active_track(db, context.admin.company_id, payload.specialization)
        ):
            raise ApiError(
                "HCI_SPECIALIZATION_NOT_ELIGIBLE",
                "Choose a specialization approved for this employee's department.",
                422,
            )
    stack = (
        payload.stack
        if "stack" in payload.model_fields_set
        else (
            profile.stack
            if profile.department_id == payload.department_id
            and profile.specialization == payload.specialization
            else None
        )
    )
    if stack:
        from app.services.hci_configuration import policy_for

        policy = policy_for(db, context.admin.company_id, payload.department_id)
        if (
            not policy
            or not policy.technical_enabled
            or stack not in policy.stacks.get(payload.specialization, [])
        ):
            raise ApiError(
                "HCI_STACK_NOT_ELIGIBLE",
                "Choose an approved stack for this department and specialization.",
                422,
            )
        if (
            stack != profile.stack
            or payload.department_id != profile.department_id
            or payload.specialization != profile.specialization
        ):
            from app.services.hci_governance import active_catalog

            catalog = active_catalog(db, context.admin.company_id)
            if catalog["id"]:
                track = next(
                    (
                        row
                        for row in catalog["configuration"]["specializations"]
                        if row["id"] == payload.specialization and row["active"]
                    ),
                    None,
                )
                if not track or stack not in {
                    row["id"] for row in track["stacks"] if row["active"]
                }:
                    raise ApiError(
                        "HCI_STACK_NOT_ACTIVE",
                        "Choose an active reviewed stack from the published assessment catalog.",
                        422,
                    )
    changes = {
        "expected_revision": payload.expected_revision,
        "specialization": payload.specialization,
        "seniority": payload.seniority,
        "stack": stack,
    }
    if primary != profile.department_id:
        changes["primary_team_id"] = primary
    save_hr_profile(db, context.admin, employee_id, EmployeeProfileUpdate(**changes))
    return read_profile(db, context, employee_id)
