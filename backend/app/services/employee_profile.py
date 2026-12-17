"""Spec 022: the employee Profile (contracts.md section 4) and the HR queue (section 6).

One payload, three viewers:
- ``self``: the employee himself (portal and tracker);
- ``hr``: HR, general admin and the Super Admin (``has_hr_authority``);
- ``leader``: a team leader for a member of a team he owns. A leader never
  receives ``job_description``, ``documents`` or ``corrections``.

Never read or returned here: salary, deductions, bank details, overtime rates,
HR notes. The work profile is read column by column for that reason (the
encrypted salary and bank columns are never loaded).
"""

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import case, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import (
    AdminUser,
    Device,
    Employee,
    EmployeeWorkProfile,
    LeaveBalance,
    Team,
    TeamMember,
    TeamOwner,
)
from app.models.job_description import EmployeeProfileCorrection, JobDescriptionRequest
from app.services.assigned_device import assigned_device
from app.services.audit import record_audit_log
from app.services.leave_management import approved_days, entitled_credit_days
from app.services.permissions import HR_AUTHORITY_ROLES, has_hr_authority
from app.services.task_workflow import create_notification
from app.services.team_scope import ensure_employee_access
from app.services.work_profiles import DEFAULT_WORKING_DAYS

Viewer = Literal["self", "hr", "leader"]

CORRECTION_FIELD_LABELS = {
    "name": "name",
    "job_title": "job title",
    "employee_code": "employee code",
    "email": "email",
    "teams": "teams",
    "team_leader": "team leader",
    "join_date": "join date",
    "status": "status",
    "time_zone": "time zone",
    "schedule": "work schedule",
    "leave": "leave allowance",
    "specialisation": "specialisation",
    "seniority": "seniority",
    "stack": "stack",
    "device": "device",
    "other": "other details",
}

QUEUE_OPEN_LIMIT = 200
QUEUE_DONE_LIMIT = 50


# ---- helpers -------------------------------------------------------------------------


def _iso(value: datetime | date | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime) and value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.isoformat()


