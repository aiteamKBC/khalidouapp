from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.domain.assessments.candidates import STAFF_EXCLUDED_STATUSES
from app.core.exceptions import ApiError
from app.models import (
    AdminPasswordResetToken,
    AdminRefreshToken,
    AdminUser,
    Device,
    DeviceToken,
    Employee,
    EmployeeInvitation,
    EnrollmentCode,
    TeamMember,
    WorkSession,
)
from app.services.auction_manager_accounts import take_over
from app.services.work_profiles import get_or_create_work_profile
from app.services.admin_auth import lock_admin_for_token_change


def default_admin_job_title(admin: AdminUser) -> str:
    if admin.is_super_admin:
        return "Super admin"
    if admin.role == "hr":
        return "HR"
    if admin.role == "team_owner":
        return "Team leader"
    return "General admin"


def sync_linked_employee_password(admin: AdminUser) -> None:
    if admin.employee is not None and not admin.keeps_own_sign_in:
        admin.employee.portal_password_hash = admin.password_hash


def ensure_tracked_employee(db: Session, admin: AdminUser) -> Employee:
    employee = db.get(Employee, admin.employee_id) if admin.employee_id else None
    if employee is None:
        employee = db.scalar(
            select(Employee).where(
                Employee.company_id == admin.company_id,
                Employee.email == admin.email.lower(),
            )
        )
    if employee is not None and employee.status in STAFF_EXCLUDED_STATUSES:
        # Spec 014: never adopt a candidate row as an admin's tracked identity
        # (it would make him active staff); he becomes staff only when hired.
        raise ApiError(
            "EMPLOYEE_IS_CANDIDATE",
            "This email belongs to a candidate. Mark the candidate hired first.",
            409,
        )
    if employee is not None:
        linked_elsewhere = db.scalar(
            select(AdminUser.id).where(
                AdminUser.employee_id == employee.id,
                AdminUser.id != admin.id,
            )
        )
        if linked_elsewhere is not None and not take_over(db, employee, admin):
            raise ApiError(
                "EMPLOYEE_ALREADY_LINKED",
                "This employee identity is already linked to another admin account.",
                409,
            )
        if admin.keeps_own_sign_in:
            # Spec 023: the two are the same person, and each keeps its own sign-in.
            admin.employee_id = employee.id
            db.add(admin)
            return employee
    else:
        admin.keeps_own_sign_in = False  # a record of its own, made from this account
        employee = Employee(
            company_id=admin.company_id,
            name=admin.name,
            email=admin.email.lower(),
            employee_code=f"EMP-{uuid4().hex[:8].upper()}",
            job_title=default_admin_job_title(admin),
            timezone="Africa/Cairo",
            status="active",
            start_date=admin.created_at.date() if admin.created_at else date.today(),
        )
        db.add(employee)
        db.flush()

    employee.name = admin.name
    employee.email = admin.email.lower()
    if not employee.job_title or employee.job_title == "Management":
        employee.job_title = default_admin_job_title(admin)
    employee.portal_password_hash = admin.password_hash
    employee.status = "active"
    if employee.start_date is None:
        employee.start_date = admin.created_at.date() if admin.created_at else date.today()
    employee.archived_at = None
    employee.status_before_archive = None
    employee.archive_reason = None
    employee.last_working_day = None
    employee.archived_by_admin_user_id = None
    admin.employee_id = employee.id
    db.add_all([admin, employee])
    get_or_create_work_profile(db, employee)
    return employee


def ensure_employee_team_memberships(
    db: Session,
    employee: Employee,
    team_ids: list[UUID],
) -> None:
    for team_id in team_ids:
        membership = db.scalar(
            select(TeamMember).where(
                TeamMember.team_id == team_id,
                TeamMember.employee_id == employee.id,
            )
        )
        if membership is None:
            db.add(
                TeamMember(
                    team_id=team_id,
                    employee_id=employee.id,
                    status="active",
                )
            )
        else:
            membership.status = "active"
            db.add(membership)


