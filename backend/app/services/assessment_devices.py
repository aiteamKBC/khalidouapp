"""Spec 013 — exam device registration, pairing and credentials (H3).

Owner: agent A. Contract: specs/013-employee-assessments/contracts.md section 3.

A device is trusted only through a credential (``kxd_…``) issued when HR pairs
it with a 10-minute, one-use pairing code. Only SHA-256 of the credential and a
keyed hash of the pairing code are stored. Re-pairing rotates the credential;
disabling a device ends its station sessions. Plain values are returned once
and never logged.
"""

import hmac
from datetime import timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.assessment_secrets import (
    new_pairing_code,
    new_secret_token,
    pairing_code_hash,
    token_hash,
)
from app.core.exceptions import ApiError
from app.domain.assessments import exam_codes
from app.models import Employee
from app.models.assessments import AssessmentExamDevice, AssessmentExamStationSession
from app.schemas.assessments import ExamDeviceCreate, ExamDeviceUpdate
from app.services import assessment_exams as core
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import revision_matches

PAIRING_CANDIDATE_LIMIT = 50
LAST_SEEN_GRANULARITY = timedelta(minutes=1)


def _name_taken() -> ApiError:
    return ApiError("ASSESSMENT_DEVICE_NAME_TAKEN", "Another exam device has this name.", 409)


def _in_use(db: Session, company_id: UUID, device_ids) -> dict[UUID, str]:
    ids = list(device_ids)
    if not ids:
        return {}
    return dict(
        db.execute(
            select(AssessmentExamStationSession.device_id, Employee.name)
            .join(Employee, Employee.id == AssessmentExamStationSession.employee_id)
            .where(
                AssessmentExamStationSession.company_id == company_id,
                AssessmentExamStationSession.device_id.in_(ids),
                AssessmentExamStationSession.ended_at.is_(None),
                AssessmentExamStationSession.expires_at > core.now(),
            )
        ).all()
    )


def device_data(row: AssessmentExamDevice, in_use_by: str | None) -> dict:
    return {
        "id": str(row.id),
        "name": row.name,
        "status": row.status,
        "paired": row.credential_hash is not None,
        "credential_issued_at": core.iso(row.credential_issued_at),
        "last_seen_at": core.iso(row.last_seen_at),
        "in_use_by": in_use_by,
        "revision": row.revision,
    }


def _device_or_404(db: Session, company_id: UUID, device_id: UUID) -> AssessmentExamDevice:
    row = db.scalar(
        select(AssessmentExamDevice)
        .where(AssessmentExamDevice.id == device_id, AssessmentExamDevice.company_id == company_id)
        .with_for_update()
    )
    if row is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    return row


def list_devices(db: Session, access: AssessmentAccess) -> list[dict]:
    access.require("assessments.devices.manage")
    company = access.admin.company_id
    rows = list(
        db.scalars(
            select(AssessmentExamDevice)
            .where(AssessmentExamDevice.company_id == company)
            .order_by(AssessmentExamDevice.name)
            .limit(200)
        )
    )
    users = _in_use(db, company, [row.id for row in rows])
    return [device_data(row, users.get(row.id)) for row in rows]


