import secrets
import string
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, BackgroundTasks, Depends, Request
from sqlalchemy import delete, or_, select, update
from sqlalchemy.orm import Session

from app.domain.assessments.candidates import STAFF_EXCLUDED_STATUSES
from app.api.deps import get_current_admin
from app.api.v1.admin_utils import serialize_employee
from app.api.v1.team_auth import apply_employee_scope
from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.core.security import hash_password
from app.database.session import get_db
from app.models import (
    AdminPasswordResetToken,
    AdminRefreshToken,
    AdminUser,
    Employee,
    EmployeeInvitation,
    Team,
    TeamMember,
    TeamOwner,
)
from app.schemas.admin import PersonArchiveRequest, PersonInvitationCreate, PersonRoleUpdate
from app.schemas.employee_portal import EmployeeInvitationAccept
from app.services.employee_archive import staff_clause
from app.models.admin_user import HOUSE_ONLY
from app.services.auction_manager_accounts import new_account, only_for_houses, take_over
from app.services.audit import record_audit_log
from app.services.admin_auth import lock_admin_for_token_change
from app.services.email import (
    enqueue_employee_invitation_email,
    ensure_email_allowed,
)
from app.services.employee_invitations import (
    find_employee_invitation,
    invitation_status,
    issue_employee_invitation,
    revoke_other_pending_invitations,
    serialize_employee_invitation,
)
from app.services.permissions import (
    can_archive_employees,
    is_full_admin,
    require_can_archive_employees,
    require_can_assign_role,
    require_can_manage_admin,
    require_capability,
)
from app.services.work_profiles import get_or_create_work_profile, refresh_profile_completed_at
from app.services.person_access import (
    archive_linked_person,
    delete_linked_person_identity,
    default_admin_job_title,
    ensure_employee_team_memberships,
    ensure_tracked_employee,
    person_state,
    restore_linked_person,
)


router = APIRouter(prefix="/people", tags=["people"])


def generate_temporary_password() -> str:
    alphabet = string.ascii_letters + string.digits + "!@#$%"
    return "".join(secrets.choice(alphabet) for _ in range(18))


