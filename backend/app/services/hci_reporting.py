from datetime import datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, undefer

from app.domain.assessments.open_schedule import WELLBEING_CODES
from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.models import Employee
from app.models.hci_delivery import HciAssignment, HciCampaign, HciDevelopmentAction
from app.schemas.hci_delivery import ActionInput, ActionReview, HumanMark
from app.services.hci_access import HciContext
from app.services.hci_foundation import commit, paged, revision_matches
from app.services.hci_profiles import read_profile
from app.services.hci_delivery import now, utc
from app.services.hci_attempts import assignment_data
from app.services.team_scope import apply_employee_scope


def scoped_assignments(db: Session, context: HciContext, employee_id: UUID | None = None):
    query = (
        select(HciAssignment, HciCampaign)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .join(Employee, Employee.id == HciAssignment.employee_id)
        .where(
            HciAssignment.company_id == context.admin.company_id,
            HciCampaign.company_id == context.admin.company_id,
            Employee.company_id == context.admin.company_id,
            HciCampaign.classification != "anonymous",
        )
    )
    if "hci.results.restricted" not in context.capabilities:
        query = query.where(HciCampaign.classification == "identified")
    if "hci.wellbeing.view" not in context.capabilities:
        query = query.where(HciCampaign.instrument_code.not_in(WELLBEING_CODES))
    if employee_id:
        query = query.where(HciAssignment.employee_id == employee_id)
    return apply_employee_scope(query, db, context.admin, Employee.id)


def employee_assignments(
    db: Session, context: HciContext, employee_id: UUID, page: int, page_size: int
):
    context.require("hci.results.view")
    read_profile(db, context, employee_id)
    rows, meta = paged(
        db,
        scoped_assignments(db, context, employee_id).order_by(
            HciAssignment.created_at.desc(), HciAssignment.id
        ),
        page,
        page_size,
    )
    return [
        {
            "id": str(row.id),
            "title": campaign.title,
            "status": assignment_data(row, campaign)["status"],
            "submitted_at": utc(row.submitted_at).isoformat() if row.submitted_at else None,
            "deadline": utc(row.deadline).isoformat()
            if row.deadline
            else utc(campaign.closes_at).isoformat(),
            "classification": campaign.classification,
            "revision": row.revision,
        }
        for row, campaign in rows
    ], meta


def read_result(db: Session, context: HciContext, assignment_id: UUID):
    context.require("hci.results.view")
    query = (
        scoped_assignments(db, context)
        .where(HciAssignment.id == assignment_id)
        .options(undefer(HciAssignment.encrypted_result))
    )
    pair = db.execute(query).first()
    if not pair:
        raise ApiError("HCI_RESULT_NOT_FOUND", "Result was not found in your scope.", 404)
    row, campaign = pair
    if (
        (
            campaign.retention_days is not None
            and now() >= utc(campaign.closes_at) + timedelta(days=campaign.retention_days)
        )
        or row.status != "submitted"
        or not row.encrypted_result
    ):
        raise ApiError(
            "HCI_RESULT_UNAVAILABLE",
            "A valid submission is required; missing or interrupted work is not zero.",
            409,
        )
    return {
        "assignment_id": str(row.id),
        "employee_id": str(row.employee_id),
        "revision": row.revision,
        "privacy": {
            "classification": campaign.classification,
            "mode": campaign.privacy_mode,
            "source_classification": campaign.source_classification,
            "capture_acknowledged_at": (
                utc(row.capture_notice_acknowledged_at).isoformat()
                if row.capture_notice_acknowledged_at
                else None
            ),
            "notice": campaign.privacy_notice,
        },
        "result": unseal(row.encrypted_result, row.company_id, row.id, "result"),
    }