def revoke_employee_runtime(db: Session, employee: Employee, now: datetime | None = None) -> None:
    now = now or datetime.now(UTC)
    device_ids = select(Device.id).where(Device.employee_id == employee.id)
    db.execute(
        update(Device)
        .where(Device.employee_id == employee.id)
        .values(status="revoked", revoked_at=now)
    )
    db.execute(
        update(DeviceToken)
        .where(DeviceToken.device_id.in_(device_ids), DeviceToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    db.execute(
        update(EmployeeInvitation)
        .where(
            EmployeeInvitation.employee_id == employee.id,
            EmployeeInvitation.accepted_at.is_(None),
            EmployeeInvitation.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    db.execute(
        update(EnrollmentCode)
        .where(
            EnrollmentCode.employee_id == employee.id,
            EnrollmentCode.status == "active",
        )
        .values(status="revoked")
    )
    db.execute(
        update(WorkSession)
        .where(
            WorkSession.employee_id == employee.id,
            WorkSession.ended_at.is_(None),
        )
        .values(status="ended", ended_at=now)
    )


def disable_employee_tracking(db: Session, employee: Employee) -> None:
    if employee.status != "archived":
        employee.status = "inactive"
    revoke_employee_runtime(db, employee)
    db.add(employee)


def enforce_admin_tracking_policy(db: Session, admin: AdminUser) -> Employee:
    """Every active admin identity also has an employee tracking identity."""

    return ensure_tracked_employee(db, admin)


def archive_admin_identity(db: Session, admin: AdminUser, now: datetime) -> None:
    admin = lock_admin_for_token_change(db, admin)
    if admin.status != "archived":
        admin.status_before_archive = admin.status
    admin.status = "archived"
    admin.archived_at = now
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
    db.add(admin)


def archive_employee_identity(
    db: Session,
    employee: Employee,
    now: datetime,
    *,
    reason: str | None = None,
    last_working_day: date | None = None,
    archived_by: AdminUser | None = None,
) -> None:
    if employee.status != "archived":
        employee.status_before_archive = employee.status
    employee.status = "archived"
    employee.archived_at = now
    employee.archive_reason = reason
    employee.last_working_day = last_working_day
    employee.archived_by_admin_user_id = archived_by.id if archived_by else None
    revoke_employee_runtime(db, employee, now)
    _cancel_pending_shift_reschedules(db, employee, now)
    db.add(employee)


def _cancel_pending_shift_reschedules(db: Session, employee: Employee, now: datetime) -> None:
    """A pending reschedule of someone who has left can never be worked."""
    from app.models import ShiftRescheduleRequest

    pending = db.scalars(
        select(ShiftRescheduleRequest).where(
            ShiftRescheduleRequest.employee_id == employee.id,
            ShiftRescheduleRequest.status == "pending",
        )
    ).all()
    for row in pending:
        row.status = "cancelled"
        row.updated_at = now
        db.add(row)


def archive_linked_person(
    db: Session,
    admin: AdminUser | None,
    employee: Employee | None,
    *,
    reason: str | None = None,
    last_working_day: date | None = None,
    archived_by: AdminUser | None = None,
) -> None:
    now = datetime.now(UTC)
    if admin is not None:
        archive_admin_identity(db, admin, now)
    if employee is not None:
        archive_employee_identity(
            db,
            employee,
            now,
            reason=reason,
            last_working_day=last_working_day,
            archived_by=archived_by,
        )


def restore_linked_person(
    db: Session,
    admin: AdminUser | None,
    employee: Employee | None,
) -> None:
    if admin is not None and admin.status == "archived":
        admin.status = admin.status_before_archive or "active"
        admin.status_before_archive = None
        admin.archived_at = None
        db.add(admin)
    if employee is not None and employee.status == "archived":
        employee.status = employee.status_before_archive or "active"
        employee.status_before_archive = None
        employee.archived_at = None
        # Restoring re-employs the person: payroll/attendance stop capping at
        # the old last working day. Revoked device tokens stay revoked, so the
        # employee signs in to the desktop app again.
        employee.archive_reason = None
        employee.last_working_day = None
        employee.archived_by_admin_user_id = None
        db.add(employee)


def delete_linked_person_identity(
    db: Session,
    admin: AdminUser | None,
    employee: Employee | None,
    now: datetime | None = None,
) -> None:
    """Remove a person from the directory while keeping historical records intact.

    Work sessions, screenshots, audit logs, and related history point at these
    rows, so this intentionally anonymizes and retires the identities instead of
    physically deleting rows that other tables still reference.
    """

    now = now or datetime.now(UTC)
    if admin is not None:
        admin = lock_admin_for_token_change(db, admin)
        admin.email = f"deleted-admin-{admin.id}@deleted.local"
        admin.name = "Deleted admin"
        admin.status = "deleted"
        admin.archived_at = now
        admin.status_before_archive = None
        admin.avatar_url = None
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
        db.add(admin)

    if employee is not None:
        employee.email = f"deleted-employee-{employee.id}@deleted.local"
        employee.name = "Deleted employee"
        employee.employee_code = f"DEL-{str(employee.id)[:8].upper()}"
        employee.job_title = None
        employee.status = "deleted"
        employee.archived_at = now
        employee.status_before_archive = None
        employee.avatar_url = None
        employee.portal_password_hash = None
        revoke_employee_runtime(db, employee, now)
        db.add(employee)


def person_state(admin: AdminUser | None, employee: Employee | None, person_type: str) -> dict:
    return {
        "person_type": person_type,
        "admin_user_id": str(admin.id) if admin else None,
        "employee_id": str(employee.id) if employee else None,
        "archived": bool(
            (admin is not None and admin.status == "archived")
            or (employee is not None and employee.status == "archived")
        ),
        "admin_status": admin.status if admin else None,
        "employee_status": employee.status if employee else None,
        "archive_reason": employee.archive_reason if employee else None,
        "last_working_day": (
            employee.last_working_day.isoformat()
            if employee is not None and employee.last_working_day
            else None
        ),
    }
