"""Spec 013 — open-track rollouts, schedule, check-ins, explicit deletion.

Owner: agent B. Contract: specs/013-employee-assessments/contracts.md.

Open assessments reuse the HCI campaign engine (``hci_delivery``): one campaign
per rollout, one ``hci_assignments`` row per employee, sealed form/answers/
result, and the existing ``/hci/me/assignments`` player. Spec 013 changes:
- HR rolls a published paper out to all current employees at once; conduct
  papers go to the teams its assignment rules name. Since the owner request
  of 13 Dec a rollout is an assignment rule (source ``rollout``) delivered by
  ``assessment_delivery``; this endpoint keeps its path and response shape.
- Campaigns keep answers until HR or an admin deletes them
  (``retention_days`` / ``purge_after`` are NULL; no automatic purge).
- A rollout opens at once and closes on the chosen date. Check-ins repeat
  monthly and PCO every three months; named schedules (spec 024) decide both.
"""

from datetime import UTC, datetime, timedelta
from hashlib import sha256
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import audience as audience_rules
from app.domain.assessments import open_schedule
from app.models import Employee
from app.models.assessments import (
    AssessmentAssignmentRule,
    AssessmentItemMark,
    AssessmentMarkSuggestion,
)
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.schemas.assessments import OpenRollout
from app.services import assessment_delivery, assessment_survey
from app.services.assessment_access import AssessmentAccess
from app.services.assessment_notifications import notify
from app.services.audit import record_audit_log
from app.services.hci_access import HciContext, context_for
from app.services.hci_delivery import utc
from app.services.hci_foundation import commit

OPEN_LINK = "/employee?tab=assessments"
# The HCI engine checks these capabilities. HR authority in spec 013 is the
# assessments HR role (assessment_access), so the rollout acts with exactly
# these on HR's behalf; it never grants keys, results or wellbeing reading.
ROLLOUT_CAPABILITIES = assessment_delivery.DELIVERY_CAPABILITIES
DEFAULT_CONSENT = assessment_delivery.DEFAULT_CONSENT
GOVERNANCE_REFERENCE = assessment_delivery.GOVERNANCE_REFERENCE


def now() -> datetime:
    return datetime.now(UTC)


def _iso(value):
    return utc(value).isoformat() if value else None


def can_view_wellbeing(db: Session, access: AssessmentAccess) -> bool:
    """MWB answers: HR with the explicit wellbeing grant only, never a leader."""
    if not access.is_hr:
        return False
    if access.admin.is_super_admin:
        return True
    return "hci.wellbeing.view" in context_for(db, access.admin).capabilities


# ---- employee overview -----------------------------------------------------


def _open_track_rows(db: Session, employee: Employee, current: datetime):
    return db.execute(
        select(HciAssignment, HciCampaign, HciInstrument.assessment_kind)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
        .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
        .where(
            HciAssignment.company_id == employee.company_id,
            HciAssignment.employee_id == employee.id,
            HciAssignment.track == "open",
            HciCampaign.company_id == employee.company_id,
            HciInstrument.company_id == employee.company_id,
            HciCampaign.classification != "anonymous",
            HciCampaign.status == "active",
            HciCampaign.closes_at > current,
            HciAssignment.status.in_(["assigned", "in_progress"]),
        )
        .order_by(HciCampaign.opens_at, HciCampaign.id)
        .limit(50)
    ).all()


def _due_dates(
    db: Session, employee: Employee, attempt_ids: list[UUID], current: datetime
) -> dict[str, str]:
    """Due dates set by assignment rules, per attempt id (one query)."""
    if not attempt_ids:
        return {}
    grant = assessment_delivery.Grant
    dates: dict[UUID, list[datetime]] = {}
    for attempt_id, due_at in db.execute(
        select(grant.hci_assignment_id, grant.due_at).where(
            grant.company_id == employee.company_id,
            grant.employee_id == employee.id,
            grant.hci_assignment_id.in_(attempt_ids),
            grant.due_at.is_not(None),
        )
    ):
        dates.setdefault(attempt_id, []).append(utc(due_at))
    # A copy kept from an earlier month can have several: the next one, else the last one.
    return {
        str(attempt_id): _iso(
            min((value for value in values if value > current), default=max(values))
        )
        for attempt_id, values in dates.items()
    }