def _save(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise _name_taken() from None


def create_device(db: Session, access: AssessmentAccess, payload: ExamDeviceCreate) -> dict:
    access.require("assessments.devices.manage")
    company = access.admin.company_id
    if db.scalar(
        select(AssessmentExamDevice.id).where(
            AssessmentExamDevice.company_id == company, AssessmentExamDevice.name == payload.name
        )
    ):
        raise _name_taken()
    row = AssessmentExamDevice(
        company_id=company,
        name=payload.name,
        status="active",
        created_by_admin_user_id=access.admin.id,
        revision=1,
    )
    db.add(row)
    db.flush()
    record_audit_log(
        db,
        access.admin,
        "assessment_exam_device_created",
        "assessment_exam_device",
        entity_id=row.id,
        entity_name=row.name,
    )
    _save(db)
    return device_data(row, None)


def update_device(
    db: Session, access: AssessmentAccess, device_id: UUID, payload: ExamDeviceUpdate
) -> dict:
    access.require("assessments.devices.manage")
    company = access.admin.company_id
    row = _device_or_404(db, company, device_id)
    revision_matches(row.revision, payload.expected_revision)
    changes = {}
    if payload.name is not None and payload.name != row.name:
        if db.scalar(
            select(AssessmentExamDevice.id).where(
                AssessmentExamDevice.company_id == company,
                AssessmentExamDevice.name == payload.name,
                AssessmentExamDevice.id != row.id,
            )
        ):
            raise _name_taken()
        row.name, changes["renamed"] = payload.name, True
    if payload.status is not None and payload.status != row.status:
        row.status, changes["status"] = payload.status, payload.status
        if payload.status == "disabled":
            row.pairing_code_hash = row.pairing_expires_at = None
            core.end_station_sessions(db, company, "device_disabled", device_id=row.id)
    if changes:
        row.revision += 1
        record_audit_log(
            db,
            access.admin,
            "assessment_exam_device_updated",
            "assessment_exam_device",
            entity_id=row.id,
            entity_name=row.name,
            details=changes,
        )
    _save(db)
    return device_data(row, _in_use(db, company, [row.id]).get(row.id))


def pairing_code(
    db: Session, access: AssessmentAccess, device_id: UUID, expected_revision: int
) -> dict:
    access.require("assessments.devices.manage")
    company = access.admin.company_id
    row = _device_or_404(db, company, device_id)
    revision_matches(row.revision, expected_revision)
    if row.status != "active":
        raise ApiError("EXAM_DEVICE_DISABLED", "Enable this exam device before pairing it.", 409)
    code = new_pairing_code()
    current = core.now()
    row.pairing_code_hash = pairing_code_hash(code, company)
    row.pairing_expires_at = current + exam_codes.PAIRING_TTL
    row.revision += 1
    record_audit_log(
        db,
        access.admin,
        "assessment_exam_device_pairing_issued",
        "assessment_exam_device",
        entity_id=row.id,
        entity_name=row.name,
    )
    _save(db)
    return {
        "pairing_code": code,
        "expires_at": core.iso(row.pairing_expires_at),
        "revision": row.revision,
    }


def _invalid_pairing() -> ApiError:
    return ApiError("EXAM_PAIRING_INVALID", "This pairing code can't be used.", 422)


def pair(db: Session, code: str) -> dict:
    """Exchange a pairing code for a new device credential (returned once)."""
    if exam_codes.normalize_code(code) is None:
        raise _invalid_pairing()
    current = core.now()
    candidates = list(
        db.scalars(
            select(AssessmentExamDevice)
            .where(
                AssessmentExamDevice.pairing_code_hash.is_not(None),
                AssessmentExamDevice.pairing_expires_at > current,
            )
            .order_by(AssessmentExamDevice.pairing_expires_at)
            .limit(PAIRING_CANDIDATE_LIMIT)
            .with_for_update()
        )
    )
    match = next(
        (
            row
            for row in candidates
            if hmac.compare_digest(row.pairing_code_hash, pairing_code_hash(code, row.company_id))
        ),
        None,
    )
    if match is None:
        db.rollback()
        raise _invalid_pairing()
    if match.status != "active":
        db.rollback()
        raise ApiError("EXAM_DEVICE_DISABLED", "This exam device is disabled.", 403)
    credential = new_secret_token("kxd")
    match.credential_hash = token_hash(credential)
    match.credential_issued_at = match.last_seen_at = current
    match.pairing_code_hash = match.pairing_expires_at = None
    match.revision += 1
    # A rotated credential must not leave an earlier sign-in usable.
    core.end_station_sessions(db, match.company_id, "device_repaired", device_id=match.id)
    db.commit()
    return {"device_id": str(match.id), "device_name": match.name, "credential": credential}


def authenticate_device(db: Session, credential: str | None) -> AssessmentExamDevice:
    if not credential or not credential.startswith("kxd_") or len(credential) > 200:
        raise ApiError("EXAM_DEVICE_UNKNOWN", "This device is not a registered exam device.", 401)
    row = db.scalar(
        select(AssessmentExamDevice).where(
            AssessmentExamDevice.credential_hash == token_hash(credential)
        )
    )
    if row is None:
        raise ApiError("EXAM_DEVICE_UNKNOWN", "This device is not a registered exam device.", 401)
    if row.status != "active":
        raise ApiError("EXAM_DEVICE_DISABLED", "This exam device is disabled.", 403)
    current = core.now()
    last = core.utc(row.last_seen_at)
    if last is None or current - last >= LAST_SEEN_GRANULARITY:
        row.last_seen_at = current
    return row
