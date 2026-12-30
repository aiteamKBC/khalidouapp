import json
from datetime import timedelta
from hashlib import sha256
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, undefer

from app.domain.assessments import arabic
from app.core.exceptions import ApiError
from app.core.config import settings
from app.core.hci_private import seal, unseal
from app.domain.hci import projection
from app.domain.hci.scoring import score_dimensions, validate_answers
from app.models import Employee
from app.models.hci_content import HciContentAsset, HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign, HciNotification
from app.schemas.hci_delivery import AnswerInput, StartInput
from app.services import assessment_periods, assessment_personal_analysis
from app.services.hci_delivery import now, utc
from app.services.hci_foundation import commit, paged, revision_matches


def own_assignment(
    db: Session, employee: Employee, assignment_id: UUID, *, lock=False, private=False
):
    query = select(HciAssignment).where(
        HciAssignment.id == assignment_id,
        HciAssignment.employee_id == employee.id,
        HciAssignment.company_id == employee.company_id,
    )
    if private:
        query = query.options(
            undefer(HciAssignment.encrypted_form),
            undefer(HciAssignment.encrypted_answers),
            undefer(HciAssignment.encrypted_result),
        )
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise ApiError("HCI_ASSIGNMENT_NOT_FOUND", "Assessment was not found.", 404)
    campaign = db.scalar(
        select(HciCampaign).where(
            HciCampaign.id == row.campaign_id, HciCampaign.company_id == employee.company_id
        )
    )
    if campaign is None or campaign.classification == "anonymous":
        raise ApiError("HCI_ASSIGNMENT_NOT_FOUND", "Assessment was not found.", 404)
    return row, campaign


def assignment_data(row: HciAssignment, campaign: HciCampaign) -> dict:
    state = row.status
    if state in {"assigned", "in_progress"} and now() >= utc(row.deadline or campaign.closes_at):
        state = "expired"
    elif state in {"assigned", "in_progress"} and campaign.status == "closed":
        state = "closed"
    return {
        "id": str(row.id),
        "campaign_id": str(campaign.id),
        "assessment_plan_id": str(campaign.assessment_plan_id)
        if campaign.assessment_plan_id
        else None,
        "session_title": campaign.session_title,
        "session_order": campaign.session_order,
        "title": campaign.title,
        "purpose": campaign.purpose,
        "purpose_ar": arabic.arabic_for(campaign.purpose),
        "consent_text": campaign.consent_text,
        "consent_text_ar": arabic.arabic_for(campaign.consent_text),
        "opens_at": utc(campaign.opens_at).isoformat(),
        "closes_at": utc(campaign.closes_at).isoformat(),
        "duration_minutes": row.duration_minutes
        if row.duration_minutes is not None
        else campaign.duration_minutes,
        "classification": campaign.classification,
        "status": state,
        "revision": row.revision,
        "form_sha256": row.form_sha256,
        "deadline": utc(row.deadline).isoformat() if row.deadline else None,
        "submitted_at": utc(row.submitted_at).isoformat() if row.submitted_at else None,
        "server_time": now().isoformat(),
        "disclose_results": campaign.disclose_results,
        "privacy_notice": campaign.privacy_notice,
        "privacy_notice_ar": arabic.arabic_for(campaign.privacy_notice),
        "care_support_contact": campaign.care_support_contact,
        "responses_retained_until": utc(campaign.purge_after).isoformat()
        if campaign.purge_after
        else None,
        "capture_notice_accepted": row.capture_notice_acknowledged_at is not None,
        "collection_enabled": settings.hci_collection_enabled
        and (
            campaign.classification != "restricted"
            or (settings.hci_confidential_collection_enabled and bool(campaign.privacy_notice))
        ),
    }