def overview(db: Session, employee: Employee) -> dict:
    from app.services.hci_attempts import assignment_data

    current = now()
    assignments, checkins = [], []
    rows = _open_track_rows(db, employee, current)
    due = _due_dates(db, employee, [row.id for row, _campaign, _kind in rows], current)
    for row, campaign, kind in rows:
        checkin = open_schedule.is_checkin(campaign.instrument_code, kind)
        state = assignment_data(row, campaign)["status"]
        if state not in {"assigned", "in_progress"}:
            continue
        assignments.append(
            {
                "id": str(row.id),
                "title": campaign.title,
                "kind": "checkin" if checkin and kind not in {"checkin", "wellbeing"} else kind,
                "instrument_code": campaign.instrument_code,
                "status": state,
                "opens_at": _iso(campaign.opens_at),
                "closes_at": _iso(row.deadline or campaign.closes_at),
                "available": utc(campaign.opens_at) <= current,
                "pauses_screenshots": checkin,
            }
        )
        if checkin:
            checkins.append((utc(campaign.opens_at), utc(campaign.closes_at), str(row.id)))
    checkin = None
    if checkins:
        first_open = min(opens for opens, _closes, _id in checkins)
        window = [item for item in checkins if item[0] == first_open]
        checkin = {
            "opens_at": first_open.isoformat(),
            "closes_at": max(closes for _opens, closes, _id in window).isoformat(),
            "assignment_ids": [identity for _opens, _closes, identity in window],
        }
    for item in assignments:
        item["due_at"] = due.get(item["id"])
    return {
        "assignments": assignments,
        "survey": assessment_survey.employee_state(db, employee),
        "checkin": checkin,
        # Owner request 13 Dec: papers offered on request; starting one creates the attempt.
        "available": assessment_delivery.available_open(db, employee),
    }


# ---- HR rollouts -------------------------------------------------------------


class OpenRolloutRequest(OpenRollout):
    """Contract ``OpenRollout`` plus the wellbeing care details MWB requires."""

    instructions: str = ""
    care_protocol_reference: str = ""
    care_support_contact: str = ""


def _rollout_context(access: AssessmentAccess) -> HciContext:
    access.require("assessments.schedule.manage")
    return HciContext(access.admin, ROLLOUT_CAPABILITIES)


def _rollout_audience(db: Session, company_id: UUID, instrument: HciInstrument) -> dict:
    """Everyone; a conduct paper goes to the teams its assignment rules name."""
    if instrument.assessment_kind != "conduct":
        return audience_rules.EVERYONE.as_json()
    teams: set[UUID] = set()
    for definition in db.scalars(
        select(AssessmentAssignmentRule.audience)
        .where(
            AssessmentAssignmentRule.company_id == company_id,
            AssessmentAssignmentRule.instrument_id == instrument.id,
            AssessmentAssignmentRule.status != "ended",
        )
        .limit(100)
    ):
        try:
            parsed = audience_rules.parse(definition)
        except audience_rules.AudienceError:
            continue
        for clause in parsed.include:
            for condition in clause.conditions:
                if condition.type in {"teams", "team_role"}:
                    teams.update(condition.team_ids)
    if not teams:
        raise ApiError(
            "ASSESSMENT_AUDIENCE_INVALID",
            "Choose the teams for this conduct paper first (Audience and delivery).",
            422,
        )
    return {
        "include": [
            {"conditions": [{"type": "teams", "team_ids": sorted(str(value) for value in teams)}]}
        ],
        "exclude": [],
    }


def campaign_summary(campaign: HciCampaign, counts: dict | None = None) -> dict:
    counts = counts or {}
    return {
        "campaign_id": str(campaign.id),
        "title": campaign.title,
        "instrument_code": campaign.instrument_code,
        "opens_at": _iso(campaign.opens_at),
        "closes_at": _iso(campaign.closes_at),
        "status": campaign.status,
        "repeat_months": campaign.repeat_months,
        "next_cycle_at": _iso(campaign.next_cycle_at),
        "pauses_screenshots": open_schedule.is_checkin(campaign.instrument_code),
        "assigned_count": sum(counts.values()),
        "submitted_count": counts.get("submitted", 0),
        "in_progress_count": counts.get("in_progress", 0),
        "not_started_count": counts.get("assigned", 0),
    }


def _status_counts(db: Session, company_id: UUID, campaign_ids: list[UUID]) -> dict:
    result: dict = {}
    if not campaign_ids:
        return result
    for campaign_id, status, count in db.execute(
        select(HciAssignment.campaign_id, HciAssignment.status, func.count())
        .where(
            HciAssignment.company_id == company_id,
            HciAssignment.campaign_id.in_(campaign_ids),
        )
        .group_by(HciAssignment.campaign_id, HciAssignment.status)
    ):
        result.setdefault(campaign_id, {})[status] = count
    return result