def human_responses(db: Session, context: HciContext, assignment_id: UUID):
    context.require("hci.assessor.manage")
    context.require("hci.results.view")
    pair = db.execute(
        scoped_assignments(db, context)
        .where(HciAssignment.id == assignment_id)
        .options(undefer(HciAssignment.encrypted_form), undefer(HciAssignment.encrypted_answers))
    ).first()
    if not pair:
        raise ApiError("HCI_RESULT_NOT_FOUND", "Result was not found in your scope.", 404)
    row, campaign = pair
    if (
        (
            campaign.retention_days is not None
            and now() >= utc(campaign.closes_at) + timedelta(days=campaign.retention_days)
        )
        or row.status != "submitted"
        or not row.encrypted_answers
    ):
        raise ApiError("HCI_RESULT_UNAVAILABLE", "A retained submitted response is required.", 409)
    packet = unseal(row.encrypted_form, row.company_id, row.id, "form")
    answers = unseal(row.encrypted_answers, row.company_id, row.id, "answers")
    items = {item["original_id"]: item for item in packet["items"]}
    return {
        "assignment_id": str(row.id),
        "revision": row.revision,
        "dimensions": [
            {
                "name": rule["name"],
                "rubric_reference": rule["rubric_reference"],
                "mark_min": rule.get("mark_min", 1),
                "mark_max": rule.get("mark_max", 10),
                "mark_step": rule.get("mark_step", 1),
                "responses": [
                    {"item_id": key, "prompt": items[key]["prompt"], "answer": answers.get(key)}
                    for key in rule["item_ids"]
                ],
            }
            for rule in packet["rules"]["dimensions"]
            if rule["method"] == "human"
        ],
    }


def mark_dimension(db: Session, context: HciContext, assignment_id: UUID, payload: HumanMark):
    context.require("hci.assessor.manage")
    context.require("hci.results.view")
    pair = db.execute(
        scoped_assignments(db, context)
        .where(HciAssignment.id == assignment_id)
        .options(undefer(HciAssignment.encrypted_form), undefer(HciAssignment.encrypted_result))
        .with_for_update(of=HciAssignment)
    ).first()
    if not pair:
        raise ApiError("HCI_RESULT_NOT_FOUND", "Result was not found.", 404)
    row, campaign = pair
    revision_matches(row.revision, payload.expected_revision)
    if (
        (
            campaign.retention_days is not None
            and now() >= utc(campaign.closes_at) + timedelta(days=campaign.retention_days)
        )
        or row.status != "submitted"
        or not row.encrypted_result
    ):
        raise ApiError("HCI_RESULT_UNAVAILABLE", "A submitted response is required.", 409)
    packet = unseal(row.encrypted_form, row.company_id, row.id, "form")
    original = next(
        (d for d in packet["rules"]["dimensions"] if d["name"] == payload.dimension), None
    )
    if (
        not original
        or original["method"] != "human"
        or payload.rubric_reference != original["rubric_reference"]
    ):
        raise ApiError(
            "HCI_RUBRIC_REQUIRED",
            "Use the assigned source rubric for a human-marked dimension.",
            422,
        )
    result = unseal(row.encrypted_result, row.company_id, row.id, "result")
    low, high, step = (
        Decimal(str(original.get(key, default)))
        for key, default in (("mark_min", 1), ("mark_max", 10), ("mark_step", 1))
    )
    raw = Decimal(str(payload.score))
    units = (raw - low) / step
    if not low <= raw <= high or units != units.to_integral_value():
        raise ApiError(
            "HCI_SOURCE_RUBRIC_RANGE",
            "Use the exact bounds and increments of the assigned source rubric.",
            422,
        )
    if result["dimensions"][payload.dimension]["state"] == "insufficient_answers":
        raise ApiError(
            "HCI_RESPONSES_REQUIRED",
            "A missing or incomplete response cannot be converted into an assessor score.",
            409,
        )
    result["dimensions"][payload.dimension].update(score=payload.score, state="assessor_reviewed")
    row.encrypted_result = seal(result, row.company_id, row.id, "result")
    row.revision += 1
    commit(db)
    return read_result(db, context, assignment_id)


