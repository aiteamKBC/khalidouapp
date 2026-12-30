from datetime import UTC, datetime, timedelta
from hashlib import sha256
import json
from secrets import SystemRandom
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.core.config import settings
from app.core.hci_private import seal
from app.core.hci_content_identity import question_set_fingerprint
from app.domain.assessments.open_schedule import is_wellbeing
from app.domain.hci.blueprint import choose_form
from app.domain.hci.content import technical_item_eligible, source_item_audience_eligible
from app.domain.hci.scoring import validate_rules
from app.domain.hci.privacy import TRACKED_CONFIDENTIAL_NOTICE
from app.models import Employee
from app.models.hci_delivery import HciAssignment, HciCampaign, HciDepartmentPolicy
from app.services.employee_profiles import profile_source
from app.services.hci_foundation import department_reference
from app.models import Team
from app.models.hci_foundation import HciDepartment
from app.schemas.hci_delivery import AssignInput, CampaignInput
from app.services.hci_access import HciContext
from app.services.hci_configuration import source_rules
from app.services.hci_content import instrument_or_404, version_or_404
from app.services.hci_foundation import commit, paged, revision_matches
from app.services.team_scope import apply_employee_scope


def utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def now() -> datetime:
    return datetime.now(UTC)


def campaign_data(row: HciCampaign) -> dict:
    return {
        key: (
            str(value)
            if isinstance(value, UUID)
            else utc(value).isoformat()
            if isinstance(value, datetime)
            else value
        )
        for key in (
            "id",
            "version_id",
            "title",
            "purpose",
            "consent_text",
            "opens_at",
            "closes_at",
            "timezone",
            "status",
            "classification",
            "source_classification",
            "privacy_mode",
            "privacy_adaptation_reference",
            "privacy_notice",
            "administration_instructions",
            "care_protocol_reference",
            "care_support_contact",
            "duration_minutes",
            "technical_blueprint_id",
            "technical_snapshot",
            "scheduling_snapshot",
            "retention_days",
            "disclose_results",
            "revision",
            "repeat_months",
            "next_cycle_at",
            "recurrence_error",
            "instrument_code",
            "assessment_plan_id",
            "session_title",
            "session_order",
        )
        for value in [getattr(row, key)]
    }


def campaign_or_404(db: Session, context: HciContext, campaign_id: UUID, *, lock=False):
    # Campaign configuration contains an audience purpose. Only company-scoped campaign admins read it.
    context.require("hci.campaigns.view", company_write=True)
    query = select(HciCampaign).where(
        HciCampaign.id == campaign_id, HciCampaign.company_id == context.admin.company_id
    )
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise ApiError("HCI_CAMPAIGN_NOT_FOUND", "Campaign was not found.", 404)
    return row


def list_campaigns(db: Session, context: HciContext, page: int, page_size: int):
    context.require("hci.campaigns.view", company_write=True)
    rows, meta = paged(
        db,
        select(HciCampaign)
        .where(HciCampaign.company_id == context.admin.company_id)
        .order_by(HciCampaign.created_at.desc(), HciCampaign.id),
        page,
        page_size,
    )
    return [campaign_data(row[0]) for row in rows], meta