def _rollout_summary(db: Session, campaign: HciCampaign, created: int) -> dict:
    counts = _status_counts(db, campaign.company_id, [campaign.id])
    summary = campaign_summary(campaign, counts.get(campaign.id))
    rule = db.scalar(
        select(AssessmentAssignmentRule)
        .where(
            AssessmentAssignmentRule.company_id == campaign.company_id,
            AssessmentAssignmentRule.campaign_id == campaign.id,
        )
        .limit(1)
    )
    if rule is not None and rule.repeat == "every_months":
        # The repeat now belongs to the rule, not to the campaign.
        summary["repeat_months"] = rule.repeat_months
        summary["next_cycle_at"] = _iso(rule.next_run_at)
    return {**summary, "created": created}


def rollout(db: Session, access: AssessmentAccess, payload: OpenRolloutRequest) -> dict:
    """Old rollout endpoint, kept as a thin wrapper (owner request 13 Dec).

    Creates an ``assigned`` rule (source ``rollout``) for everyone (conduct
    papers: the teams its rules name) and delivers this cycle now, in one
    transaction. Check-ins repeat monthly and PCO every three months (the rule
    repeats, not the campaign). Response shape unchanged.
    """
    from uuid import NAMESPACE_URL, uuid5

    context = _rollout_context(access)
    company_id = access.admin.company_id
    request_key = "open-" + sha256(payload.request_key.encode()).hexdigest()[:60]
    previous = db.scalar(
        select(HciCampaign).where(
            HciCampaign.company_id == company_id, HciCampaign.request_key == request_key
        )
    )
    if previous is not None:
        return _rollout_summary(db, previous, 0)
    instrument = db.scalar(
        select(HciInstrument)
        .where(HciInstrument.id == payload.instrument_id, HciInstrument.company_id == company_id)
        .with_for_update()
    )
    if instrument is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Paper was not found.", 404)
    if instrument.track != "open" or instrument.assessment_kind not in open_schedule.ROLLOUT_KINDS:
        raise ApiError(
            "ASSESSMENT_NOT_OPEN_TRACK",
            "Roll out open-track questionnaires, conduct papers and check-ins only. The staff "
            "survey runs from its own schedule; exams are requested.",
            409,
        )
    timezone = assessment_delivery.company_timezone(db, company_id)
    opens = now() - timedelta(minutes=1)
    closes = open_schedule.end_of_local_day(payload.closes_on, timezone)
    if closes <= now():
        raise ApiError("HCI_WINDOW_CLOSED", "Choose a closing date in the future.", 422)
    months = open_schedule.repeat_months(instrument.code)
    rule = AssessmentAssignmentRule(
        id=uuid5(NAMESPACE_URL, f"khaliduo:{company_id}:rollout:{payload.request_key}"),
        company_id=company_id,
        instrument_id=instrument.id,
        audience=_rollout_audience(db, company_id, instrument),
        delivery="assigned",
        # A one-off rollout ends with its closing date; a repeating one keeps going.
        available_until=None if months else closes,
        repeat="every_months" if months else "once",
        repeat_months=months,
        include_future=False,
        status="active",
        source="rollout",
        created_by_admin_user_id=access.admin.id,
        reached_count=0,
        revision=1,
    )
    db.add(rule)
    db.flush()
    campaign = assessment_delivery.build_campaign(
        db,
        context,
        instrument,
        title=payload.title,
        opens=opens,
        closes=closes,
        timezone=timezone,
        request_key=request_key,
        instructions=payload.instructions,
        care_protocol_reference=payload.care_protocol_reference,
        care_support_contact=payload.care_support_contact,
    )
    rule.campaign_id = campaign.id
    current = now()
    outcome = assessment_delivery.deliver(
        db, rule, instrument, current, limit=1000, context=context, campaign=campaign
    )
    if outcome.more:
        raise ApiError("HCI_AUDIENCE_LIMIT", "A rollout supports at most 1000 employees.", 422)
    assessment_delivery.refresh_reached(db, rule, instrument, current)
    assessment_delivery.schedule_next(rule, current, outcome)
    record_audit_log(
        db,
        access.admin,
        "assessment_rule_created",
        "assessment_assignment_rule",
        entity_id=rule.id,
        details={"source": "rollout", "instrument_id": str(instrument.id)},
    )
    record_audit_log(
        db,
        access.admin,
        "assessment.open_rollout",
        "hci_campaign",
        entity_id=campaign.id,
        entity_name=campaign.title,
        details={"instrument_code": instrument.code, "assigned": outcome.granted},
    )
    commit(db)
    return _rollout_summary(db, campaign, outcome.granted)


