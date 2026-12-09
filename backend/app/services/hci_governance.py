"""Bounded, company-scoped configuration and scientific evidence use cases."""

from copy import deepcopy
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.hci.catalog import default_catalog
from app.domain.hci.blueprint import choose_form
from app.domain.hci.content import technical_item_eligible
from app.models import Team
from app.services.team_scope import accessible_team_ids_statement
from app.models.hci_governance import HciCatalogVersion, HciValidationEvidence
from app.schemas.hci_governance import (
    CatalogDraft,
    CatalogUpdate,
    CatalogPublish,
    ValidationInput,
    ValidationReview,
)
from app.services.audit import record_audit_log
from app.services.hci_access import HciContext
from app.services.hci_content import version_or_404
from app.services.hci_foundation import commit, paged, revision_matches, lock_company_metadata


def _audit(db, context, action, row):
    record_audit_log(
        db,
        context.admin,
        "hci.governance." + action,
        "hci_governance",
        entity_id=row.id,
        details={"revision": row.revision},
    )


def active_catalog(db: Session, company_id: UUID) -> dict:
    row = db.scalar(
        select(HciCatalogVersion)
        .where(HciCatalogVersion.company_id == company_id, HciCatalogVersion.status == "published")
        .order_by(HciCatalogVersion.sequence.desc())
        .limit(1)
    )
    return {
        "id": str(row.id) if row else None,
        "sequence": row.sequence if row else 0,
        "status": "published" if row else "proposed_defaults",
        "configuration": deepcopy(row.configuration) if row else default_catalog(),
    }


def catalog_options(db: Session, context: HciContext) -> dict:
    if not context.capabilities & {"hci.profiles.view", "hci.departments.view", "hci.content.view"}:
        context.require("hci.profiles.view")
    value = active_catalog(db, context.admin.company_id)
    return {
        **value,
        "configuration": {
            "specializations": [
                row for row in value["configuration"]["specializations"] if row["active"]
            ],
            "blueprints": [row for row in value["configuration"]["blueprints"] if row["active"]],
            "scheduling": value["configuration"]["scheduling"],
        },
    }


def active_track(db: Session, company_id: UUID, key: str) -> dict | None:
    value = active_catalog(db, company_id)
    return next(
        (
            row
            for row in value["configuration"]["specializations"]
            if row["id"] == key and row["active"]
        ),
        None,
    )


def validate_policy_catalog(
    db: Session, company_id: UUID, specializations: list[str], stacks: dict
) -> None:
    value = active_catalog(db, company_id)
    tracks = {row["id"]: row for row in value["configuration"]["specializations"] if row["active"]}
    if not set(specializations) <= set(tracks):
        raise ApiError(
            "HCI_TRACK_NOT_ACTIVE",
            "Publish and activate the configured specialization before enabling it for a department.",
            422,
        )
    # Legacy explicitly reviewed stack labels remain usable until a catalog is
    # deliberately published. A read never seeds or rewrites existing policy.
    if value["id"]:
        for key, values in stacks.items():
            available = {row["id"] for row in tracks[key]["stacks"] if row["active"]}
            if not set(values) <= available:
                raise ApiError(
                    "HCI_STACK_NOT_ACTIVE", "Use active stack IDs from the published catalog.", 422
                )


def blueprint_snapshot(db: Session, company_id: UUID, key: str) -> dict:
    value = active_catalog(db, company_id)
    blueprint = next(
        (row for row in value["configuration"]["blueprints"] if row["id"] == key and row["active"]),
        None,
    )
    if not blueprint:
        raise ApiError("HCI_BLUEPRINT_NOT_FOUND", "Choose an active reviewed blueprint.", 422)
    return {
        "catalog_version_id": value["id"],
        "catalog_sequence": value["sequence"],
        "blueprint": blueprint,
    }


