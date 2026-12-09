from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.hci.scoring import validate_rules
from app.models.hci_delivery import HciDepartmentPolicy, HciScoringDefinition
from app.models.hci_content import HciAssessorMaterial
from app.core.hci_encryption import decrypt_assessor
from app.core.hci_content_identity import content_fingerprint
from app.models.hci_foundation import HciDepartment
from app.schemas.hci_delivery import DepartmentPolicyInput, ScoringInput
from app.services.hci_access import HciContext
from app.services.hci_content import version_or_404
from app.services.hci_foundation import commit, revision_matches


def policy_for(db: Session, company_id: UUID, department_id: UUID | None):
    if department_id is None:
        return None
    return db.scalar(
        select(HciDepartmentPolicy).where(
            HciDepartmentPolicy.company_id == company_id,
            HciDepartmentPolicy.department_id == department_id,
        )
    )


def department_policy(db: Session, context: HciContext, department_id: UUID):
    context.require("hci.departments.view")
    department = db.scalar(
        select(HciDepartment).where(
            HciDepartment.id == department_id, HciDepartment.company_id == context.admin.company_id
        )
    )
    if department is None:
        raise ApiError("HCI_DEPARTMENT_NOT_FOUND", "Department was not found.", 404)
    policy = policy_for(db, context.admin.company_id, department_id)
    return {
        "department_id": str(department_id),
        "technical_enabled": bool(department.is_active and policy and policy.technical_enabled),
        "specializations": policy.specializations if department.is_active and policy else [],
        "stacks": policy.stacks if department.is_active and policy else {},
        "revision": policy.revision if policy else 0,
        "approval_reference": policy.approval_reference if policy else "",
    }


def save_department_policy(
    db: Session, context: HciContext, department_id: UUID, payload: DepartmentPolicyInput
):
    context.require("hci.departments.manage", company_write=True)
    department = db.scalar(
        select(HciDepartment)
        .where(
            HciDepartment.id == department_id, HciDepartment.company_id == context.admin.company_id
        )
        .with_for_update()
    )
    if department is None or not department.is_active:
        raise ApiError("HCI_DEPARTMENT_NOT_FOUND", "Choose an active department.", 404)
    policy = policy_for(db, context.admin.company_id, department_id)
    revision_matches(policy.revision if policy else 0, payload.expected_revision)
    from app.services.hci_governance import validate_policy_catalog

    validate_policy_catalog(db, context.admin.company_id, payload.specializations, payload.stacks)
    if policy is None:
        policy = HciDepartmentPolicy(
            company_id=context.admin.company_id, department_id=department_id, revision=0
        )
        db.add(policy)
    policy.technical_enabled = payload.technical_enabled
    policy.specializations = payload.specializations
    policy.stacks = payload.stacks
    policy.approval_reference = payload.approval_reference
    policy.revision += 1
    commit(db)
    return department_policy(db, context, department_id)


def save_scoring(db: Session, context: HciContext, version_id: UUID, payload: ScoringInput):
    context.require("hci.assessor.manage", company_write=True)
    version = version_or_404(db, context, version_id, lock=True, items=True)
    revision_matches(version.revision, payload.expected_revision)
    if version.status != "draft":
        raise ApiError("HCI_VERSION_FROZEN", "Create a new draft to change source scoring.", 409)
    rules = {"dimensions": [d.model_dump() for d in payload.dimensions], "keys": payload.keys}
    try:
        validate_rules(version.items, rules)
    except ValueError as error:
        raise ApiError("HCI_INVALID_SCORING", str(error), 422) from None
    definition = db.scalar(
        select(HciScoringDefinition)
        .where(
            HciScoringDefinition.company_id == context.admin.company_id,
            HciScoringDefinition.version_id == version_id,
        )
        .with_for_update()
    )
    if definition is None:
        definition = HciScoringDefinition(
            company_id=context.admin.company_id, version_id=version_id, revision=0
        )
        db.add(definition)
    definition.encrypted_rules = seal(rules, context.admin.company_id, version_id, "scoring")
    definition.source_reference = payload.source_reference
    definition.source_fingerprint = content_fingerprint(version.source_metadata, version.items)
    definition.revision += 1
    version.revision += 1
    commit(db)
    return {"version_id": str(version_id), "revision": version.revision, "scoring_attached": True}


def source_rules(db: Session, company: UUID, version_id: UUID, version) -> dict:
    definition = db.scalar(
        select(HciScoringDefinition)
        .options(undefer(HciScoringDefinition.encrypted_rules))
        .where(
            HciScoringDefinition.company_id == company,
            HciScoringDefinition.version_id == version_id,
        )
    )
    if definition is None:
        raise ApiError(
            "HCI_SCORING_REQUIRED",
            "Review and attach source-defined scoring before assigning this version.",
            409,
        )
    if definition.source_fingerprint != content_fingerprint(version.source_metadata, version.items):
        raise ApiError(
            "HCI_SCORING_SOURCE_CHANGED",
            "The source changed after scoring review. Attach and review scoring for this exact source before publication.",
            409,
        )
    rules = unseal(definition.encrypted_rules, company, version_id, "scoring")
    assessor = db.scalar(
        select(HciAssessorMaterial)
        .options(undefer(HciAssessorMaterial.encrypted_payload))
        .where(
            HciAssessorMaterial.company_id == company, HciAssessorMaterial.version_id == version_id
        )
    )
    if assessor is None:
        raise ApiError(
            "HCI_ASSESSOR_REQUIRED",
            "Attach the original assessor methodology before activation.",
            409,
        )
    package = decrypt_assessor(assessor.encrypted_payload, company, version_id)
    keys = {key["item_id"]: key["answer"] for key in package["answer_keys"]}
    if any(keys.get(key) != value for key, value in rules.get("keys", {}).items()):
        raise ApiError(
            "HCI_SCORING_CONFLICT",
            "Structured scoring and the reviewed original assessor keys disagree.",
            409,
        )
    return rules


def scoring_status(db: Session, context: HciContext, version_id: UUID):
    context.require("hci.assessor.view")
    version = version_or_404(db, context, version_id)
    row = db.execute(
        select(HciScoringDefinition.id, HciScoringDefinition.source_fingerprint).where(
            HciScoringDefinition.company_id == context.admin.company_id,
            HciScoringDefinition.version_id == version_id,
        )
    ).first()
    return {
        "version_id": str(version_id),
        "revision": version.revision,
        "scoring_attached": row is not None,
        "scoring_ready": bool(
            row
            and version.status == "published"
            and row.source_fingerprint == version.content_sha256
        ),
    }
