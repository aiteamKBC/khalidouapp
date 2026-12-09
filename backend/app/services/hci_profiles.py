from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import Employee
from app.models.hci_foundation import HciDepartment
from app.models.hci_profile import HciEmployeeProfile
from app.schemas.hci_profile import ProfileUpdate
from app.services.audit import record_audit_log
from app.services.hci_access import HciContext
from app.services.hci_foundation import commit, paged, revision_matches
from app.services.team_scope import apply_employee_scope


def _read_statement(context: HciContext):
    # Explicit columns exclude HR finances, credentials and tracking evidence.
    return (
        select(
            Employee.id,
            Employee.name,
            Employee.employee_code,
            Employee.job_title,
            Employee.status,
            HciEmployeeProfile.department_id,
            HciDepartment.name.label("department_name"),
            HciDepartment.is_active.label("department_active"),
            HciEmployeeProfile.specialization,
            HciEmployeeProfile.seniority,
            HciEmployeeProfile.stack,
            HciEmployeeProfile.revision,
            HciEmployeeProfile.updated_at,
        )
        .outerjoin(
            HciEmployeeProfile,
            and_(
                HciEmployeeProfile.employee_id == Employee.id,
                HciEmployeeProfile.company_id == Employee.company_id,
            ),
        )
        .outerjoin(
            HciDepartment,
            and_(
                HciDepartment.id == HciEmployeeProfile.department_id,
                HciDepartment.company_id == Employee.company_id,
            ),
        )
        .where(
            Employee.company_id == context.admin.company_id,
            Employee.status == "active",
        )
    )


def _row(row, *, detail: bool = False) -> dict:
    result = {
        "id": str(row.id),
        "name": row.name,
        "employee_code": row.employee_code,
        "job_title": row.job_title,
        "status": row.status,
        "department_id": str(row.department_id) if row.department_id else None,
        "department_name": row.department_name,
        "department_active": row.department_active,
    }
    if detail:
        result.update(
            {
                "specialization": row.specialization,
                "seniority": row.seniority,
                "stack": row.stack,
                "revision": row.revision or 0,
                "updated_at": row.updated_at.isoformat() if row.updated_at else None,
            }
        )
    return result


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
    statement = apply_employee_scope(_read_statement(context), db, context.admin, Employee.id)
    if search:
        statement = statement.where(
            or_(
                Employee.name.icontains(search, autoescape=True),
                Employee.employee_code.icontains(search, autoescape=True),
            )
        )
    if department_id is not None:
        statement = statement.where(HciEmployeeProfile.department_id == department_id)
    if unassigned:
        statement = statement.where(HciEmployeeProfile.department_id.is_(None))
    rows, meta = paged(db, statement.order_by(Employee.name, Employee.id), page, page_size)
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
    # Lock the existing employee too, serializing creation of the first metadata row.
    if db.scalar(statement.with_for_update(of=Employee, key_share=True)) is None:
        raise ApiError(
            "HCI_PROFILE_NOT_FOUND", "Employee profile was not found in your scope.", 404
        )
    profile = db.scalar(
        select(HciEmployeeProfile)
        .where(
            HciEmployeeProfile.employee_id == employee_id,
            HciEmployeeProfile.company_id == context.admin.company_id,
        )
        .with_for_update()
    )
    revision_matches(profile.revision if profile else 0, payload.expected_revision)
    if payload.department_id is not None:
        department = db.scalar(
            select(HciDepartment)
            .where(
                HciDepartment.id == payload.department_id,
                HciDepartment.company_id == context.admin.company_id,
            )
            .with_for_update()
        )
        if department is None or (
            not department.is_active and (profile is None or profile.department_id != department.id)
        ):
            raise ApiError(
                "HCI_INVALID_DEPARTMENT", "Choose an active department in this company.", 422
            )
    # Existing legacy selections may be retained until reviewed, but cannot confer
    # technical exam eligibility. New selections require explicit department policy.
    if payload.specialization and (
        profile is None
        or payload.specialization != profile.specialization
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
            if profile
            and profile.department_id == payload.department_id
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
            profile is None
            or stack != profile.stack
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
    if profile is None:
        profile = HciEmployeeProfile(
            company_id=context.admin.company_id, employee_id=employee_id, revision=0
        )
        db.add(profile)
    profile.department_id, profile.specialization, profile.seniority = (
        payload.department_id,
        payload.specialization,
        payload.seniority,
    )
    profile.updated_by_admin_user_id = context.admin.id
    profile.stack = stack
    profile.revision += 1
    record_audit_log(
        db,
        context.admin,
        "hci.profile.updated",
        "hci_employee_profile",
        entity_id=employee_id,
        details={
            "revision": profile.revision,
            "changed_fields": ["department_id", "specialization", "seniority", "stack"],
        },
    )
    commit(db)
    return read_profile(db, context, employee_id)