def create_campaign(db: Session, context: HciContext, payload: CampaignInput, *, persist=True):
    context.require("hci.campaigns.manage", company_write=True)
    previous = db.scalar(
        select(HciCampaign).where(
            HciCampaign.company_id == context.admin.company_id,
            HciCampaign.request_key == payload.request_key,
        )
    )
    if previous:
        expected = payload.model_dump(exclude={"request_key"})
        if any(
            (
                utc(getattr(previous, key)) != utc(value)
                if isinstance(value, datetime)
                else getattr(previous, key) != value
            )
            for key, value in expected.items()
        ):
            raise ApiError(
                "HCI_REQUEST_KEY_REUSED", "Use a new request key for a different campaign.", 409
            )
        return campaign_data(previous)
    version = version_or_404(db, context, payload.version_id)
    instrument = instrument_or_404(db, context, version.instrument_id)
    if version.status != "published" or not instrument.is_active:
        raise ApiError(
            "HCI_PUBLISHED_SOURCE_REQUIRED", "Choose a published, active source version.", 409
        )
    if (
        instrument.classification == "anonymous"
        and payload.privacy_mode == "confidential_identified"
        and (not payload.privacy_adaptation_reference or not payload.administration_instructions)
    ):
        raise ApiError(
            "HCI_PRIVACY_ADAPTATION_REQUIRED",
            "Record the reviewed privacy adaptation and its participant instructions, replacing the original anonymity promise without changing source questions or scoring.",
            422,
        )
    classification = (
        "restricted"
        if payload.privacy_mode == "confidential_identified"
        else instrument.classification
    )
    row = HciCampaign(
        **payload.model_dump(),
        company_id=context.admin.company_id,
        purge_after=payload.closes_at + timedelta(days=payload.retention_days),
        classification=classification,
        source_classification=instrument.classification,
        privacy_notice=TRACKED_CONFIDENTIAL_NOTICE if classification == "restricted" else "",
        instrument_code=instrument.code,
        created_by_admin_user_id=context.admin.id,
    )
    from app.services.hci_governance import active_catalog

    row.scheduling_snapshot = active_catalog(db, context.admin.company_id)["configuration"][
        "scheduling"
    ]
    if version.source_metadata.get("bank_type") == "expanded_technical":
        from app.services.hci_governance import blueprint_snapshot

        row.technical_snapshot = blueprint_snapshot(
            db, context.admin.company_id, payload.technical_blueprint_id
        )
    db.add(row)
    commit(db) if persist else db.flush()
    return campaign_data(row)