def catalog_data(row: HciCatalogVersion, *, include_configuration=False) -> dict:
    value = {
        "id": str(row.id),
        "sequence": row.sequence,
        "label": row.label,
        "status": row.status,
        "revision": row.revision,
        "approval_reference": row.approval_reference,
        "published_at": row.published_at.isoformat() if row.published_at else None,
    }
    if include_configuration:
        value["configuration"] = deepcopy(row.configuration)
    return value


def list_catalogs(db: Session, context: HciContext, page: int, page_size: int):
    context.require("hci.settings.view", company_write=True)
    rows, meta = paged(
        db,
        select(HciCatalogVersion)
        .where(HciCatalogVersion.company_id == context.admin.company_id)
        .order_by(HciCatalogVersion.sequence.desc()),
        page,
        page_size,
    )
    return [catalog_data(row[0]) for row in rows], meta


def catalog_or_404(db, context, identity, *, lock=False):
    query = select(HciCatalogVersion).where(
        HciCatalogVersion.id == identity, HciCatalogVersion.company_id == context.admin.company_id
    )
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise ApiError("HCI_CATALOG_NOT_FOUND", "Configuration version was not found.", 404)
    return row


def read_catalog(db, context, identity):
    context.require("hci.settings.view", company_write=True)
    return catalog_data(catalog_or_404(db, context, identity), include_configuration=True)


def create_catalog(db, context, payload: CatalogDraft):
    context.require("hci.settings.manage", company_write=True)
    # One stable pre-existing company lock protects the version sequence and
    # concurrent first publication without inventing a singleton row on reads.
    lock_company_metadata(db, context.admin.company_id)
    sequence = (
        db.scalar(
            select(func.max(HciCatalogVersion.sequence)).where(
                HciCatalogVersion.company_id == context.admin.company_id
            )
        )
        or 0
    ) + 1
    row = HciCatalogVersion(
        company_id=context.admin.company_id,
        sequence=sequence,
        label=payload.label,
        configuration=payload.configuration.model_dump(mode="json"),
        created_by_admin_user_id=context.admin.id,
    )
    db.add(row)
    db.flush()
    _audit(db, context, "catalog.created", row)
    commit(db)
    return catalog_data(row, include_configuration=True)


def update_catalog(db, context, identity, payload: CatalogUpdate):
    context.require("hci.settings.manage", company_write=True)
    row = catalog_or_404(db, context, identity, lock=True)
    revision_matches(row.revision, payload.expected_revision)
    if row.status != "draft":
        raise ApiError(
            "HCI_CATALOG_FROZEN", "Create a new version to change published settings.", 409
        )
    row.label, row.configuration = payload.label, payload.configuration.model_dump(mode="json")
    row.revision += 1
    _audit(db, context, "catalog.updated", row)
    commit(db)
    return catalog_data(row, include_configuration=True)


def publish_catalog(db, context, identity, payload: CatalogPublish):
    context.require("hci.settings.manage", company_write=True)
    lock_company_metadata(db, context.admin.company_id)
    row = catalog_or_404(db, context, identity, lock=True)
    revision_matches(row.revision, payload.expected_revision)
    if row.status != "draft":
        raise ApiError("HCI_CATALOG_FROZEN", "Only a draft configuration can be published.", 409)
    row.status, row.approval_reference, row.published_at = (
        "published",
        payload.approval_reference,
        datetime.now(UTC),
    )
    row.revision += 1
    _audit(db, context, "catalog.published", row)
    commit(db)
    return catalog_data(row, include_configuration=True)