def _today_for(employee: Employee) -> date:
    try:
        zone = ZoneInfo(employee.timezone or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo("UTC")
    return datetime.now(zone).date()


def service_length(start: date | None, today: date) -> dict | None:
    """Whole years and months of service from the join date (None before it)."""
    if start is None or start > today:
        return None
    months = (today.year - start.year) * 12 + (today.month - start.month)
    if today.day < start.day:
        months -= 1
    months = max(0, months)
    return {"years": months // 12, "months": months % 12}


def _clock(value) -> str | None:
    return value.strftime("%H:%M") if value is not None else None


def _teams(db: Session, employee: Employee) -> list[dict]:
    rows = db.execute(
        select(Team.id, Team.name)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(
            TeamMember.employee_id == employee.id,
            TeamMember.status == "active",
            Team.company_id == employee.company_id,
            Team.status == "active",
        )
        .order_by(
            case((Team.id == employee.primary_team_id, 0), else_=1),
            Team.name,
        )
    ).all()
    return [{"id": str(team_id), "name": name} for team_id, name in rows]


def _team_leaders(db: Session, employee: Employee) -> list[dict]:
    names = db.scalars(
        select(AdminUser.name)
        .join(TeamOwner, TeamOwner.admin_user_id == AdminUser.id)
        .join(Team, Team.id == TeamOwner.team_id)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(
            TeamMember.employee_id == employee.id,
            TeamMember.status == "active",
            Team.company_id == employee.company_id,
            Team.status == "active",
            AdminUser.company_id == employee.company_id,
            AdminUser.status == "active",
            AdminUser.archived_at.is_(None),
            # A leader who is himself this employee is not his own leader.
            (AdminUser.employee_id.is_(None)) | (AdminUser.employee_id != employee.id),
        )
        .distinct()
        .order_by(AdminUser.name)
    ).all()
    return [{"name": name} for name in names]


def _schedule(db: Session, employee: Employee) -> dict:
    # Only schedule columns: salary, bank, deduction and overtime columns are never loaded.
    row = db.execute(
        select(
            EmployeeWorkProfile.schedule_type,
            EmployeeWorkProfile.shift_start,
            EmployeeWorkProfile.shift_end,
            EmployeeWorkProfile.flexible_window_start,
            EmployeeWorkProfile.flexible_window_end,
            EmployeeWorkProfile.working_days,
            EmployeeWorkProfile.required_daily_minutes,
        ).where(EmployeeWorkProfile.employee_id == employee.id)
    ).one_or_none()
    if row is None:
        return {
            "type": "fixed",
            "shift_start": None,
            "shift_end": None,
            "working_days": list(DEFAULT_WORKING_DAYS),
            "weekly_minutes": employee.weekly_capacity_minutes,
        }
    kind, start, end, flex_start, flex_end, days, daily = row
    days = sorted(days) if days else list(DEFAULT_WORKING_DAYS)
    flexible = kind == "flexible"
    return {
        "type": kind or "fixed",
        "shift_start": _clock(flex_start if flexible else start),
        "shift_end": _clock(flex_end if flexible else end),
        "working_days": days,
        "weekly_minutes": daily * len(days) if daily else employee.weekly_capacity_minutes,
    }


def _leave(db: Session, employee: Employee, today: date) -> dict | None:
    """Annual allowance and balance for the current year, read only (no row is created)."""
    if employee.start_date is None:
        return None
    year = today.year
    row = db.scalar(
        select(LeaveBalance).where(
            LeaveBalance.employee_id == employee.id, LeaveBalance.year == year
        )
    )
    credit = (
        row.credit_days
        if row is not None and row.manually_adjusted
        else entitled_credit_days(employee, year, as_of=today)
    )
    used = Decimal(approved_days(db, employee.id, year))
    return {
        "year": year,
        "allowance_days": float(credit),
        "balance_days": float(max(Decimal("0.00"), credit - used)),
    }


def _job_description_parts(
    db: Session, employee: Employee, *, download_base: str
) -> tuple[dict | None, list]:
    """Read-only (never marks a sent version viewed): the Profile and the
    tracker badge poll this."""
    from app.services import job_descriptions

    return (
        job_descriptions.employee_view(db, employee, download_base=download_base),
        job_descriptions.documents_for(db, employee, download_base=download_base),
    )


def serialize_correction(row: EmployeeProfileCorrection) -> dict:
    return {
        "id": str(row.id),
        "field": row.field,
        "requested_value": row.requested_value,
        "status": row.status,
        "created_at": _iso(row.created_at),
    }


def _corrections(db: Session, employee: Employee) -> list[dict]:
    rows = db.scalars(
        select(EmployeeProfileCorrection)
        .where(
            EmployeeProfileCorrection.company_id == employee.company_id,
            EmployeeProfileCorrection.employee_id == employee.id,
        )
        .order_by(EmployeeProfileCorrection.created_at.desc())
        .limit(50)
    ).all()
    return [serialize_correction(row) for row in rows]


def device_employee(db: Session, device: Device) -> Employee:
    """The device's employee; he must still be active."""
    employee = db.scalar(
        select(Employee).where(
            Employee.id == device.employee_id,
            Employee.company_id == device.company_id,
            Employee.status == "active",
            Employee.archived_at.is_(None),
        )
    )
    if employee is None:
        raise ApiError("UNAUTHORIZED", "Employee account is not active.", 401)
    return employee


# ---- the profile -----------------------------------------------------------------------


def profile_for(
    db: Session, employee: Employee, *, viewer: Viewer, source: str = "portal"
) -> dict:
    """``source`` (portal | tracker) picks the PDF download paths for the
    employee's own view; HR always gets the HR paths."""
    today = _today_for(employee)
    device = assigned_device(db, employee)
    payload: dict = {
        "viewer": viewer,
        "identity": {
            "employee_id": str(employee.id),
            "name": employee.name,
            "photo_url": employee.avatar_url,
            "job_title": employee.job_title,
            "employee_code": employee.employee_code,
            "email": employee.email,
        },
        "work": {
            "teams": _teams(db, employee),
            "team_leaders": _team_leaders(db, employee),
            "join_date": _iso(employee.start_date),
            "service": service_length(employee.start_date, today),
            "status": employee.status,
            "time_zone": employee.timezone,
            "schedule": _schedule(db, employee),
            "leave": _leave(db, employee, today),
        },
        "professional": {
            "specialisation": employee.professional_specialization,
            "seniority": employee.professional_seniority,
            "stack": employee.professional_stack,
        },
        "about_me": {
            "text": employee.about_me,
            "updated_at": _iso(employee.about_me_updated_at),
        },
        "device": (
            {"name": device.device_name, "agent_version": device.agent_version}
            if device is not None
            else None
        ),
        "editable": {"about_me": viewer == "self", "photo": viewer == "self"},
    }
    if viewer in ("self", "hr"):
        from app.services.job_descriptions import AGENT_BASE, HR_BASE, PORTAL_BASE

        if viewer == "hr":
            base = HR_BASE
        else:
            base = AGENT_BASE if source == "tracker" else PORTAL_BASE
        job_description, documents = _job_description_parts(db, employee, download_base=base)
        payload["job_description"] = job_description
        payload["documents"] = documents
        payload["corrections"] = _corrections(db, employee)
    return payload


def update_own_profile(
    db: Session,
    employee: Employee,
    changes: dict,
    *,
    source: str = "portal",
) -> dict:
    """``changes`` holds only the keys the employee sent: ``about_me`` (already
    trimmed and checked) and, from the portal, ``photo_url`` (already validated)."""
    if "about_me" in changes:
        text = changes["about_me"]
        if text != employee.about_me:
            employee.about_me = text
            employee.about_me_updated_at = datetime.now(UTC)
    if "photo_url" in changes:
        employee.avatar_url = changes["photo_url"]
    db.add(employee)
    db.commit()
    db.refresh(employee)
    return profile_for(db, employee, viewer="self", source=source)


# ---- corrections ------------------------------------------------------------------------


def _hr_recipients(db: Session, employee: Employee) -> list[AdminUser]:
    return list(
        db.scalars(
            select(AdminUser).where(
                AdminUser.company_id == employee.company_id,
                AdminUser.status == "active",
                AdminUser.archived_at.is_(None),
                AdminUser.role.in_(HR_AUTHORITY_ROLES) | AdminUser.is_super_admin.is_(True),
                (AdminUser.employee_id.is_(None)) | (AdminUser.employee_id != employee.id),
            )
        ).all()
    )


def request_correction(
    db: Session,
    employee: Employee,
    *,
    field: str,
    requested_value: str,
    comment: str | None,
) -> dict:
    row = EmployeeProfileCorrection(
        company_id=employee.company_id,
        employee_id=employee.id,
        field=field,
        requested_value=requested_value,
        comment=comment,
        status="open",
        created_at=datetime.now(UTC),
    )
    db.add(row)
    db.flush()
    label = CORRECTION_FIELD_LABELS.get(field, field)
    for admin in _hr_recipients(db, employee):
        # The value itself stays on the queue; the notification names the field only.
        create_notification(
            db,
            company_id=employee.company_id,
            notification_type="profile_correction_requested",
            title="Profile correction requested",
            message=f"{employee.name} asked HR to correct their {label}.",
            dedupe_key=f"profile-correction:{row.id}:{admin.id}",
            admin_user_id=admin.id,
        )
    db.commit()
    db.refresh(row)
    return serialize_correction(row)


def handle_correction(
    db: Session,
    admin: AdminUser,
    correction_id: UUID,
    *,
    hr_note: str | None,
) -> dict:
    require_hr(admin)
    row = db.scalar(
        select(EmployeeProfileCorrection).where(
            EmployeeProfileCorrection.id == correction_id,
            EmployeeProfileCorrection.company_id == admin.company_id,
        )
    )
    if row is None:
        raise ApiError("PROFILE_CORRECTION_NOT_FOUND", "This correction request was not found.", 404)
    if row.status != "done":
        row.status = "done"
        row.hr_note = hr_note
        row.handled_at = datetime.now(UTC)
        row.handled_by_admin_user_id = admin.id
        db.add(row)
        employee_name = db.scalar(select(Employee.name).where(Employee.id == row.employee_id))
        # Ids and the field only: never the requested value or the note.
        record_audit_log(
            db,
            admin,
            "profile_correction_handled",
            "employee_profile_correction",
            entity_id=row.id,
            entity_name=employee_name,
            details={"employee_id": str(row.employee_id), "field": row.field},
        )
        db.commit()
        db.refresh(row)
    return {
        **serialize_correction(row),
        "hr_note": row.hr_note,
        "handled_at": _iso(row.handled_at),
    }


# ---- admin view and HR queue ------------------------------------------------------------


def require_hr(admin: AdminUser) -> None:
    if not has_hr_authority(admin):
        raise ApiError("HR_REQUIRED", "Only HR or a general admin can do this.", 403)


def _leads_employee(db: Session, admin: AdminUser, employee_id: UUID) -> bool:
    return (
        db.scalar(
            select(TeamMember.id)
            .join(Team, Team.id == TeamMember.team_id)
            .join(TeamOwner, TeamOwner.team_id == Team.id)
            .where(
                TeamMember.employee_id == employee_id,
                TeamMember.status == "active",
                Team.company_id == admin.company_id,
                Team.status == "active",
                TeamOwner.admin_user_id == admin.id,
            )
            .limit(1)
        )
        is not None
    )


def admin_profile(db: Session, admin: AdminUser, employee_id: UUID) -> dict:
    """HR / general admin: full profile. A team leader: his own team members only,
    without job description, documents and corrections. Anyone else: refused.
    Viewing is not audited (contracts.md section 4)."""
    employee = ensure_employee_access(db, admin, employee_id)
    if has_hr_authority(admin):
        return profile_for(db, employee, viewer="hr")
    if admin.employee_id == employee.id or not _leads_employee(db, admin, employee.id):
        raise ApiError("FORBIDDEN_EMPLOYEE", "You do not have access to this employee.", 403)
    return profile_for(db, employee, viewer="leader")


def _short(text: str | None, limit: int = 140) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def people_queue(db: Session, admin: AdminUser) -> list[dict]:
    """Profile corrections and job description requests: open first, oldest first;
    then the most recently handled ones. Bounded."""
    require_hr(admin)
    company_id = admin.company_id
    items: list[dict] = []

    def corrections(status: str, limit: int):
        order = (
            EmployeeProfileCorrection.created_at.asc()
            if status == "open"
            else EmployeeProfileCorrection.handled_at.desc()
        )
        return db.execute(
            select(EmployeeProfileCorrection, Employee.name)
            .join(Employee, Employee.id == EmployeeProfileCorrection.employee_id)
            .where(
                EmployeeProfileCorrection.company_id == company_id,
                EmployeeProfileCorrection.status == status,
            )
            .order_by(order)
            .limit(limit)
        ).all()

    def requests(status: str, limit: int):
        order = (
            JobDescriptionRequest.created_at.asc()
            if status == "open"
            else JobDescriptionRequest.handled_at.desc()
        )
        return db.execute(
            select(JobDescriptionRequest, Employee.name)
            .join(Employee, Employee.id == JobDescriptionRequest.employee_id)
            .where(
                JobDescriptionRequest.company_id == company_id,
                JobDescriptionRequest.status == status,
            )
            .order_by(order)
            .limit(limit)
        ).all()

    def correction_item(row: EmployeeProfileCorrection, name: str) -> dict:
        return {
            "kind": "profile_correction",
            "id": str(row.id),
            "status": row.status,
            "employee": {"id": str(row.employee_id), "name": name},
            "created_at": _iso(row.created_at),
            "handled_at": _iso(row.handled_at),
            "summary": f"Correct {CORRECTION_FIELD_LABELS.get(row.field, row.field)}",
            "field": row.field,
            "requested_value": row.requested_value,
            "comment": row.comment,
            "hr_note": row.hr_note,
            "link": f"/people/profile/{row.employee_id}",
        }

    def request_item(row: JobDescriptionRequest, name: str) -> dict:
        kind = "jd_changes" if row.kind == "changes" else "jd_edit"
        heading = "Changes requested" if kind == "jd_changes" else "Edit requested"
        return {
            "kind": kind,
            "id": str(row.id),
            "status": row.status,
            "employee": {"id": str(row.employee_id), "name": name},
            "created_at": _iso(row.created_at),
            "handled_at": _iso(row.handled_at),
            "summary": heading + (f" · {row.section}" if row.section else ""),
            "section": row.section,
            "comment": _short(row.comment),
            "link": f"/people/job-descriptions/{row.job_description_id}",
        }

    for status, limit in (("open", QUEUE_OPEN_LIMIT), ("done", QUEUE_DONE_LIMIT)):
        batch = [correction_item(row, name) for row, name in corrections(status, limit)]
        batch += [request_item(row, name) for row, name in requests(status, limit)]
        if status == "open":
            batch.sort(key=lambda item: item["created_at"] or "")
        else:
            batch.sort(key=lambda item: item["handled_at"] or "", reverse=True)
            batch = batch[:limit]
        items += batch
    return items