def activate_campaign(
    db: Session, context: HciContext, campaign_id: UUID, expected_revision: int, *, persist=True
):
    context.require("hci.campaigns.manage", company_write=True)
    if not settings.hci_collection_enabled:
        raise ApiError(
            "HCI_COLLECTION_PAUSED",
            "Assessment collection is not enabled in this environment. Complete the pilot readiness review first.",
            409,
        )
    row = campaign_or_404(db, context, campaign_id, lock=True)
    if persist and row.assessment_plan_id:
        raise ApiError(
            "HCI_PACKAGE_MANAGED",
            "Launch this assessment through its complete package in Calendar & packages.",
            409,
        )
    revision_matches(row.revision, expected_revision)
    if row.status != "draft":
        raise ApiError("HCI_CAMPAIGN_FROZEN", "Only a draft campaign can be activated.", 409)
    version = version_or_404(db, context, row.version_id, items=True, lock=True)
    instrument = instrument_or_404(db, context, version.instrument_id, lock=True)
    if version.status != "published" or not instrument.is_active:
        raise ApiError(
            "HCI_SOURCE_UNAVAILABLE", "This source is no longer available for new assignments.", 409
        )
    if row.classification == "anonymous":
        raise ApiError(
            "HCI_ANONYMOUS_GOVERNANCE_REQUIRED",
            "This deployment uses identity-linked confidential administration. Record an explicit reviewed source-privacy adaptation before allocating an originally anonymous survey.",
            409,
        )
    wellbeing = is_wellbeing(instrument.code, instrument.assessment_kind)
    if wellbeing and (not row.care_protocol_reference or not row.care_support_contact):
        raise ApiError(
            "HCI_WELLBEING_GOVERNANCE_REQUIRED",
            "Record the approved well-being support contact and care protocol before collection.",
            409,
        )
    if wellbeing and row.classification != "restricted":
        raise ApiError(
            "HCI_CONFIDENTIAL_SCOPE_REQUIRED",
            "Well-being responses require the confidential identity-linked access boundary.",
            422,
        )
    if (
        instrument.code == "TEC"
        and version.source_metadata.get("bank_type") != "expanded_technical"
    ):
        ids = {item["original_id"] for item in version.items}
        common = {f"TEC{i:02}" for i in range(1, 6)}
        role_banks = [{f"TEC{i:02}" for i in range(start, start + 5)} for start in range(6, 32, 5)]
        if (
            not version.source_metadata.get("role_form_reference")
            or len(ids) != 10
            or not any(ids == common | bank for bank in role_banks)
        ):
            raise ApiError(
                "HCI_ORIGINAL_TEC_FORM_REQUIRED",
                "The original TEC form needs the five common items and exactly one reviewed five-item job-family bank, with its source form reference.",
                409,
            )
    if row.classification == "restricted" and not row.governance_reference:
        raise ApiError(
            "HCI_GOVERNANCE_REQUIRED",
            "Record the confidential-development governance reference.",
            422,
        )
    if row.classification == "restricted" and not row.privacy_notice:
        raise ApiError(
            "HCI_PRIVACY_NOTICE_REQUIRED",
            "Create a reviewed campaign with its identity-linked and screenshot disclosure.",
            409,
        )
    if row.classification == "restricted" and not settings.hci_confidential_collection_enabled:
        raise ApiError(
            "HCI_CONFIDENTIAL_COLLECTION_PAUSED",
            "Confidential collection requires its explicit environment configuration and reviewed identity-linked privacy information.",
            409,
        )
    if row.classification == "restricted" and not row.administration_instructions:
        raise ApiError(
            "HCI_ADMINISTRATION_INSTRUCTIONS_REQUIRED",
            "Review the participant instructions for identity-linked administration and continuing workplace screenshots before activation.",
            422,
        )
    rules = source_rules(db, context.admin.company_id, version.id, version)
    try:
        validate_rules(version.items, rules)
    except ValueError as error:
        raise ApiError("HCI_INVALID_SCORING", str(error), 409) from None
    if utc(row.closes_at) <= now():
        raise ApiError("HCI_WINDOW_CLOSED", "Choose a future deadline.", 409)
    row.status, row.revision = "active", row.revision + 1
    commit(db) if persist else db.flush()
    return campaign_data(row)