@router.post("/invitations")
def invite_person(
    payload: PersonInvitationCreate,
    request: Request,
    background_tasks: BackgroundTasks,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_capability(current_admin, "people.manage")
    email = payload.email.lower()
    if payload.kind in {"team_manager", "general_admin", "hr"}:
        role_to_assign = "team_owner" if payload.kind == "team_manager" else payload.kind
        require_can_assign_role(current_admin, role_to_assign)
    employee = db.scalar(
        select(Employee).where(
            Employee.company_id == current_admin.company_id,
            Employee.email == email,
        )
    )
    if employee is not None and employee.status in STAFF_EXCLUDED_STATUSES:
        # Spec 014: a candidate becomes staff only through "Mark hired". Checked
        # before the form's own requirements so HR sees the real reason.
        raise ApiError(
            "CANDIDATE_EMAIL_EXISTS",
            "This email belongs to a candidate. Use Mark hired on the candidate instead.",
            409,
        )
    if payload.kind in {"employee", "team_manager"} and not payload.team_ids:
        raise ApiError("TEAM_REQUIRED", "Employees and team managers need at least one team.", 400)

    teams = list(
        db.scalars(
            select(Team).where(
                Team.id.in_(payload.team_ids),
                Team.company_id == current_admin.company_id,
                Team.status == "active",
            )
        ).all()
    )
    if len(teams) != len(set(payload.team_ids)):
        raise ApiError("INVALID_TEAM", "One or more selected teams are not available.", 400)

    admin = db.scalar(
        select(AdminUser).where(
            AdminUser.company_id == current_admin.company_id,
            AdminUser.email == email,
        )
    )
    if payload.kind == "employee" and employee is not None:
        raise ApiError("EMPLOYEE_EMAIL_EXISTS", "An employee with this email already exists.", 409)
    if payload.kind in {"team_manager", "general_admin", "hr"} and admin is not None:
        raise ApiError("ADMIN_EMAIL_EXISTS", "An admin user with this email already exists.", 409)

    employee_invitation: EmployeeInvitation | None = None
    raw_invitation_token: str | None = None
    track_as_employee = payload.kind in {"employee", "team_manager", "general_admin", "hr"}
    existing_employee_is_active = bool(
        employee is not None
        and employee.status == "active"
        and employee.portal_password_hash
    )
    requires_invitation = track_as_employee and not existing_employee_is_active
    if track_as_employee and employee is None:
        default_job_title = {
            "employee": None,
            "team_manager": "Team leader",
            "general_admin": "General admin",
            "hr": "HR",
        }[payload.kind]
        employee = Employee(
            company_id=current_admin.company_id,
            name=payload.name.strip(),
            email=email,
            employee_code=f"EMP-{uuid4().hex[:8].upper()}",
            job_title=payload.job_title or default_job_title,
            timezone=payload.timezone,
            status="invited",
            start_date=payload.start_date,
            annual_leave_days=payload.annual_leave_days,
        )
        db.add(employee)
        db.flush()
    elif track_as_employee and employee is not None:
        employee.name = payload.name.strip()
        if payload.job_title:
            employee.job_title = payload.job_title
        employee.timezone = payload.timezone
        employee.start_date = payload.start_date
        employee.annual_leave_days = payload.annual_leave_days
        if requires_invitation:
            employee.status = "invited"
            employee.archived_at = None
            employee.status_before_archive = None
            employee.archive_reason = None
            employee.last_working_day = None
            employee.archived_by_admin_user_id = None
        db.add(employee)

    if payload.kind in {"team_manager", "general_admin", "hr"}:
        password_hash = (
            employee.portal_password_hash
            if existing_employee_is_active and employee and employee.portal_password_hash
            else hash_password(generate_temporary_password())
        )
        admin_role = "team_owner" if payload.kind == "team_manager" else payload.kind
        admin = new_account(db, employee, dict(
            company_id=current_admin.company_id,
            employee_id=employee.id if employee else None,
            name=payload.name.strip(),
            email=email,
            password_hash=password_hash,
            role=admin_role,
            status="invited" if requires_invitation else "active",
            permission_mode="role",
            data_scope="assigned_teams" if payload.kind == "team_manager" else "company",
        ))
        if employee is not None and not requires_invitation:
            employee.portal_password_hash = password_hash
            db.add(employee)
        db.add(admin)
        db.flush()

    for team in teams:
        if employee is not None:
            membership = db.scalar(
                select(TeamMember).where(
                    TeamMember.team_id == team.id,
                    TeamMember.employee_id == employee.id,
                )
            )
            if membership is None:
                db.add(TeamMember(team_id=team.id, employee_id=employee.id, status="active"))
            else:
                membership.status = "active"
                db.add(membership)
        if admin is not None:
            db.add(TeamOwner(team_id=team.id, admin_user_id=admin.id))

    if employee is not None:
        profile = get_or_create_work_profile(db, employee)
        if payload.start_date is None:
            raise ApiError(
                "START_DATE_REQUIRED",
                "Employment start date is required for every tracked role.",
                400,
            )
        if payload.work_profile is None:
            raise ApiError(
                "WORK_PROFILE_REQUIRED",
                "Complete the schedule, hours, and breaks before creating this person.",
                400,
            )
        work_profile_changes = payload.work_profile.model_dump(exclude_unset=True, mode="json")
        # General admins may onboard staff and configure attendance/overtime
        # eligibility; assigning compensation needs payroll.manage.
        # A zero salary is the neutral placeholder used until HR completes it.
        protected_compensation_requested = (
            "salary_amount" in work_profile_changes
            and float(work_profile_changes["salary_amount"] or 0) != 0
        ) or (
            "overtime_rate_multiplier" in work_profile_changes
            and float(work_profile_changes["overtime_rate_multiplier"] or 1) != 1
        )
        if protected_compensation_requested:
            require_capability(current_admin, "payroll.manage")
        for time_field in ("shift_start", "shift_end"):
            if time_field in work_profile_changes:
                work_profile_changes[time_field] = getattr(payload.work_profile, time_field)
        for key, value in work_profile_changes.items():
            setattr(profile, key, value)
        refresh_profile_completed_at(profile)

    if requires_invitation and employee is not None:
        employee_invitation, raw_invitation_token = issue_employee_invitation(db, employee)

    record_audit_log(
        db,
        current_admin,
        "invited",
        "person",
        entity_id=admin.id if admin else employee.id,
        entity_name=email,
        details={"kind": payload.kind, "team_ids": [str(team.id) for team in teams]},
        request=request,
    )
    db.commit()

    if employee_invitation is not None and raw_invitation_token is not None:
        email_queued = enqueue_employee_invitation_email(
            db,
            background_tasks,
            company_id=current_admin.company_id,
            to=email,
            name=payload.name,
            token=raw_invitation_token,
            expires_in_hours=settings.employee_invitation_expire_hours,
        )
    else:
        email_queued = False

    return success_response(
        data={
            "kind": payload.kind,
            "employee_id": str(employee.id) if employee else None,
            "admin_user_id": str(admin.id) if admin else None,
            "team_ids": [str(team.id) for team in teams],
            "track_as_employee": bool(employee is not None),
            "invitation": (
                serialize_employee_invitation(employee_invitation) if employee_invitation else None
            ),
            "email_queued": email_queued,
        }
    )


@router.get("/invitations/{token}")
def verify_employee_invitation(token: str, db: Annotated[Session, Depends(get_db)]):
    invitation = find_employee_invitation(db, token)
    if invitation is None:
        return success_response(data={"valid": False, "status": "invalid"})
    status = invitation_status(invitation)
    if status != "pending":
        return success_response(data={"valid": False, "status": status})
    employee = db.get(Employee, invitation.employee_id)
    if employee is None or employee.status != "invited":
        return success_response(data={"valid": False, "status": "invalid"})
    admin = db.scalar(
        select(AdminUser).where(
            AdminUser.employee_id == employee.id,
            AdminUser.status == "invited",
        )
    )
    invitation_kind = (
        "team_manager"
        if admin and admin.role == "team_owner"
        else admin.role
        if admin
        else "employee"
    )
    return success_response(
        data={
            "valid": True,
            "status": status,
            "name": employee.name,
            "email": employee.email,
            "kind": invitation_kind,
            "expires_at": invitation.expires_at.isoformat(),
        }
    )


@router.post("/invitations/{token}")
def accept_employee_invitation(
    token: str,
    payload: EmployeeInvitationAccept,
    db: Annotated[Session, Depends(get_db)],
):
    invitation = find_employee_invitation(db, token, for_update=True)
    if invitation is None or invitation_status(invitation) != "pending":
        raise ApiError(
            "EMPLOYEE_INVITATION_INVALID",
            "This invitation link is invalid, expired, or already used.",
            400,
        )
    employee = db.get(Employee, invitation.employee_id)
    if employee is None or employee.status != "invited":
        raise ApiError(
            "EMPLOYEE_INVITATION_INVALID",
            "This invitation is not available.",
            400,
        )
    now = datetime.now(UTC)
    password_hash = hash_password(payload.password)
    employee.portal_password_hash = password_hash
    employee.status = "active"
    admin = db.scalar(
        select(AdminUser).where(
            AdminUser.employee_id == employee.id,
            AdminUser.status == "invited",
        )
    )
    if admin is not None:
        admin.password_hash = password_hash
        admin.status = "active"
        admin.archived_at = None
        admin.status_before_archive = None
    invitation.accepted_at = now
    db.add_all([employee, invitation, *([admin] if admin else [])])
    db.commit()
    return success_response(
        data={
            "status": "accepted",
            "employee_id": str(employee.id),
            "admin_user_id": str(admin.id) if admin else None,
        }
    )


@router.post("/invitations/{invitation_id}/resend")
def resend_employee_invitation(
    invitation_id: UUID,
    request: Request,
    background_tasks: BackgroundTasks,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_capability(current_admin, "people.manage")
    invitation = db.scalar(
        select(EmployeeInvitation).where(
            EmployeeInvitation.id == invitation_id,
            EmployeeInvitation.company_id == current_admin.company_id,
        )
    )
    employee = db.get(Employee, invitation.employee_id) if invitation else None
    if invitation is None or employee is None or employee.status != "invited":
        raise ApiError("EMPLOYEE_INVITATION_NOT_FOUND", "Invitation was not found.", 404)
    # Check the persistent cooldown before revoking the link the employee still has.
    ensure_email_allowed(db, to=employee.email, category="employee_invitation")
    new_invitation, raw_token = issue_employee_invitation(db, employee, revoke_existing=False)
    db.commit()
    email_queued = enqueue_employee_invitation_email(
        db,
        background_tasks,
        company_id=employee.company_id,
        to=employee.email,
        name=employee.name,
        token=raw_token,
        expires_in_hours=settings.employee_invitation_expire_hours,
    )
    if email_queued:
        revoke_other_pending_invitations(db, employee.id, keep_invitation_id=new_invitation.id)
        response_invitation = new_invitation
        action = "resent"
    else:
        # Preserve the link the employee already has when a new email cannot be queued.
        new_invitation.revoked_at = datetime.now(UTC)
        db.add(new_invitation)
        response_invitation = invitation
        action = "resend_failed"
    record_audit_log(
        db,
        current_admin,
        action,
        "employee_invitation",
        entity_id=new_invitation.id,
        entity_name=employee.email,
        details={"replaces_invitation_id": str(invitation.id)},
        request=request,
    )
    db.commit()
    return success_response(
        data={
            "invitation": serialize_employee_invitation(response_invitation),
            "email_queued": email_queued,
        }
    )


@router.post("/invitations/{invitation_id}/revoke")
def revoke_employee_invitation(
    invitation_id: UUID,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_capability(current_admin, "people.manage")
    invitation = db.scalar(
        select(EmployeeInvitation).where(
            EmployeeInvitation.id == invitation_id,
            EmployeeInvitation.company_id == current_admin.company_id,
        )
    )
    if invitation is None:
        raise ApiError("EMPLOYEE_INVITATION_NOT_FOUND", "Invitation was not found.", 404)
    if invitation_status(invitation) == "pending":
        invitation.revoked_at = datetime.now(UTC)
        db.add(invitation)
        record_audit_log(
            db,
            current_admin,
            "revoked",
            "employee_invitation",
            entity_id=invitation.id,
            request=request,
        )
        db.commit()
    return success_response(data=serialize_employee_invitation(invitation))


def resolve_person(
    db: Session,
    current_admin: AdminUser,
    person_type: Literal["admin", "employee"],
    person_id: UUID,
) -> tuple[AdminUser | None, Employee | None]:
    if person_type == "admin":
        admin = db.scalar(
            select(AdminUser).where(
                AdminUser.id == person_id,
                AdminUser.company_id == current_admin.company_id,
            )
        )
        if admin is None:
            raise ApiError("PERSON_NOT_FOUND", "Person was not found.", 404)
        employee = db.get(Employee, admin.employee_id) if admin.employee_id else None
        return admin, employee

    employee = db.scalar(
        select(Employee).where(
            Employee.id == person_id,
            Employee.company_id == current_admin.company_id,
            staff_clause(),
        )
    )
    if employee is None:
        raise ApiError("PERSON_NOT_FOUND", "Person was not found.", 404)
    admin = db.scalar(
        select(AdminUser).where(
            AdminUser.company_id == current_admin.company_id,
            AdminUser.employee_id == employee.id,
        )
    )
    return admin, employee


def revoke_admin_runtime(db: Session, admin: AdminUser) -> None:
    now = datetime.now(UTC)
    db.execute(
        update(AdminRefreshToken)
        .where(
            AdminRefreshToken.admin_user_id == admin.id,
            AdminRefreshToken.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    db.execute(
        update(AdminPasswordResetToken)
        .where(
            AdminPasswordResetToken.admin_user_id == admin.id,
            AdminPasswordResetToken.used_at.is_(None),
        )
        .values(used_at=now)
    )


def validate_active_teams(
    db: Session,
    current_admin: AdminUser,
    team_ids: list[UUID],
) -> list[Team]:
    unique_team_ids = list(dict.fromkeys(team_ids))
    if not unique_team_ids:
        return []
    teams = list(
        db.scalars(
            select(Team).where(
                Team.id.in_(unique_team_ids),
                Team.company_id == current_admin.company_id,
                Team.status == "active",
            )
        ).all()
    )
    if len(teams) != len(unique_team_ids):
        raise ApiError("INVALID_TEAM", "One or more selected teams are not available.", 400)
    return teams


@router.patch("/{person_type}/{person_id}/role")
def update_person_role(
    person_type: Literal["admin", "employee"],
    person_id: UUID,
    payload: PersonRoleUpdate,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_capability(current_admin, "access.manage")
    admin, employee = resolve_person(db, current_admin, person_type, person_id)
    if admin is not None:
        admin = lock_admin_for_token_change(db, admin)

    # Spec 023: this account only opens the houses the person manages. It has no password to pass on,
    # and somebody who is an employee already loses nothing by being made one.
    house_only = admin is not None and admin.status == HOUSE_ONLY

    if admin is not None:
        if admin.id == current_admin.id:
            raise ApiError("CANNOT_CHANGE_OWN_ROLE", "You cannot change your own role.", 409)
        require_can_manage_admin(current_admin, admin)

    if payload.role != "employee":
        require_can_assign_role(current_admin, payload.role)

    if admin is not None and admin.is_super_admin:
        raise ApiError(
            "PROTECTED_OWNER",
            "Protected owner account: this is the company's primary Super Admin. Its role and access level cannot be changed.",
            409,
        )

    if payload.role == "team_owner" and not payload.team_ids:
        raise ApiError("TEAM_REQUIRED", "A Team Lead needs at least one assigned team.", 400)

    teams = validate_active_teams(
        db,
        current_admin,
        payload.team_ids if payload.role == "team_owner" else [],
    )

    if employee is None and admin is not None:
        employee = ensure_tracked_employee(db, admin)
    if employee is None:
        raise ApiError("EMPLOYEE_REQUIRED", "This person needs an employee profile first.", 409)

    if payload.password:
        password_hash = hash_password(payload.password)
    elif admin is not None and not house_only:
        password_hash = admin.password_hash
    elif employee.portal_password_hash:
        password_hash = employee.portal_password_hash
    else:
        password_hash = hash_password(generate_temporary_password())

    if payload.role == "employee":
        if admin is not None and not house_only:
            admin.status = "deleted"
            admin.archived_at = datetime.now(UTC)
            admin.status_before_archive = None
            revoke_admin_runtime(db, admin)
            db.execute(delete(TeamOwner).where(TeamOwner.admin_user_id == admin.id))
            db.add(admin)
        employee.status = "active"
        employee.archived_at = None
        employee.status_before_archive = None
        employee.archive_reason = None
        employee.last_working_day = None
        employee.archived_by_admin_user_id = None
        # Spec 023: an account that keeps its own sign-in never hands its password on.
        if payload.password or admin is None or not admin.keeps_own_sign_in:
            employee.portal_password_hash = password_hash
        db.add(employee)
        next_admin = admin
    else:
        if admin is not None and house_only:
            # A dashboard account of theirs from before, linked to nobody, comes back instead of a
            # second one with the same email.
            earlier = db.scalar(
                select(AdminUser).where(
                    AdminUser.company_id == current_admin.company_id,
                    AdminUser.email == employee.email.lower(),
                    AdminUser.id != admin.id,
                )
            )
            if earlier is not None:
                require_can_manage_admin(current_admin, earlier)
                if earlier.employee_id is None:
                    take_over(db, employee, earlier)
                earlier.keeps_own_sign_in = False
                admin = earlier
        if admin is None:
            admin = db.scalar(
                select(AdminUser).where(
                    AdminUser.company_id == current_admin.company_id,
                    AdminUser.email == employee.email.lower(),
                )
            )
        if admin is None:
            admin = AdminUser(
                company_id=current_admin.company_id,
                employee_id=employee.id,
                name=employee.name,
                email=employee.email.lower(),
                password_hash=password_hash,
                role=payload.role,
                status="active",
                permission_mode="role",
                data_scope="assigned_teams" if payload.role == "team_owner" else "company",
            )
            db.add(admin)
            db.flush()
        else:
            if admin.employee_id and admin.employee_id != employee.id:
                raise ApiError(
                    "ADMIN_EMAIL_LINKED",
                    "This email is already linked to another admin account.",
                    409,
                )
            admin.employee_id = employee.id
            if not admin.keeps_own_sign_in:
                admin.name = employee.name
                admin.email = employee.email.lower()
                admin.password_hash = password_hash
            elif payload.password:
                admin.password_hash = password_hash
            admin.role = payload.role
            admin.status = "active"
            admin.archived_at = None
            admin.status_before_archive = None
            admin.permission_mode = "role"
            admin.data_scope = "assigned_teams" if payload.role == "team_owner" else "company"
            db.add(admin)

        employee.status = "active"
        if not admin.keeps_own_sign_in:
            employee.portal_password_hash = password_hash
        if not employee.job_title or employee.job_title == "Management":
            employee.job_title = default_admin_job_title(admin)
        db.add(employee)

        db.execute(delete(TeamOwner).where(TeamOwner.admin_user_id == admin.id))
        if payload.role == "team_owner":
            for team in teams:
                db.add(TeamOwner(team_id=team.id, admin_user_id=admin.id))
            ensure_employee_team_memberships(db, employee, [team.id for team in teams])
        next_admin = admin

    record_audit_log(
        db,
        current_admin,
        "role_changed",
        "person",
        entity_id=next_admin.id if next_admin else employee.id,
        entity_name=employee.email,
        details={
            "person_type": person_type,
            "role": payload.role,
            "team_ids": [str(team.id) for team in teams],
        },
        request=request,
    )
    db.commit()
    return success_response(
        data={
            **person_state(
                next_admin, employee, "admin" if payload.role != "employee" else "employee"
            ),
            "role": payload.role,
        }
    )


@router.get("/archived-employees")
def list_archived_employees(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    search: str | None = None,
):
    """Archived (fired/resigned) employees for HR lookup and restore."""

    require_capability(current_admin, "people.view")
    statement = select(Employee).where(
        Employee.company_id == current_admin.company_id,
        Employee.status == "archived",
    )
    statement = apply_employee_scope(statement, db, current_admin, Employee.id)
    if search:
        pattern = f"%{search.strip()}%"
        statement = statement.where(
            or_(
                Employee.name.ilike(pattern),
                Employee.email.ilike(pattern),
                Employee.employee_code.ilike(pattern),
            )
        )
    employees = db.scalars(
        statement.order_by(Employee.archived_at.desc().nullslast(), Employee.name)
    ).all()
    admin_ids = {
        employee.archived_by_admin_user_id
        for employee in employees
        if employee.archived_by_admin_user_id is not None
    }
    admin_names = (
        {
            admin_id: name
            for admin_id, name in db.execute(
                select(AdminUser.id, AdminUser.name).where(AdminUser.id.in_(admin_ids))
            ).all()
        }
        if admin_ids
        else {}
    )
    linked_admins = {
        employee_id: (admin_id, role)
        for admin_id, employee_id, role in db.execute(
            select(AdminUser.id, AdminUser.employee_id, AdminUser.role).where(
                AdminUser.company_id == current_admin.company_id,
                AdminUser.employee_id.in_([employee.id for employee in employees]),
                AdminUser.status == "archived",
                # Spec 023: whoever only managed houses never had a dashboard account to show.
                ~only_for_houses(),
            )
        ).all()
    } if employees else {}
    data = []
    for employee in employees:
        linked = linked_admins.get(employee.id)
        data.append(
            {
                **serialize_employee(employee),
                "archived_by": (
                    {
                        "id": str(employee.archived_by_admin_user_id),
                        "name": admin_names.get(employee.archived_by_admin_user_id),
                    }
                    if employee.archived_by_admin_user_id
                    else None
                ),
                "admin_user_id": str(linked[0]) if linked else None,
                "admin_role": linked[1] if linked else None,
            }
        )
    return success_response(data=data, meta={"can_restore": can_archive_employees(current_admin)})


@router.post("/{person_type}/{person_id}/archive")
def archive_person(
    person_type: Literal["admin", "employee"],
    person_id: UUID,
    payload: PersonArchiveRequest,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_can_archive_employees(current_admin)
    admin, employee = resolve_person(db, current_admin, person_type, person_id)
    if admin is not None:
        admin = lock_admin_for_token_change(db, admin)
    if employee is not None:
        # Re-archiving an archived employee corrects the reason / last working
        # day; revocation is idempotent.
        try:
            employee_today = datetime.now(ZoneInfo(employee.timezone or "UTC")).date()
        except ZoneInfoNotFoundError:
            employee_today = datetime.now(UTC).date()
        if payload.last_working_day > employee_today:
            raise ApiError(
                "INVALID_LAST_WORKING_DAY",
                "The last working day cannot be in the future. Archive the employee on or after their last day.",
                400,
            )
        if employee.start_date is not None and payload.last_working_day < employee.start_date:
            raise ApiError(
                "INVALID_LAST_WORKING_DAY",
                "The last working day cannot be before the employment start date.",
                400,
            )
    if admin is not None and admin.id == current_admin.id:
        raise ApiError("CANNOT_ARCHIVE_SELF", "You cannot archive your own account.", 409)
    if admin is not None:
        require_can_manage_admin(current_admin, admin)
    if admin is not None and admin.status == "active" and is_full_admin(admin):
        other_full_admin = any(
            is_full_admin(item)
            for item in db.scalars(
                select(AdminUser).where(
                    AdminUser.company_id == current_admin.company_id,
                    AdminUser.status == "active",
                    AdminUser.id != admin.id,
                )
            ).all()
        )
        if not other_full_admin:
            raise ApiError(
                "LAST_FULL_ADMIN_REQUIRED",
                "The company must keep at least one active admin with full access.",
                409,
            )
    archive_linked_person(
        db,
        admin,
        employee,
        reason=payload.reason,
        last_working_day=payload.last_working_day,
        archived_by=current_admin,
    )
    record_audit_log(
        db,
        current_admin,
        "archived",
        "person",
        entity_id=admin.id if admin else employee.id,
        entity_name=admin.email if admin else employee.email,
        details={
            "person_type": person_type,
            "reason": payload.reason,
            "last_working_day": payload.last_working_day.isoformat(),
        },
        request=request,
    )
    db.commit()
    return success_response(data=person_state(admin, employee, person_type))


@router.post("/{person_type}/{person_id}/restore")
def restore_person(
    person_type: Literal["admin", "employee"],
    person_id: UUID,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_can_archive_employees(current_admin)
    admin, employee = resolve_person(db, current_admin, person_type, person_id)
    if admin is not None:
        require_can_manage_admin(current_admin, admin)
    previous_reason = employee.archive_reason if employee is not None else None
    previous_last_day = employee.last_working_day if employee is not None else None
    restore_linked_person(db, admin, employee)
    record_audit_log(
        db,
        current_admin,
        "restored",
        "person",
        entity_id=admin.id if admin else employee.id,
        entity_name=admin.email if admin else employee.email,
        details={
            "person_type": person_type,
            "previous_archive_reason": previous_reason,
            "previous_last_working_day": (
                previous_last_day.isoformat() if previous_last_day else None
            ),
        },
        request=request,
    )
    db.commit()
    return success_response(data=person_state(admin, employee, person_type))


@router.delete("/{person_type}/{person_id}")
def delete_person(
    person_type: Literal["admin", "employee"],
    person_id: UUID,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_capability(current_admin, "people.archive")
    admin, employee = resolve_person(db, current_admin, person_type, person_id)
    if admin is not None:
        admin = lock_admin_for_token_change(db, admin)
    if admin is not None and admin.id == current_admin.id:
        raise ApiError("CANNOT_DELETE_SELF", "You cannot delete your own account.", 409)
    if admin is not None:
        require_can_manage_admin(current_admin, admin)
    if admin is not None and admin.status != "archived":
        raise ApiError("PERSON_MUST_BE_ARCHIVED", "Archive this person before deleting them.", 409)
    if employee is not None and employee.status != "archived":
        raise ApiError("PERSON_MUST_BE_ARCHIVED", "Archive this person before deleting them.", 409)

    entity_id = admin.id if admin else employee.id
    entity_name = admin.email if admin else employee.email
    delete_linked_person_identity(db, admin, employee)
    record_audit_log(
        db,
        current_admin,
        "deleted",
        "person",
        entity_id=entity_id,
        entity_name=entity_name,
        details={"person_type": person_type},
        request=request,
    )
    db.commit()
    return success_response(data={"deleted": True, "person_type": person_type})