# ---- H8 schedule -------------------------------------------------------------


def schedule(db: Session, access: AssessmentAccess) -> dict:
    """Survey windows and open-track campaigns with counts. Never names."""
    access.require("assessments.schedule.manage")
    company_id = access.admin.company_id
    campaigns = list(
        db.scalars(
            select(HciCampaign)
            .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
            .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
            .where(
                HciCampaign.company_id == company_id,
                HciInstrument.company_id == company_id,
                HciInstrument.track == "open",
                HciCampaign.classification != "anonymous",
            )
            .order_by(HciCampaign.opens_at.desc(), HciCampaign.id)
            .limit(100)
        )
    )
    counts = _status_counts(db, company_id, [row.id for row in campaigns])
    rows = [campaign_summary(row, counts.get(row.id)) for row in campaigns]
    survey = assessment_survey.settings_view(db, access)
    return {
        "survey": {
            "enabled": survey["enabled"],
            "uses_default_notice": not survey["notice_text"],
            "instruments": survey["instruments"],
            "windows": assessment_survey.recent_windows(db, company_id, 12),
        },
        "checkins": [row for row in rows if row["pauses_screenshots"]],
        "rollouts": [row for row in rows if not row["pauses_screenshots"]],
    }


# ---- explicit deletion (no automatic purge) ----------------------------------