def allocate(
    db: Session, context: HciContext, campaign_id: UUID, payload: AssignInput, *, persist=True
):
    context.require("hci.campaigns.manage", company_write=True)
    if not settings.hci_collection_enabled:
        raise ApiError("HCI_COLLECTION_PAUSED", "Assessment collection is currently paused.", 409)
    campaign = campaign_or_404(db, context, campaign_id, lock=True)
    if persist and campaign.assessment_plan_id:
        raise ApiError(
            "HCI_PACKAGE_MANAGED",
            "Allocate through the complete package, keeping its source sessions and audience together.",
            409,
        )
    if campaign.classification == "restricted" and not settings.hci_confidential_collection_enabled:
        raise ApiError(
            "HCI_CONFIDENTIAL_COLLECTION_PAUSED", "Confidential collection is paused.", 409
        )
    revision_matches(campaign.revision, payload.expected_revision)
    if (
        campaign.status != "active"
        or utc(campaign.closes_at) <= now()
        or campaign.classification == "anonymous"
    ):
        raise ApiError(
            "HCI_CAMPAIGN_NOT_ACTIVE", "Choose an active identified-development campaign.", 409
        )
    version = version_or_404(db, context, campaign.version_id, items=True, lock=True)
    instrument = instrument_or_404(db, context, version.instrument_id, lock=True)
    if version.status != "published" or not instrument.is_active:
        raise ApiError(
            "HCI_SOURCE_UNAVAILABLE", "A retired source cannot receive new assignments.", 409
        )
    rules = source_rules(db, context.admin.company_id, version.id, version)
    employees = list(
        db.scalars(
            apply_employee_scope(
                select(Employee).where(
                    Employee.id.in_(payload.employee_ids),
                    Employee.company_id == context.admin.company_id,
                    Employee.status == "active",
                ),
                db,
                context.admin,
                Employee.id,
            )
            .order_by(Employee.id)
            .with_for_update(of=Employee, key_share=True)
        )
    )
    if len(employees) != len(payload.employee_ids):
        raise ApiError(
            "HCI_AUDIENCE_NOT_FOUND",
            "Every audience member must be active and within your scope.",
            404,
        )
    existing = set(
        db.scalars(
            select(HciAssignment.employee_id).where(
                HciAssignment.campaign_id == campaign_id,
                HciAssignment.company_id == context.admin.company_id,
            )
        )
    )
    if campaign.parent_campaign_id:
        # Employee locks above serialize parallel scheduled cycles. Keep an
        # already covered construct/window rather than duplicate its invitation.
        existing.update(
            db.scalars(
                select(HciAssignment.employee_id)
                .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
                .where(
                    HciAssignment.company_id == context.admin.company_id,
                    HciCampaign.company_id == context.admin.company_id,
                    HciAssignment.employee_id.in_(payload.employee_ids),
                    HciCampaign.instrument_code == campaign.instrument_code,
                    HciCampaign.opens_at < campaign.closes_at,
                    HciCampaign.closes_at > campaign.opens_at,
                    HciAssignment.status.not_in(["expired", "purged"]),
                )
            )
        )
    if (
        db.scalar(
            select(func.count())
            .select_from(HciAssignment)
            .where(HciAssignment.campaign_id == campaign_id)
        )
        + len(set(payload.employee_ids) - existing)
        > 1000
    ):
        raise ApiError("HCI_AUDIENCE_LIMIT", "A campaign supports at most 1000 employees.", 422)
    profiles = {
        p.id: p
        for p in db.execute(
            profile_source(context.admin).where(Employee.id.in_(payload.employee_ids))
        )
    }
    # HR-team metadata writers and allocation take the same ordered team lock.
    # Do not lock reference rows first: policy updates lock their HR team first.
    team_ids = sorted({p.department_id for p in profiles.values() if p.department_id}, key=str)
    if team_ids:
        list(
            db.scalars(
                select(Team.id)
                .where(
                    Team.id.in_(team_ids),
                    Team.company_id == context.admin.company_id,
                    Team.status == "active",
                )
                .order_by(Team.id)
                .with_for_update(key_share=True)
            )
        )
    policies = {
        p.department_id: p
        for p in db.scalars(
            select(HciDepartmentPolicy)
            .join(HciDepartment, HciDepartment.id == HciDepartmentPolicy.department_id)
            .join(Team, Team.id == HciDepartment.source_team_id)
            .where(
                HciDepartmentPolicy.company_id == context.admin.company_id,
                HciDepartment.company_id == context.admin.company_id,
                Team.status == "active",
                Team.company_id == context.admin.company_id,
                HciDepartmentPolicy.department_id.in_(
                    [p.department_id for p in profiles.values() if p.department_id]
                ),
            )
            .order_by(HciDepartment.id)
        )
    }
    created = 0
    prepared = []
    adjustments = {row.employee_id: row for row in payload.timing_adjustments}
    objective_retest = (
        instrument.code in {"ENG", "TEC", "VER", "NVR", "LOG"}
        or version.source_metadata.get("bank_type") == "expanded_technical"
    )
    prior_rows = (
        db.execute(
            select(HciAssignment.employee_id, HciAssignment.question_sha256)
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .where(
                HciAssignment.company_id == context.admin.company_id,
                HciCampaign.company_id == context.admin.company_id,
                HciAssignment.employee_id.in_(payload.employee_ids),
            )
            .distinct()
            .limit(10001)
        ).all()
        if objective_retest
        else []
    )
    if len(prior_rows) > 10000:
        raise ApiError(
            "HCI_RETEST_HISTORY_REVIEW",
            "Review archived assessment history before allocating another objective form.",
            409,
        )
    prior = set(prior_rows)
    from app.services.hci_governance import active_catalog

    catalog = active_catalog(db, context.admin.company_id)
    active_tracks = {
        row["id"]: row for row in catalog["configuration"]["specializations"] if row["active"]
    }
    for employee in employees:
        if employee.id in existing:
            continue
        items, selected_rules = version.items, rules
        adjustment = adjustments.get(employee.id)
        if adjustment and adjustment.extra_minutes and campaign.duration_minutes is None:
            raise ApiError(
                "HCI_UNTIMED_ADJUSTMENT", "A timing adjustment requires a timed assessment.", 422
            )
        if (
            adjustment
            and campaign.duration_minutes
            and campaign.duration_minutes + adjustment.extra_minutes > 1440
        ):
            raise ApiError("HCI_TIMING_LIMIT", "An adjusted assessment cannot exceed24 hours.", 422)
        if version.source_metadata.get("bank_type") == "expanded_technical":
            profile = profiles.get(employee.id)
            policy = policies.get(profile.department_id) if profile else None
            if (
                not policy
                or not policy.technical_enabled
                or profile.specialization not in policy.specializations
                or profile.specialization not in active_tracks
                or not profile.seniority
            ):
                raise ApiError(
                    "HCI_TECHNICAL_ELIGIBILITY_REQUIRED",
                    "Confirm department eligibility, specialization and level before assigning a technical exam.",
                    422,
                )
            if (
                not profile.stack
                or profile.stack not in policy.stacks.get(profile.specialization, [])
                or (
                    catalog["id"]
                    and profile.stack
                    not in {
                        row["id"]
                        for row in active_tracks[profile.specialization]["stacks"]
                        if row["active"]
                    }
                )
            ):
                raise ApiError(
                    "HCI_STACK_REQUIRED",
                    "Choose an explicitly approved technology stack before assigning this technical form.",
                    422,
                )
            candidates = [
                i
                for i in items
                if technical_item_eligible(
                    i,
                    profile.specialization,
                    profile.stack,
                    profile.seniority,
                    str(profile.department_id),
                )
            ]
            # Selection is random; the pure feasibility function is deterministic.
            try:
                for _ in range(32):
                    SystemRandom().shuffle(candidates)
                    selected = set(
                        choose_form(
                            candidates,
                            profile.seniority,
                            campaign.technical_snapshot.get("blueprint"),
                        )
                    )
                    selected_items = [
                        item for item in candidates if item["original_id"] in selected
                    ]
                    if (employee.id, question_set_fingerprint(selected_items)) not in prior:
                        break
                else:
                    raise ApiError(
                        "HCI_ALTERNATE_FORM_REQUIRED",
                        "No unused feasible form was found within the bounded selection budget. Review bank coverage or provide another approved form.",
                        409,
                    )
            except (ValueError, KeyError):
                raise ApiError(
                    "HCI_BLUEPRINT_INFEASIBLE",
                    "The approved technical bank cannot supply this employee's complete 60-question form.",
                    409,
                ) from None
            if campaign.duration_minutes != 60:
                raise ApiError(
                    "HCI_TECHNICAL_DURATION",
                    "The standard technical form lasts 60 minutes; document accommodations separately.",
                    422,
                )
            items = [i for i in candidates if i["original_id"] in selected]
            selected_rules = {
                "dimensions": [
                    {
                        "name": "Technical knowledge",
                        "item_ids": [i["original_id"] for i in items],
                        "method": "objective",
                    }
                ],
                "keys": {k: v for k, v in rules["keys"].items() if k in selected},
            }
            # Topic/category diagnostics remain separate source dimensions,
            # never a new employee ranking or a psychological composite.
            for field, prefix in (
                ("category", "Category"),
                ("topic", "Topic"),
                ("competency", "Competency"),
            ):
                for value in sorted({item.get(field) for item in items if item.get(field)}):
                    selected_rules["dimensions"].append(
                        {
                            "name": f"{prefix}: {value}",
                            "item_ids": [
                                item["original_id"] for item in items if item.get(field) == value
                            ],
                            "method": "objective",
                        }
                    )
        if version.source_metadata.get("bank_type") != "expanded_technical":
            profile = profiles.get(employee.id)
            if not all(
                source_item_audience_eligible(
                    item,
                    profile.seniority if profile else None,
                    str(profile.department_id) if profile and profile.department_id else None,
                )
                for item in items
            ):
                raise ApiError(
                    "HCI_FORM_AUDIENCE_NOT_ELIGIBLE",
                    "This employee does not meet the complete source form's reviewed audience restrictions. Do not omit scientific scale items to make the form fit.",
                    422,
                )
        validate_rules(items, selected_rules)
        identity = uuid4()
        packet = {
            "items": items,
            "rules": selected_rules,
            "title": instrument.title,
            "code": instrument.code,
            "instructions": campaign.administration_instructions
            or version.source_metadata.get("instructions", ""),
            "instructions_ar": version.source_metadata.get("instructions_ar", ""),
            "title_ar": version.source_metadata.get("title_ar", ""),
            "version_id": str(version.id),
            "source_sha256": version.content_sha256,
        }
        if version.source_metadata.get("passages"):
            # Spec 013 shared passages travel with the sealed form.
            packet["passages"] = version.source_metadata["passages"]
        # Public integrity values MUST NOT become an oracle for private answer keys.
        public_packet = {key: value for key, value in packet.items() if key != "rules"}
        fingerprint = sha256(
            json.dumps(public_packet, sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest()
        question_hash = question_set_fingerprint(items)
        prepared.append((employee, identity, packet, fingerprint, question_hash))
    if objective_retest and prepared:
        if any(
            (employee.id, question_hash) in prior for employee, _, _, _, question_hash in prepared
        ):
            raise ApiError(
                "HCI_ALTERNATE_FORM_REQUIRED",
                "Objective retests need an alternate reviewed question form and a documented purpose.",
                409,
            )
    for team_id in sorted(
        {
            profiles[e.id].department_id
            for e, *_ in prepared
            if e.id in profiles and profiles[e.id].department_id
        },
        key=str,
    ):
        department_reference(db, context.admin.company_id, team_id)
    for employee, identity, packet, fingerprint, question_hash in prepared:
        db.add(
            HciAssignment(
                id=identity,
                company_id=context.admin.company_id,
                campaign_id=campaign_id,
                employee_id=employee.id,
                next_notification_at=campaign.opens_at,
                department_snapshot_id=profiles[employee.id].department_id
                if employee.id in profiles
                else None,
                form_sha256=fingerprint,
                question_sha256=question_hash,
                encrypted_form=seal(packet, context.admin.company_id, identity, "form"),
                duration_minutes=(
                    campaign.duration_minutes + adjustments[employee.id].extra_minutes
                    if employee.id in adjustments and campaign.duration_minutes is not None
                    else campaign.duration_minutes
                ),
                adjustment_reference=(
                    adjustments[employee.id].review_reference if employee.id in adjustments else ""
                ),
            )
        )
        created += 1
    # A repeated allocation is a no-op. Locking the campaign serializes deduplication.
    commit(db) if persist else db.flush()
    return {
        "created": created,
        "already_assigned": len(employees) - created,
        "campaign_revision": campaign.revision,
    }


def close_campaign(db: Session, context: HciContext, campaign_id: UUID, expected_revision: int):
    context.require("hci.campaigns.manage", company_write=True)
    row = campaign_or_404(db, context, campaign_id, lock=True)
    revision_matches(row.revision, expected_revision)
    row.status, row.revision = "closed", row.revision + 1
    row.repeat_months = row.next_cycle_at = None
    commit(db)
    return campaign_data(row)
