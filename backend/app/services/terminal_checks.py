"""Company-authorized, single-use receipt for an HR connectivity check.

This is a client report, not hardware attestation, device enrollment or a grant
to ingest attendance. Both events are immutable; the audit trail is enough for
this pilot. No terminal credentials, local addresses or worker IDs leave the PC.
"""

import re
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.core.security import hash_token
from app.models import AdminUser, AuditLog
from app.services.audit import record_audit_log
from app.services.permissions import (
    has_capability,
    has_company_data_scope,
    has_hr_authority,
)

KIND = "hr_terminal_check"
ISSUED = "terminal_check_issued"
REPORTED = "terminal_check_reported"
LIFETIME = timedelta(minutes=10)


def _utc(value: datetime) -> datetime:
    return value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)


def _authorized(admin: AdminUser) -> bool:
    return (
        admin.status == "active"
        and admin.archived_at is None
        and has_hr_authority(admin)
        and has_company_data_scope(admin)
        and has_capability(admin, "devices.manage")
    )


def _require_admin(admin: AdminUser) -> None:
    if not _authorized(admin):
        raise ApiError("FORBIDDEN", "Company device management is required.", 403)


def _reference(code: str) -> UUID:
    # An indexed, non-secret lookup key. Readers of the audit log cannot submit it.
    return UUID(hex=hash_token("hr-check-v1:" + code)[:32])


def issue(db: Session, admin: AdminUser) -> dict:
    _require_admin(admin)
    code = secrets.token_hex(16)
    ref = _reference(code)
    record_audit_log(db, admin, ISSUED, KIND, entity_id=ref, entity_name="HR connection test")
    db.commit()
    return {"code": code, "expires_in": int(LIFETIME.total_seconds())}


def _receipts(company: UUID):
    return select(AuditLog).where(
        AuditLog.company_id == company,
        AuditLog.entity_type == KIND,
        AuditLog.action == REPORTED,
    )


def _reject() -> ApiError:
    return ApiError("INVALID_CHECK", "Request a fresh HR connection code.", 403)


def confirm(db: Session, code: str, check_id: UUID, version: str) -> dict:
    if not re.fullmatch("[0-9a-f]{32}", code):
        raise _reject()
    ref = _reference(code)
    # The code is the only authority for finding an issuer. Lock the immutable
    # issue event until commit so two workers cannot accept different checks.
    grant = db.scalar(
        select(AuditLog)
        .where(
            AuditLog.entity_id == ref,
            AuditLog.entity_type == KIND,
            AuditLog.action == ISSUED,
        )
        .with_for_update()
    )
    now = datetime.now(UTC)
    if grant is None or not timedelta(0) <= now - _utc(grant.created_at) < LIFETIME:
        raise _reject()
    admin = db.scalar(
        select(AdminUser).where(
            AdminUser.id == grant.admin_user_id,
            AdminUser.company_id == grant.company_id,
            AdminUser.status == "active",
        )
    )
    if admin is None or not _authorized(admin):
        raise _reject()
    details = {"check_id": str(check_id), "hr_version": version}
    previous = db.scalar(_receipts(grant.company_id).where(AuditLog.entity_id == ref))
    if previous is not None:
        if previous.details != details:
            raise _reject()
    else:
        record_audit_log(
            db,
            admin,
            REPORTED,
            KIND,
            entity_id=ref,
            entity_name="ZKTeco connection reported",
            details=details,
        )
    db.commit()
    return {"accepted": True, "check_id": str(check_id)}


def latest(db: Session, admin: AdminUser) -> dict:
    _require_admin(admin)
    last = db.scalar(_receipts(admin.company_id).order_by(AuditLog.created_at.desc()).limit(1))
    if not last:
        return {"last": None}
    return {
        "last": {
            "at": _utc(last.created_at).isoformat(),
            "check_id": last.details["check_id"],
            "hr_version": last.details["hr_version"],
        }
    }