def delete_attempt(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    """HR/admin erases one attempt's answers and results. Audited without content."""
    from app.services import assessment_periods, assessment_personal_analysis
    from app.services.hci_response_assets import erase

    access.require_hr()
    company_id = access.admin.company_id
    row = db.scalar(
        select(HciAssignment)
        .where(HciAssignment.id == attempt_id, HciAssignment.company_id == company_id)
        .with_for_update()
    )
    if row is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    if row.status == "purged":
        return {"id": str(row.id), "status": row.status, "revision": row.revision}
    erase(db, row.id, company_id)
    # AI mark suggestions may paraphrase the answer: they go with it.
    db.execute(
        delete(AssessmentMarkSuggestion).where(
            AssessmentMarkSuggestion.company_id == company_id,
            AssessmentMarkSuggestion.attempt_id == row.id,
        )
    )
    # AI and person marks of written answers, their reasons and history.
    db.execute(
        delete(AssessmentItemMark).where(
            AssessmentItemMark.company_id == company_id,
            AssessmentItemMark.attempt_id == row.id,
        )
    )
    row.encrypted_answers = row.encrypted_result = None
    row.score_total = row.passed = row.result_released_at = None
    row.next_notification_at = None
    row.status, row.revision = "purged", row.revision + 1
    record_audit_log(
        db,
        access.admin,
        "assessment.attempt_answers_deleted",
        "hci_assignment",
        entity_id=row.id,
        details={"track": row.track},
    )
    # Spec 024: the month's figures without this attempt.
    assessment_periods.forget_attempt(db, row)
    assessment_personal_analysis.forget_attempt(db, row)
    commit(db)
    return {"id": str(row.id), "status": row.status, "revision": row.revision}


# ---- jobs --------------------------------------------------------------------


def notify_assignment_events(db: Session, company_id: UUID, events: list[tuple]) -> int:
    """Mirror the HCI job's in-app 'available' / 'due soon' events to the portal and email.

    ``events`` are ``(assignment_id, kind)`` pairs that the HCI job just
    recorded once each. Titles say only that an assessment is open or due.
    """
    if not events:
        return 0
    rows = dict(
        db.execute(
            select(HciAssignment.id, HciAssignment.employee_id).where(
                HciAssignment.company_id == company_id,
                HciAssignment.id.in_([identity for identity, _kind in events]),
            )
        ).all()
    )
    papers = {
        identity: (code, assessment_kind)
        for identity, code, assessment_kind in db.execute(
            select(HciAssignment.id, HciCampaign.instrument_code, HciInstrument.assessment_kind)
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
            .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
            .where(
                HciAssignment.company_id == company_id,
                HciAssignment.id.in_(list(rows)),
            )
        )
    }
    sent = 0
    for identity, kind in events:
        if identity not in rows:
            continue
        checkin = open_schedule.is_checkin(*papers.get(identity, ("", None)))
        opening = kind == "available"
        title = (
            ("Your check-in is open" if checkin else "An assessment is open for you")
            if opening
            else (
                "Reminder: your check-in closes soon"
                if checkin
                else "Reminder: an assessment is due soon"
            )
        )
        sent += notify(
            db,
            company_id=company_id,
            kind="checkin_open" if checkin else "assignment_open",
            title=title,
            body="Open Khaliduo and go to My assessments.",
            link=OPEN_LINK,
            employee_id=rows[identity],
            dedupe_key=f"hci:{identity}:{kind}",
        )
    return sent


def maintain(db: Session, company_id: UUID) -> dict:
    """Job step for spec 013 (from hci_jobs.maintain): survey windows and expired pauses.

    Flushes only; the HCI job commits. Never deletes answers or results.
    """
    from app.core.config import settings

    if not settings.assessments_enabled:
        return {"enabled": False}
    current = now()
    survey = assessment_survey.tick(db, company_id, current)
    pauses = assessment_survey.cleanup_pauses(db, company_id, current)
    db.flush()
    # Owner request 13 Dec, part C: assignment rules due now, reminders, overdue notices.
    rules = assessment_delivery.maintain(db, company_id, current)
    return {
        "enabled": True,
        "survey": survey,
        "capture_pauses_removed": pauses,
        "assignment_rules": rules,
    }


# ---- staff survey: form with figures (agent G) --------------------------------
# The survey service projects items without images. These wrappers add the
# question and option figure ids from the frozen snapshot, and serve those
# figures to employees whose survey is open. The portal fetches every figure of
# the survey when the form loads, never per answer, so image requests reveal
# nothing about what anyone answered.


def _figure_ids(item: dict) -> list[str]:
    values = [item.get("stimulus_asset_id")]
    values += [choice.get("stimulus_asset_id") for choice in item.get("choices", [])]
    return [str(value) for value in values if value]


def _survey_versions(db: Session, employee: Employee):
    window = assessment_survey.open_window(db, employee.company_id)
    if window is None:
        raise ApiError("SURVEY_CLOSED", "The staff survey is not open.", 404)
    return window, assessment_survey._versions(db, window)


def survey_form(db: Session, employee: Employee, language: str = "en") -> dict:
    """``assessment_survey.survey_form`` plus figure ids and a ``figures`` list."""
    form = assessment_survey.survey_form(db, employee, language)
    _, versions = _survey_versions(db, employee)
    by_code = {
        entry["instrument_code"]: {item["original_id"]: item for item in version.items}
        for entry, version in versions
    }
    figures: list[str] = []
    for section in form["sections"]:
        source = by_code.get(section["instrument_code"], {})
        for public in section["items"]:
            item = source.get(public["original_id"], {})
            if item.get("stimulus_asset_id"):
                public["stimulus_asset_id"] = str(item["stimulus_asset_id"])
            images = {
                choice["id"]: str(choice["stimulus_asset_id"])
                for choice in item.get("choices", [])
                if choice.get("stimulus_asset_id")
            }
            for choice in public.get("choices", []):
                if choice["id"] in images:
                    choice["stimulus_asset_id"] = images[choice["id"]]
            figures.extend(_figure_ids(item))
    form["figures"] = list(dict.fromkeys(figures))
    return form


def survey_figure(db: Session, employee: Employee, asset_id: UUID):
    """A figure of the open survey, for an employee who has not answered it yet."""
    from app.models.hci_content import HciContentAsset
    from app.services.hci_assets import asset_path

    window, versions = _survey_versions(db, employee)
    if assessment_survey._answered(db, window.id, employee):
        raise ApiError("HCI_FIGURE_NOT_FOUND", "Figure was not found.", 404)
    allowed = {
        value for _, version in versions for item in version.items for value in _figure_ids(item)
    }
    if str(asset_id) not in allowed:
        raise ApiError("HCI_FIGURE_NOT_FOUND", "Figure was not found.", 404)
    asset = db.scalar(
        select(HciContentAsset).where(
            HciContentAsset.id == asset_id, HciContentAsset.company_id == employee.company_id
        )
    )
    if asset is None:
        raise ApiError("HCI_FIGURE_NOT_FOUND", "Figure was not found.", 404)
    path = asset_path(asset)
    if not path.is_file() or path.stat().st_size != asset.byte_size:
        raise ApiError("HCI_FIGURE_UNAVAILABLE", "The figure is unavailable. Tell HR.", 503)
    return path, asset.content_type