def coverage(
    db, context, version_id, specialization, stack, level, blueprint_id, department_id=None
):
    context.require("hci.content.view")
    if department_id and not db.scalar(
        select(Team.id).where(
            Team.company_id == context.admin.company_id,
            Team.id == department_id,
            Team.id.in_(accessible_team_ids_statement(context.admin)),
        )
    ):
        raise ApiError("HCI_DEPARTMENT_NOT_FOUND", "Choose a department in this company.", 404)
    version = version_or_404(db, context, version_id, items=True)
    if version.source_metadata.get("bank_type") != "expanded_technical":
        raise ApiError(
            "HCI_EXPANDED_BANK_REQUIRED",
            "Original scientific TEC forms remain separate from the expanded bank.",
            422,
        )
    snapshot = blueprint_snapshot(db, context.admin.company_id, blueprint_id)
    candidates = [
        row
        for row in version.items
        if technical_item_eligible(
            row, specialization, stack, level, str(department_id) if department_id else None
        )
    ]
    category_counts, difficulty_counts = {}, {}
    for item in candidates:
        category_counts[item["category"]] = category_counts.get(item["category"], 0) + 1
        difficulty_counts[item["difficulty"]] = difficulty_counts.get(item["difficulty"], 0) + 1
    try:
        selected = choose_form(candidates, level, snapshot["blueprint"])
        feasible, explanation = (
            True,
            "The jointly reviewed category/difficulty quotas can be satisfied.",
        )
    except (ValueError, KeyError) as error:
        selected, feasible, explanation = [], False, str(error)
    return {
        "version_id": str(version.id),
        "source_status": version.status,
        "specialization": specialization,
        "stack": stack,
        "level": level,
        "eligible_items": len(candidates),
        "unique_form_items": len(selected),
        "feasible": feasible,
        "publication_allowed": feasible and version.status == "published",
        "message": explanation,
        "categories_available": category_counts,
        "difficulties_available": difficulty_counts,
        "blueprint": snapshot,
    }


def evidence_data(row):
    return {
        "id": str(row.id),
        "version_id": str(row.version_id),
        "method": row.method,
        "status": row.status,
        "evidence_reference": row.evidence_reference,
        "reviewer_name": row.reviewer_name,
        "reviewer_role": row.reviewer_role,
        "sample_size": row.sample_size,
        "measurements": row.measurements,
        "limitations": row.limitations,
        "review_reference": row.review_reference,
        "reviewed_at": row.reviewed_at.isoformat() if row.reviewed_at else None,
        "revision": row.revision,
        "interpretation": "Evidence recorded by an authorised reviewer; software does not certify scientific validity.",
    }


def list_evidence(db, context, version_id, page, page_size):
    context.require("hci.content.view")
    version_or_404(db, context, version_id)
    rows, meta = paged(
        db,
        select(HciValidationEvidence)
        .where(
            HciValidationEvidence.company_id == context.admin.company_id,
            HciValidationEvidence.version_id == version_id,
        )
        .order_by(HciValidationEvidence.created_at.desc(), HciValidationEvidence.id),
        page,
        page_size,
    )
    return [evidence_data(row[0]) for row in rows], meta


def add_evidence(db, context, version_id, payload: ValidationInput):
    context.require("hci.content.publish", company_write=True)
    version_or_404(db, context, version_id)
    row = HciValidationEvidence(
        **payload.model_dump(),
        company_id=context.admin.company_id,
        version_id=version_id,
        recorded_by_admin_user_id=context.admin.id,
    )
    db.add(row)
    db.flush()
    _audit(db, context, "evidence.recorded", row)
    commit(db)
    return evidence_data(row)


def review_evidence(db, context, identity, payload: ValidationReview):
    context.require("hci.content.publish", company_write=True)
    row = db.scalar(
        select(HciValidationEvidence)
        .where(
            HciValidationEvidence.id == identity,
            HciValidationEvidence.company_id == context.admin.company_id,
        )
        .with_for_update()
    )
    if row is None:
        raise ApiError("HCI_EVIDENCE_NOT_FOUND", "Evidence was not found.", 404)
    revision_matches(row.revision, payload.expected_revision)
    row.status, row.review_reference = payload.status, payload.review_reference
    row.reviewed_at = datetime.now(UTC)
    row.revision += 1
    _audit(db, context, "evidence.reviewed", row)
    commit(db)
    return evidence_data(row)
