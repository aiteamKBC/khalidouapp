from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from hashlib import sha256
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.hci.planning import TEMPLATES, validate_template
from app.models.hci_delivery import HciCampaign
from app.models.hci_delivery import HciAssignment
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models import Employee
from app.models.hci_governance import HciAssessmentPlan
from app.schemas.hci_delivery import AssignInput
from app.schemas.hci_planning import PlanInput, PlanLaunch, PlanCopy, PlanRepeat
from app.services.hci_access import HciContext
from app.services.hci_content import instrument_or_404, version_or_404
from app.services.hci_delivery import (
    activate_campaign,
    allocate,
    campaign_data,
    create_campaign,
    now,
)
from app.services.hci_foundation import commit, paged, revision_matches, lock_company_metadata
from app.services.hci_governance import active_catalog


def templates(db, context):
    context.require("hci.campaigns.view", company_write=True)
    return {
        "templates": list(TEMPLATES),
        "scheduling": active_catalog(db, context.admin.company_id)["configuration"]["scheduling"],
    }


def suggested_window(db, context, kind):
    from app.domain.hci.calendar import next_opening

    context.require("hci.campaigns.view", company_write=True)
    if kind not in {row["kind"] for row in TEMPLATES}:
        raise ApiError(
            "HCI_TEMPLATE_NOT_FOUND", "Choose a supported reviewed assessment template.", 404
        )
    schedule = active_catalog(db, context.admin.company_id)["configuration"]["scheduling"]
    current = now()
    if kind in {"monthly_organisation", "monthly_development"}:
        value = next_opening(
            current,
            "monthly_anonymous" if kind == "monthly_organisation" else "monthly_confidential",
            schedule["timezone"],
            organisation_day=schedule["monthly_organisation_day"],
            development_day=schedule["monthly_development_day"],
            completion_days=schedule["completion_days"],
        )
    else:
        zone = ZoneInfo(schedule["timezone"])
        value = {
            "opens_at": current.isoformat(),
            "closes_at": (
                current.astimezone(zone) + timedelta(days=schedule["completion_days"])
            ).isoformat(),
            "timezone": schedule["timezone"],
        }
    return {"kind": kind, **value}


def plan_data(row):
    return {
        "id": str(row.id),
        "title": row.title,
        "kind": row.kind,
        "status": row.status,
        "revision": row.revision,
        "session_count": len(row.configuration["sessions"]),
    }


def list_plans(db, context, page, page_size):
    context.require("hci.campaigns.view", company_write=True)
    rows, meta = paged(
        db,
        select(HciAssessmentPlan)
        .where(HciAssessmentPlan.company_id == context.admin.company_id)
        .order_by(HciAssessmentPlan.created_at.desc(), HciAssessmentPlan.id),
        page,
        page_size,
    )
    return [plan_data(row[0]) for row in rows], meta


def plan_or_404(db, context, identity, *, lock=False):
    context.require("hci.campaigns.view", company_write=True)
    statement = select(HciAssessmentPlan).where(
        HciAssessmentPlan.id == identity, HciAssessmentPlan.company_id == context.admin.company_id
    )
    row = db.scalar(statement.with_for_update() if lock else statement)
    if row is None:
        raise ApiError("HCI_PLAN_NOT_FOUND", "Assessment package was not found.", 404)
    return row


def read_plan(db, context, identity):
    row = plan_or_404(db, context, identity)
    campaigns = list(
        db.scalars(
            select(HciCampaign)
            .where(
                HciCampaign.company_id == context.admin.company_id,
                HciCampaign.assessment_plan_id == identity,
                HciCampaign.parent_campaign_id.is_(None),
            )
            .order_by(HciCampaign.session_order, HciCampaign.id)
            .limit(21)
        )
    )
    return {**plan_data(row), "assessments": [campaign_data(item) for item in campaigns]}


def create_plan(db: Session, context: HciContext, payload: PlanInput):
    context.require("hci.campaigns.manage", company_write=True)
    # Serialise an initial duplicate request as well as later retries. A unique
    # constraint alone would turn the concurrent retry into an unhandled error.
    lock_company_metadata(db, context.admin.company_id)
    previous = db.scalar(
        select(HciAssessmentPlan).where(
            HciAssessmentPlan.company_id == context.admin.company_id,
            HciAssessmentPlan.request_key == payload.request_key,
        )
    )
    configuration = payload.model_dump(mode="json")
    if previous:
        if previous.configuration != configuration:
            raise ApiError(
                "HCI_REQUEST_KEY_REUSED", "Use a new request key for a different package.", 409
            )
        return read_plan(db, context, previous.id)
    codes = []
    for session in payload.sessions:
        for item in session.assessments:
            version = version_or_404(db, context, item.version_id)
            codes.append(instrument_or_404(db, context, version.instrument_id).code)
    try:
        validate_template(payload.kind, codes)
    except ValueError as error:
        raise ApiError("HCI_TEMPLATE_INCOMPLETE", str(error), 422) from None
    row = HciAssessmentPlan(
        company_id=context.admin.company_id,
        title=payload.title,
        kind=payload.kind,
        configuration=configuration,
        request_key=payload.request_key,
        created_by_admin_user_id=context.admin.id,
    )
    db.add(row)
    db.flush()
    for order, session in enumerate(payload.sessions):
        for index, item in enumerate(session.assessments):
            key = "plan-" + sha256(f"{row.id}:{order}:{index}".encode()).hexdigest()
            current = create_campaign(
                db, context, item.model_copy(update={"request_key": key}), persist=False
            )
            campaign = db.get(HciCampaign, UUID(current["id"]))
            campaign.assessment_plan_id, campaign.session_title, campaign.session_order = (
                row.id,
                session.title,
                order,
            )
    commit(db)
    return read_plan(db, context, row.id)


