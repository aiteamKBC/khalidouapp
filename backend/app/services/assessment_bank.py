"""Spec 013 — subjects, the shared test bank, editor, answer keys, publish, copy.

Owner: agent E. Contract: specs/013-employee-assessments/contracts.md section 5.

Workflow for these screens is draft -> preview -> publish -> retire. Editing a
published test creates a new draft version; attempts keep their own version.
Answer keys stay encrypted in ``hci_assessor_materials`` and are never logged;
the old multi-approver ceremony of ``hci_content.transition`` is not used here.
"""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from pydantic import Field, StringConstraints, model_validator
from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased, undefer

from app.core.exceptions import ApiError
from app.core.hci_content_identity import content_fingerprint
from app.core.hci_encryption import decrypt_assessor, encrypt_assessor
from app.core.hci_private import seal, unseal
from app.domain.assessments import bank_rules, families
from app.domain.hci import projection
from app.domain.hci.scoring import validate_rules
from app.models import AdminUser, Team, TeamOwner
from app.models.assessments import AssessmentSubject
from app.models.hci_content import (
    HciAssessorMaterial,
    HciContentAsset,
    HciContentVersion,
    HciInstrument,
)
from app.models.hci_delivery import HciScoringDefinition
from app.schemas.assessments import SubjectInput, SubjectUpdate, TestCreate, TestMetadata
from app.schemas.hci_content import AnswerKey, ContentItem, Passage, VersionDraft
from app.schemas.hci_foundation import HciInput
from app.services.assessment_access import (
    AssessmentAccess,
    content_withheld,
    require_content_visible,
    withheld_instrument_ids,
)
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, revision_matches
from app.services.permissions import HR_AUTHORITY_ROLES, TEAM_MANAGER

MAX_VERSIONS_SHOWN = 50
DEFAULT_METHOD = "Auto-scored against the answer key."
Code = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=40, pattern=r"^[A-Z][A-Z0-9_-]*$"
    ),
]


# ---- request bodies owned by this module ---------------------------------


class MetadataUpdate(TestMetadata):
    expected_revision: int = Field(ge=1)


class DraftSave(HciInput):
    """The whole editable draft. ``expected_revision`` is the latest version's
    revision (0 when the test has no version yet)."""

    expected_revision: int = Field(ge=0)
    label: str = Field(default="", max_length=80)
    instructions: str = Field(default="", max_length=20000)
    # None keeps the stored Arabic text: an editor that does not send it never erases it.
    instructions_ar: str | None = Field(default=None, max_length=20000)
    title_ar: str | None = Field(default=None, max_length=240)
    passages: list[Passage] = Field(default_factory=list, max_length=50)
    items: list[ContentItem] = Field(default_factory=list, max_length=400)


class ItemSetting(HciInput):
    """Per-question scoring, sealed with the keys: weight (default 1) and, for a
    written question, the marking guide (what a good answer contains)."""

    item_id: str = Field(min_length=1, max_length=120)
    weight: int = Field(default=1, ge=1, le=bank_rules.MAX_WEIGHT)
    marking_guide: str = Field(default="", max_length=bank_rules.MAX_GUIDE_LENGTH)


class KeysSave(HciInput):
    expected_revision: int = Field(ge=1)
    answer_keys: list[AnswerKey] = Field(default_factory=list, max_length=400)
    scoring_methodology: str = Field(default="", max_length=100000)
    rubric: str = Field(default="", max_length=100000)
    # None keeps the stored weights and guides: an older editor never erases them.
    item_settings: list[ItemSetting] | None = Field(default=None, max_length=400)

    @model_validator(mode="after")
    def unique(self):
        if len({key.item_id for key in self.answer_keys}) != len(self.answer_keys):
            raise ValueError("Each question has at most one answer key.")
        if self.item_settings is not None and len(
            {entry.item_id for entry in self.item_settings}
        ) != len(self.item_settings):
            raise ValueError("Each question has at most one weight and marking guide.")
        return self


def item_settings_of(package: dict) -> dict[str, dict]:
    """``{item_id: {"weight": int, "marking_guide": str}}`` from a key package."""
    return {
        entry["item_id"]: {
            "weight": int(entry.get("weight", 1) or 1),
            "marking_guide": entry.get("marking_guide", ""),
        }
        for entry in package.get("item_settings", [])
    }


class CopyInput(HciInput):
    code: Code
    title: str | None = Field(default=None, min_length=1, max_length=240)


class RevisionBody(HciInput):
    expected_revision: int = Field(ge=1)


# ---- helpers -------------------------------------------------------------


def _now() -> datetime:
    return datetime.now(UTC)


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    return (value if value.tzinfo else value.replace(tzinfo=UTC)).isoformat()


def _audit(db: Session, access: AssessmentAccess, action: str, entity_id: UUID, **details) -> None:
    # Only identifiers and counters: never question text, keys or answers.
    record_audit_log(
        db,
        access.admin,
        "assessments.bank." + action,
        "hci_content",
        entity_id=entity_id,
        details=details,
    )


def _float(value: Decimal | None) -> float | None:
    return None if value is None else float(value)


def instrument_or_404(
    db: Session, company_id: UUID, instrument_id: UUID, *, lock: bool = False
) -> HciInstrument:
    statement = select(HciInstrument).where(
        HciInstrument.id == instrument_id, HciInstrument.company_id == company_id
    )
    row = db.scalar(statement.with_for_update() if lock else statement)
    if row is None:
        raise ApiError("ASSESSMENT_TEST_NOT_FOUND", "Test was not found.", 404)
    return row


def bank_instrument(
    db: Session, access: AssessmentAccess, instrument_id: UUID, *, lock: bool = False
) -> HciInstrument:
    """A test as the bank shows it to this admin.

    Owner decision 2026-12-13: HR (and General Admin) see every test; a team
    leader sees only the tests he wrote. Anyone else's test is "not found" for
    him, so he cannot read, preview, copy, edit or list its people.
    """
    instrument = instrument_or_404(db, access.admin.company_id, instrument_id, lock=lock)
    if not access.is_hr and not access.wrote(instrument):
        raise ApiError("ASSESSMENT_TEST_NOT_FOUND", "Test was not found.", 404)
    return instrument


def _versions(db: Session, company_id: UUID, instrument_id: UUID) -> list[HciContentVersion]:
    return list(
        db.scalars(
            select(HciContentVersion)
            .where(
                HciContentVersion.company_id == company_id,
                HciContentVersion.instrument_id == instrument_id,
            )
            .order_by(HciContentVersion.sequence.desc())
            .limit(MAX_VERSIONS_SHOWN)
        )
    )


def _version(
    db: Session,
    company_id: UUID,
    instrument_id: UUID,
    version_id: UUID,
    *,
    items: bool = False,
    lock: bool = False,
) -> HciContentVersion:
    statement = select(HciContentVersion).where(
        HciContentVersion.id == version_id,
        HciContentVersion.company_id == company_id,
        HciContentVersion.instrument_id == instrument_id,
    )
    if items:
        statement = statement.options(undefer(HciContentVersion.items))
    row = db.scalar(statement.with_for_update() if lock else statement)
    if row is None:
        raise ApiError("ASSESSMENT_VERSION_NOT_FOUND", "Test version was not found.", 404)
    return row