def overview(db: Session, context: HciContext):
    context.require("hci.results.view")
    visible = scoped_assignments(db, context).with_only_columns(HciAssignment.status).subquery()
    rows = db.execute(select(visible.c.status, func.count()).group_by(visible.c.status)).all()
    return {
        "permitted_assignments": {state: count for state, count in rows},
        "anonymous": {
            "status": "unavailable",
            "reason": "The organisation uses identity-linked confidential administration with continuing workplace tracking and screenshots.",
        },
        "interpretation": "Development use only. No employee rankings or combined psychological score.",
    }


def action_data(row):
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
            "employee_id",
            "title",
            "learning_need",
            "shared_with_employee",
            "agreed_action",
            "responsible_owner",
            "progress_percent",
            "outcome_evidence",
            "follow_up_assignment_id",
            "reviewed_at",
            "owner_admin_user_id",
            "due_at",
            "state",
            "review_note",
            "revision",
        )
        for value in [getattr(row, key)]
    }


def list_actions(db: Session, context: HciContext, employee_id: UUID, page: int, page_size: int):
    context.require("hci.profiles.view")
    read_profile(db, context, employee_id)
    rows, meta = paged(
        db,
        select(HciDevelopmentAction)
        .where(
            HciDevelopmentAction.company_id == context.admin.company_id,
            HciDevelopmentAction.employee_id == employee_id,
        )
        .order_by(HciDevelopmentAction.due_at, HciDevelopmentAction.id),
        page,
        page_size,
    )
    return [action_data(row[0]) for row in rows], meta


def own_actions(db, employee, page, page_size):
    rows, meta = paged(
        db,
        select(HciDevelopmentAction)
        .where(
            HciDevelopmentAction.company_id == employee.company_id,
            HciDevelopmentAction.employee_id == employee.id,
            HciDevelopmentAction.shared_with_employee.is_(True),
        )
        .order_by(HciDevelopmentAction.due_at, HciDevelopmentAction.id),
        page,
        page_size,
    )
    public = {
        "id",
        "title",
        "learning_need",
        "agreed_action",
        "responsible_owner",
        "due_at",
        "state",
        "progress_percent",
        "follow_up_assignment_id",
    }
    return [
        {key: value for key, value in action_data(row[0]).items() if key in public} for row in rows
    ], meta


def create_action(db: Session, context: HciContext, payload: ActionInput):
    context.require("hci.actions.manage")
    read_profile(db, context, payload.employee_id)
    if payload.follow_up_assignment_id:
        assignment = db.scalar(
            scoped_assignments(db, context, payload.employee_id)
            .with_only_columns(HciAssignment.id)
            .where(HciAssignment.id == payload.follow_up_assignment_id)
        )
        if not assignment:
            raise ApiError(
                "HCI_FOLLOW_UP_NOT_FOUND",
                "Choose a permitted assessment belonging to this employee.",
                404,
            )
    row = HciDevelopmentAction(
        **payload.model_dump(),
        company_id=context.admin.company_id,
        owner_admin_user_id=context.admin.id,
    )
    db.add(row)
    commit(db)
    return action_data(row)


def review_action(db: Session, context: HciContext, action_id: UUID, payload: ActionReview):
    context.require("hci.actions.manage")
    row = db.scalar(
        select(HciDevelopmentAction)
        .where(
            HciDevelopmentAction.id == action_id,
            HciDevelopmentAction.company_id == context.admin.company_id,
        )
        .with_for_update()
    )
    if not row:
        raise ApiError("HCI_ACTION_NOT_FOUND", "Development action was not found.", 404)
    read_profile(db, context, row.employee_id)
    revision_matches(row.revision, payload.expected_revision)
    row.state, row.review_note, row.revision = payload.state, payload.review_note, row.revision + 1
    if payload.progress_percent is not None:
        row.progress_percent = payload.progress_percent
    if payload.outcome_evidence is not None:
        row.outcome_evidence = payload.outcome_evidence
    row.reviewed_at = now()
    commit(db)
    return action_data(row)
