"""AI marking of written exam answers (owner decision, 14 Dec). Worker only.

On a test set to "ai" marking, submission creates one pending
``AssessmentItemMark`` per written answer (``assessment_results.queue_ai_marks``).
This step, run by the HCI worker and never inside a web request, marks them:

- What is sent is ``domain.assessments.marking_ai.request_body``: the
  question, its marking guide, the mark range and the answer text. Nothing
  else: no name, email, employee or candidate id, team or other answer.
- Each answer is marked twice. Each call gets up to 3 tries and gives up
  after ``OPENAI_MARKING_TIMEOUT_SECONDS``. A reply is accepted only as a
  number inside the range plus a reason (``validated_reply``).
- Two marks more than 20% of the range apart, a failed call, an unusable
  reply or no model: the answer goes to the human marking queue with that
  reason. Nothing guessed, defaulted or partial is ever stored as a mark.
- When every written answer of an attempt has a mark, the result is
  released as usual (held for HR review when the test says so).

No database lock is held while OpenAI is called. Nothing here logs the
question, the guide, the answer, the reply or the key.
"""

import time
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from app.core.config import settings
from app.core.hci_private import seal
from app.domain.assessments import marking_ai
from app.models import AdminUser
from app.models.assessments import AssessmentExamRequest, AssessmentItemMark
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_openai
from app.services import assessment_results as results
from app.services.assessment_marking_ai import messages
from app.services.audit import record_audit_log

# Seconds to wait before the 2nd and 3rd try of a call. Tests replace ``pause``.
BACKOFF_SECONDS = (2, 5)
pause = time.sleep


class _NotMarked(Exception):
    def __init__(self, issue: str):
        super().__init__(issue)
        self.issue = issue


def _call(system: str, user: str, model: str, low, high, step) -> tuple[Decimal, str]:
    """One validated mark, after up to 3 tries. Raises _NotMarked with the issue."""
    for attempt in range(marking_ai.TRIES):
        try:
            reply = assessment_openai.complete_json(
                system,
                user,
                schema=marking_ai.REPLY_SCHEMA,
                model=model,
                schema_name="written_answer_mark",
                timeout_seconds=settings.openai_marking_timeout_seconds,
            )
        except assessment_openai.OpenAIUnavailable as error:
            if error.code == "not_configured":
                raise _NotMarked("not_set_up") from None
            if attempt + 1 < marking_ai.TRIES:
                pause(BACKOFF_SECONDS[min(attempt, len(BACKOFF_SECONDS) - 1)])
            continue
        try:
            return marking_ai.validated_reply(reply, low, high, step)
        except ValueError:
            raise _NotMarked("invalid_reply") from None
    raise _NotMarked("failed")


def mark_written_answer(body: dict, model: str, low, high, step) -> tuple[Decimal, str]:
    """Mark one answer twice; the lower mark when they agree. Raises _NotMarked."""
    system, user = messages(body)
    first = _call(system, user, model, low, high, step)
    second = _call(system, user, model, low, high, step)
    if marking_ai.marks_disagree(first[0], second[0], low, high):
        raise _NotMarked("disagreement")
    return marking_ai.agreed_mark(first, second)


def _load(db: Session, row_id: UUID, company_id: UUID, *, lock: bool):
    row_query = select(AssessmentItemMark).where(
        AssessmentItemMark.id == row_id, AssessmentItemMark.company_id == company_id
    )
    row = db.scalar(row_query)
    if row is None:
        return None
    query = (
        select(HciAssignment, AssessmentExamRequest, HciInstrument)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .options(
            undefer(HciAssignment.encrypted_form),
            undefer(HciAssignment.encrypted_answers),
            undefer(HciAssignment.encrypted_result),
        )
        .where(
            HciAssignment.id == row.attempt_id,
            HciAssignment.company_id == company_id,
            AssessmentExamRequest.company_id == company_id,
            HciInstrument.company_id == company_id,
        )
    )
    if lock:
        query = query.with_for_update(of=HciAssignment)
    found = db.execute(query).first()
    if found is None:
        return None
    if lock:
        row = db.scalar(row_query.with_for_update().execution_options(populate_existing=True))
    return (row, *found)


def _awaiting(attempt: HciAssignment) -> bool:
    return (
        attempt.status == "submitted"
        and attempt.reset_at is None
        and attempt.result_released_at is None
        and attempt.result_held_at is None
    )


def _store(row: AssessmentItemMark, attempt: HciAssignment, outcome, model: str, current) -> None:
    row.updated_at = current
    if isinstance(outcome, str):
        row.state, row.issue = "needs_person", outcome
        return
    mark, reason = outcome
    row.state, row.source, row.issue = "ai", "ai", None
    row.mark, row.model, row.marked_at = mark, model[:80], current
    row.encrypted_reason = seal({"reason": reason}, attempt.company_id, attempt.id, "item_mark")