def launch_plan(db: Session, context: HciContext, identity: UUID, payload: PlanLaunch):
    context.require("hci.campaigns.manage", company_write=True)
    row = plan_or_404(db, context, identity, lock=True)
    revision_matches(row.revision, payload.expected_revision)
    if row.status != "draft":
        raise ApiError("HCI_PLAN_FROZEN", "Only a draft package can be launched.", 409)
    campaigns = list(
        db.scalars(
            select(HciCampaign)
            .where(
                HciCampaign.company_id == context.admin.company_id,
                HciCampaign.assessment_plan_id == row.id,
            )
            .order_by(HciCampaign.id)
            .limit(21)
            .with_for_update()
        )
    )
    if not campaigns or len(campaigns) > 20:
        raise ApiError("HCI_PLAN_INCOMPLETE", "Review the package assessments before launch.", 409)
    # Match standalone allocation lock ordering: campaign, source, instrument,
    # employee. Stable batch locks also serialize overlapping package launches.
    versions = list(
        db.scalars(
            select(HciContentVersion)
            .where(
                HciContentVersion.company_id == context.admin.company_id,
                HciContentVersion.id.in_([item.version_id for item in campaigns]),
            )
            .order_by(HciContentVersion.id)
            .with_for_update()
        )
    )
    list(
        db.scalars(
            select(HciInstrument)
            .where(
                HciInstrument.company_id == context.admin.company_id,
                HciInstrument.id.in_([item.instrument_id for item in versions]),
            )
            .order_by(HciInstrument.id)
            .with_for_update()
        )
    )
    employees = list(
        db.scalars(
            select(Employee.id)
            .where(
                Employee.company_id == context.admin.company_id,
                Employee.id.in_(payload.employee_ids),
                Employee.status == "active",
            )
            .order_by(Employee.id)
            .with_for_update(of=Employee, key_share=True)
        )
    )
    if len(employees) != len(payload.employee_ids):
        raise ApiError(
            "HCI_AUDIENCE_NOT_FOUND", "Choose active employees in your permitted company.", 404
        )
    first_open = min(item.opens_at for item in campaigns)
    last_close = max(item.closes_at for item in campaigns)
    overlap = db.scalar(
        select(HciAssignment.id)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .join(HciAssessmentPlan, HciAssessmentPlan.id == HciCampaign.assessment_plan_id)
        .where(
            HciAssignment.company_id == context.admin.company_id,
            HciCampaign.company_id == context.admin.company_id,
            HciAssessmentPlan.company_id == context.admin.company_id,
            HciAssessmentPlan.kind == row.kind,
            HciAssignment.employee_id.in_(payload.employee_ids),
            HciCampaign.opens_at < last_close,
            HciCampaign.closes_at > first_open,
            HciAssignment.status.not_in(["expired", "purged"]),
        )
        .limit(1)
    )
    if overlap:
        raise ApiError(
            "HCI_PACKAGE_WINDOW_OVERLAP",
            "An employee already has this kind of package in the overlapping period. Keep the existing baseline or choose a distinct reviewed cycle.",
            409,
        )
    # Atomic transaction: consent/source/eligibility failure in any session
    # leaves no partly launched package. Technical cohorts must be explicit.
    for campaign in campaigns:
        activate_campaign(db, context, campaign.id, campaign.revision, persist=False)
        allocate(
            db,
            context,
            campaign.id,
            AssignInput(employee_ids=payload.employee_ids, expected_revision=campaign.revision),
            persist=False,
        )
    row.status, row.revision = "active", row.revision + 1
    commit(db)
    return read_plan(db, context, row.id)


def calendar(db, context, starts_at: datetime, ends_at: datetime, page, page_size):
    context.require("hci.campaigns.view", company_write=True)
    if (
        starts_at.tzinfo is None
        or ends_at.tzinfo is None
        or not 0 < (ends_at - starts_at).total_seconds() <= 93 * 86400
    ):
        raise ApiError(
            "HCI_CALENDAR_WINDOW", "Choose an aware calendar window of at most93 days.", 422
        )
    rows, meta = paged(
        db,
        select(HciCampaign)
        .where(
            HciCampaign.company_id == context.admin.company_id,
            HciCampaign.opens_at < ends_at,
            HciCampaign.closes_at >= starts_at,
        )
        .order_by(HciCampaign.opens_at, HciCampaign.id),
        page,
        page_size,
    )
    return [campaign_data(row[0]) for row in rows], meta


