"""Spec 022: job descriptions, HR and employee use cases.

Contract: specs/022-tracker-profile-jd/contracts.md section 5 (queue rows
section 6). Rules kept here, not in the routes:

- Visibility: the employee himself, HR and general admin (``has_hr_authority``).
  Everyone else (team leaders, other admins, teammates, candidates, archived
  people) gets the same 404 as a job description that does not exist.
- One job description per employee (``employee_id`` NULL = Unassigned),
  numbered versions; at most one draft and one sent version at a time; in
  force = the latest approved version.
- Job description text never goes to a log, the audit log, an event detail or
  a notification: ids, numbers, states and counts only.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import logging
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.job_descriptions import states
from app.domain.job_descriptions.content import (
    ContentError,
    clean_language,
    clean_title,
    hash_material,
    name_key,
    normalise_content,
)
from app.models import (
    AdminUser,
    Device,
    Employee,
    JobDescription,
    JobDescriptionEvent,
    JobDescriptionRequest,
    JobDescriptionVersion,
    Team,
    TeamMember,
)
from app.services.audit import record_audit_log
from app.services.employee_archive import staff_clause
from app.services.permissions import HR_AUTHORITY_ROLES, has_hr_authority
from app.services.task_workflow import create_notification

logger = logging.getLogger(__name__)

NOT_FOUND = ("JD_NOT_FOUND", "Job description not found.", 404)
COMMENT_MIN = 10
COMMENT_MAX = 2000
WHAT_CHANGED_MAX = 2000
APP_VERSION_MAX = 80
PAGE_SIZE_MAX = 200
COMBINED_MAX = 300
NOTIFY_PREFIX = "job_description."
PORTAL_BASE = "/employee-portal/job-description"
AGENT_BASE = "/agent/me/job-description"
HR_BASE = "/job-descriptions"


# ---- small helpers -------------------------------------------------------------------


def now_utc() -> datetime:
    return datetime.now(UTC)


def aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def iso(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return aware(value).isoformat()
    return value.isoformat()


def not_found() -> ApiError:
    return ApiError(*NOT_FOUND)


def require_hr(admin: AdminUser) -> None:
    """HR and general admin only; everyone else sees nothing (404)."""
    if not has_hr_authority(admin):
        raise not_found()


def employee_may_see(employee: Employee | None) -> bool:
    """Active staff only: candidates, archived and inactive people lose access."""
    return bool(
        employee is not None
        and employee.status == "active"
        and employee.archived_at is None
    )


def content_hash(
    content: dict, job_title: str, department: str, language: str, effective_date: date | None
) -> str:
    material = hash_material(content, job_title, department, language, effective_date)
    encoded = json.dumps(material, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _content_error(error: ContentError) -> ApiError:
    return ApiError(
        "JD_CONTENT_INVALID",
        "The job description is not valid.",
        422,
        {"field": error.field, "problem": error.problem},
    )


def _clean_comment(comment: str | None) -> str:
    text = (comment or "").strip()
    if not COMMENT_MIN <= len(text) <= COMMENT_MAX:
        raise ApiError(
            "JD_COMMENT_LENGTH",
            f"Write between {COMMENT_MIN} and {COMMENT_MAX} characters.",
            422,
            {"min": COMMENT_MIN, "max": COMMENT_MAX},
        )
    return text


def _event(
    db: Session,
    jd: JobDescription,
    event: str,
    *,
    version: JobDescriptionVersion | None = None,
    admin: AdminUser | None = None,
    employee_id: UUID | None = None,
    detail: dict | None = None,
    at: datetime | None = None,
) -> None:
    """A timeline row. ``detail`` holds ids, numbers and states only."""
    db.add(
        JobDescriptionEvent(
            company_id=jd.company_id,
            job_description_id=jd.id,
            version_id=version.id if version is not None else None,
            event=event,
            actor_admin_user_id=admin.id if admin is not None else None,
            actor_employee_id=employee_id,
            detail=detail,
            created_at=at or now_utc(),
        )
    )


def _audit(
    db: Session, admin: AdminUser, action: str, *, entity_id: UUID | None = None, details: dict | None = None
) -> None:
    record_audit_log(db, admin, action, "job_description", entity_id=entity_id, details=details)


def _log_employee_action(action: str, jd: JobDescription, version: JobDescriptionVersion | None) -> None:
    logger.info(
        "job_description_%s jd=%s version=%s number=%s",
        action,
        jd.id,
        version.id if version is not None else None,
        version.number if version is not None else None,
    )


# ---- loading -------------------------------------------------------------------------


def _jd(db: Session, company_id: UUID, jd_id: UUID) -> JobDescription:
    jd = db.scalar(
        select(JobDescription).where(JobDescription.id == jd_id, JobDescription.company_id == company_id)
    )
    if jd is None:
        raise not_found()
    return jd


def _version(
    db: Session, company_id: UUID, version_id: UUID, *, lock: bool = False
) -> tuple[JobDescription, JobDescriptionVersion]:
    """One version and its job description. ``lock`` takes row locks (job
    description first, then the version, the same order everywhere) and
    reloads both, so state checks made after it see the committed state."""
    row = db.execute(
        select(JobDescription, JobDescriptionVersion)
        .join(JobDescriptionVersion, JobDescriptionVersion.job_description_id == JobDescription.id)
        .where(JobDescriptionVersion.id == version_id, JobDescription.company_id == company_id)
    ).one_or_none()
    if row is None:
        raise not_found()
    if not lock:
        return row[0], row[1]
    return _lock_pair(db, row[0].id, row[1].id)


def _lock_pair(db: Session, jd_id: UUID, version_id: UUID) -> tuple[JobDescription, JobDescriptionVersion]:
    """M4: serialize writers of one job description (two HR tabs, a double
    click on Approve): lock the job description, then the version."""
    jd = db.scalar(
        select(JobDescription)
        .where(JobDescription.id == jd_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    version = db.scalar(
        select(JobDescriptionVersion)
        .where(JobDescriptionVersion.id == version_id, JobDescriptionVersion.job_description_id == jd_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if jd is None or version is None:
        raise not_found()
    return jd, version


def _versions(db: Session, jd_id: UUID) -> list[JobDescriptionVersion]:
    return list(
        db.scalars(
            select(JobDescriptionVersion)
            .where(JobDescriptionVersion.job_description_id == jd_id)
            .order_by(JobDescriptionVersion.number)
        )
    )


def _facts(versions) -> list[states.VersionFacts]:
    return [states.VersionFacts(number=version.number, state=version.state) for version in versions]


def _in_force(versions: list[JobDescriptionVersion]) -> JobDescriptionVersion | None:
    approved = [version for version in versions if version.state == states.APPROVED]
    return max(approved, key=lambda version: version.number) if approved else None


def _one(versions: list[JobDescriptionVersion], state: str) -> JobDescriptionVersion | None:
    found = [version for version in versions if version.state == state]
    return max(found, key=lambda version: version.number) if found else None


def _open_requests(db: Session, jd_id: UUID) -> list[JobDescriptionRequest]:
    return list(
        db.scalars(
            select(JobDescriptionRequest)
            .where(JobDescriptionRequest.job_description_id == jd_id, JobDescriptionRequest.status == "open")
            .order_by(JobDescriptionRequest.created_at)
        )
    )


def _employee(db: Session, company_id: UUID, employee_id: UUID | None) -> Employee | None:
    if employee_id is None:
        return None
    return db.scalar(select(Employee).where(Employee.id == employee_id, Employee.company_id == company_id))


def _hr_admins(db: Session, company_id: UUID) -> list[AdminUser]:
    return list(
        db.scalars(
            select(AdminUser).where(
                AdminUser.company_id == company_id,
                AdminUser.status == "active",
                AdminUser.archived_at.is_(None),
                or_(AdminUser.role.in_(tuple(HR_AUTHORITY_ROLES)), AdminUser.is_super_admin.is_(True)),
            )
        )
    )


# ---- serialisers ---------------------------------------------------------------------


def serialize_version(version: JobDescriptionVersion, *, hr: bool = False) -> dict:
    data = {
        "id": str(version.id),
        "job_description_id": str(version.job_description_id),
        "number": version.number,
        "state": version.state,
        "job_title": version.job_title,
        "department": version.department,
        "language": version.language,
        "effective_date": iso(version.effective_date),
        "content": version.content,
        "content_hash": version.content_hash,
        "what_changed": version.what_changed,
        "sent_at": iso(version.sent_at),
        "viewed_at": iso(version.viewed_at),
        "responded_at": iso(version.responded_at),
        "approved_at": iso(version.approved_at),
        "approved_via": version.approved_via,
    }
    if hr:
        data.update(
            {
                "update_job_title": version.update_job_title,
                "based_on_version_id": str(version.based_on_version_id) if version.based_on_version_id else None,
                "created_at": iso(version.created_at),
                "updated_at": iso(version.updated_at),
                "reminder_sent_at": iso(version.reminder_sent_at),
                "approved_content_hash": version.approved_content_hash,
                "approved_app_version": version.approved_app_version,
                "approved_device_id": str(version.approved_device_id) if version.approved_device_id else None,
                "has_pdf": bool(version.pdf_storage_key),
            }
        )
    return data


def serialize_request(row: JobDescriptionRequest) -> dict:
    return {
        "id": str(row.id),
        "job_description_id": str(row.job_description_id),
        "version_id": str(row.version_id),
        "kind": row.kind,
        "comment": row.comment,
        "section": row.section,
        "status": row.status,
        "created_at": iso(row.created_at),
        "handled_at": iso(row.handled_at),
    }


def _serialize_event(row: JobDescriptionEvent, numbers: dict, requests: dict, names: dict) -> dict:
    detail = dict(row.detail or {})
    request = requests.get(detail.get("request_id")) if detail.get("request_id") else None
    return {
        "id": str(row.id),
        "event": row.event,
        "version_id": str(row.version_id) if row.version_id else None,
        "version_number": numbers.get(row.version_id),
        "actor": names.get(row.actor_admin_user_id) or names.get(row.actor_employee_id),
        "actor_kind": "admin" if row.actor_admin_user_id else "employee" if row.actor_employee_id else "system",
        "detail": detail,
        "comment": request.comment if request is not None else None,
        "section": request.section if request is not None else None,
        "created_at": iso(row.created_at),
    }


# ---- versions: create / edit ---------------------------------------------------------


@dataclass
class VersionInput:
    job_title: str | None = None
    department: str | None = None
    language: str | None = None
    effective_date: date | None = None
    effective_date_set: bool = False
    content: dict | None = None
    update_job_title: bool | None = None
    what_changed: str | None = None
    what_changed_set: bool = False


def _apply_input(version: JobDescriptionVersion, data: VersionInput) -> None:
    try:
        if data.job_title is not None:
            version.job_title = clean_title(data.job_title)
        if data.department is not None:
            version.department = clean_title(data.department, "department")
        if data.language is not None:
            version.language = clean_language(data.language)
        if data.content is not None:
            version.content = normalise_content(data.content)
    except ContentError as error:
        raise _content_error(error) from None
    if data.effective_date_set:
        version.effective_date = data.effective_date
    if data.update_job_title is not None:
        version.update_job_title = bool(data.update_job_title)
    if data.what_changed_set:
        text = (data.what_changed or "").strip() or None
        if text and len(text) > WHAT_CHANGED_MAX:
            raise ApiError("JD_WHAT_CHANGED_LENGTH", f"Keep it under {WHAT_CHANGED_MAX} characters.", 422)
        version.what_changed = text
    version.content_hash = content_hash(
        version.content, version.job_title, version.department, version.language, version.effective_date
    )


def new_version(
    db: Session,
    jd: JobDescription,
    *,
    admin: AdminUser | None,
    data: VersionInput,
    based_on: JobDescriptionVersion | None = None,
    at: datetime | None = None,
    event_detail: dict | None = None,
) -> JobDescriptionVersion:
    """A new draft (copied from ``based_on`` then ``data`` applied). Caller commits."""
    existing = _versions(db, jd.id)
    if any(version.state == states.DRAFT for version in existing):
        raise ApiError("JD_DRAFT_EXISTS", "This job description already has a draft.", 409)
    moment = at or now_utc()
    source = based_on
    version = JobDescriptionVersion(
        company_id=jd.company_id,
        job_description_id=jd.id,
        number=max((version.number for version in existing), default=0) + 1,
        state=states.DRAFT,
        job_title=source.job_title if source else "",
        department=source.department if source else "",
        language=source.language if source else "en",
        effective_date=source.effective_date if source else None,
        content=json.loads(json.dumps(source.content)) if source else {},
        content_hash="",
        update_job_title=source.update_job_title if source else True,
        what_changed=None,
        based_on_version_id=source.id if source else None,
        created_at=moment,
        created_by_admin_user_id=admin.id if admin else None,
        updated_at=moment,
    )
    if source is None and data.content is None:
        raise ApiError("JD_CONTENT_INVALID", "The job description is not valid.", 422, {"field": "content", "problem": "required"})
    if source is None and data.job_title is None:
        raise ApiError("JD_CONTENT_INVALID", "The job description is not valid.", 422, {"field": "job_title", "problem": "required"})
    _apply_input(version, data)
    db.add(version)
    db.flush()
    detail = {"number": version.number}
    if source is not None:
        detail["based_on_number"] = source.number
    detail.update(event_detail or {})
    _event(db, jd, "created", version=version, admin=admin, detail=detail, at=moment)
    return version


def create_job_description(db: Session, admin: AdminUser, employee_id: UUID, data: VersionInput) -> dict:
    """HR writes a job description for an employee who has none (a Draft)."""
    require_hr(admin)
    employee = _employee(db, admin.company_id, employee_id)
    if employee is None or employee.status in ("deleted", "candidate") or employee.archived_at is not None:
        raise ApiError("JD_EMPLOYEE_INVALID", "Choose a current employee.", 422)
    if db.scalar(
        select(JobDescription.id).where(
            JobDescription.company_id == admin.company_id, JobDescription.employee_id == employee.id
        )
    ):
        raise ApiError("JD_DUPLICATE_EMPLOYEE", "This employee already has a job description.", 409)
    moment = now_utc()
    jd = JobDescription(
        company_id=admin.company_id,
        employee_id=employee.id,
        created_by_admin_user_id=admin.id,
        created_at=moment,
        updated_at=moment,
    )
    db.add(jd)
    db.flush()
    version = new_version(db, jd, admin=admin, data=data, at=moment)
    _audit(db, admin, "job_description_created", entity_id=jd.id, details={"version": version.number})
    db.commit()
    return detail(db, admin, jd.id, audit=False)


def copy_to_draft(db: Session, admin: AdminUser, jd_id: UUID) -> dict:
    """Edit a sent / approved / changes-requested version: a new draft copied from the latest."""
    require_hr(admin)
    jd = _jd(db, admin.company_id, jd_id)
    versions = _versions(db, jd.id)
    if _one(versions, states.DRAFT) is not None:
        raise ApiError("JD_DRAFT_EXISTS", "This job description already has a draft.", 409)
    source = max(versions, key=lambda version: version.number) if versions else None
    if source is None:
        raise not_found()
    version = new_version(db, jd, admin=admin, data=VersionInput(), based_on=source)
    jd.updated_at = now_utc()
    _audit(db, admin, "job_description_draft_created", entity_id=jd.id, details={"version": version.number})
    db.commit()
    return serialize_version(version, hr=True)


def update_draft(db: Session, admin: AdminUser, version_id: UUID, data: VersionInput) -> dict:
    require_hr(admin)
    jd, version = _version(db, admin.company_id, version_id, lock=True)
    if version.state != states.DRAFT:
        raise ApiError("JD_NOT_DRAFT", "Only a draft can be edited. Edit makes a new draft.", 409)
    _apply_input(version, data)
    version.updated_at = now_utc()
    jd.updated_at = version.updated_at
    _event(db, jd, "edited", version=version, admin=admin, detail={"number": version.number})
    db.commit()
    return serialize_version(version, hr=True)


# ---- send / withdraw / remind --------------------------------------------------------


def _send_blocker(
    db: Session,
    jd: JobDescription,
    version: JobDescriptionVersion,
    versions: list,
    employee: Employee | None,
    open_request: bool | None = None,
) -> str | None:
    if version.state != states.DRAFT:
        return "JD_NOT_DRAFT"
    if jd.employee_id is None:
        return "JD_UNASSIGNED"
    if not employee_may_see(employee):
        return "JD_EMPLOYEE_INACTIVE"
    if _one(versions, states.SENT) is not None:
        return "JD_ALREADY_SENT"
    earlier = [other.state for other in versions if other.number < version.number]
    if open_request is None:
        open_request = bool(_open_requests(db, jd.id))
    needs = states.needs_what_changed(earlier_states=earlier, open_request=open_request)
    if needs and not (version.what_changed or "").strip():
        return "JD_WHAT_CHANGED_REQUIRED"
    return None


SEND_MESSAGES = {
    "JD_NOT_DRAFT": ("Only a draft can be sent.", 409),
    "JD_UNASSIGNED": ("Attach this job description to an employee first.", 409),
    "JD_EMPLOYEE_INACTIVE": ("This employee cannot sign in, so it cannot be sent.", 409),
    "JD_ALREADY_SENT": ("A version is already waiting for the employee. Withdraw it first.", 409),
    "JD_WHAT_CHANGED_REQUIRED": ("Write a short note about what changed before sending.", 422),
}


def _send(
    db: Session,
    admin: AdminUser,
    jd: JobDescription,
    version: JobDescriptionVersion,
    employee: Employee,
    *,
    versions: list | None = None,
    open_requests: list | None = None,
) -> None:
    versions = _versions(db, jd.id) if versions is None else versions
    resent = any(
        other.number < version.number and other.state in states.SEEN_STATES for other in versions
    ) or bool(
        db.scalar(
            select(JobDescriptionEvent.id).where(
                JobDescriptionEvent.version_id == version.id,
                JobDescriptionEvent.event.in_(("sent", "resent")),
            )
        )
    )
    moment = now_utc()
    version.state = states.next_state(version.state, "send")
    version.sent_at = moment
    version.sent_by_admin_user_id = admin.id
    version.viewed_at = None
    version.reminder_sent_at = None
    version.responded_at = None
    version.updated_at = moment
    jd.updated_at = moment
    for request in _open_requests(db, jd.id) if open_requests is None else open_requests:
        request.status = "done"
        request.handled_at = moment
        request.handled_by_admin_user_id = admin.id
    _event(db, jd, "resent" if resent else "sent", version=version, admin=admin, detail={"number": version.number}, at=moment)
    create_notification(
        db,
        company_id=jd.company_id,
        employee_id=employee.id,
        notification_type=f"{NOTIFY_PREFIX}sent",
        title="Your job description is ready to read",
        message="Open your Profile in Khaliduo to read it and approve it or ask for changes. Your work is not affected.",
        dedupe_key=f"jd:sent:{version.id}:{moment.isoformat()}",
    )


def send_version(db: Session, admin: AdminUser, version_id: UUID, what_changed: str | None = None) -> dict:
    require_hr(admin)
    jd, version = _version(db, admin.company_id, version_id, lock=True)
    if what_changed is not None and version.state == states.DRAFT:
        _apply_input(version, VersionInput(what_changed=what_changed, what_changed_set=True))
    employee = _employee(db, jd.company_id, jd.employee_id)
    blocker = _send_blocker(db, jd, version, _versions(db, jd.id), employee)
    if blocker:
        message, status = SEND_MESSAGES[blocker]
        raise ApiError(blocker, message, status)
    _send(db, admin, jd, version, employee)
    _audit(db, admin, "job_description_sent", entity_id=jd.id, details={"version": version.number})
    db.commit()
    return serialize_version(version, hr=True)


def withdraw_version(db: Session, admin: AdminUser, version_id: UUID) -> dict:
    require_hr(admin)
    jd, version = _version(db, admin.company_id, version_id, lock=True)
    if version.state != states.SENT:
        raise ApiError("JD_NOT_SENT", "Only a version waiting for the employee can be withdrawn.", 409)
    if _one(_versions(db, jd.id), states.DRAFT) is not None:
        raise ApiError("JD_DRAFT_EXISTS", "This job description already has a draft.", 409)
    version.state = states.next_state(version.state, "withdraw")
    version.sent_at = None
    version.viewed_at = None
    version.updated_at = now_utc()
    jd.updated_at = version.updated_at
    _event(db, jd, "withdrawn", version=version, admin=admin, detail={"number": version.number})
    _audit(db, admin, "job_description_withdrawn", entity_id=jd.id, details={"version": version.number})
    db.commit()
    return serialize_version(version, hr=True)


def bulk_send(
    db: Session, admin: AdminUser, *, ids: list[UUID] | None, all_drafts: bool, dry_run: bool
) -> dict:
    """``Send all drafts`` or the ticked ones. ``dry_run`` returns the count only."""
    require_hr(admin)
    if not all_drafts and not ids:
        raise ApiError("JD_NOTHING_CHOSEN", "Choose job descriptions or all drafts.", 422)
    query = (
        select(JobDescription, JobDescriptionVersion)
        .join(JobDescriptionVersion, JobDescriptionVersion.job_description_id == JobDescription.id)
        .where(JobDescription.company_id == admin.company_id, JobDescriptionVersion.state == states.DRAFT)
    )
    if not all_drafts:
        query = query.where(JobDescription.id.in_(list(ids or [])[:COMBINED_MAX]))
    if not dry_run:
        # M4: the same locks as one send (job descriptions, then versions).
        query = query.order_by(JobDescription.id).with_for_update().execution_options(populate_existing=True)
    rows = db.execute(query).all()
    # Three batch reads instead of three per job description.
    jd_ids = [jd.id for jd, _ in rows]
    employees = {
        row.id: row
        for row in db.scalars(
            select(Employee).where(
                Employee.company_id == admin.company_id,
                Employee.id.in_({jd.employee_id for jd, _ in rows if jd.employee_id}),
            )
        )
    } if rows else {}
    versions_of: dict[UUID, list] = {jd_id: [] for jd_id in jd_ids}
    open_of: dict[UUID, list] = {jd_id: [] for jd_id in jd_ids}
    if jd_ids:
        for other in db.scalars(
            select(JobDescriptionVersion)
            .where(JobDescriptionVersion.job_description_id.in_(jd_ids))
            .order_by(JobDescriptionVersion.number)
        ):
            versions_of[other.job_description_id].append(other)
        for request in db.scalars(
            select(JobDescriptionRequest)
            .where(JobDescriptionRequest.job_description_id.in_(jd_ids), JobDescriptionRequest.status == "open")
            .order_by(JobDescriptionRequest.created_at)
        ):
            open_of[request.job_description_id].append(request)
    ready, skipped, skipped_ids = [], {}, {}
    for jd, version in rows:
        employee = employees.get(jd.employee_id) if jd.employee_id else None
        blocker = _send_blocker(
            db, jd, version, versions_of[jd.id], employee, open_request=bool(open_of[jd.id])
        )
        if blocker:
            skipped[blocker] = skipped.get(blocker, 0) + 1
            skipped_ids.setdefault(blocker, []).append(str(jd.id))
        else:
            ready.append((jd, version, employee))
    if dry_run:
        return {"dry_run": True, "count": len(ready), "skipped": skipped}
    for jd, version, employee in ready:
        _send(db, admin, jd, version, employee, versions=versions_of[jd.id], open_requests=open_of[jd.id])
    _audit(db, admin, "job_descriptions_sent", details={"count": len(ready), "skipped": sum(skipped.values())})
    db.commit()
    # The web clears only the ticks of what was actually sent.
    return {
        "dry_run": False,
        "count": len(ready),
        "skipped": skipped,
        "sent_ids": [str(jd.id) for jd, _, _ in ready],
        "skipped_ids": skipped_ids,
    }


def remind(db: Session, admin: AdminUser, jd_id: UUID) -> dict:
    require_hr(admin)
    jd = _jd(db, admin.company_id, jd_id)
    version = _one(_versions(db, jd.id), states.SENT)
    employee = _employee(db, jd.company_id, jd.employee_id)
    if version is None or not employee_may_see(employee):
        raise ApiError("JD_NOT_SENT", "Nothing is waiting for this employee.", 409)
    moment = now_utc()
    _remind(db, jd, version, employee, moment, admin=admin)
    _audit(db, admin, "job_description_reminded", entity_id=jd.id, details={"version": version.number})
    db.commit()
    return {"reminded": True}


def _remind(db, jd, version, employee, moment, *, admin=None) -> None:
    create_notification(
        db,
        company_id=jd.company_id,
        employee_id=employee.id,
        notification_type=f"{NOTIFY_PREFIX}reminder",
        title="Reminder: your job description is waiting",
        message="Open your Profile in Khaliduo to read it and approve it or ask for changes. Your work is not affected.",
        # A re-sent version gets its own automatic reminder: the key carries
        # the send time (one automatic reminder per sending).
        dedupe_key=f"jd:reminder:{version.id}:"
        + (f"auto:{iso(version.sent_at)}" if admin is None else moment.isoformat()),
    )
    version.reminder_sent_at = moment
    _event(db, jd, "reminder_sent", version=version, admin=admin, detail={"number": version.number}, at=moment)


def send_due_reminders(db: Session, now: datetime | None = None) -> int:
    """One automatic reminder per sent version, JOB_DESCRIPTION_REMINDER_DAYS after sending."""
    moment = now or now_utc()
    cutoff = moment - timedelta(days=settings.job_description_reminder_days)
    rows = db.execute(
        select(JobDescription, JobDescriptionVersion, Employee)
        .join(JobDescriptionVersion, JobDescriptionVersion.job_description_id == JobDescription.id)
        .join(Employee, Employee.id == JobDescription.employee_id)
        .where(
            JobDescriptionVersion.state == states.SENT,
            JobDescriptionVersion.reminder_sent_at.is_(None),
            JobDescriptionVersion.sent_at <= cutoff,
            Employee.status == "active",
            Employee.archived_at.is_(None),
        )
        .limit(500)
    ).all()
    for jd, version, employee in rows:
        _remind(db, jd, version, employee, moment)
    if rows:
        db.commit()
        logger.info("job_description_reminders sent=%s", len(rows))
    return len(rows)


# ---- attach / signed on paper / requests ---------------------------------------------


def attach(db: Session, admin: AdminUser, jd_id: UUID, employee_id: UUID) -> dict:
    require_hr(admin)
    jd = _jd(db, admin.company_id, jd_id)
    if jd.employee_id is not None:
        raise ApiError("JD_NOT_UNASSIGNED", "Only an Unassigned job description can be attached.", 409)
    employee = _employee(db, admin.company_id, employee_id)
    if employee is None or employee.status in ("deleted", "candidate") or employee.archived_at is not None:
        raise ApiError("JD_EMPLOYEE_INVALID", "Choose a current employee.", 422)
    if db.scalar(
        select(JobDescription.id).where(
            JobDescription.company_id == admin.company_id, JobDescription.employee_id == employee.id
        )
    ):
        raise ApiError("JD_DUPLICATE_EMPLOYEE", "This employee already has a job description.", 409)
    jd.employee_id = employee.id
    jd.source_name = None
    jd.updated_at = now_utc()
    _event(db, jd, "attached", admin=admin, detail={"employee_id": str(employee.id)})
    _audit(db, admin, "job_description_attached", entity_id=jd.id, details={"employee_id": str(employee.id)})
    db.commit()
    return detail(db, admin, jd.id, audit=False)


def set_signed_on_paper(db: Session, admin: AdminUser, jd_id: UUID, signed_on: date | None) -> dict:
    require_hr(admin)
    jd = _jd(db, admin.company_id, jd_id)
    if signed_on is not None and signed_on > date.today() + timedelta(days=1):
        raise ApiError("JD_DATE_IN_FUTURE", "The date cannot be in the future.", 422)
    jd.signed_on_paper_on = signed_on
    jd.signed_marked_at = now_utc() if signed_on else None
    jd.signed_marked_by_admin_user_id = admin.id if signed_on else None
    jd.updated_at = now_utc()
    _event(db, jd, "signed_on_paper", admin=admin, detail={"signed_on": iso(signed_on)})
    _audit(db, admin, "job_description_signed_on_paper", entity_id=jd.id, details={"signed_on": iso(signed_on)})
    db.commit()
    return {"signed_on_paper_on": iso(jd.signed_on_paper_on)}


def handle_request(db: Session, admin: AdminUser, request_id: UUID, status: str) -> dict:
    require_hr(admin)
    if status != "done":
        raise ApiError("JD_REQUEST_STATUS", "Only done is accepted.", 422)
    row = db.scalar(
        select(JobDescriptionRequest).where(
            JobDescriptionRequest.id == request_id, JobDescriptionRequest.company_id == admin.company_id
        )
    )
    if row is None:
        raise not_found()
    if row.status != "done":
        row.status = "done"
        row.handled_at = now_utc()
        row.handled_by_admin_user_id = admin.id
        _audit(db, admin, "job_description_request_done", entity_id=row.job_description_id, details={"request_id": str(row.id), "kind": row.kind})
        db.commit()
    return serialize_request(row)


def queue_rows(db: Session, company_id: UUID, *, include_done: bool = False, limit: int = 500) -> list[dict]:
    """Section 6 HR queue: change and edit requests, open first, oldest first."""
    query = (
        select(JobDescriptionRequest, Employee.name)
        .join(Employee, Employee.id == JobDescriptionRequest.employee_id)
        .where(JobDescriptionRequest.company_id == company_id)
    )
    if not include_done:
        query = query.where(JobDescriptionRequest.status == "open")
    rows = db.execute(
        query.order_by(
            (JobDescriptionRequest.status != "open"), JobDescriptionRequest.created_at
        ).limit(limit)
    ).all()
    return [
        {
            "kind": "jd_changes" if row.kind == "changes" else "jd_edit",
            "id": str(row.id),
            "status": row.status,
            "employee": {"id": str(row.employee_id), "name": name},
            "created_at": iso(row.created_at),
            "summary": row.comment[:160],
            "section": row.section,
            "link": f"/people/job-descriptions/{row.job_description_id}",
        }
        for row, name in rows
    ]


# ---- HR list and detail --------------------------------------------------------------


def _teams_by_employee(db: Session, company_id: UUID) -> dict[UUID, list[dict]]:
    rows = db.execute(
        select(TeamMember.employee_id, Team.id, Team.name)
        .join(Team, Team.id == TeamMember.team_id)
        .where(Team.company_id == company_id, TeamMember.status == "active", Team.status != "deleted")
        .order_by(Team.name)
    ).all()
    teams: dict[UUID, list[dict]] = {}
    for employee_id, team_id, name in rows:
        teams.setdefault(employee_id, []).append({"id": str(team_id), "name": name})
    return teams


VERSION_LIST_COLUMNS = (
    JobDescriptionVersion.id,
    JobDescriptionVersion.job_description_id,
    JobDescriptionVersion.number,
    JobDescriptionVersion.state,
    JobDescriptionVersion.job_title,
    JobDescriptionVersion.department,
    JobDescriptionVersion.sent_at,
    JobDescriptionVersion.responded_at,
    JobDescriptionVersion.approved_at,
    JobDescriptionVersion.reminder_sent_at,
)


def _status_rows(db: Session, company_id: UUID) -> list[dict]:
    """One row per job description plus one per current employee without one (no text loaded)."""
    jds = list(db.scalars(select(JobDescription).where(JobDescription.company_id == company_id)))
    versions: dict[UUID, list] = {}
    for row in db.execute(
        select(*VERSION_LIST_COLUMNS)
        .join(JobDescription, JobDescription.id == JobDescriptionVersion.job_description_id)
        .where(JobDescription.company_id == company_id)
    ).all():
        versions.setdefault(row.job_description_id, []).append(row)
    open_requests: dict[UUID, list[str]] = {}
    for jd_id, kind in db.execute(
        select(JobDescriptionRequest.job_description_id, JobDescriptionRequest.kind).where(
            JobDescriptionRequest.company_id == company_id, JobDescriptionRequest.status == "open"
        )
    ).all():
        open_requests.setdefault(jd_id, []).append(kind)
    employees = {
        employee.id: employee
        for employee in db.scalars(
            select(Employee).where(Employee.company_id == company_id, staff_clause(), Employee.status != "deleted")
        )
    }
    teams = _teams_by_employee(db, company_id)
    today = date.today()
    rows = []
    with_jd = set()
    for jd in jds:
        own = sorted(versions.get(jd.id, []), key=lambda version: version.number)
        employee = employees.get(jd.employee_id) if jd.employee_id else None
        if jd.employee_id is not None and employee is None:
            continue  # deleted person or candidate: never listed
        with_jd.add(jd.employee_id)
        newest = own[-1] if own else None
        approved = [version for version in own if version.state == states.APPROVED]
        force = approved[-1] if approved else None
        sent = next((version for version in reversed(own) if version.state == states.SENT), None)
        draft = next((version for version in reversed(own) if version.state == states.DRAFT), None)
        responded = max((version.responded_at for version in own if version.responded_at), default=None, key=aware)
        sent_on = aware(sent.sent_at).date().toordinal() if sent and sent.sent_at else None
        kinds = open_requests.get(jd.id, [])
        rows.append(
            {
                "id": str(jd.id),
                "employee": _employee_brief(employee, teams) if employee else None,
                "source_name": jd.source_name,
                "handbook_ref": jd.handbook_ref,
                "state": states.page_state(
                    assigned=jd.employee_id is not None,
                    versions=_facts(own),
                    open_edit_request="edit" in kinds,
                ),
                "job_title": newest.job_title if newest else None,
                "department": newest.department if newest else None,
                "version": newest.number if newest else None,
                "version_state": newest.state if newest else None,
                "latest_version_id": str(newest.id) if newest else None,
                "draft_version_id": str(draft.id) if draft else None,
                "sent_version_id": str(sent.id) if sent else None,
                "in_force_version": force.number if force else None,
                "in_force_version_id": str(force.id) if force else None,
                "approved_at": iso(force.approved_at) if force else None,
                "sent_at": iso(sent.sent_at) if sent else None,
                "reminder_sent_at": iso(sent.reminder_sent_at) if sent else None,
                "responded_at": iso(responded),
                "days_waiting": states.days_waiting(sent_on, today.toordinal()),
                "signed_on_paper_on": iso(jd.signed_on_paper_on),
                "open_requests": len(kinds),
            }
        )
    for employee in employees.values():
        if employee.id in with_jd or employee.status == "archived" or employee.archived_at is not None:
            continue
        rows.append(
            {
                "id": None,
                "employee": _employee_brief(employee, teams),
                "source_name": None,
                "handbook_ref": None,
                "state": "none",
                "job_title": employee.job_title,
                "department": None,
                "version": None,
                "version_state": None,
                "latest_version_id": None,
                "draft_version_id": None,
                "sent_version_id": None,
                "in_force_version": None,
                "in_force_version_id": None,
                "approved_at": None,
                "sent_at": None,
                "reminder_sent_at": None,
                "responded_at": None,
                "days_waiting": None,
                "signed_on_paper_on": None,
                "open_requests": 0,
            }
        )
    return rows


def _employee_brief(employee: Employee, teams: dict) -> dict:
    return {
        "id": str(employee.id),
        "name": employee.name,
        "job_title": employee.job_title,
        "status": employee.status,
        "archived": employee.status == "archived" or employee.archived_at is not None,
        "teams": teams.get(employee.id, []),
    }


def _row_name(row: dict) -> str:
    return (row["employee"] or {}).get("name") or row["source_name"] or ""


def list_job_descriptions(
    db: Session,
    admin: AdminUser,
    *,
    state: str | None = None,
    department: str | None = None,
    team_id: UUID | None = None,
    q: str | None = None,
    not_responded: bool = False,
    page: int = 1,
    page_size: int = 50,
) -> dict:
    require_hr(admin)
    if state and state not in states.PAGE_STATES:
        raise ApiError("JD_STATE_INVALID", "Unknown state.", 422)
    rows = _status_rows(db, admin.company_id)
    if department:
        wanted = name_key(department)
        rows = [row for row in rows if name_key(row["department"]) == wanted]
    if team_id:
        wanted_team = str(team_id)
        rows = [
            row for row in rows
            if row["employee"] and any(team["id"] == wanted_team for team in row["employee"]["teams"])
        ]
    if q and q.strip():
        needle = name_key(q)
        rows = [
            row for row in rows
            if needle in name_key(_row_name(row)) or needle in name_key(row["job_title"])
        ]
    counts = {key: 0 for key in states.PAGE_STATES}
    for row in rows:
        counts[row["state"]] += 1
    departments = sorted({row["department"] for row in rows if row["department"]}, key=name_key)
    if state:
        rows = [row for row in rows if row["state"] == state]
    if not_responded:
        rows = [row for row in rows if row["state"] == "waiting"]
        rows.sort(key=lambda row: -(row["days_waiting"] or 0))
    else:
        rows.sort(key=lambda row: name_key(_row_name(row)))
    page = max(1, page)
    page_size = max(1, min(PAGE_SIZE_MAX, page_size))
    total = len(rows)
    open_total = db.scalar(
        select(func.count(JobDescriptionRequest.id)).where(
            JobDescriptionRequest.company_id == admin.company_id, JobDescriptionRequest.status == "open"
        )
    )
    return {
        "rows": rows[(page - 1) * page_size : page * page_size],
        "total": total,
        "page": page,
        "page_size": page_size,
        "counts": counts,
        "departments": departments,
        "open_requests": int(open_total or 0),
    }


def detail(db: Session, admin: AdminUser, jd_id: UUID, *, audit: bool = True) -> dict:
    require_hr(admin)
    jd = _jd(db, admin.company_id, jd_id)
    versions = _versions(db, jd.id)
    employee = _employee(db, jd.company_id, jd.employee_id)
    requests = list(
        db.scalars(
            select(JobDescriptionRequest)
            .where(JobDescriptionRequest.job_description_id == jd.id)
            .order_by(JobDescriptionRequest.created_at)
        )
    )
    events = list(
        db.scalars(
            select(JobDescriptionEvent)
            .where(JobDescriptionEvent.job_description_id == jd.id)
            .order_by(JobDescriptionEvent.created_at, JobDescriptionEvent.id)
        )
    )
    admin_ids = {event.actor_admin_user_id for event in events if event.actor_admin_user_id}
    if jd.signed_marked_by_admin_user_id:
        admin_ids.add(jd.signed_marked_by_admin_user_id)
    names = {}
    if admin_ids:
        names.update(dict(db.execute(select(AdminUser.id, AdminUser.name).where(AdminUser.id.in_(admin_ids))).all()))
    if employee is not None:
        names[employee.id] = employee.name
    numbers = {version.id: version.number for version in versions}
    by_id = {str(row.id): row for row in requests}
    force = _in_force(versions)
    open_rows = [row for row in requests if row.status == "open"]
    teams = _teams_by_employee(db, jd.company_id) if employee is not None else {}
    result = {
        "id": str(jd.id),
        "employee": _employee_brief(employee, teams) if employee else None,
        "source_name": jd.source_name,
        "handbook_ref": jd.handbook_ref,
        "state": states.page_state(
            assigned=jd.employee_id is not None,
            versions=_facts(versions),
            open_edit_request=any(row.kind == "edit" for row in open_rows),
        ),
        "signed_on_paper_on": iso(jd.signed_on_paper_on),
        "signed_marked_at": iso(jd.signed_marked_at),
        "signed_marked_by": names.get(jd.signed_marked_by_admin_user_id) if jd.signed_marked_by_admin_user_id else None,
        "in_force_version_id": str(force.id) if force else None,
        "versions": [serialize_version(version, hr=True) for version in reversed(versions)],
        "events": [_serialize_event(event, numbers, by_id, names) for event in events],
        "requests": [serialize_request(row) for row in reversed(requests)],
        "open_requests": [serialize_request(row) for row in open_rows],
        "scan_upload": False,
    }
    if audit:
        _audit(db, admin, "job_description_viewed", entity_id=jd.id, details={"versions": len(versions)})
        db.commit()
    return result


def export_csv(db: Session, admin: AdminUser) -> str:
    """Status per employee; never any job description text."""
    require_hr(admin)
    rows = sorted(_status_rows(db, admin.company_id), key=lambda row: name_key(_row_name(row)))
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        ["employee", "employee_status", "state", "version", "in_force_version", "sent_at", "responded_at", "days_waiting", "signed_on_paper"]
    )
    for row in rows:
        employee = row["employee"] or {}
        writer.writerow(
            [
                _csv_safe(employee.get("name") or "Unassigned"),
                employee.get("status") or "",
                row["state"],
                row["version"] or "",
                row["in_force_version"] or "",
                row["sent_at"] or "",
                row["responded_at"] or "",
                "" if row["days_waiting"] is None else row["days_waiting"],
                row["signed_on_paper_on"] or "",
            ]
        )
    _audit(db, admin, "job_descriptions_exported", details={"rows": len(rows), "format": "csv"})
    db.commit()
    return buffer.getvalue()


def _csv_safe(value: str) -> str:
    """Spreadsheet formula injection: also a leading tab or carriage return."""
    return "'" + value if value[:1] in ("=", "+", "-", "@", "\t", "\r") else value


# ---- PDFs ----------------------------------------------------------------------------


def _storage_root() -> Path:
    return Path(settings.job_description_storage_path).resolve()


def _pdf_file(key: str) -> Path:
    root = _storage_root()
    path = (root / key).resolve()
    if root not in path.parents:
        raise not_found()
    return path


def _approver_name(db: Session, jd: JobDescription) -> str:
    employee = _employee(db, jd.company_id, jd.employee_id)
    return employee.name if employee else ""


def _render(db: Session, jd: JobDescription, version: JobDescriptionVersion) -> bytes:
    from app.services import job_description_pdf

    employee = _employee(db, jd.company_id, jd.employee_id)
    return job_description_pdf.render_version_pdf(version, employee)


def _store_pdf(jd: JobDescription, version: JobDescriptionVersion, content: bytes) -> str:
    key = f"{jd.company_id}/{version.id}.pdf"
    path = _pdf_file(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_bytes(content)
    temporary.replace(path)
    return key


def _version_pdf(db: Session, jd: JobDescription, version: JobDescriptionVersion) -> bytes:
    if version.approved_at is None or version.state not in (states.APPROVED, states.SUPERSEDED):
        raise ApiError("JD_NOT_APPROVED", "A PDF exists only for an approved version.", 409)
    if version.pdf_storage_key:
        path = _pdf_file(version.pdf_storage_key)
        if path.is_file():
            return path.read_bytes()
    content = _render(db, jd, version)
    version.pdf_storage_key = _store_pdf(jd, version, content)
    db.commit()
    return content


def pdf_file_name(name: str, number: int) -> str:
    from app.services.assessment_report_render import safe_file_name

    return f"{safe_file_name(name, 'Employee')} - Job description v{number}.pdf"


def hr_version_pdf(db: Session, admin: AdminUser, version_id: UUID) -> tuple[bytes, str]:
    require_hr(admin)
    jd, version = _version(db, admin.company_id, version_id)
    content = _version_pdf(db, jd, version)
    _audit(db, admin, "job_description_pdf_downloaded", entity_id=jd.id, details={"version": version.number})
    db.commit()
    return content, pdf_file_name(_approver_name(db, jd) or jd.source_name or "", version.number)


def combined_pdf(db: Session, admin: AdminUser, ids: list[UUID] | None) -> tuple[bytes, int]:
    """In-force versions of all approved (or the ticked) job descriptions, each on a new page."""
    require_hr(admin)
    from app.services import job_description_pdf

    query = (
        select(JobDescription, JobDescriptionVersion)
        .join(JobDescriptionVersion, JobDescriptionVersion.job_description_id == JobDescription.id)
        .where(JobDescription.company_id == admin.company_id, JobDescriptionVersion.state == states.APPROVED)
    )
    if ids:
        query = query.where(JobDescription.id.in_(list(ids)[:COMBINED_MAX]))
    rows = db.execute(query.limit(COMBINED_MAX + 1)).all()
    if len(rows) > COMBINED_MAX:
        raise ApiError("JD_TOO_MANY", f"Choose at most {COMBINED_MAX} job descriptions.", 422)
    if not rows:
        raise ApiError("JD_NOTHING_APPROVED", "No approved job description to print.", 409)
    employees = {
        employee.id: employee
        for employee in db.scalars(
            select(Employee).where(Employee.id.in_([jd.employee_id for jd, _ in rows if jd.employee_id]))
        )
    }
    items = sorted(
        ((version, employees.get(jd.employee_id)) for jd, version in rows),
        key=lambda pair: name_key(pair[1].name if pair[1] else ""),
    )
    content = job_description_pdf.render_combined_pdf(items)
    _audit(db, admin, "job_descriptions_pdf_exported", details={"count": len(items)})
    db.commit()
    return content, len(items)


# ---- employee side -------------------------------------------------------------------


def _own_jd(db: Session, employee: Employee) -> JobDescription | None:
    if not employee_may_see(employee):
        return None
    return db.scalar(
        select(JobDescription).where(
            JobDescription.company_id == employee.company_id, JobDescription.employee_id == employee.id
        )
    )


def _own_version(
    db: Session, employee: Employee, version_id: UUID, *, lock: bool = False
) -> tuple[JobDescription, JobDescriptionVersion]:
    jd = _own_jd(db, employee)
    if jd is None:
        raise not_found()
    if lock:
        jd, version = _lock_pair(db, jd.id, version_id)
        if version.state == states.DRAFT:
            raise not_found()
        return jd, version
    version = db.scalar(
        select(JobDescriptionVersion).where(
            JobDescriptionVersion.id == version_id, JobDescriptionVersion.job_description_id == jd.id
        )
    )
    if version is None or version.state == states.DRAFT:
        raise not_found()
    return jd, version


def documents_for(db: Session, employee: Employee, *, download_base: str = PORTAL_BASE) -> list[dict]:
    """Approved versions (in force and history) for the Documents list. Empty when he may not see them."""
    jd = _own_jd(db, employee)
    if jd is None:
        return []
    rows = db.execute(
        select(
            JobDescriptionVersion.id,
            JobDescriptionVersion.number,
            JobDescriptionVersion.job_title,
            JobDescriptionVersion.approved_at,
            JobDescriptionVersion.state,
        )
        .where(
            JobDescriptionVersion.job_description_id == jd.id,
            JobDescriptionVersion.approved_at.is_not(None),
            JobDescriptionVersion.state.in_((states.APPROVED, states.SUPERSEDED)),
        )
        .order_by(JobDescriptionVersion.number.desc())
    ).all()
    return [
        {
            "version_id": str(row.id),
            "number": row.number,
            "title": f"Job description, version {row.number}",
            "job_title": row.job_title,
            "in_force": row.state == states.APPROVED,
            "approved_at": iso(row.approved_at),
            "download_path": f"{download_base}/versions/{row.id}/pdf",
        }
        for row in rows
    ]


def employee_view(
    db: Session, employee: Employee, *, download_base: str = PORTAL_BASE, mark_viewed: bool = False
) -> dict | None:
    """What the employee sees. None when he has no job description (or may not see it).

    Read-only by default (the Profile and the tracker badge poll it). Only the
    dedicated job description routes pass ``mark_viewed=True``: the first such
    fetch of a sent version records ``viewed_at`` (event ``viewed``)."""
    jd = _own_jd(db, employee)
    if jd is None:
        return None
    versions = [version for version in _versions(db, jd.id) if version.state != states.DRAFT]
    if not versions:
        return None
    force = _in_force(versions)
    pending = _one(versions, states.SENT)
    previous = None
    if pending is not None:
        if mark_viewed and pending.viewed_at is None:
            pending.viewed_at = now_utc()
            _event(db, jd, "viewed", version=pending, employee_id=employee.id, detail={"number": pending.number})
            db.commit()
        earlier = [version for version in versions if version.number < pending.number and version.state in states.SEEN_STATES]
        previous = max(earlier, key=lambda version: version.number) if earlier else None
    open_rows = _open_requests(db, jd.id)
    latest_changes = _one(versions, states.CHANGES_REQUESTED)
    return {
        "job_description_id": str(jd.id),
        "in_force": serialize_version(force) if force else None,
        "pending": serialize_version(pending) if pending else None,
        "previous_seen": serialize_version(previous) if previous else None,
        "what_changed": pending.what_changed if pending else None,
        "open_request": serialize_request(open_rows[-1]) if open_rows else None,
        "waiting_for_hr": pending is None and (latest_changes is not None and (force is None or latest_changes.number > force.number)),
        "documents": documents_for(db, employee, download_base=download_base),
    }


def approve(
    db: Session,
    employee: Employee,
    version_id: UUID,
    *,
    via: str,
    device: Device | None = None,
    app_version: str | None = None,
    expected_hash: str | None = None,
    download_base: str = PORTAL_BASE,
) -> dict:
    """One action: records version, content hash, time, device and app version."""
    if via not in ("portal", "tracker"):
        raise ValueError("via must be portal or tracker")
    # M4: locked and checked after the lock, so a double click approves once
    # (the second gets JD_NOT_WAITING: no second event or notification).
    jd, version = _own_version(db, employee, version_id, lock=True)
    if version.state != states.SENT:
        db.rollback()
        raise ApiError("JD_NOT_WAITING", "This version is no longer waiting for you.", 409)
    if not expected_hash:
        db.rollback()
        raise ApiError(
            "JD_CONTENT_HASH_REQUIRED", "Reload your job description and approve it again.", 422
        )
    if expected_hash != version.content_hash:
        db.rollback()
        raise ApiError("JD_CHANGED", "This job description changed. Reload it and read it again.", 409)
    moment = now_utc()
    versions = _versions(db, jd.id)
    for other in versions:
        if other.state == states.APPROVED and other.id != version.id:
            other.state = states.next_state(other.state, "supersede")
            other.updated_at = moment
    version.state = states.next_state(version.state, "approve")
    version.approved_at = moment
    version.responded_at = moment
    version.approved_content_hash = version.content_hash
    version.approved_via = via
    version.approved_device_id = device.id if device is not None else None
    version.approved_app_version = (app_version or "").strip()[:APP_VERSION_MAX] or None
    version.updated_at = moment
    jd.updated_at = moment
    _event(db, jd, "approved", version=version, employee_id=employee.id, detail={"number": version.number, "via": via}, at=moment)
    if version.update_job_title and employee.job_title != version.job_title:
        employee.job_title = version.job_title
        _event(db, jd, "title_updated", version=version, employee_id=employee.id, detail={"number": version.number}, at=moment + timedelta(microseconds=1))
    _notify_hr(db, jd, employee, "approved", f"{employee.name} approved their job description (version {version.number}).", key=str(version.id))
    db.commit()
    _log_employee_action("approved", jd, version)
    try:
        version.pdf_storage_key = _store_pdf(jd, version, _render(db, jd, version))
        db.commit()
    except ApiError:
        logger.warning("job_description_pdf_deferred jd=%s version=%s", jd.id, version.id)
    return employee_view(db, employee, download_base=download_base) or {}


def _notify_hr(db: Session, jd: JobDescription, employee: Employee, kind: str, message: str, *, key: str) -> None:
    titles = {
        "approved": "Job description approved",
        "changes_requested": "Changes requested to a job description",
        "edit_requested": "Edit requested to an approved job description",
    }
    for admin in _hr_admins(db, jd.company_id):
        create_notification(
            db,
            company_id=jd.company_id,
            admin_user_id=admin.id,
            notification_type=f"{NOTIFY_PREFIX}{kind}",
            title=titles[kind],
            message=message,
            dedupe_key=f"jd:{kind}:{key}:{admin.id}",
        )


def request_changes(
    db: Session, employee: Employee, version_id: UUID, comment: str, section: str | None, *, download_base: str = PORTAL_BASE
) -> dict:
    text = _clean_comment(comment)
    jd, version = _own_version(db, employee, version_id, lock=True)
    if version.state != states.SENT:
        db.rollback()
        raise ApiError("JD_NOT_WAITING", "This version is no longer waiting for you.", 409)
    moment = now_utc()
    version.state = states.next_state(version.state, "request_changes")
    version.responded_at = moment
    version.updated_at = moment
    row = JobDescriptionRequest(
        company_id=jd.company_id,
        job_description_id=jd.id,
        version_id=version.id,
        employee_id=employee.id,
        kind="changes",
        comment=text,
        section=(section or "").strip()[:200] or None,
        status="open",
        created_at=moment,
    )
    db.add(row)
    db.flush()
    _event(db, jd, "changes_requested", version=version, employee_id=employee.id, detail={"number": version.number, "request_id": str(row.id)}, at=moment)
    _notify_hr(db, jd, employee, "changes_requested", f"{employee.name} asked for changes to their job description (version {version.number}).", key=str(row.id))
    db.commit()
    _log_employee_action("changes_requested", jd, version)
    return employee_view(db, employee, download_base=download_base) or {}


def request_edit(
    db: Session, employee: Employee, comment: str, section: str | None, *, download_base: str = PORTAL_BASE
) -> dict:
    text = _clean_comment(comment)
    jd = _own_jd(db, employee)
    if jd is None:
        raise not_found()
    force = _in_force(_versions(db, jd.id))
    if force is None:
        raise ApiError("JD_NOT_APPROVED", "There is no approved job description to edit.", 409)
    if any(row.kind == "edit" for row in _open_requests(db, jd.id)):
        raise ApiError("JD_REQUEST_OPEN", "Your earlier request is still with HR.", 409)
    moment = now_utc()
    row = JobDescriptionRequest(
        company_id=jd.company_id,
        job_description_id=jd.id,
        version_id=force.id,
        employee_id=employee.id,
        kind="edit",
        comment=text,
        section=(section or "").strip()[:200] or None,
        status="open",
        created_at=moment,
    )
    db.add(row)
    db.flush()
    _event(db, jd, "edit_requested", version=force, employee_id=employee.id, detail={"number": force.number, "request_id": str(row.id)}, at=moment)
    _notify_hr(db, jd, employee, "edit_requested", f"{employee.name} asked for an edit to their approved job description.", key=str(row.id))
    db.commit()
    _log_employee_action("edit_requested", jd, force)
    return employee_view(db, employee, download_base=download_base) or {}


def employee_pdf(db: Session, employee: Employee, version_id: UUID) -> tuple[bytes, str]:
    jd, version = _own_version(db, employee, version_id)
    content = _version_pdf(db, jd, version)
    _log_employee_action("pdf_downloaded", jd, version)
    return content, pdf_file_name(employee.name, version.number)


def open_request_counts(db: Session, company_id: UUID) -> dict:
    rows = db.execute(
        select(JobDescriptionRequest.kind, func.count(JobDescriptionRequest.id))
        .where(and_(JobDescriptionRequest.company_id == company_id, JobDescriptionRequest.status == "open"))
        .group_by(JobDescriptionRequest.kind)
    ).all()
    return {kind: int(count) for kind, count in rows}