def own_list(db: Session, employee: Employee, page: int, page_size: int, view: str = "all"):
    query = (
        select(HciAssignment, HciCampaign)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .where(
            HciAssignment.company_id == employee.company_id,
            HciAssignment.employee_id == employee.id,
            HciCampaign.company_id == employee.company_id,
            HciCampaign.classification != "anonymous",
        )
        .order_by(
            HciCampaign.opens_at.desc(),
            HciCampaign.assessment_plan_id,
            HciCampaign.session_order,
            HciAssignment.created_at.desc(),
            HciAssignment.id,
        )
    )
    current = now()
    if view == "available":
        query = query.where(
            HciCampaign.status == "active",
            HciAssignment.status.in_(["assigned", "in_progress"]),
            HciCampaign.opens_at <= current,
            HciCampaign.closes_at > current,
            or_(HciAssignment.deadline.is_(None), HciAssignment.deadline > current),
        )
    elif view == "upcoming":
        query = query.where(
            HciCampaign.status == "active",
            HciAssignment.status == "assigned",
            HciCampaign.opens_at > current,
        )
    elif view == "completed":
        query = query.where(
            or_(
                HciAssignment.status.in_(["submitted", "withdrawn", "expired", "purged"]),
                HciCampaign.status == "closed",
                HciCampaign.closes_at <= current,
                HciAssignment.deadline <= current,
            )
        )
    rows, meta = paged(db, query, page, page_size)
    notices = {}

    def priority(kind):
        return (
            1
            if kind == "due_soon"
            else int(kind.split("_")[1])
            if kind.startswith("due_") and kind.split("_")[1].isdigit()
            else 1000
        )

    if rows:
        for identity, kind in db.execute(
            select(HciNotification.assignment_id, HciNotification.kind).where(
                HciNotification.company_id == employee.company_id,
                HciNotification.assignment_id.in_([row[0].id for row in rows]),
            )
        ):
            if identity not in notices or priority(kind) < priority(notices[identity]):
                notices[identity] = kind
    return [
        {
            **assignment_data(row[0], row[1]),
            "notification": notices.get(row[0].id)
            if row[0].status in {"assigned", "in_progress"}
            else None,
            "notification_days_remaining": priority(notices.get(row[0].id, "available"))
            if notices.get(row[0].id, "").startswith("due_")
            else None,
        }
        for row in rows
    ], meta


def _packet(row: HciAssignment) -> dict:
    return unseal(row.encrypted_form, row.company_id, row.id, "form")


def available_languages(packet: dict) -> list[str]:
    # Spec 013: tables, scale anchors and passages must have Arabic too.
    return projection.available_languages(
        packet["code"], packet["items"], packet.get("passages", [])
    )


def _shows_sections(db: Session, campaign: HciCampaign) -> bool:
    """Spec 020: whether the campaign's test shows section names to the person.

    Read once, when the attempt starts, and frozen into its form; the person's
    view reads the frozen value (``packet["show_sections"]``, missing = shown)."""
    return bool(
        db.scalar(
            select(HciInstrument.show_sections)
            .join(HciContentVersion, HciContentVersion.instrument_id == HciInstrument.id)
            .where(
                HciContentVersion.id == campaign.version_id,
                HciInstrument.company_id == campaign.company_id,
            )
        )
    )


def own_detail(db: Session, employee: Employee, assignment_id: UUID):
    row, campaign = own_assignment(db, employee, assignment_id, private=True)
    result = assignment_data(row, campaign)
    packet = _packet(row)
    result["language"] = row.language
    result["available_languages"] = available_languages(packet)
    result["instructions"] = packet["instructions"]
    result["instructions_ar"] = packet.get("instructions_ar", "")
    result["title_ar"] = packet.get("title_ar", "")
    # Instructions/consent first. Source questions are disclosed only after consent/start.
    retained = campaign.retention_days is None or now() < utc(campaign.closes_at) + timedelta(
        days=campaign.retention_days
    )
    policy_display_ready = campaign.classification != "restricted" or bool(campaign.privacy_notice)
    if (
        retained
        and policy_display_ready
        and row.consented_at
        and row.status in {"in_progress", "submitted"}
    ):
        result["items"] = []
        show_sections = bool(packet.get("show_sections", True))
        for item in packet["items"]:
            public = projection.employee_item(item, row.language, show_sections=show_sections)
            if item.get("transcript_accessible") and row.adjustment_reference:
                public["audio_transcript"] = item.get("audio_transcript", "")
            result["items"].append(public)
        if packet.get("passages"):
            result["passages"] = projection.employee_passages(packet["passages"], row.language)
        result["instructions"] = packet["instructions"]
        result["answers"] = (
            unseal(row.encrypted_answers, row.company_id, row.id, "answers")
            if row.encrypted_answers
            else {}
        )
        if row.status == "submitted" and campaign.disclose_results and row.encrypted_result:
            result["result"] = unseal(row.encrypted_result, row.company_id, row.id, "result")
    return result


