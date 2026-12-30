from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session, aliased, undefer

from app.core.exceptions import ApiError
from app.core.hci_encryption import decrypt_assessor, encrypt_assessor
from app.core.hci_content_identity import content_fingerprint
from app.domain.assessments.families import ai_locked
from app.domain.hci.content import assessor_matches, preparation_problems
from app.models.hci_content import (
    HciAssessorMaterial,
    HciContentAsset,
    HciContentVersion,
    HciInstrument,
)
from app.models import Team
from app.schemas.hci_content import (
    AssessorDefinition,
    InstrumentCreate,
    InstrumentStatus,
    PublishInput,
    VersionDraft,
    VersionUpdate,
)
from app.services.audit import record_audit_log
from app.services.hci_access import HciContext
from app.services.hci_foundation import commit, paged, revision_matches


def instrument_or_404(
    db: Session, context: HciContext, instrument_id: UUID, *, lock: bool = False
) -> HciInstrument:
    statement = select(HciInstrument).where(
        HciInstrument.id == instrument_id, HciInstrument.company_id == context.admin.company_id
    )
    instrument = db.scalar(statement.with_for_update() if lock else statement)
    if instrument is None:
        raise ApiError("HCI_INSTRUMENT_NOT_FOUND", "Instrument was not found.", 404)
    return instrument


def version_or_404(
    db: Session, context: HciContext, version_id: UUID, *, lock: bool = False, items: bool = False
) -> HciContentVersion:
    statement = select(HciContentVersion).where(
        HciContentVersion.id == version_id, HciContentVersion.company_id == context.admin.company_id
    )
    if items:
        statement = statement.options(undefer(HciContentVersion.items))
    version = db.scalar(statement.with_for_update() if lock else statement)
    if version is None:
        raise ApiError("HCI_VERSION_NOT_FOUND", "Content version was not found.", 404)
    return version


def instrument_data(instrument: HciInstrument) -> dict:
    return {
        "id": str(instrument.id),
        "code": instrument.code,
        "title": instrument.title,
        "module": instrument.module,
        "classification": instrument.classification,
        "is_active": instrument.is_active,
        "revision": instrument.revision,
    }


def version_data(version: HciContentVersion) -> dict:
    # Neither deferred question bodies nor assessor material is touched here.
    return {
        "id": str(version.id),
        "instrument_id": str(version.instrument_id),
        "sequence": version.sequence,
        "label": version.label,
        "status": version.status,
        "revision": version.revision,
        "item_count": version.item_count,
        "source": version.source_metadata,
        "assessor_ready": version.assessor_ready,
        "approval_reference": version.approval_reference,
        "review_note": version.review_note,
        "content_sha256": version.content_sha256,
        "published_at": version.published_at.isoformat() if version.published_at else None,
    }


def _audit(db: Session, context: HciContext, action: str, entity_id: UUID, revision: int) -> None:
    record_audit_log(
        db,
        context.admin,
        "hci.content." + action,
        "hci_content",
        entity_id=entity_id,
        details={"revision": revision},
    )