def _current(versions: list[HciContentVersion]) -> HciContentVersion | None:
    """The version the editor shows: the latest draft, else the published one."""
    if not versions:
        return None
    if bank_rules.is_draft(versions[0].status):
        return versions[0]
    published = next((v for v in versions if v.status == "published"), None)
    return published or versions[0]


def _state(versions: list[HciContentVersion]) -> str:
    if any(v.status == "published" for v in versions):
        return "published"
    if versions and versions[0].status == "retired":
        return "retired"
    return "draft"


def _public_status(status: str) -> str:
    return "draft" if bank_rules.is_draft(status) else status


def require_edit(access: AssessmentAccess, instrument: HciInstrument) -> None:
    access.require_leader_or_hr()
    if not access.can_edit(instrument):
        raise ApiError(
            "ASSESSMENT_EDIT_FORBIDDEN",
            "Only HR or the person who wrote this test can edit it.",
            403,
        )


def require_keys(access: AssessmentAccess, instrument: HciInstrument, status: str) -> None:
    if not access.can_view_keys(instrument, _public_status(status)):
        raise ApiError(
            "ASSESSMENT_KEYS_FORBIDDEN", "You cannot see the answer keys of this test.", 403
        )


def _material(db: Session, company_id: UUID, version_id: UUID) -> HciAssessorMaterial | None:
    return db.scalar(
        select(HciAssessorMaterial)
        .options(undefer(HciAssessorMaterial.encrypted_payload))
        .where(
            HciAssessorMaterial.company_id == company_id,
            HciAssessorMaterial.version_id == version_id,
        )
    )


def read_key_package(db: Session, company_id: UUID, version_id: UUID) -> dict:
    """Decrypted answer keys for internal use. Callers enforce who may see them."""
    material = _material(db, company_id, version_id)
    if material is None:
        return {"scoring_methodology": "", "rubric": "", "answer_keys": []}
    try:
        return decrypt_assessor(material.encrypted_payload, company_id, version_id)
    except RuntimeError:
        raise ApiError(
            "ASSESSMENT_KEYS_UNAVAILABLE",
            "Answer keys could not be read. Contact the owner.",
            503,
        ) from None


def write_key_package(
    db: Session, access: AssessmentAccess, version: HciContentVersion, package: dict
) -> None:
    material = _material(db, version.company_id, version.id)
    if material is None:
        material = HciAssessorMaterial(company_id=version.company_id, version_id=version.id)
        db.add(material)
    material.encrypted_payload = encrypt_assessor(package, version.company_id, version.id)
    material.updated_by_admin_user_id = access.admin.id


def _key_map(package: dict) -> dict:
    return {entry["item_id"]: entry["answer"] for entry in package.get("answer_keys", [])}


def keys_complete(items: list[dict], keys: dict) -> bool:
    return all(
        item["original_id"] in keys
        and bank_rules.key_problem(item, keys[item["original_id"]]) is None
        for item in items
        if item["kind"] in bank_rules.OBJECTIVE_KINDS
    )


def _asset_refs(items: list[dict]) -> set[str]:
    refs = set()
    for item in items:
        for value in [item.get("stimulus_asset_id"), item.get("audio_asset_id")] + [
            choice.get("stimulus_asset_id") for choice in item.get("choices", [])
        ]:
            if value:
                refs.add(str(value))
    return refs


def _available_assets(db: Session, company_id: UUID, instrument_id: UUID, refs: set[str]):
    from app.services.hci_assets import asset_path

    if not refs:
        return set()
    try:
        identities = [UUID(value) for value in refs]
    except ValueError:
        return set()
    assets = db.scalars(
        select(HciContentAsset).where(
            HciContentAsset.company_id == company_id,
            HciContentAsset.instrument_id == instrument_id,
            HciContentAsset.id.in_(identities),
        )
    ).all()
    available = set()
    for asset in assets:
        try:
            path = asset_path(asset)
        except ApiError:
            continue
        if path.is_file() and path.stat().st_size == asset.byte_size:
            available.add(str(asset.id))
    return available


def _names(db: Session, company_id: UUID, admin_ids: set) -> dict:
    admin_ids = {value for value in admin_ids if value}
    if not admin_ids:
        return {}
    return dict(
        db.execute(
            select(AdminUser.id, AdminUser.name).where(
                AdminUser.company_id == company_id, AdminUser.id.in_(admin_ids)
            )
        ).all()
    )


def _subject_ref(db: Session, company_id: UUID, subject_id: UUID | None):
    if subject_id is None:
        return None
    row = db.scalar(
        select(AssessmentSubject).where(
            AssessmentSubject.id == subject_id, AssessmentSubject.company_id == company_id
        )
    )
    if row is None:
        raise ApiError("ASSESSMENT_SUBJECT_NOT_FOUND", "Subject was not found.", 422)
    return row


def _team_ids(db: Session, company_id: UUID, instrument_id: UUID) -> list[str]:
    """``target_team_ids``: the teams of the test's active team-mapping rule
    (owner request 13 Dec: team mapping became an "on request" assignment rule)."""
    from app.services import assessment_rules

    rule = assessment_rules.team_mapping_rule(db, company_id, instrument_id)
    return (assessment_rules.mapped_team_ids(rule) or []) if rule is not None else []


# ---- subjects ------------------------------------------------------------


def subject_data(row: AssessmentSubject) -> dict:
    return {
        "id": str(row.id),
        "code": row.code,
        "name": row.name,
        "name_ar": row.name_ar,
        "is_active": row.is_active,
        "revision": row.revision,
    }


def list_subjects(db: Session, access: AssessmentAccess, active: bool | None) -> list[dict]:
    access.require_leader_or_hr()
    statement = select(AssessmentSubject).where(
        AssessmentSubject.company_id == access.admin.company_id
    )
    if active is not None:
        statement = statement.where(AssessmentSubject.is_active == active)
    # Bounded: a company has a handful of subjects.
    rows = db.scalars(statement.order_by(AssessmentSubject.code).limit(500))
    return [subject_data(row) for row in rows]


def create_subject(db: Session, access: AssessmentAccess, payload: SubjectInput) -> dict:
    # Spec section 2: "HR or team leaders write the levels".
    access.require_leader_or_hr()
    row = AssessmentSubject(
        company_id=access.admin.company_id,
        code=payload.code,
        name=payload.name.strip(),
        name_ar=payload.name_ar.strip(),
        is_active=True,
        created_by_admin_user_id=access.admin.id,
        revision=1,
    )
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise ApiError(
            "ASSESSMENT_SUBJECT_EXISTS", "A subject with this code exists.", 409
        ) from None
    record_audit_log(
        db, access.admin, "assessments.subject.created", "assessment_subject", entity_id=row.id
    )
    commit(db)
    return subject_data(row)


