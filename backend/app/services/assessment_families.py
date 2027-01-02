"""A test's family and its "never sent to the AI" setting (spec 024). HR only."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import families, report_figures
from app.models.hci_content import HciContentVersion, HciInstrument
from app.schemas.questionnaires import TestFamily
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, revision_matches

MAX_COPIES = 20


def ai_lock(db: Session, instrument: HciInstrument) -> bool:
    """True for well-being and turnover intention, and for a copy (of a copy) of them."""
    code, kind = instrument.code, instrument.assessment_kind
    source = instrument.copied_from_instrument_id
    for _ in range(MAX_COPIES):
        if families.ai_locked(code, kind):
            return True
        if source is None:
            return False
        row = db.execute(
            select(
                HciInstrument.code,
                HciInstrument.assessment_kind,
                HciInstrument.copied_from_instrument_id,
            ).where(HciInstrument.id == source, HciInstrument.company_id == instrument.company_id)
        ).first()
        if row is None:
            return False
        code, kind, source = row
    return True


def family_data(db: Session, instrument: HciInstrument) -> dict:
    return {
        "family": instrument.family,
        "family_group": instrument.family_group,
        "ai_excluded": bool(instrument.ai_excluded),
        "ai_excluded_locked": ai_lock(db, instrument),
        "report": {
            **report_figures.report_settings(instrument.report_settings, instrument.family_group),
            "topic_names": topic_names(db, instrument),
        },
    }


def topic_names(db: Session, instrument: HciInstrument) -> list[str]:
    """The topics of the newest version, in the test's own order."""
    items = db.scalar(
        select(HciContentVersion.items)
        .where(
            HciContentVersion.company_id == instrument.company_id,
            HciContentVersion.instrument_id == instrument.id,
        )
        .order_by(HciContentVersion.sequence.desc())
        .limit(1)
    )
    return list(dict.fromkeys(item["section"] for item in items or [] if item.get("section")))


def update(db: Session, access: AssessmentAccess, instrument_id: UUID, payload: TestFamily) -> dict:
    from app.services import assessment_bank as bank

    access.require_hr()
    instrument = bank.bank_instrument(db, access, instrument_id, lock=True)
    revision_matches(instrument.revision, payload.expected_revision)
    problem = families.problem(instrument.assessment_kind, payload.family, payload.family_group)
    if problem:
        raise ApiError("ASSESSMENT_FAMILY_INVALID", problem, 422)
    if payload.ai_excluded is False and ai_lock(db, instrument):
        raise ApiError(
            "ASSESSMENT_AI_EXCLUDED_LOCKED",
            "Well-being and turnover answers are never sent to the AI. This cannot be changed.",
            409,
        )
    instrument.family = payload.family
    instrument.family_group = payload.family_group
    if payload.ai_excluded is not None:
        instrument.ai_excluded = payload.ai_excluded
    if payload.report is not None:
        instrument.report_settings = payload.report.model_dump()
    instrument.revision += 1
    result = family_data(db, instrument)
    record_audit_log(
        db,
        access.admin,
        "assessment_test_family_updated",
        "hci_instrument",
        entity_id=instrument.id,
        entity_name=instrument.code,
        details={key: result[key] for key in ("family", "family_group", "ai_excluded", "report")},
    )
    commit(db)
    return {**result, "revision": instrument.revision}