def list_instruments(
    db: Session,
    context: HciContext,
    search: str,
    module: str | None,
    active: bool | None,
    page: int,
    page_size: int,
    state: str | None = None,
):
    context.require("hci.content.view")
    latest = aliased(HciContentVersion)
    latest_id = (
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
    statement = (
        select(
            HciInstrument,
            latest.id.label("latest_id"),
            latest.label.label("latest_label"),
            latest.sequence.label("latest_sequence"),
            latest.status.label("latest_status"),
            latest.item_count.label("latest_item_count"),
        )
        .outerjoin_from(
            HciInstrument,
            latest,
            and_(latest.id == latest_id, latest.company_id == context.admin.company_id),
        )
        .where(HciInstrument.company_id == context.admin.company_id)
    )
    if search:
        statement = statement.where(
            HciInstrument.title.icontains(search, autoescape=True)
            | HciInstrument.code.icontains(search, autoescape=True)
        )
    if module:
        statement = statement.where(HciInstrument.module == module)
    if active is not None:
        statement = statement.where(HciInstrument.is_active == active)
    if state == "no_versions":
        statement = statement.where(latest.id.is_(None))
    elif state:
        statement = statement.where(latest.status == state)
    rows, meta = paged(
        db, statement.order_by(HciInstrument.code, HciInstrument.id), page, page_size
    )
    return [
        {
            **instrument_data(row[0]),
            "latest_version": None
            if row.latest_id is None
            else {
                "id": str(row.latest_id),
                "label": row.latest_label,
                "sequence": row.latest_sequence,
                "status": row.latest_status,
                "item_count": row.latest_item_count,
            },
        }
        for row in rows
    ], meta


def create_instrument(db: Session, context: HciContext, payload: InstrumentCreate) -> dict:
    context.require("hci.content.manage", company_write=True)
    instrument = HciInstrument(
        company_id=context.admin.company_id, **payload.model_dump(), is_active=True, revision=1
    )
    instrument.ai_excluded = ai_locked(instrument.code, instrument.assessment_kind)
    db.add(instrument)
    # Assign the ID before recording the audit, with the shared safe conflict handling.
    from sqlalchemy.exc import IntegrityError

    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise ApiError(
            "HCI_DUPLICATE_INSTRUMENT", "An instrument with this code already exists.", 409
        ) from None
    _audit(db, context, "instrument_created", instrument.id, 1)
    commit(db)
    return instrument_data(instrument)


def set_instrument_status(
    db: Session, context: HciContext, instrument_id: UUID, payload: InstrumentStatus
) -> dict:
    context.require("hci.content.manage", company_write=True)
    instrument = instrument_or_404(db, context, instrument_id, lock=True)
    revision_matches(instrument.revision, payload.expected_revision)
    instrument.is_active, instrument.revision = payload.is_active, instrument.revision + 1
    _audit(db, context, "instrument_status_changed", instrument.id, instrument.revision)
    commit(db)
    return instrument_data(instrument)


def list_versions(db: Session, context: HciContext, instrument_id: UUID, page: int, page_size: int):
    context.require("hci.content.view")
    instrument = instrument_or_404(db, context, instrument_id)
    statement = select(
        HciContentVersion.id,
        HciContentVersion.instrument_id,
        HciContentVersion.sequence,
        HciContentVersion.label,
        HciContentVersion.status,
        HciContentVersion.revision,
        HciContentVersion.item_count,
    ).where(
        HciContentVersion.company_id == context.admin.company_id,
        HciContentVersion.instrument_id == instrument.id,
    )
    rows, meta = paged(db, statement.order_by(HciContentVersion.sequence.desc()), page, page_size)
    return [
        {**row._asdict(), "id": str(row.id), "instrument_id": str(row.instrument_id)}
        for row in rows
    ], {
        **meta,
        "instrument": instrument_data(instrument),
    }


def create_version(
    db: Session, context: HciContext, instrument_id: UUID, payload: VersionDraft
) -> dict:
    context.require("hci.content.manage", company_write=True)
    _validate_department_references(db, context, payload)
    instrument = instrument_or_404(db, context, instrument_id, lock=True)
    if not instrument.is_active:
        raise ApiError(
            "HCI_INSTRUMENT_ARCHIVED", "Restore this instrument before creating a version.", 409
        )
    sequence = (
        db.scalar(
            select(func.max(HciContentVersion.sequence)).where(
                HciContentVersion.company_id == context.admin.company_id,
                HciContentVersion.instrument_id == instrument.id,
            )
        )
        or 0
    ) + 1
    version = HciContentVersion(
        company_id=context.admin.company_id,
        instrument_id=instrument.id,
        sequence=sequence,
        label=payload.label,
        source_metadata=payload.source.model_dump(mode="json"),
        items=[item.model_dump(mode="json") for item in payload.items],
        item_count=len(payload.items),
        revision=1,
        status="draft",
        assessor_ready=False,
        created_by_admin_user_id=context.admin.id,
    )
    db.add(version)
    db.flush()
    _audit(db, context, "version_created", version.id, 1)
    commit(db)
    return version_data(version)


def read_version(db: Session, context: HciContext, version_id: UUID) -> dict:
    context.require("hci.content.view")
    version = version_or_404(db, context, version_id)
    return {
        **version_data(version),
        "instrument": instrument_data(instrument_or_404(db, context, version.instrument_id)),
    }


def read_questions(db: Session, context: HciContext, version_id: UUID, page: int, page_size: int):
    context.require("hci.content.view")
    version = version_or_404(db, context, version_id, items=True)
    start = (page - 1) * page_size
    return version.items[start : start + page_size], {
        "page": page,
        "page_size": page_size,
        "total": version.item_count,
        "total_pages": (version.item_count + page_size - 1) // page_size,
        "revision": version.revision,
    }


def read_editor(db: Session, context: HciContext, version_id: UUID) -> dict:
    context.require("hci.content.manage", company_write=True)
    version = version_or_404(db, context, version_id, items=True)
    references = {
        UUID(identity) for item in version.items for identity in item.get("department_ids", [])
    }
    departments = (
        list(
            db.execute(
                select(Team.id, Team.name).where(
                    Team.company_id == context.admin.company_id,
                    Team.id.in_(references),
                )
            ).all()
        )
        if references
        else []
    )
    return {
        **version_data(version),
        "items": version.items,
        "departments": [{"id": str(identity), "name": name} for identity, name in departments],
    }


def _validate_department_references(db, context, payload):
    references = {identity for item in payload.items for identity in item.department_ids}
    if references:
        found = set(
            db.scalars(
                select(Team.id).where(
                    Team.company_id == context.admin.company_id,
                    Team.id.in_(references),
                )
            )
        )
        if found != references:
            raise ApiError(
                "HCI_QUESTION_DEPARTMENT_NOT_FOUND",
                "Question restrictions must reference departments in this company.",
                422,
            )


def edit_version(
    db: Session, context: HciContext, version_id: UUID, payload: VersionUpdate
) -> dict:
    context.require("hci.content.manage", company_write=True)
    version = version_or_404(db, context, version_id, lock=True)
    revision_matches(version.revision, payload.expected_revision)
    if version.status != "draft":
        raise ApiError(
            "HCI_VERSION_FROZEN",
            "Only a draft can be edited. Create a new version for published content.",
            409,
        )
    _validate_department_references(db, context, payload)
    version.label, version.source_metadata = payload.label, payload.source.model_dump(mode="json")
    version.items = [item.model_dump(mode="json") for item in payload.items]
    version.item_count, version.assessor_ready = len(payload.items), False
    version.revision += 1
    _audit(db, context, "draft_updated", version.id, version.revision)
    commit(db)
    return version_data(version)


def _preparation(db: Session, context: HciContext, version: HciContentVersion) -> None:
    from app.services.hci_assets import asset_path

    references = {
        item["stimulus_asset_id"] for item in version.items if item.get("stimulus_asset_id")
    }
    references.update(
        item["audio_asset_id"] for item in version.items if item.get("audio_asset_id")
    )
    references.update(
        choice["stimulus_asset_id"]
        for item in version.items
        for choice in item.get("choices", [])
        if choice.get("stimulus_asset_id")
    )
    assets = (
        db.scalars(
            select(HciContentAsset).where(
                HciContentAsset.company_id == context.admin.company_id,
                HciContentAsset.instrument_id == version.instrument_id,
                HciContentAsset.id.in_([UUID(value) for value in references]),
            )
        ).all()
        if references
        else []
    )
    available = {
        str(asset.id)
        for asset in assets
        if asset_path(asset).is_file() and asset_path(asset).stat().st_size == asset.byte_size
    }
    problems = preparation_problems(version.source_metadata, version.items, available)
    types = {str(asset.id): asset.content_type for asset in assets}
    for item in version.items:
        if item.get("audio_asset_id") and types.get(item["audio_asset_id"]) != "audio/wav":
            problems.append("An audio stimulus must reference verified PCM WAV source audio.")
        figure_ids = [item.get("stimulus_asset_id")] + [
            choice.get("stimulus_asset_id") for choice in item.get("choices", [])
        ]
        if any(
            identity and not types.get(identity, "").startswith("image/") for identity in figure_ids
        ):
            problems.append("A source figure must reference verified image content.")
    if not version.assessor_ready:
        problems.append("A restricted scoring package must be reviewed for this draft.")
    if problems:
        raise ApiError(
            "HCI_CONTENT_INCOMPLETE",
            "Complete the source review before continuing. " + " ".join(problems),
            422,
            details={"problems": problems},
        )


def transition(
    db: Session,
    context: HciContext,
    version_id: UUID,
    action: str,
    expected_revision: int,
    review_note: str = "",
    approval: PublishInput | None = None,
) -> dict:
    context.require(
        "hci.content.manage" if action == "submit" else "hci.content.publish", company_write=True
    )
    version = version_or_404(
        db, context, version_id, lock=True, items=action in {"submit", "approve", "publish"}
    )
    revision_matches(version.revision, expected_revision)
    expected = {
        "submit": "draft",
        "return": "in_review",
        "publish": "in_review",
        "approve": "in_review",
        "retire": "published",
    }
    if version.status != expected[action] and not (
        action in {"return", "publish"} and version.status == "approved"
    ):
        raise ApiError(
            "HCI_INVALID_TRANSITION",
            "This action is not available for the current version state.",
            409,
        )
    if action in {"submit", "approve", "publish"}:
        instrument = instrument_or_404(db, context, version.instrument_id, lock=True)
        if not instrument.is_active:
            raise ApiError(
                "HCI_INSTRUMENT_ARCHIVED", "Restore this instrument before reviewing content.", 409
            )
        _preparation(db, context, version)
    if action in {"approve", "publish"}:
        if version.source_metadata.get("bank_type") == "expanded_technical":
            from app.domain.hci.blueprint import has_complete_bank_form
            from app.services.hci_governance import active_catalog

            blueprints = active_catalog(db, context.admin.company_id)["configuration"]["blueprints"]
            try:
                complete = has_complete_bank_form(version.items, blueprints)
            except ValueError as error:
                raise ApiError("HCI_TECHNICAL_COVERAGE_REVIEW", str(error), 422) from None
            if not complete:
                raise ApiError(
                    "HCI_TECHNICAL_BANK_INCOMPLETE",
                    "This bank cannot supply any complete60-question form under an active reviewed blueprint. Check category, difficulty, duplicate questions and audience restrictions before approval/publication.",
                    422,
                )
        if (
            approval is None
            or not approval.rights_confirmed
            or not approval.source_fidelity_confirmed
        ):
            raise ApiError(
                "HCI_SOURCE_REVIEW_REQUIRED",
                "Confirm source fidelity and usage rights before publishing.",
                422,
            )
        version.approval_reference = approval.approval_reference
        version.reviewed_by_admin_user_id = context.admin.id
        if action == "publish":
            version.published_at = datetime.now(UTC)
        version.content_sha256 = content_fingerprint(version.source_metadata, version.items)
    version.status = {
        "submit": "in_review",
        "return": "draft",
        "publish": "published",
        "approve": "approved",
        "retire": "retired",
    }[action]
    version.review_note = review_note or None
    if action == "return":
        version.approval_reference = None
        version.reviewed_by_admin_user_id = None
        version.content_sha256 = None
    version.revision += 1
    _audit(db, context, action, version.id, version.revision)
    commit(db)
    return version_data(version)


def clone_version(db: Session, context: HciContext, version_id: UUID, label: str) -> dict:
    context.require("hci.content.manage", company_write=True)
    version = version_or_404(db, context, version_id, items=True)
    # Source figures are immutable and instrument-owned, so the same IDs remain valid.
    # Restricted material needs a new explicit review/upload; no silent key copying.
    payload = VersionDraft.model_validate(
        {"label": label, "source": version.source_metadata, "items": version.items}
    )
    return create_version(db, context, version.instrument_id, payload)


def save_assessor(
    db: Session,
    context: HciContext,
    version_id: UUID,
    expected_revision: int,
    payload: AssessorDefinition,
) -> dict:
    context.require("hci.assessor.manage", company_write=True)
    version = version_or_404(db, context, version_id, lock=True, items=True)
    revision_matches(version.revision, expected_revision)
    if version.status != "draft":
        raise ApiError("HCI_VERSION_FROZEN", "Restricted material can only change in a draft.", 409)
    definition = payload.model_dump(mode="json")
    if not assessor_matches(version.items, definition["answer_keys"]):
        raise ApiError(
            "HCI_INVALID_SCORING_PACKAGE",
            "Scoring keys must match the draft's source items and choices.",
            422,
        )
    material = db.scalar(
        select(HciAssessorMaterial).where(
            HciAssessorMaterial.version_id == version.id,
            HciAssessorMaterial.company_id == context.admin.company_id,
        )
    )
    if material is None:
        material = HciAssessorMaterial(company_id=context.admin.company_id, version_id=version.id)
        db.add(material)
    material.encrypted_payload = encrypt_assessor(definition, context.admin.company_id, version.id)
    material.updated_by_admin_user_id = context.admin.id
    version.assessor_ready = True
    version.revision += 1
    _audit(db, context, "assessor_reviewed", version.id, version.revision)
    commit(db)
    return {"version_id": str(version.id), "assessor_ready": True, "revision": version.revision}


def read_assessor(db: Session, context: HciContext, version_id: UUID) -> dict:
    context.require("hci.assessor.view")
    version = version_or_404(db, context, version_id)
    material = db.scalar(
        select(HciAssessorMaterial)
        .options(undefer(HciAssessorMaterial.encrypted_payload))
        .where(
            HciAssessorMaterial.version_id == version.id,
            HciAssessorMaterial.company_id == context.admin.company_id,
        )
    )
    if material is None:
        raise ApiError("HCI_ASSESSOR_NOT_FOUND", "No restricted material has been uploaded.", 404)
    try:
        definition = decrypt_assessor(
            material.encrypted_payload, context.admin.company_id, version.id
        )
    except RuntimeError:
        raise ApiError(
            "HCI_ASSESSOR_UNAVAILABLE",
            "Restricted material could not be read. Contact the owner.",
            503,
        ) from None
    _audit(db, context, "assessor_read", version.id, version.revision)
    commit(db)
    return {
        "version_id": str(version.id),
        "revision": version.revision,
        "needs_review": not version.assessor_ready,
        **definition,
    }