def update_subject(
    db: Session, access: AssessmentAccess, subject_id: UUID, payload: SubjectUpdate
) -> dict:
    access.require_leader_or_hr()
    row = db.scalar(
        select(AssessmentSubject)
        .where(
            AssessmentSubject.id == subject_id,
            AssessmentSubject.company_id == access.admin.company_id,
        )
        .with_for_update()
    )
    if row is None:
        raise ApiError("ASSESSMENT_SUBJECT_NOT_FOUND", "Subject was not found.", 404)
    revision_matches(row.revision, payload.expected_revision)
    if payload.name is not None:
        row.name = payload.name.strip()
    if payload.name_ar is not None:
        row.name_ar = payload.name_ar.strip()
    if payload.is_active is not None:
        row.is_active = payload.is_active
    row.revision += 1
    record_audit_log(
        db, access.admin, "assessments.subject.updated", "assessment_subject", entity_id=row.id
    )
    commit(db)
    return subject_data(row)


# ---- bank list -----------------------------------------------------------


def list_bank(
    db: Session,
    access: AssessmentAccess,
    *,
    search: str = "",
    subject_id: UUID | None = None,
    track: str | None = None,
    kind: str | None = None,
    state: str | None = None,
    level: int | None = None,
    mine: bool = False,
    page: int = 1,
    page_size: int = 25,
):
    access.require_leader_or_hr()
    company = access.admin.company_id
    latest = aliased(HciContentVersion)
    latest_id = (
        select(HciContentVersion.id)
        .where(
            HciContentVersion.instrument_id == HciInstrument.id,
            HciContentVersion.company_id == company,
        )
        .order_by(HciContentVersion.sequence.desc())
        .limit(1)
        .correlate(HciInstrument)
        .scalar_subquery()
    )
    published = (
        exists()
        .where(
            HciContentVersion.instrument_id == HciInstrument.id,
            HciContentVersion.company_id == company,
            HciContentVersion.status == "published",
        )
        .correlate(HciInstrument)
    )
    author = aliased(AdminUser)
    statement = (
        select(
            HciInstrument,
            latest.status.label("latest_status"),
            latest.item_count.label("item_count"),
            published.label("is_published"),
            AssessmentSubject.name.label("subject_name"),
            author.name.label("author_name"),
        )
        .select_from(HciInstrument)
        .outerjoin(latest, and_(latest.id == latest_id, latest.company_id == company))
        .outerjoin(
            AssessmentSubject,
            and_(
                AssessmentSubject.id == HciInstrument.subject_id,
                AssessmentSubject.company_id == company,
            ),
        )
        .outerjoin(
            author,
            and_(author.id == HciInstrument.author_admin_user_id, author.company_id == company),
        )
        .where(HciInstrument.company_id == company)
    )
    if search:
        statement = statement.where(
            HciInstrument.title.icontains(search, autoescape=True)
            | HciInstrument.code.icontains(search, autoescape=True)
        )
    if subject_id:
        statement = statement.where(HciInstrument.subject_id == subject_id)
    if track:
        statement = statement.where(HciInstrument.track == track)
    if kind:
        statement = statement.where(HciInstrument.assessment_kind == kind)
    if level is not None:
        statement = statement.where(HciInstrument.level == level)
    if mine or not access.is_hr:
        # A team leader's bank is the tests he wrote (owner decision 2026-12-13).
        statement = statement.where(HciInstrument.author_admin_user_id == access.admin.id)
    if state == "published":
        statement = statement.where(published)
    elif state == "retired":
        statement = statement.where(~published, latest.status == "retired")
    elif state == "draft":
        statement = statement.where(
            ~published, or_(latest.status.is_(None), latest.status != "retired")
        )
    total = db.scalar(select(func.count()).select_from(statement.order_by(None).subquery())) or 0
    rows = db.execute(
        statement.order_by(HciInstrument.code, HciInstrument.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    meta = {
        "page": page,
        "page_size": page_size,
        "total": total,
        "total_pages": (total + page_size - 1) // page_size,
    }
    withheld = withheld_instrument_ids(db, access, [row[0] for row in rows])
    from app.services import assessment_rules

    phrases = assessment_rules.audience_phrases(db, company, [row[0].id for row in rows])
    result = []
    for row in rows:
        instrument = row[0]
        if row.is_published:
            row_state = "published"
        elif row.latest_status == "retired":
            row_state = "retired"
        else:
            row_state = "draft"
        result.append(
            {
                "instrument_id": str(instrument.id),
                "code": instrument.code,
                "title": instrument.title,
                "subject": {"id": str(instrument.subject_id), "name": row.subject_name}
                if instrument.subject_id
                else None,
                "level": instrument.level,
                "track": instrument.track,
                "kind": instrument.assessment_kind,
                "family": instrument.family,
                "show_sections": bool(instrument.show_sections),
                "exam_exit_limit": instrument.exam_exit_limit,
                "state": row_state,
                "has_draft": bool(row.is_published and bank_rules.is_draft(row.latest_status)),
                "author": {"id": str(instrument.author_admin_user_id), "name": row.author_name}
                if instrument.author_admin_user_id
                else None,
                "can_edit": access.can_edit(instrument),
                "content_withheld": instrument.id in withheld,
                # Active assignment rules, e.g. "Sales and Support; Everyone" or "Not assigned".
                "audience_phrase": phrases.get(instrument.id, assessment_rules.NOT_ASSIGNED),
                "item_count": row.item_count or 0,
                "updated_at": _iso(instrument.updated_at),
                "revision": instrument.revision,
            }
        )
    return result, meta


# ---- create, read, metadata ----------------------------------------------


def _check_teams(db: Session, company_id: UUID, team_ids: list[UUID]) -> None:
    if not team_ids:
        return
    found = set(
        db.scalars(
            select(Team.id).where(
                Team.company_id == company_id,
                Team.id.in_(set(team_ids)),
                Team.status == "active",
            )
        )
    )
    if found != set(team_ids):
        raise ApiError("ASSESSMENT_TEAM_NOT_FOUND", "Choose active teams of this company.", 422)


def _replace_targets(
    db: Session, access: AssessmentAccess, instrument: HciInstrument, team_ids: list[UUID]
) -> None:
    """Team targets from the editor: kept as one "on request" assignment rule.

    HR only (never for leaders), as before. Ending the rule (empty list) never
    cancels a request or an attempt already made.
    """
    from app.services import assessment_rules

    access.require_hr()
    _check_teams(db, access.admin.company_id, team_ids)
    assessment_rules.set_team_mapping(db, access, instrument, list(team_ids))


MARKER_LIMIT = 200


def list_markers(db: Session, access: AssessmentAccess) -> list[dict]:
    """People a test can name as its marker: active HR / general admins and
    active team leaders of the company. Id, name and role only."""
    access.require_leader_or_hr()
    company = access.admin.company_id
    leads_a_team = (
        exists()
        .where(
            TeamOwner.admin_user_id == AdminUser.id,
            Team.id == TeamOwner.team_id,
            Team.company_id == company,
            Team.status == "active",
        )
        .correlate(AdminUser)
    )
    hr = or_(AdminUser.role.in_(HR_AUTHORITY_ROLES), AdminUser.is_super_admin.is_(True))
    rows = db.execute(
        select(AdminUser.id, AdminUser.name, hr.label("is_hr"))
        .where(
            AdminUser.company_id == company,
            AdminUser.status == "active",
            or_(hr, and_(AdminUser.role == TEAM_MANAGER, leads_a_team)),
        )
        .order_by(AdminUser.name, AdminUser.id)
        .limit(MARKER_LIMIT)
    ).all()
    return [
        {"id": str(row.id), "name": row.name, "role": "hr" if row.is_hr else "team_owner"}
        for row in rows
    ]


def _check_marker(db: Session, company_id: UUID, marker_id: UUID | None) -> None:
    if marker_id is None:
        return
    found = db.scalar(
        select(AdminUser.id).where(
            AdminUser.id == marker_id,
            AdminUser.company_id == company_id,
            AdminUser.status == "active",
        )
    )
    if found is None:
        raise ApiError("ASSESSMENT_MARKER_NOT_FOUND", "Choose an active admin as marker.", 422)


def _guides(package: dict) -> dict[str, str]:
    return {key: value["marking_guide"] for key, value in item_settings_of(package).items()}


def _check_marking_change(
    db: Session, access: AssessmentAccess, instrument: HciInstrument, before: str
) -> None:
    """AI marking is chosen only when every written question has a marking guide.

    Switching to or from AI marking is audit-logged (owner decision 14 Dec).
    """
    after = instrument.marker_mode
    if before == after or "ai" not in (before, after):
        return
    db.flush()
    if after == "ai":
        versions = _versions(db, instrument.company_id, instrument.id)
        if versions:
            version = _version(db, instrument.company_id, instrument.id, versions[0].id, items=True)
            package = read_key_package(db, instrument.company_id, version.id)
            problems = bank_rules.ai_marking_problems(version.items or [], _guides(package))
            if problems:
                missing = ", ".join(problem["item_id"] for problem in problems)
                raise ApiError(
                    "ASSESSMENT_AI_MARKING_NOT_READY",
                    "AI marking needs a marking guide for every written question. "
                    f"Add one in Answer keys for: {missing}.",
                    422,
                    details={"problems": problems},
                )
    record_audit_log(
        db,
        access.admin,
        "assessment_marking_changed",
        "hci_instrument",
        entity_id=instrument.id,
        details={"from": before, "to": after},
    )


def _apply_metadata(
    db: Session, access: AssessmentAccess, instrument: HciInstrument, payload: TestMetadata
) -> None:
    fields = payload.model_fields_set
    company = access.admin.company_id
    targets = payload.target_team_ids if "target_team_ids" in fields else None
    if targets is not None and not access.is_hr:
        # Mapping is HR-only. A leader may echo the current mapping back
        # unchanged; any change is refused before anything is written.
        if {str(value) for value in targets} != set(_team_ids(db, company, instrument.id)):
            access.require_hr()
        targets = None
    if "subject_id" in fields:
        _subject_ref(db, company, payload.subject_id)
        instrument.subject_id = payload.subject_id
    if "marker_admin_user_id" in fields:
        _check_marker(db, company, payload.marker_admin_user_id)
        instrument.marker_admin_user_id = payload.marker_admin_user_id
    marking_before = instrument.marker_mode
    for name in ("title", "track", "assessment_kind", "marker_mode"):
        if name in fields and getattr(payload, name) is not None:
            setattr(instrument, name, getattr(payload, name))
    _check_marking_change(db, access, instrument, marking_before)
    if "assessment_kind" in fields:
        _follow_kind(instrument)
    if "level" in fields:
        instrument.level = payload.level
    if "time_limit_minutes" in fields:
        instrument.time_limit_minutes = payload.time_limit_minutes
    if "pass_mark" in fields and payload.pass_mark is not None:
        instrument.pass_mark = Decimal(str(payload.pass_mark)).quantize(Decimal("0.1"))
    if "languages" in fields and payload.languages is not None:
        instrument.languages = list(dict.fromkeys(payload.languages))
    if "show_sections" in fields and payload.show_sections is not None:
        instrument.show_sections = payload.show_sections
    _apply_exit_limit(instrument, payload, fields)
    if targets is not None:
        _replace_targets(db, access, instrument, targets)


def _follow_kind(instrument: HciInstrument) -> None:
    """After a change of kind: an exam has no family, well-being is never sent to the AI."""
    kind = instrument.assessment_kind
    if kind in families.NO_FAMILY_KINDS:
        instrument.family = instrument.family_group = None
    elif instrument.family is None:
        instrument.family, instrument.family_group = families.new_test_family(kind)
    if families.ai_locked(instrument.code, kind):
        instrument.ai_excluded = True


def _apply_exit_limit(instrument: HciInstrument, payload: TestMetadata, fields: set) -> None:
    """Spec 021: only exam, reasoning and conduct tests may force a submit."""
    allowed = instrument.assessment_kind in bank_rules.EXIT_LIMIT_KINDS
    if "exam_exit_limit" in fields:
        if payload.exam_exit_limit is not None and not allowed:
            raise ApiError(
                "ASSESSMENT_EXIT_LIMIT_NOT_ALLOWED",
                "Only exam, reasoning and conduct tests can submit after leaving the page.",
                422,
            )
        instrument.exam_exit_limit = payload.exam_exit_limit
    if not allowed:
        instrument.exam_exit_limit = None


def new_instrument(
    db: Session,
    access: AssessmentAccess,
    *,
    code: str,
    title: str,
    track: str,
    kind: str,
    copied_from: HciInstrument | None = None,
) -> HciInstrument:
    """A new test authored by the caller. 409 when the code is taken."""
    if code in {"ADHD", "SAD"}:
        raise ApiError("ASSESSMENT_CODE_RESERVED", "This code is reserved.", 422)
    module, classification = bank_rules.storage_for(kind)
    if copied_from is not None:
        module, classification = copied_from.module, copied_from.classification
    instrument = HciInstrument(
        company_id=access.admin.company_id,
        code=code,
        title=title.strip(),
        module=module,
        classification=classification,
        is_active=True,
        revision=1,
        track=track,
        assessment_kind=kind,
        pass_mark=Decimal("8.0"),
        languages=["en"],
        marker_mode="auto",
        # Spec 020: exams show section names by default, surveys do not.
        show_sections=bank_rules.default_show_sections(kind),
        exam_exit_limit=bank_rules.default_exam_exit_limit(kind),
        author_admin_user_id=access.admin.id,
    )
    instrument.family, instrument.family_group = families.new_test_family(kind)
    instrument.ai_excluded = families.ai_locked(code, kind)
    if copied_from is not None:
        instrument.family = copied_from.family
        instrument.family_group = copied_from.family_group
        instrument.ai_excluded = instrument.ai_excluded or bool(copied_from.ai_excluded)
        instrument.report_settings = copied_from.report_settings
        instrument.copied_from_instrument_id = copied_from.id
        instrument.subject_id = copied_from.subject_id
        instrument.level = copied_from.level
        instrument.pass_mark = copied_from.pass_mark
        instrument.time_limit_minutes = copied_from.time_limit_minutes
        instrument.languages = list(copied_from.languages or ["en"])
        instrument.marker_mode = copied_from.marker_mode
        instrument.show_sections = bool(copied_from.show_sections)
        instrument.exam_exit_limit = copied_from.exam_exit_limit
    db.add(instrument)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise ApiError(
            "ASSESSMENT_CODE_EXISTS", "A test with this code already exists.", 409
        ) from None
    return instrument


def create_test(db: Session, access: AssessmentAccess, payload: TestCreate) -> dict:
    access.require_leader_or_hr()
    if payload.target_team_ids and not access.is_hr:
        # Documented choice: refuse the whole create rather than half-apply it.
        access.require_hr()
    instrument = new_instrument(
        db,
        access,
        code=payload.code,
        title=payload.title,
        track=payload.track,
        kind=payload.assessment_kind,
    )
    _apply_metadata(db, access, instrument, payload)
    new_draft(db, access, instrument, label="Draft 1", source={}, items=[])
    _audit(db, access, "created", instrument.id, revision=1)
    commit(db)
    return read_test(db, access, instrument.id)


def _version_row(version: HciContentVersion) -> dict:
    return {
        "id": str(version.id),
        "sequence": version.sequence,
        "label": version.label,
        "status": _public_status(version.status),
        "item_count": version.item_count,
        "keys_ready": version.assessor_ready,
        "published_at": _iso(version.published_at),
        "created_at": _iso(version.created_at),
        "revision": version.revision,
    }


def read_test(db: Session, access: AssessmentAccess, instrument_id: UUID) -> dict:
    from app.services import assessment_families, assessment_rules

    access.require_leader_or_hr()
    company = access.admin.company_id
    instrument = bank_instrument(db, access, instrument_id)
    versions = _versions(db, company, instrument.id)
    current = _current(versions)
    withheld = content_withheld(db, access, instrument)
    names = _names(db, company, {instrument.author_admin_user_id, instrument.marker_admin_user_id})
    subject = _subject_ref(db, company, instrument.subject_id) if instrument.subject_id else None
    detail: dict[str, Any] = {
        "instrument_id": str(instrument.id),
        "code": instrument.code,
        "title": instrument.title,
        "subject": {"id": str(subject.id), "name": subject.name} if subject else None,
        "level": instrument.level,
        "pass_mark": _float(instrument.pass_mark),
        "track": instrument.track,
        "kind": instrument.assessment_kind,
        **assessment_families.family_data(db, instrument),
        "time_limit_minutes": instrument.time_limit_minutes,
        "languages": list(instrument.languages or ["en"]),
        "marker_mode": instrument.marker_mode,
        "show_sections": bool(instrument.show_sections),
        "exam_exit_limit": instrument.exam_exit_limit,
        # Owner request 14 Dec: a "human" test whose choice questions have keys
        # could score those automatically. Shown to HR as a hint to switch.
        "could_be_mixed": access.is_hr
        and instrument.marker_mode == "human"
        and bool(current)
        and _has_keyed_items(db, company, current.id),
        "marker": {
            "id": str(instrument.marker_admin_user_id),
            "name": names.get(instrument.marker_admin_user_id, ""),
        }
        if instrument.marker_admin_user_id
        else None,
        "author": {
            "id": str(instrument.author_admin_user_id),
            "name": names.get(instrument.author_admin_user_id, ""),
        }
        if instrument.author_admin_user_id
        else None,
        "copied_from_instrument_id": str(instrument.copied_from_instrument_id)
        if instrument.copied_from_instrument_id
        else None,
        "target_team_ids": _team_ids(db, company, instrument.id),
        # Owner request 13 Dec, part C: per-test limits and the test's rules (bounded).
        "limits": assessment_rules.limits_data(instrument),
        "rules": assessment_rules.rules_for_test(db, access, instrument.id),
        "state": _state(versions),
        "can_edit": access.can_edit(instrument),
        "can_view_keys": bool(current)
        and not withheld
        and access.can_view_keys(instrument, _public_status(current.status)),
        # A leader who can be given this test sees its metadata only.
        "content_withheld": withheld,
        "updated_at": _iso(instrument.updated_at),
        "revision": instrument.revision,
        "versions": [_version_row(version) for version in versions],
        "current_version": None,
    }
    if current is not None and withheld:
        detail["current_version"] = {
            **_version_row(current),
            "instructions": "",
            "passages": [],
            "items": [],
            "problems": [],
        }
    elif current is not None:
        loaded = _version(db, company, instrument.id, current.id, items=True)
        source = loaded.source_metadata or {}
        problems = []
        if bank_rules.is_draft(loaded.status) and access.can_edit(instrument):
            problems = _problems(db, instrument, loaded)
        detail["current_version"] = {
            **_version_row(loaded),
            "instructions": source.get("instructions", ""),
            "instructions_ar": source.get("instructions_ar", ""),
            "title_ar": source.get("title_ar", ""),
            "passages": source.get("passages", []),
            "items": loaded.items,
            "problems": problems,
        }
    return detail


def update_metadata(
    db: Session, access: AssessmentAccess, instrument_id: UUID, payload: MetadataUpdate
) -> dict:
    instrument = bank_instrument(db, access, instrument_id, lock=True)
    require_edit(access, instrument)
    revision_matches(instrument.revision, payload.expected_revision)
    _apply_metadata(db, access, instrument, payload)
    instrument.revision += 1
    _audit(db, access, "metadata_updated", instrument.id, revision=instrument.revision)
    commit(db)
    return read_test(db, access, instrument.id)


# ---- draft editing -------------------------------------------------------


def _next_sequence(db: Session, company_id: UUID, instrument_id: UUID) -> int:
    return (
        db.scalar(
            select(func.max(HciContentVersion.sequence)).where(
                HciContentVersion.company_id == company_id,
                HciContentVersion.instrument_id == instrument_id,
            )
        )
        or 0
    ) + 1


def new_draft(
    db: Session,
    access: AssessmentAccess,
    instrument: HciInstrument,
    *,
    label: str,
    source: dict,
    items: list[dict],
) -> HciContentVersion:
    sequence = _next_sequence(db, instrument.company_id, instrument.id)
    version = HciContentVersion(
        company_id=instrument.company_id,
        instrument_id=instrument.id,
        sequence=sequence,
        label=(label or f"Draft {sequence}")[:80],
        status="draft",
        source_metadata=source,
        items=items,
        item_count=len(items),
        assessor_ready=False,
        revision=1,
        created_by_admin_user_id=access.admin.id,
    )
    db.add(version)
    db.flush()
    return version


def validation_problems(error) -> list[dict]:
    """Pydantic errors without the submitted values (never echo keys or text)."""
    errors = getattr(error, "errors", None)
    if not callable(errors):
        return [{"message": "The content does not match the required format."}]
    problems = []
    for entry in errors(include_input=False, include_url=False, include_context=False)[:50]:
        location = ".".join(str(part) for part in entry.get("loc", ()))
        problems.append({"field": location, "message": str(entry.get("msg", ""))[:300]})
    return problems


def validated_draft(label: str, source: dict, items: list) -> VersionDraft:
    """Cross-item checks (unique IDs, passage references) on the whole draft."""
    try:
        return VersionDraft.model_validate(
            {
                "label": label or "Draft",
                "source": source,
                "items": [
                    item.model_dump(mode="json") if isinstance(item, ContentItem) else item
                    for item in items
                ],
            }
        )
    except ValueError as error:
        raise ApiError(
            "ASSESSMENT_INVALID_DRAFT",
            "The draft is not valid.",
            422,
            details={"problems": validation_problems(error)},
        ) from None


def save_draft(
    db: Session, access: AssessmentAccess, instrument_id: UUID, payload: DraftSave
) -> dict:
    company = access.admin.company_id
    instrument = bank_instrument(db, access, instrument_id, lock=True)
    require_edit(access, instrument)
    versions = _versions(db, company, instrument.id)
    latest = versions[0] if versions else None
    revision_matches(latest.revision if latest else 0, payload.expected_revision)
    # Keep source fields the editor does not show (document name, hash, references).
    source = dict(latest.source_metadata or {}) if latest is not None else {}
    source["instructions"] = payload.instructions
    if payload.instructions_ar is not None:
        source["instructions_ar"] = payload.instructions_ar
    if payload.title_ar is not None:
        source["title_ar"] = payload.title_ar
    source["passages"] = [passage.model_dump(mode="json") for passage in payload.passages]
    draft = validated_draft(
        payload.label or (latest.label if latest else ""), source, payload.items
    )
    items = [item.model_dump(mode="json") for item in draft.items]
    source = draft.source.model_dump(mode="json")
    if latest is not None and bank_rules.is_draft(latest.status):
        version = _version(db, company, instrument.id, latest.id, lock=True)
        version.label = (payload.label or version.label)[:80]
        version.source_metadata = source
        version.items = items
        version.item_count = len(items)
        version.status = "draft"  # legacy in_review/approved return to draft
        version.revision += 1
        created = False
    else:
        version = new_draft(db, access, instrument, label=payload.label, source=source, items=items)
        created = True
        # Keys follow the new draft only when the editor may see the source keys:
        # a leader never regains sight of a published test's keys by editing it.
        if latest is not None and access.can_view_keys(instrument, _public_status(latest.status)):
            package = read_key_package(db, company, latest.id)
            if package.get("answer_keys") or package.get("scoring_methodology"):
                write_key_package(db, access, version, package)
    _prune_keys(db, access, version, items)
    # A test that gains written questions defaults to the marking it needs; a
    # choice set by hand (mixed or human) is never overridden.
    suggested = bank_rules.suggested_marker_mode(items, instrument.track)
    if suggested and instrument.marker_mode == "auto":
        instrument.marker_mode = suggested
    _audit(db, access, "draft_saved", version.id, revision=version.revision, new_version=created)
    commit(db)
    return read_test(db, access, instrument.id)


def _prune_keys(
    db: Session, access: AssessmentAccess, version: HciContentVersion, items: list[dict]
) -> None:
    db.flush()
    material = _material(db, version.company_id, version.id)
    if material is None:
        version.assessor_ready = bool(items) and keys_complete(items, {})
        return
    package = read_key_package(db, version.company_id, version.id)
    present = {item["original_id"] for item in items}
    kept = [entry for entry in package.get("answer_keys", []) if entry["item_id"] in present]
    settings_kept = [
        entry for entry in package.get("item_settings", []) if entry["item_id"] in present
    ]
    if len(kept) != len(package.get("answer_keys", [])) or len(settings_kept) != len(
        package.get("item_settings", [])
    ):
        package["answer_keys"] = kept
        package["item_settings"] = settings_kept
        write_key_package(db, access, version, package)
    version.assessor_ready = bool(items) and keys_complete(items, _key_map(package))


# ---- preview -------------------------------------------------------------


def preview(
    db: Session,
    access: AssessmentAccess,
    instrument_id: UUID,
    *,
    version_id: UUID | None = None,
    language: str = "en",
) -> dict:
    access.require_leader_or_hr()
    company = access.admin.company_id
    instrument = bank_instrument(db, access, instrument_id)
    if version_id is None:
        current = _current(_versions(db, company, instrument.id))
        if current is None:
            raise ApiError("ASSESSMENT_VERSION_NOT_FOUND", "This test has no questions yet.", 404)
        version_id = current.id
    if content_withheld(db, access, instrument):
        # Metadata only: no items, passages, instructions or image references.
        version = _version(db, company, instrument.id, version_id)
        return {
            "instrument_id": str(instrument.id),
            "version_id": str(version.id),
            "version_status": _public_status(version.status),
            "code": instrument.code,
            "title": instrument.title,
            "track": instrument.track,
            "time_limit_minutes": instrument.time_limit_minutes,
            "language": "en",
            "available_languages": ["en"],
            "instructions": "",
            "passages": [],
            "items": [],
            "content_withheld": True,
        }
    version = _version(db, company, instrument.id, version_id, items=True)
    passages = (version.source_metadata or {}).get("passages", [])
    content_languages = projection.available_languages(instrument.code, version.items, passages)
    offered = [
        value for value in content_languages if value in (instrument.languages or ["en"])
    ] or ["en"]
    if language not in offered:
        language = "en"
    return {
        "instrument_id": str(instrument.id),
        "version_id": str(version.id),
        "version_status": _public_status(version.status),
        "code": instrument.code,
        "title": instrument.title,
        "track": instrument.track,
        "time_limit_minutes": instrument.time_limit_minutes,
        "language": language,
        "available_languages": offered,
        "instructions": (version.source_metadata or {}).get(
            "instructions_ar" if language == "ar" else "instructions", ""
        )
        or (version.source_metadata or {}).get("instructions", ""),
        "passages": projection.employee_passages(passages, language),
        # Spec 020: the preview hides section names when the person would not see them.
        "items": [
            projection.employee_item(item, language, show_sections=bool(instrument.show_sections))
            for item in version.items
        ],
        "content_withheld": False,
    }


# ---- answer keys ---------------------------------------------------------


def read_keys(db: Session, access: AssessmentAccess, instrument_id: UUID, version_id: UUID) -> dict:
    access.require_leader_or_hr()
    company = access.admin.company_id
    instrument = bank_instrument(db, access, instrument_id)
    version = _version(db, company, instrument.id, version_id)
    require_keys(access, instrument, version.status)
    package = read_key_package(db, company, version.id)
    _audit(db, access, "keys_read", version.id, revision=version.revision)
    commit(db)
    return {
        "version_id": str(version.id),
        "version_status": _public_status(version.status),
        "revision": version.revision,
        "keys_ready": version.assessor_ready,
        "scoring_methodology": package.get("scoring_methodology", ""),
        "rubric": package.get("rubric", ""),
        "answer_keys": [
            {
                "item_id": entry["item_id"],
                "answer": entry["answer"],
                "rationale": entry.get("rationale", ""),
            }
            for entry in package.get("answer_keys", [])
        ],
        "item_settings": [
            {"item_id": key, **value} for key, value in item_settings_of(package).items()
        ],
    }


def _has_keyed_items(db: Session, company: UUID, version_id: UUID) -> bool:
    return bool(read_key_package(db, company, version_id).get("answer_keys"))


def save_keys(
    db: Session,
    access: AssessmentAccess,
    instrument_id: UUID,
    version_id: UUID,
    payload: KeysSave,
) -> dict:
    company = access.admin.company_id
    instrument = bank_instrument(db, access, instrument_id, lock=True)
    require_edit(access, instrument)
    version = _version(db, company, instrument.id, version_id, items=True, lock=True)
    require_keys(access, instrument, version.status)
    revision_matches(version.revision, payload.expected_revision)
    if not bank_rules.is_draft(version.status):
        raise ApiError(
            "ASSESSMENT_NOT_DRAFT", "Keys change only in a draft. Edit the test to make one.", 409
        )
    by_id = {item["original_id"]: item for item in version.items}
    problems = []
    for entry in payload.answer_keys:
        reason = bank_rules.key_problem(by_id.get(entry.item_id), entry.answer.strip())
        if reason:
            problems.append({"item_id": entry.item_id, "message": reason})
    for setting in payload.item_settings or []:
        reason = bank_rules.item_setting_problem(
            by_id.get(setting.item_id), setting.weight, setting.marking_guide.strip()
        )
        if reason:
            problems.append({"item_id": setting.item_id, "message": reason})
    if problems:
        raise ApiError(
            "ASSESSMENT_INVALID_KEYS",
            "Some answer keys cannot be used.",
            422,
            details={"problems": problems},
        )
    previous = read_key_package(db, company, version.id)
    package = {
        "scoring_methodology": payload.scoring_methodology.strip()
        or previous.get("scoring_methodology")
        or DEFAULT_METHOD,
        "rubric": payload.rubric or previous.get("rubric", ""),
        "answer_keys": [
            {"item_id": e.item_id, "answer": e.answer.strip(), "rationale": e.rationale}
            for e in payload.answer_keys
        ],
        "item_settings": previous.get("item_settings", [])
        if payload.item_settings is None
        else [
            {
                "item_id": s.item_id,
                "weight": s.weight,
                "marking_guide": s.marking_guide.strip(),
            }
            for s in payload.item_settings
            # Only what differs from the default is kept.
            if s.weight != 1 or s.marking_guide.strip()
        ],
    }
    write_key_package(db, access, version, package)
    version.assessor_ready = bool(version.items) and keys_complete(version.items, _key_map(package))
    version.revision += 1
    _audit(
        db,
        access,
        "keys_saved",
        version.id,
        revision=version.revision,
        count=len(payload.answer_keys),
    )
    commit(db)
    return {
        "version_id": str(version.id),
        "revision": version.revision,
        "keys_ready": version.assessor_ready,
    }


# ---- publish, retire, copy -----------------------------------------------


def _problems(db: Session, instrument: HciInstrument, version: HciContentVersion) -> list[dict]:
    items = version.items
    source = version.source_metadata or {}
    keys = _key_map(read_key_package(db, instrument.company_id, version.id))
    return bank_rules.publish_problems(
        items=items,
        passages=source.get("passages", []),
        keys=keys,
        languages=list(instrument.languages or ["en"]),
        track=instrument.track,
        time_limit_minutes=instrument.time_limit_minutes,
        marker_mode=instrument.marker_mode,
        guides=_guides(read_key_package(db, instrument.company_id, version.id)),
        available_assets=_available_assets(
            db, instrument.company_id, instrument.id, _asset_refs(items)
        ),
    )


def _scoring_rules(db: Session, version: HciContentVersion, keys: dict) -> dict:
    """Reuse reviewed rules (reversals) when they still fit, else score by section."""
    existing = db.scalar(
        select(HciScoringDefinition)
        .options(undefer(HciScoringDefinition.encrypted_rules))
        .where(
            HciScoringDefinition.company_id == version.company_id,
            HciScoringDefinition.version_id == version.id,
        )
    )
    if existing is not None:
        try:
            rules = unseal(existing.encrypted_rules, version.company_id, version.id, "scoring")
            objective = {
                item["original_id"]
                for item in version.items
                if item["kind"] in bank_rules.OBJECTIVE_KINDS
            }
            rules["keys"] = {key: str(value) for key, value in keys.items() if key in objective}
            validate_rules(version.items, rules)
            return rules
        except (RuntimeError, ValueError, KeyError, TypeError):
            pass
    return bank_rules.default_rules(version.items, keys)


def _publication(
    db: Session, instrument: HciInstrument, version: HciContentVersion
) -> tuple[list[dict], dict | None, dict]:
    """(what stops this draft being published, its scoring rules, its key package)."""
    problems = _problems(db, instrument, version)
    package = read_key_package(db, instrument.company_id, version.id)
    if problems:
        return problems, None, package
    rules = _scoring_rules(db, version, _key_map(package))
    try:
        validate_rules(version.items, rules)
    except ValueError as error:
        return [{"message": "Scoring cannot be built: " + str(error)}], None, package
    # Sealed with the rules, never in the employee's copy of the test.
    settings = item_settings_of(package)
    present = {item["original_id"] for item in version.items}
    rules["weights"] = {
        key: value["weight"]
        for key, value in settings.items()
        if key in present and value["weight"] != 1
    }
    rules["guides"] = {
        key: value["marking_guide"]
        for key, value in settings.items()
        if key in present and value["marking_guide"]
    }
    if instrument.marker_mode == "ai" and instrument.track == "exam":
        # AI marking needs the range each written answer is marked in.
        ranges = {
            key: (dimension.get("mark_min"), dimension.get("mark_max"))
            for dimension in rules.get("dimensions", [])
            if dimension.get("method") == "human"
            for key in dimension["item_ids"]
        }
        problems = bank_rules.ai_marking_problems(version.items, rules["guides"], ranges)
    return problems, rules, package


def draft_readiness(db: Session, instrument: HciInstrument) -> tuple[int | None, list[str]]:
    """(the latest draft's revision or None without a draft, why it cannot be published)."""
    company = instrument.company_id
    versions = _versions(db, company, instrument.id)
    if not versions or not bank_rules.is_draft(versions[0].status):
        return None, []
    version = _version(db, company, instrument.id, versions[0].id, items=True)
    problems, _, _ = _publication(db, instrument, version)
    return version.revision, [problem["message"] for problem in problems]


def publish(
    db: Session,
    access: AssessmentAccess,
    instrument_id: UUID,
    expected_revision: int,
    *,
    persist: bool = True,
) -> dict | None:
    """Publish the latest draft. ``persist=False`` only flushes, for a caller that commits."""
    company = access.admin.company_id
    instrument = bank_instrument(db, access, instrument_id, lock=True)
    require_edit(access, instrument)
    versions = _versions(db, company, instrument.id)
    if not versions or not bank_rules.is_draft(versions[0].status):
        raise ApiError("ASSESSMENT_NOT_DRAFT", "There is no draft to publish.", 409)
    version = _version(db, company, instrument.id, versions[0].id, items=True, lock=True)
    revision_matches(version.revision, expected_revision)
    problems, rules, package = _publication(db, instrument, version)
    if problems:
        raise ApiError(
            "ASSESSMENT_PUBLISH_PROBLEMS",
            "Fix the problems before publishing.",
            422,
            details={"problems": problems},
        )
    fingerprint = content_fingerprint(version.source_metadata, version.items)
    definition = db.scalar(
        select(HciScoringDefinition)
        .where(
            HciScoringDefinition.company_id == company,
            HciScoringDefinition.version_id == version.id,
        )
        .with_for_update()
    )
    if definition is None:
        definition = HciScoringDefinition(company_id=company, version_id=version.id, revision=0)
        db.add(definition)
    definition.encrypted_rules = seal(rules, company, version.id, "scoring")
    definition.source_reference = f"bank:{instrument.code}:v{version.sequence}"
    definition.source_fingerprint = fingerprint
    definition.revision += 1
    # The attempt engine requires an assessor package beside the rules.
    package["scoring_methodology"] = package.get("scoring_methodology") or DEFAULT_METHOD
    package.setdefault("rubric", "")
    package.setdefault("answer_keys", [])
    write_key_package(db, access, version, package)
    for older in versions[1:]:
        if older.status == "published":
            locked = _version(db, company, instrument.id, older.id, lock=True)
            locked.status, locked.revision = "retired", locked.revision + 1
    version.status = "published"
    version.published_at = _now()
    version.content_sha256 = fingerprint
    version.assessor_ready = True
    version.reviewed_by_admin_user_id = access.admin.id
    version.approval_reference = f"bank-publish:{access.admin.id}"
    version.revision += 1
    _audit(db, access, "published", version.id, revision=version.revision)
    if not persist:
        db.flush()
        return None
    commit(db)
    return read_test(db, access, instrument.id)


def retire(
    db: Session, access: AssessmentAccess, instrument_id: UUID, expected_revision: int
) -> dict:
    company = access.admin.company_id
    instrument = bank_instrument(db, access, instrument_id, lock=True)
    require_edit(access, instrument)
    published = next(
        (v for v in _versions(db, company, instrument.id) if v.status == "published"), None
    )
    if published is None:
        raise ApiError("ASSESSMENT_NOT_PUBLISHED", "Only a published test can be retired.", 409)
    version = _version(db, company, instrument.id, published.id, lock=True)
    revision_matches(version.revision, expected_revision)
    version.status, version.revision = "retired", version.revision + 1
    _audit(db, access, "retired", version.id, revision=version.revision)
    commit(db)
    return read_test(db, access, instrument.id)


def _copy_assets(
    db: Session, access: AssessmentAccess, source_id: UUID, target_id: UUID, items: list[dict]
) -> list[dict]:
    from app.services import hci_assets

    refs = _asset_refs(items)
    if not refs:
        return items
    mapping = {}
    assets = db.scalars(
        select(HciContentAsset).where(
            HciContentAsset.company_id == access.admin.company_id,
            HciContentAsset.instrument_id == source_id,
            HciContentAsset.id.in_([UUID(value) for value in refs]),
        )
    ).all()
    for asset in assets:
        path = hci_assets.asset_path(asset)
        if not path.is_file():
            continue
        data, _ = hci_assets._persist_asset(
            db, access, target_id, asset.original_name, path.read_bytes(), asset.content_type
        )
        mapping[str(asset.id)] = data["id"]

    def remap(value):
        return mapping.get(str(value), value) if value else value

    copied = []
    for item in items:
        item = {**item}
        for name in ("stimulus_asset_id", "audio_asset_id"):
            if item.get(name):
                item[name] = remap(item[name])
        item["choices"] = [
            {**choice, "stimulus_asset_id": remap(choice.get("stimulus_asset_id"))}
            for choice in item.get("choices", [])
        ]
        copied.append(item)
    return copied


def copy_test(
    db: Session, access: AssessmentAccess, instrument_id: UUID, payload: CopyInput
) -> dict:
    access.require_leader_or_hr()
    company = access.admin.company_id
    source = bank_instrument(db, access, instrument_id)
    # A copy would carry the questions, so it is refused like the questions are.
    require_content_visible(db, access, source)
    versions = _versions(db, company, source.id)
    origin = next((v for v in versions if v.status == "published"), None) or _current(versions)
    origin_full = _version(db, company, source.id, origin.id, items=True) if origin else None
    may_copy_keys = origin is not None and access.can_view_keys(
        source, _public_status(origin.status)
    )
    package = read_key_package(db, company, origin.id) if may_copy_keys else None
    copy = new_instrument(
        db,
        access,
        code=payload.code,
        title=payload.title or source.title,
        track=source.track,
        kind=source.assessment_kind,
        copied_from=source,
    )
    items = list(origin_full.items) if origin_full else []
    source_meta = dict(origin_full.source_metadata or {}) if origin_full else {}
    if items:
        # Copy image files so the copy never depends on the source test.
        items = _copy_assets(db, access, source.id, copy.id, items)
    label = "Copy of " + (origin_full.label if origin_full else "draft")
    version = new_draft(db, access, copy, label=label, source=source_meta, items=items)
    if package and (package.get("answer_keys") or package.get("scoring_methodology")):
        write_key_package(db, access, version, package)
        version.assessor_ready = bool(items) and keys_complete(items, _key_map(package))
    _audit(db, access, "copied", copy.id, source=str(source.id), keys_copied=bool(package))
    commit(db)
    return read_test(db, access, copy.id)


# ---- images --------------------------------------------------------------


def upload_image(
    db: Session, access: AssessmentAccess, instrument_id: UUID, filename: str, content: bytes
) -> tuple[dict, bool]:
    from app.services import hci_assets

    instrument = bank_instrument(db, access, instrument_id)
    require_edit(access, instrument)
    if not content or len(content) > hci_assets.MAX_ASSET_BYTES:
        raise ApiError("ASSESSMENT_IMAGE_SIZE", "Images must be between 1 byte and 8 MB.", 413)
    content_type = hci_assets._image_type(content)
    return hci_assets._persist_asset(db, access, instrument.id, filename, content, content_type)


def read_image(db: Session, access: AssessmentAccess, instrument_id: UUID, asset_id: UUID):
    from app.services import hci_assets

    access.require_leader_or_hr()
    asset = db.scalar(
        select(HciContentAsset).where(
            HciContentAsset.id == asset_id,
            HciContentAsset.instrument_id == instrument_id,
            HciContentAsset.company_id == access.admin.company_id,
        )
    )
    if asset is None:
        raise ApiError("ASSESSMENT_IMAGE_NOT_FOUND", "Image was not found.", 404)
    if not access.is_hr:
        require_content_visible(db, access, bank_instrument(db, access, instrument_id))
    path = hci_assets.asset_path(asset)
    if not path.is_file() or path.stat().st_size != asset.byte_size:
        raise ApiError("ASSESSMENT_IMAGE_UNAVAILABLE", "Image is unavailable.", 503)
    db.commit()
    return path, asset.content_type