def copy_plan(db, context, identity, payload: PlanCopy):
    context.require("hci.campaigns.manage", company_write=True)
    original = plan_or_404(db, context, identity)
    # Reuse reviewed session structure, not employee answers, allocations or
    # approval signatures. New campaign source/governance checks still apply.
    body = PlanInput.model_validate(original.configuration)
    sessions = []
    for session in body.sessions:
        assessments = []
        for assessment in session.assessments:
            key = (
                "reuse-"
                + sha256(f"{payload.request_key}:{assessment.version_id}".encode()).hexdigest()
            )
            assessments.append(
                assessment.model_copy(
                    update={
                        "title": f"{payload.title} · {assessment.title}"[:240],
                        "opens_at": payload.opens_at,
                        "closes_at": payload.closes_at,
                        "request_key": key,
                    }
                )
            )
        sessions.append(session.model_copy(update={"assessments": assessments}))
    return create_plan(
        db,
        context,
        body.model_copy(
            update={
                "title": payload.title,
                "sessions": sessions,
                "request_key": payload.request_key,
            }
        ),
    )


def close_plan(db, context, identity, revision):
    context.require("hci.campaigns.manage", company_write=True)
    row = plan_or_404(db, context, identity, lock=True)
    revision_matches(row.revision, revision)
    campaigns = list(
        db.scalars(
            select(HciCampaign)
            .where(
                HciCampaign.company_id == context.admin.company_id,
                HciCampaign.assessment_plan_id == row.id,
            )
            .order_by(HciCampaign.id)
            .limit(1001)
            .with_for_update()
        )
    )
    if len(campaigns) > 1000:
        raise ApiError(
            "HCI_PACKAGE_HISTORY_REVIEW", "Review archived cycles before closing this package.", 409
        )
    # A worker that held a parent before our first statement may have committed
    # a last child while we waited. Parent locks are now held; a fresh snapshot
    # includes that child and prevents a live cycle surviving package closure.
    campaigns = list(
        db.scalars(
            select(HciCampaign)
            .where(
                HciCampaign.company_id == context.admin.company_id,
                HciCampaign.assessment_plan_id == row.id,
            )
            .order_by(HciCampaign.id)
            .limit(1001)
            .with_for_update()
        )
    )
    if len(campaigns) > 1000:
        raise ApiError(
            "HCI_PACKAGE_HISTORY_REVIEW", "Review archived cycles before closing this package.", 409
        )
    for campaign in campaigns:
        campaign.status, campaign.revision = "closed", campaign.revision + 1
        campaign.repeat_months = campaign.next_cycle_at = None
    if campaigns:
        db.execute(
            update(HciAssignment)
            .where(
                HciAssignment.company_id == context.admin.company_id,
                HciAssignment.campaign_id.in_([campaign.id for campaign in campaigns]),
            )
            .values(next_notification_at=None)
        )
    row.status, row.revision = "closed", row.revision + 1
    commit(db)
    return read_plan(db, context, row.id)


def repeat_plan(db, context, identity, payload: PlanRepeat):
    from app.services.hci_recurring import save_recurrence

    context.require("hci.campaigns.manage", company_write=True)
    row = plan_or_404(db, context, identity, lock=True)
    revision_matches(row.revision, payload.expected_revision)
    if row.status != "active" or row.kind == "purposeful_retest":
        raise ApiError(
            "HCI_PACKAGE_REPEAT_UNAVAILABLE",
            "Repeat only an active prescribed development package, not an objective retest.",
            409,
        )
    campaigns = list(
        db.scalars(
            select(HciCampaign)
            .where(
                HciCampaign.company_id == context.admin.company_id,
                HciCampaign.assessment_plan_id == row.id,
                HciCampaign.parent_campaign_id.is_(None),
            )
            .order_by(HciCampaign.id)
            .limit(21)
            .with_for_update()
        )
    )
    if len(campaigns) > 20:
        raise ApiError(
            "HCI_PACKAGE_HISTORY_REVIEW", "Review the package source sessions first.", 409
        )
    for campaign in campaigns:
        months = None
        if payload.enabled:
            if row.kind in {"monthly_organisation", "monthly_development"}:
                months = 1
            elif row.kind == "quarterly_pco" or (
                row.kind == "onboarding" and campaign.instrument_code == "PCO"
            ):
                months = 3
            elif row.kind == "annual_asp" or (
                row.kind == "onboarding"
                and campaign.instrument_code == "ASP"
                and payload.include_annual_asp
            ):
                months = 12
        save_recurrence(db, context, campaign.id, campaign.revision, months, persist=False)
    row.revision += 1
    commit(db)
    return read_plan(db, context, row.id)