def _open(campaign: HciCampaign, row: HciAssignment):
    if campaign.classification == "restricted" and not campaign.privacy_notice:
        raise ApiError(
            "HCI_PRIVACY_REVIEW_REQUIRED",
            "This legacy campaign needs a reviewed privacy notice before collecting more answers. Withdrawal remains available.",
            409,
        )
    if not settings.hci_collection_enabled or (
        campaign.classification == "restricted" and not settings.hci_confidential_collection_enabled
    ):
        raise ApiError(
            "HCI_COLLECTION_PAUSED",
            "Collection is paused. Previously saved answers remain protected; withdrawal is available.",
            409,
        )
    current = now()
    if campaign.status != "active" or not utc(campaign.opens_at) <= current < utc(
        campaign.closes_at
    ):
        raise ApiError("HCI_WINDOW_CLOSED", "This assessment is outside its available window.", 409)
    if row.deadline and current >= utc(row.deadline):
        raise ApiError(
            "HCI_ATTEMPT_EXPIRED",
            "The server-authoritative deadline has passed. Your saved answers are retained for review.",
            409,
        )


def start(db: Session, employee: Employee, assignment_id: UUID, payload: StartInput):
    row, campaign = own_assignment(db, employee, assignment_id, lock=True, private=True)
    if (
        campaign.classification == "restricted"
        and row.capture_notice_acknowledged_at is None
        and not payload.capture_notice_accepted
    ):
        raise ApiError(
            "HCI_CAPTURE_NOTICE_REQUIRED",
            "Acknowledge identity-linked answers and continuing workplace screenshots before starting.",
            422,
        )
    if row.status == "in_progress" and payload.consent:
        # Lost start acknowledgement may be retried without resetting the timer.
        _open(campaign, row)
        if row.language != payload.language:
            raise ApiError(
                "HCI_LANGUAGE_FROZEN", "The language of a started form cannot change.", 409
            )
        return assignment_data(row, campaign)
    revision_matches(row.revision, payload.expected_revision)
    if not payload.consent:
        raise ApiError(
            "HCI_CONSENT_REQUIRED",
            "Participation is voluntary; explicit consent is required to start.",
            422,
        )
    if row.status != "assigned":
        raise ApiError("HCI_ATTEMPT_FROZEN", "This assessment can no longer be started.", 409)
    _open(campaign, row)
    packet = _packet(row)
    if payload.language not in available_languages(packet):
        raise ApiError(
            "HCI_LANGUAGE_UNAVAILABLE",
            "This source does not include the requested approved language form.",
            422,
        )
    # Spec 020: the section-name setting is frozen at start, like the exam station.
    # The public fingerprint keeps covering every packet key except "rules".
    packet["show_sections"] = _shows_sections(db, campaign)
    row.encrypted_form = seal(packet, row.company_id, row.id, "form")
    public_packet = {key: value for key, value in packet.items() if key != "rules"}
    row.form_sha256 = sha256(
        json.dumps(public_packet, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    current = now()
    row.started_at = row.consented_at = current
    if campaign.classification == "restricted":
        row.capture_notice_acknowledged_at = current
    row.language = payload.language
    duration = (
        row.duration_minutes if row.duration_minutes is not None else campaign.duration_minutes
    )
    row.deadline = (
        min(utc(campaign.closes_at), current + timedelta(minutes=duration))
        if duration
        else utc(campaign.closes_at)
    )
    row.next_notification_at = current
    row.status, row.revision = "in_progress", row.revision + 1
    commit(db)
    return assignment_data(row, campaign)


def save_answers(
    db: Session, employee: Employee, assignment_id: UUID, payload: AnswerInput, *, submit=False
):
    row, campaign = own_assignment(db, employee, assignment_id, lock=True, private=True)
    if row.status == "submitted" and submit:
        saved = unseal(row.encrypted_answers, row.company_id, row.id, "answers")
        if saved == payload.answers:
            return assignment_data(row, campaign)
        raise ApiError("HCI_SUBMISSION_FROZEN", "A submitted assessment cannot be changed.", 409)
    if row.status == "in_progress" and not submit and row.encrypted_answers:
        if unseal(row.encrypted_answers, row.company_id, row.id, "answers") == payload.answers:
            _open(campaign, row)
            return assignment_data(row, campaign)
    revision_matches(row.revision, payload.expected_revision)
    if row.status != "in_progress":
        raise ApiError("HCI_ATTEMPT_NOT_STARTED", "Start and consent before saving answers.", 409)
    _open(campaign, row)
    packet = _packet(row)
    try:
        validate_answers(packet["items"], payload.answers)
    except ValueError as error:
        raise ApiError("HCI_INVALID_ANSWER", str(error), 422) from None
    row.encrypted_answers = seal(payload.answers, row.company_id, row.id, "answers")
    from app.services.hci_response_assets import validate_references

    validate_references(db, row, packet["items"], payload.answers)
    if submit:
        scored = score_dimensions(packet["items"], payload.answers, packet["rules"])
        row.encrypted_result = seal(scored, row.company_id, row.id, "result")
        row.status, row.submitted_at = "submitted", now()
        row.next_notification_at = None
    row.revision += 1
    if submit:
        assessment_periods.record_submission(db, row)  # never raises
        assessment_personal_analysis.note_submission(db, row)  # never raises
    commit(db)
    return assignment_data(row, campaign)


def withdraw(db: Session, employee: Employee, assignment_id: UUID, expected_revision: int):
    row, campaign = own_assignment(db, employee, assignment_id, lock=True)
    if row.status == "withdrawn":
        return assignment_data(row, campaign)
    revision_matches(row.revision, expected_revision)
    row.encrypted_answers = row.encrypted_result = None
    row.next_notification_at = None
    from app.services.hci_response_assets import erase

    erase(db, row.id, row.company_id)
    row.status, row.revision = "withdrawn", row.revision + 1
    assessment_periods.forget_attempt(db, row)  # never raises
    assessment_personal_analysis.forget_attempt(db, row)
    commit(db)
    return assignment_data(row, campaign)


def source_figure(db: Session, employee: Employee, assignment_id: UUID, asset_id: UUID):
    from app.services.hci_assets import asset_path

    row, campaign = own_assignment(db, employee, assignment_id, private=True)
    if (
        not row.consented_at
        or row.status not in {"in_progress", "submitted"}
        or (
            campaign.retention_days is not None
            and now() >= utc(campaign.closes_at) + timedelta(days=campaign.retention_days)
        )
    ):
        raise ApiError("HCI_FIGURE_NOT_FOUND", "Source figure was not found.", 404)
    packet = _packet(row)
    allowed = {
        str(value)
        for item in packet["items"]
        for value in [
            item.get("stimulus_asset_id"),
            item.get("audio_asset_id"),
            *[choice.get("stimulus_asset_id") for choice in item.get("choices", [])],
        ]
        if value
    }
    if str(asset_id) not in allowed:
        raise ApiError("HCI_FIGURE_NOT_FOUND", "Source figure was not found.", 404)
    asset = db.scalar(
        select(HciContentAsset).where(
            HciContentAsset.id == asset_id, HciContentAsset.company_id == employee.company_id
        )
    )
    if asset is None:
        raise ApiError("HCI_FIGURE_NOT_FOUND", "Source figure was not found.", 404)
    path = asset_path(asset)
    if not path.is_file() or path.stat().st_size != asset.byte_size:
        raise ApiError(
            "HCI_FIGURE_UNAVAILABLE",
            "The source figure is unavailable. Contact the assessment owner.",
            503,
        )
    db.commit()
    return path, asset.content_type
