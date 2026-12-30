"""Spec 024: HR-editable, versioned criteria for the AI analyses.

Contract: specs/024-questionnaires/contracts.md section 4. HR and General Admin
only. Version 0 is the shipped default; a reset stores the default as a new
version, so the history is never lost.
"""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import ai_criteria as rules
from app.models import AdminUser
from app.models.questionnaires import AssessmentAiCriteria
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_delivery import utc
from app.services.hci_foundation import commit

VERSIONS_SHOWN = 50


def _kind(kind: str) -> str:
    if kind not in rules.KINDS:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    return kind


def current(db: Session, company_id: UUID, kind: str) -> tuple[int, str]:
    """(version, body) in force. Version 0 = the shipped default."""
    row = db.execute(
        select(AssessmentAiCriteria.version, AssessmentAiCriteria.body)
        .where(
            AssessmentAiCriteria.company_id == company_id,
            AssessmentAiCriteria.kind == _kind(kind),
        )
        .order_by(AssessmentAiCriteria.version.desc())
        .limit(1)
    ).first()
    return (row.version, row.body) if row else (0, rules.DEFAULTS[kind])


def view(db: Session, access: AssessmentAccess, kind: str) -> dict:
    access.require_hr()
    company = access.admin.company_id
    rows = db.execute(
        select(AssessmentAiCriteria, AdminUser.name)
        .outerjoin(AdminUser, AdminUser.id == AssessmentAiCriteria.author_admin_user_id)
        .where(AssessmentAiCriteria.company_id == company, AssessmentAiCriteria.kind == _kind(kind))
        .order_by(AssessmentAiCriteria.version.desc())
        .limit(VERSIONS_SHOWN)
    ).all()
    versions = [
        {
            "version": row.version,
            "body": row.body,
            "author": author,
            "created_at": utc(row.created_at).isoformat(),
            "is_default": row.is_default_reset,
        }
        for row, author in rows
    ]
    shipped = {
        "version": 0,
        "body": rules.DEFAULTS[kind],
        "author": None,
        "created_at": None,
        "is_default": True,
    }
    return {
        "kind": kind,
        "default_body": rules.DEFAULTS[kind],
        "current": versions[0] if versions else shipped,
        "versions": versions,
    }


def save(
    db: Session, access: AssessmentAccess, kind: str, body: str = "", *, reset: bool = False
) -> dict:
    access.require_hr()
    company = access.admin.company_id
    text = rules.DEFAULTS[_kind(kind)] if reset else body.strip()
    if not text:
        raise ApiError("VALIDATION_ERROR", "Write the criteria first.", 422)
    version = 1 + (
        db.scalar(
            select(func.max(AssessmentAiCriteria.version)).where(
                AssessmentAiCriteria.company_id == company, AssessmentAiCriteria.kind == kind
            )
        )
        or 0
    )
    db.add(
        AssessmentAiCriteria(
            company_id=company,
            kind=kind,
            version=version,
            body=text,
            is_default_reset=reset,
            author_admin_user_id=access.admin.id,
        )
    )
    record_audit_log(
        db,
        access.admin,
        "assessments.ai_criteria." + ("reset" if reset else "saved"),
        "assessment_ai_criteria",
        details={"kind": kind, "version": version},
    )
    commit(db)  # two saves at once: the unique version refuses the second (409)
    return view(db, access, kind)