def _release_when_complete(
    db: Session, admin: AdminUser, attempt, request, instrument, current
) -> bool:
    """Release the attempt once every written answer has an AI or person mark."""
    if not _awaiting(attempt):
        return False
    packet = results.packet_of(attempt)
    rows = results.item_marks(db, attempt.company_id, [attempt.id])
    written = [item for item, _, _ in results.human_items(packet, "ai")]
    marks, sources = {}, {}
    for item in written:
        row = rows.get((attempt.id, item["original_id"]))
        if row is None or row.state not in results.DONE_STATES or row.mark is None:
            return False
        marks[item["original_id"]], sources[item["original_id"]] = row.mark, row.source or "ai"
    request = db.scalar(
        select(AssessmentExamRequest)
        .where(
            AssessmentExamRequest.id == request.id,
            AssessmentExamRequest.company_id == attempt.company_id,
        )
        .with_for_update()
    )
    answers, _ = results.answers_of(attempt)
    dimensions = results.result_of(attempt).get("dimensions") or {}
    attempt.marked_at = current
    results.release(
        db,
        attempt,
        instrument,
        request,
        packet,
        answers,
        dimensions,
        marks,
        {},
        "",
        current,
        mark_sources=sources,
    )
    record_audit_log(
        db,
        admin,
        "assessment_exam_ai_marked",
        "hci_assignment",
        entity_id=attempt.id,
        details={"request_id": str(request.id), "ai_marks": len(marks)},
    )
    return True


def mark_one(db: Session, admin: AdminUser, row_id: UUID) -> str:
    """Mark one pending written answer. Returns ai, needs_person, released or skipped."""
    company = admin.company_id
    loaded = _load(db, row_id, company, lock=False)
    if loaded is None:
        return "skipped"
    row, attempt, request, instrument = loaded
    if row.state != "pending" or not _awaiting(attempt):
        db.rollback()
        return "skipped"
    packet = results.packet_of(attempt)
    target = next(
        (
            (item, low, high)
            for item, low, high in results.human_items(packet, "ai")
            if item["original_id"] == row.item_id
        ),
        None,
    )
    answers, _ = results.answers_of(attempt)
    model = settings.openai_marking_model.strip()
    body = step = None
    outcome: object
    if target is None:
        outcome = "invalid_reply"
    else:
        item, low, high = target
        answer = results._response_text(item, answers.get(row.item_id), None)
        step = results.mark_step(packet, row.item_id)
        if marking_ai.too_short(answer):
            outcome = (Decimal(str(low)).quantize(Decimal("0.01")), marking_ai.SHORT_REASON)
            model = ""
        elif not assessment_openai.configured(model):
            outcome = "not_set_up"
        else:
            body = marking_ai.request_body(
                question=item.get("prompt", ""),
                marking_guide=results.guide_of(packet, row.item_id),
                mark_min=low,
                mark_max=high,
                mark_step=step,
                answer=answer,
            )
            outcome = None
    # End the read transaction before calling OpenAI: no lock is held meanwhile.
    db.rollback()
    if outcome is None:
        try:
            outcome = mark_written_answer(body, model, low, high, step)
        except _NotMarked as error:
            outcome = error.issue
    current = core.now()
    loaded = _load(db, row_id, company, lock=True)
    if loaded is None:
        db.rollback()
        return "skipped"
    row, attempt, request, instrument = loaded
    if row.state != "pending" or not _awaiting(attempt):
        db.rollback()
        return "skipped"
    _store(row, attempt, outcome, model, current)
    db.flush()
    released = _release_when_complete(db, admin, attempt, request, instrument, current)
    db.commit()
    if released:
        return "released"
    return "needs_person" if isinstance(outcome, str) else "ai"


def mark_pending(db: Session, admin: AdminUser, limit: int = 10) -> dict:
    """One bounded pass over pending written answers, oldest first."""
    if not settings.assessments_enabled:
        return {"enabled": False}
    ids = list(
        db.scalars(
            select(AssessmentItemMark.id)
            .where(
                AssessmentItemMark.company_id == admin.company_id,
                AssessmentItemMark.state == "pending",
            )
            .order_by(AssessmentItemMark.created_at, AssessmentItemMark.id)
            .limit(limit)
        )
    )
    db.rollback()
    counts: dict[str, int] = {}
    for row_id in ids:
        outcome = mark_one(db, admin, row_id)
        counts[outcome] = counts.get(outcome, 0) + 1
    return {"enabled": True, "answers": counts, "more_work_likely": len(ids) == limit}
