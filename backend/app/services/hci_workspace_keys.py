"""Explicitly opened assessor-only keys; atomic assessor/scoring draft changes."""

from sqlalchemy import select
from sqlalchemy.orm import undefer

from app.core.exceptions import ApiError
from app.core.hci_encryption import encrypt_assessor, decrypt_assessor
from app.core.hci_private import seal, unseal
from app.core.hci_content_identity import content_fingerprint
from app.domain.hci.scoring import validate_rules
from app.models.hci_content import HciAssessorMaterial
from app.models.hci_delivery import HciScoringDefinition
from app.services.hci_content import version_or_404, _audit
from app.services.hci_foundation import commit, revision_matches


def material_record(db, context, version_id):
    material = db.scalar(
        select(HciAssessorMaterial)
        .options(undefer(HciAssessorMaterial.encrypted_payload))
        .where(
            HciAssessorMaterial.company_id == context.admin.company_id,
            HciAssessorMaterial.version_id == version_id,
        )
    )
    if material is None:
        raise ApiError("HCI_ASSESSOR_NOT_FOUND", "No original assessor package is attached.", 404)
    return material


def read_keys(db, context, version_id, page, page_size=10):
    context.require("hci.assessor.view")
    version = version_or_404(db, context, version_id, items=True)
    material = material_record(db, context, version_id)
    package = decrypt_assessor(material.encrypted_payload, context.admin.company_id, version_id)
    keys = {row["item_id"]: row for row in package["answer_keys"]}
    items = [
        {
            "original_id": item["original_id"],
            "prompt": item["prompt"],
            "kind": item["kind"],
            "choices": item.get("choices", []),
            "answer": keys.get(item["original_id"], {}).get("answer"),
            "rationale": keys.get(item["original_id"], {}).get("rationale", ""),
        }
        for item in version.items[(page - 1) * page_size : page * page_size]
    ]
    _audit(db, context, "assessor_keys_read", version.id, version.revision)
    commit(db)
    return {
        "revision": version.revision,
        "status": version.status,
        "items": items,
        "page": page,
        "total": len(version.items),
        "total_pages": (len(version.items) + page_size - 1) // page_size,
    }


def save_key(db, context, version_id, payload):
    context.require("hci.assessor.manage", company_write=True)
    version = version_or_404(db, context, version_id, lock=True, items=True)
    revision_matches(version.revision, payload.expected_revision)
    if version.status != "draft":
        raise ApiError(
            "HCI_VERSION_FROZEN", "Clone this version to a draft before changing an answer.", 409
        )
    item = next((i for i in version.items if i["original_id"] == payload.item_id), None)
    if not item or item["kind"] not in {"single_choice", "numeric_entry"}:
        raise ApiError(
            "HCI_NOT_OBJECTIVE",
            "Only objective exam items have a correct answer. Survey ratings have no correct answer.",
            422,
        )
    if item["kind"] == "single_choice" and payload.answer not in {
        c["id"] for c in item.get("choices", [])
    }:
        raise ApiError("HCI_INVALID_ANSWER_KEY", "Choose one of the original choice IDs.", 422)
    material = material_record(db, context, version_id)
    package = decrypt_assessor(material.encrypted_payload, context.admin.company_id, version_id)
    definition = db.scalar(
        select(HciScoringDefinition)
        .options(undefer(HciScoringDefinition.encrypted_rules))
        .where(
            HciScoringDefinition.company_id == context.admin.company_id,
            HciScoringDefinition.version_id == version_id,
        )
        .with_for_update()
    )
    if definition is None or definition.source_fingerprint != content_fingerprint(
        version.source_metadata, version.items
    ):
        raise ApiError(
            "HCI_SCORING_REQUIRED",
            "Attach scoring for this exact source before editing objective keys.",
            409,
        )
    rules = unseal(definition.encrypted_rules, context.admin.company_id, version_id, "scoring")
    rules.setdefault("keys", {})[payload.item_id] = payload.answer
    try:
        validate_rules(version.items, rules)
    except ValueError as error:
        raise ApiError("HCI_INVALID_SCORING", str(error), 422) from None
    package["answer_keys"] = [
        row for row in package["answer_keys"] if row["item_id"] != payload.item_id
    ] + [{"item_id": payload.item_id, "answer": payload.answer, "rationale": payload.rationale}]
    material.encrypted_payload = encrypt_assessor(package, context.admin.company_id, version_id)
    material.updated_by_admin_user_id = context.admin.id
    definition.encrypted_rules = seal(rules, context.admin.company_id, version_id, "scoring")
    definition.revision += 1
    version.revision += 1
    _audit(db, context, "assessor_key_updated", version.id, version.revision)
    commit(db)
    return {"revision": version.revision}
