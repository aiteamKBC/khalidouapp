"""Well-being care details HR records once (spec 024): who to contact, and the protocol.

A well-being check-in is delivered only when both are recorded; every campaign
keeps its own copy of them.
"""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models.assessments import AssessmentCompanySettings
from app.schemas.questionnaires import CareSettings
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit

CONTACT_MISSING = "The well-being support contact is not recorded."
PROTOCOL_MISSING = "The care protocol is not recorded."


def details(db: Session, company_id: UUID) -> tuple[str, str]:
    """(support contact, care protocol); empty while HR has not recorded them."""
    row = db.execute(
        select(
            AssessmentCompanySettings.care_support_contact,
            AssessmentCompanySettings.care_protocol_reference,
        ).where(AssessmentCompanySettings.company_id == company_id)
    ).first()
    return (row[0] or "", row[1] or "") if row else ("", "")


def problems(db: Session, company_id: UUID) -> list[str]:
    contact, protocol = details(db, company_id)
    return [
        text
        for value, text in ((contact, CONTACT_MISSING), (protocol, PROTOCOL_MISSING))
        if not value
    ]


def _view(contact: str, protocol: str) -> dict:
    return {
        "support_contact": contact,
        "care_protocol": protocol,
        "complete": bool(contact and protocol),
    }


def read(db: Session, access: AssessmentAccess) -> dict:
    access.require_hr()
    return _view(*details(db, access.admin.company_id))


def save(db: Session, access: AssessmentAccess, payload: CareSettings) -> dict:
    from app.services import assessment_delivery

    access.require_hr()
    company = access.admin.company_id
    row = db.scalar(
        select(AssessmentCompanySettings)
        .where(AssessmentCompanySettings.company_id == company)
        .with_for_update()
    )
    if row is None:
        row = AssessmentCompanySettings(company_id=company)
        db.add(row)
    if (row.care_support_contact and not payload.support_contact) or (
        row.care_protocol_reference and not payload.care_protocol
    ):
        # Emptying one would silently stop a well-being check-in already on a schedule.
        raise ApiError(
            "ASSESSMENT_CARE_REQUIRED",
            "Replace the text instead of removing it. The well-being check-in needs both.",
            422,
        )
    row.care_support_contact = payload.support_contact
    row.care_protocol_reference = payload.care_protocol
    row.updated_at = assessment_delivery.now()
    row.updated_by_admin_user_id = access.admin.id
    db.flush()
    record_audit_log(
        db,
        access.admin,
        "assessment_care_details_updated",
        "assessment_company_settings",
        entity_id=row.id,
        details={"complete": bool(payload.support_contact and payload.care_protocol)},
    )
    commit(db)
    return _view(row.care_support_contact, row.care_protocol_reference)
