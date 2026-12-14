"""Suggest a mark for one written answer (owner request, 14 Dec).

A marker asks for one suggestion at a time from the marking queue. What is
sent is built by ``domain.assessments.marking_ai.request_body`` from the
question, its marking guide, the mark range and the answer text, and nothing
else. The suggestion is stored (reason sealed) and shown next to the answer;
it is never a mark. ``assessment_results.save_marks`` records whether the
person who saved the marks kept or changed it.

Nothing here logs the question, the guide, the answer, the reply or the key.
"""

import json
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.hci_private import seal
from app.domain.assessments import marking_ai
from app.models.assessments import AssessmentExamRequest, AssessmentMarkSuggestion
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_openai
from app.services import assessment_exams as core
from app.services import assessment_results as results
from app.services.assessment_access import AssessmentAccess, withheld_instrument_ids
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit

NOT_FOUND = ("ASSESSMENTS_NOT_FOUND", "Not found.", 404)


def messages(body: dict) -> tuple[str, str]:
    """(system, user). The user message is the JSON body and nothing else."""
    return marking_ai.SYSTEM_PROMPT, json.dumps(body, ensure_ascii=False)


def _attempt(db: Session, access: AssessmentAccess, attempt_id: UUID):
    company = access.admin.company_id
    found = db.execute(
        select(HciAssignment, HciInstrument)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .options(undefer(HciAssignment.encrypted_form), undefer(HciAssignment.encrypted_answers))
        .where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == company,
            AssessmentExamRequest.company_id == company,
            HciInstrument.company_id == company,
            HciAssignment.track == "exam",
        )
    ).first()
    if found is None:
        raise ApiError(*NOT_FOUND)
    attempt, instrument = found
    # Same reach as the marking queue; the guide is withheld from a leader who
    # could be given this test, so no suggestion is built for him either.
    if not access.can_mark(instrument) or instrument.id in withheld_instrument_ids(
        db, access, [instrument]
    ):
        raise ApiError(*NOT_FOUND)
    if (
        attempt.status != "submitted"
        or attempt.result_released_at is not None
        or attempt.result_held_at is not None
        or attempt.reset_at is not None
    ):
        raise ApiError("ASSESSMENT_NOT_AWAITING_MARKS", "This attempt is not awaiting marks.", 409)
    return attempt, instrument


def suggest_mark(db: Session, access: AssessmentAccess, attempt_id: UUID, item_id: str) -> dict:
    attempt, instrument = _attempt(db, access, attempt_id)
    packet = results.packet_of(attempt)
    target = next(
        (
            (item, low, high)
            for item, low, high in results.human_items(packet, instrument.marker_mode)
            if item["original_id"] == item_id and item["kind"] == "free_text"
        ),
        None,
    )
    if target is None:
        raise ApiError(
            "ASSESSMENT_SUGGESTION_NOT_AVAILABLE",
            "Only written answers waiting for a mark can get a suggestion.",
            422,
        )
    model = settings.openai_marking_model.strip()
    if not assessment_openai.configured(model):
        raise ApiError(
            "ASSESSMENT_AI_NOT_SET_UP",
            "Suggested marks are not set up. Mark this answer by hand.",
            409,
        )
    item, low, high = target
    step = results.mark_step(packet, item_id)
    answers, _ = results.answers_of(attempt)
    answer = results._response_text(item, answers.get(item_id), None)
    if not answer.strip():
        raise ApiError(
            "ASSESSMENT_SUGGESTION_NO_ANSWER", "There is no answer to suggest a mark for.", 422
        )
    body = marking_ai.request_body(
        question=item.get("prompt", ""),
        marking_guide=results.guide_of(packet, item_id),
        mark_min=low,
        mark_max=high,
        mark_step=step,
        answer=answer,
    )
    system, user = messages(body)
    try:
        reply = assessment_openai.complete_json(
            system,
            user,
            schema=marking_ai.REPLY_SCHEMA,
            model=model,
            schema_name="mark_suggestion",
        )
        mark, reason = marking_ai.validated_reply(reply, low, high, step)
    except assessment_openai.OpenAIUnavailable as error:
        raise ApiError(
            "ASSESSMENT_AI_FAILED",
            "The suggestion could not be made. Try again or mark by hand.",
            502,
            details={"code": error.code},
        ) from None
    except ValueError:
        raise ApiError(
            "ASSESSMENT_AI_FAILED",
            "The suggestion could not be used. Try again or mark by hand.",
            502,
            details={"code": "invalid_reply"},
        ) from None
    company = access.admin.company_id
    row = db.scalar(
        select(AssessmentMarkSuggestion)
        .where(
            AssessmentMarkSuggestion.company_id == company,
            AssessmentMarkSuggestion.attempt_id == attempt.id,
            AssessmentMarkSuggestion.item_id == item_id,
        )
        .with_for_update()
    )
    if row is None:
        row = AssessmentMarkSuggestion(company_id=company, attempt_id=attempt.id, item_id=item_id)
        db.add(row)
    current = core.now()
    row.suggested_mark = mark
    row.encrypted_reason = seal({"reason": reason}, company, attempt.id, "mark_suggestion")
    row.model = model[:80]
    row.requested_by_admin_user_id = access.admin.id
    row.created_at = current
    record_audit_log(
        db,
        access.admin,
        "assessment_mark_suggested",
        "hci_assignment",
        entity_id=attempt.id,
        details={"item_id": item_id, "model": model[:80]},
    )
    commit(db)
    return {
        "item_id": item_id,
        "mark": float(mark),
        "reason": reason,
        "model": row.model,
        "created_at": core.iso(current),
    }
