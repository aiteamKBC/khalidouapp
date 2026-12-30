"""Explicit opt-in recurrence of an approved identified cohort, outside ingestion."""

from datetime import UTC
from zoneinfo import ZoneInfo
from hashlib import sha256
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.hci.recurrence import following_cycle
from app.models import Employee
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.schemas.hci_delivery import AssignInput, CampaignInput
from app.services.hci_access import HciContext
from app.services.hci_delivery import (
    activate_campaign,
    allocate,
    campaign_data,
    campaign_or_404,
    create_campaign,
    now,
    utc,
)
from app.services.hci_foundation import commit, revision_matches


def save_recurrence(
    db: Session,
    context: HciContext,
    campaign_id: UUID,
    revision: int,
    months: int | None,
    *,
    persist=True,
):
    context.require("hci.campaigns.manage", company_write=True)
    parent = campaign_or_404(db, context, campaign_id, lock=True)
    revision_matches(parent.revision, revision)
    if months is not None:
        code = db.scalar(
            select(HciInstrument.code)
            .join(HciContentVersion, HciContentVersion.instrument_id == HciInstrument.id)
            .where(
                HciContentVersion.id == parent.version_id,
                HciContentVersion.company_id == context.admin.company_id,
                HciInstrument.company_id == context.admin.company_id,
            )
        )
        permitted = {
            "PCO": 3,
            "ASP": 12,
            "CPR": 12,
            "PSY": 1,
            "RCL": 1,
            "CPC": 1,
            "JS": 1,
            "PEOU": 1,
            "PU": 1,
            "TI": 1,
            "OJ": 1,
            "SS": 1,
            "HRE": 1,
            "MWB": 1,
            "WELLBEING": 1,
        }
        if parent.parent_campaign_id or parent.status != "active" or permitted.get(code) != months:
            raise ApiError(
                "HCI_RECURRENCE_NOT_APPLICABLE",
                "Repeat only an approved PCO baseline every three months, optional ASP annually, or approved monthly confidential development.",
                422,
            )
        from app.services.hci_governance import active_catalog

        schedule = (
            parent.scheduling_snapshot
            or active_catalog(db, context.admin.company_id)["configuration"]["scheduling"]
        )
        # Check-ins open on the day HR chose for them (spec 024); no fixed day.
        opening_day = schedule["monthly_organisation_day"]
        if (
            code in {"JS", "PEOU", "PU", "TI", "OJ", "SS", "HRE"}
            and utc(parent.opens_at).astimezone(ZoneInfo(parent.timezone)).day != opening_day
        ):
            raise ApiError(
                "HCI_MONTHLY_OPENING_REQUIRED",
                f"This monthly source cycle opens on day {opening_day}; configure that explicit opening first.",
                422,
            )
        # Onboarding PCO is the baseline: recurrence starts three months after it,
        # rather than assigning a second immediate global-quarter baseline.
        parent.next_cycle_at = following_cycle(utc(parent.opens_at), months, parent.timezone)
        if parent.next_cycle_at < utc(parent.closes_at):
            raise ApiError(
                "HCI_CYCLE_OVERLAP", "Close the baseline before its next cycle opens.", 422
            )
    else:
        parent.next_cycle_at = None
    parent.repeat_months = months
    parent.recurrence_error = None
    parent.revision += 1
    commit(db) if persist else db.flush()
    return campaign_data(parent)


