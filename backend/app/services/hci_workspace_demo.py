"""Synthetic owner demonstration against real source questions; no actual attempts."""

from datetime import UTC, datetime
from uuid import uuid4
from sqlalchemy import select
from sqlalchemy.orm import undefer

from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.hci.scoring import score_dimensions
from app.models import AdminUser
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_demonstration import HciDemonstration
from app.services.audit import record_audit_log
from app.services.hci_access import require_owner
from app.services.hci_configuration import source_rules
from app.services.hci_foundation import commit
from app.services.hci_workspace_profiles import employee_record


def authorize(db, context, employee_id, *, lock=False):
    require_owner(context)
    context.require("hci.results.restricted")
    context.require("hci.wellbeing.view")
    actor = db.scalar(
        select(AdminUser).where(AdminUser.id == context.admin.id).with_for_update(key_share=True)
        if lock
        else select(AdminUser).where(AdminUser.id == context.admin.id)
    )
    if actor.employee_id != employee_id:
        raise ApiError(
            "HCI_DEMO_OWN_PROFILE_ONLY",
            "Demonstrations are available only on the owner’s linked employee profile.",
            403,
        )
    employee_record(db, context, employee_id)


def record(db, context, employee_id=None):
    statement = (
        select(HciDemonstration)
        .options(undefer(HciDemonstration.encrypted_payload))
        .where(
            HciDemonstration.company_id == context.admin.company_id,
            HciDemonstration.admin_user_id == context.admin.id,
        )
    )
    if employee_id is not None:
        statement = statement.where(HciDemonstration.employee_id == employee_id)
    return db.scalar(statement)


def read(db, context, employee_id):
    authorize(db, context, employee_id)
    row = record(db, context, employee_id)
    return (
        {"available": False}
        if row is None
        else {
            "available": True,
            **unseal(row.encrypted_payload, context.admin.company_id, row.id, "demonstration"),
        }
    )


def create(db, context, employee_id):
    authorize(db, context, employee_id, lock=True)
    existing = record(db, context)
    if existing is not None:
        if existing.employee_id != employee_id:
            raise ApiError(
                "HCI_DEMO_IDENTITY_CHANGED",
                "This owner demonstration belongs to a previous employee link. Review the identity link before preparing another scenario.",
                409,
            )
        return read(db, context, employee_id)
    latest = (
        select(HciContentVersion.id)
        .where(
            HciContentVersion.instrument_id == HciInstrument.id,
            HciContentVersion.company_id == context.admin.company_id,
        )
        .order_by(HciContentVersion.sequence.desc())
        .limit(1)
        .correlate(HciInstrument)
        .scalar_subquery()
    )
    versions = db.execute(
        select(HciContentVersion, HciInstrument)
        .select_from(HciInstrument)
        .join(HciContentVersion, HciContentVersion.id == latest)
        .options(undefer(HciContentVersion.items))
        .where(
            HciInstrument.company_id == context.admin.company_id, HciInstrument.is_active.is_(True)
        )
        .order_by(HciInstrument.code)
        .limit(100)
    ).all()
    if not versions:
        raise ApiError(
            "HCI_SOURCE_REQUIRED",
            "Import official questions before preparing a demonstration.",
            409,
        )
    assessments = []
    for version, instrument in versions:
        rules = source_rules(db, context.admin.company_id, version.id, version)
        objective = [
            i
            for i in version.items
            if i["kind"] in {"single_choice", "numeric_entry"}
            and i["original_id"] in rules.get("keys", {})
        ]
        correct_count = round(len(objective) * 0.9)
        correct_ids = {i["original_id"] for i in objective[:correct_count]}
        answers = {}
        for item in version.items:
            identity = item["original_id"]
            if identity in correct_ids:
                answers[identity] = rules["keys"][identity]
            elif item["kind"] == "scale":
                answers[identity] = 8 if len(answers) % 3 else 9
            elif item["kind"] in {"free_text", "audio_response"}:
                # Deliberately no fabricated writing, recording or human assessor mark.
                continue
        result = score_dimensions(version.items, answers, rules)
        assessments.append(
            {
                "instrument_id": str(instrument.id),
                "version_id": str(version.id),
                "code": instrument.code,
                "title": instrument.title,
                "question_count": len(version.items),
                "source_document": version.source_metadata.get("document_name", ""),
                "objective_correct": correct_count,
                "objective_total": len(objective),
                "objective_accuracy": round(100 * correct_count / len(objective), 1)
                if objective
                else None,
                "result": result,
                "status": "simulated",
                "source_state": version.status,
            }
        )
    payload = {
        "synthetic": True,
        "label": "DEMONSTRATION — NOT AN EMPLOYEE EVALUATION",
        "role_scenario": "Team Lead",
        "target_objective_accuracy": 90,
        "created_at": datetime.now(UTC).isoformat(),
        "assessments": assessments,
        "notice": "Synthetic answers for interface testing only. Draft source content is not published by this scenario. Human-marked tasks remain unassessed. Excluded from real assignments, completion and reports.",
    }
    row = HciDemonstration(
        id=uuid4(),
        company_id=context.admin.company_id,
        admin_user_id=context.admin.id,
        employee_id=employee_id,
    )
    row.encrypted_payload = seal(payload, context.admin.company_id, row.id, "demonstration")
    db.add(row)
    record_audit_log(
        db,
        context.admin,
        "hci.demonstration_created",
        "hci_demonstration",
        entity_id=row.id,
        details={"synthetic": True, "instrument_count": len(assessments)},
    )
    commit(db)
    return {"available": True, **payload}