def create_due(db: Session, context: HciContext, limit: int = 1):
    context.require("hci.campaigns.manage", company_write=True)
    if not settings.hci_collection_enabled:
        return {"created": 0, "missed_windows": 0, "paused": True}
    current = now()
    query = select(HciCampaign).where(
        HciCampaign.company_id == context.admin.company_id,
        HciCampaign.status == "active",
        HciCampaign.repeat_months.is_not(None),
        HciCampaign.next_cycle_at <= current,
        HciCampaign.classification != "anonymous",
    )
    if not settings.hci_confidential_collection_enabled:
        query = query.where(HciCampaign.classification == "identified")
    parents = list(
        db.scalars(
            query.order_by(HciCampaign.next_cycle_at, HciCampaign.id)
            .limit(limit)
            .with_for_update(skip_locked=True)
        )
    )
    created = missed = errors = 0
    for parent in parents:
        opens = utc(parent.next_cycle_at)
        zone = ZoneInfo(parent.timezone)
        window = utc(parent.closes_at).astimezone(zone) - utc(parent.opens_at).astimezone(zone)
        closes = (opens.astimezone(zone) + window).astimezone(UTC)
        try:
            with db.begin_nested():
                if closes > current:
                    _create_child(db, context, parent, opens, closes)
                anchor = utc(parent.opens_at).astimezone(ZoneInfo(parent.timezone)).day
                parent.next_cycle_at = following_cycle(
                    opens, parent.repeat_months, parent.timezone, anchor
                )
                parent.revision += 1
            if closes > current:
                created += 1
            else:
                missed += 1
        except (ApiError, ValueError) as error:
            # A retired/unready source pauses only its own schedule; no partial child
            # survives the savepoint, and later eligible parents remain processable.
            parent.recurrence_error = (
                error.code if isinstance(error, ApiError) else "HCI_INVALID_RECURRING_SETUP"
            )
            parent.repeat_months = parent.next_cycle_at = None
            parent.revision += 1
            errors += 1
    commit(db)
    return {
        "created": created,
        "missed_windows": missed,
        "attention_required": errors,
        "paused": False,
    }


def _create_child(db, context, parent, opens, closes):
    audience = list(
        db.scalars(
            select(HciAssignment.employee_id)
            .join(Employee, Employee.id == HciAssignment.employee_id)
            .where(
                HciAssignment.campaign_id == parent.id,
                HciAssignment.company_id == context.admin.company_id,
                Employee.company_id == context.admin.company_id,
                Employee.status == "active",
            )
            .order_by(HciAssignment.employee_id)
            .limit(1001)
        )
    )
    if len(audience) > 1000:
        raise ApiError(
            "HCI_AUDIENCE_LIMIT", "Review this cohort before creating another cycle.", 409
        )
    body = CampaignInput(
        version_id=parent.version_id,
        title=parent.title,
        purpose=parent.purpose,
        consent_text=parent.consent_text,
        opens_at=opens,
        closes_at=closes,
        timezone=parent.timezone,
        duration_minutes=parent.duration_minutes,
        technical_blueprint_id=parent.technical_blueprint_id,
        # Spec 013: NULL retention (no automatic purge) passes validation, then stays NULL.
        retention_days=parent.retention_days or 1,
        disclose_results=parent.disclose_results,
        governance_reference=parent.governance_reference,
        privacy_mode=parent.privacy_mode,
        privacy_adaptation_reference=parent.privacy_adaptation_reference,
        administration_instructions=parent.administration_instructions,
        care_protocol_reference=parent.care_protocol_reference,
        care_support_contact=parent.care_support_contact,
        request_key="cycle-" + sha256(f"{parent.id}:{opens.isoformat()}".encode()).hexdigest(),
    )
    row = create_campaign(db, context, body, persist=False)
    child = campaign_or_404(db, context, UUID(row["id"]), lock=True)
    child.privacy_notice = parent.privacy_notice
    if parent.retention_days is None:
        child.retention_days = child.purge_after = None
    child.scheduling_snapshot = parent.scheduling_snapshot
    child.parent_campaign_id = parent.id
    child.assessment_plan_id, child.session_title, child.session_order = (
        parent.assessment_plan_id,
        parent.session_title,
        parent.session_order,
    )
    if child.status == "draft":
        activate_campaign(db, context, child.id, child.revision, persist=False)
    for offset in range(0, len(audience), 100):
        allocate(
            db,
            context,
            child.id,
            AssignInput(
                employee_ids=audience[offset : offset + 100], expected_revision=child.revision
            ),
            persist=False,
        )
