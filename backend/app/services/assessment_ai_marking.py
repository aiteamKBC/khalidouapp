"""AI marking of written exam answers (owner decisions, 14 Dec). The one marking path.

On a test set to "ai" marking, submission creates one pending
``AssessmentItemMark`` per written answer (``assessment_results.queue_ai_marks``).
``mark_attempt`` marks them. It is started from three places, all through it:

- ``after_submit``: an in-process background task after a successful submit
  (the submit response never waits on it and never fails because of it);
- ``mark_now`` / ``mark_waiting``: HR's "Mark with AI now" buttons, which
  also retry answers sent to a person because the AI was unreachable or not
  set up;
- ``mark_pending``: the HCI worker, as a safety net.

A run first claims the answers it marks (``claim_token``, ``claimed_at``);
another run skips them while the claim is newer than 5 minutes, and takes
over an older one. A mark is stored only on an answer still claimed by the
run and still waiting, so a second run, or a person who marked meanwhile,
is never overwritten. How an answer is marked:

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

import logging
import time
from datetime import timedelta
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import and_, or_, select, update
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, undefer

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.hci_private import seal
from app.domain.assessments import marking_ai
from app.models import AdminUser, AuditLog
from app.models.assessments import AssessmentExamRequest, AssessmentItemMark
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_log, assessment_openai
from app.services import assessment_results as results
from app.services.assessment_access import AssessmentAccess
from app.services.assessment_marking_ai import messages
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit

logger = logging.getLogger(__name__)

CLAIM_TTL = timedelta(minutes=5)
BULK_LIMIT = 20
# Answers sent to a person that HR's button may retry: the AI was unreachable
# or not set up. Never a disagreement, an unusable reply or a person's mark.
RETRYABLE = ("failed", "not_set_up")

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


def _waiting(retry: bool):
    """SQL: answers a run may mark. ``retry`` adds HR's retry of failed / not set up."""
    condition = AssessmentItemMark.state == "pending"
    if retry:
        condition = or_(
            condition,
            and_(
                AssessmentItemMark.state == "needs_person",
                AssessmentItemMark.issue.in_(RETRYABLE),
            ),
        )
    return condition


def _is_waiting(row: AssessmentItemMark, retry: bool) -> bool:
    return row.state == "pending" or (
        retry and row.state == "needs_person" and row.issue in RETRYABLE
    )


def _attempt_rows(db: Session, company_id: UUID, attempt_id: UUID, *, lock: bool):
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
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == company_id,
            AssessmentExamRequest.company_id == company_id,
            HciInstrument.company_id == company_id,
            HciAssignment.track == "exam",
        )
    )
    if lock:
        query = query.with_for_update(of=HciAssignment)
    return db.execute(query.execution_options(populate_existing=True)).first()


def _awaiting(attempt: HciAssignment) -> bool:
    return (
        attempt.status == "submitted"
        and attempt.reset_at is None
        and attempt.result_released_at is None
        and attempt.result_held_at is None
    )


def _audit(db: Session, admin: AdminUser | None, company_id, action: str, attempt_id, details):
    """Only identifiers and counts. A background run has no admin."""
    if admin is not None:
        record_audit_log(db, admin, action, "hci_assignment", entity_id=attempt_id, details=details)
        return
    db.add(
        AuditLog(
            company_id=company_id,
            admin_user_id=None,
            action=action,
            entity_type="hci_assignment",
            entity_id=attempt_id,
            details=details,
        )
    )


def _store(row: AssessmentItemMark, attempt: HciAssignment, outcome, model: str, current) -> None:
    row.updated_at = current
    row.claim_token = row.claimed_at = None
    attempt.revision += 1
    if isinstance(outcome, str):
        row.state, row.issue = "needs_person", outcome
        return
    mark, reason = outcome
    row.state, row.source, row.issue = "ai", "ai", None
    row.mark, row.model, row.marked_at = mark, model[:80], current
    row.encrypted_reason = seal({"reason": reason}, attempt.company_id, attempt.id, "item_mark")


def _release_when_complete(
    db: Session, admin: AdminUser | None, attempt, request, instrument, current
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
    _audit(
        db,
        admin,
        attempt.company_id,
        "assessment_exam_ai_marked",
        attempt.id,
        {"request_id": str(request.id), "ai_marks": sum(v == "ai" for v in sources.values())},
    )
    return True


def _claim(db: Session, company_id: UUID, attempt_id: UUID, retry: bool) -> tuple[UUID, list]:
    """Claim the attempt's waiting answers that no other run holds. One UPDATE.

    The WHERE clause is re-checked row by row under the database's own row
    lock, so two runs never claim the same answer.
    """
    token, current = uuid4(), core.now()
    db.execute(
        update(AssessmentItemMark)
        .where(
            AssessmentItemMark.company_id == company_id,
            AssessmentItemMark.attempt_id == attempt_id,
            _waiting(retry),
            or_(
                AssessmentItemMark.claimed_at.is_(None),
                AssessmentItemMark.claimed_at < current - CLAIM_TTL,
            ),
        )
        .values(claim_token=token, claimed_at=current)
        .execution_options(synchronize_session=False)
    )
    db.commit()
    ids = list(
        db.scalars(
            select(AssessmentItemMark.id)
            .where(
                AssessmentItemMark.company_id == company_id,
                AssessmentItemMark.claim_token == token,
            )
            .order_by(AssessmentItemMark.item_id)
        )
    )
    db.rollback()
    return token, ids


def _unclaim(db: Session, company_id: UUID, token: UUID) -> None:
    db.rollback()
    db.execute(
        update(AssessmentItemMark)
        .where(
            AssessmentItemMark.company_id == company_id,
            AssessmentItemMark.claim_token == token,
        )
        .values(claim_token=None, claimed_at=None)
        .execution_options(synchronize_session=False)
    )
    db.commit()


def _mark_one(
    db: Session, admin: AdminUser | None, company_id: UUID, row_id: UUID, token: UUID, retry: bool
) -> dict:
    """Mark one claimed answer. Holds no lock while OpenAI is called."""
    row = db.scalar(
        select(AssessmentItemMark).where(
            AssessmentItemMark.id == row_id, AssessmentItemMark.company_id == company_id
        )
    )
    found = _attempt_rows(db, company_id, row.attempt_id, lock=False) if row else None
    if row is None or found is None:
        db.rollback()
        return {"item_id": row.item_id if row else "", "result": "skipped"}
    item_id = row.item_id
    attempt, _, _ = found
    if row.claim_token != token or not _is_waiting(row, retry) or not _awaiting(attempt):
        db.rollback()
        return {"item_id": item_id, "result": "skipped"}
    packet = results.packet_of(attempt)
    target = next(
        (
            (item, low, high)
            for item, low, high in results.human_items(packet, "ai")
            if item["original_id"] == item_id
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
        answer = results._response_text(item, answers.get(item_id), None)
        step = results.mark_step(packet, item_id)
        if marking_ai.too_short(answer):
            outcome = (Decimal(str(low)).quantize(Decimal("0.01")), marking_ai.SHORT_REASON)
            model = ""
        elif not assessment_openai.configured(model):
            outcome = "not_set_up"
        else:
            body = marking_ai.request_body(
                question=item.get("prompt", ""),
                marking_guide=results.guide_of(packet, item_id),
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
    found = _attempt_rows(db, company_id, attempt.id, lock=True)
    row = db.scalar(
        select(AssessmentItemMark)
        .where(AssessmentItemMark.id == row_id, AssessmentItemMark.company_id == company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    # Idempotent: only an answer this run still holds and that is still waiting.
    # A person who marked it meanwhile, or another run, wins; nothing changes.
    if (
        found is None
        or row is None
        or row.claim_token != token
        or not _is_waiting(row, retry)
        or not _awaiting(found[0])
    ):
        db.rollback()
        return {"item_id": item_id, "result": "skipped"}
    attempt, request, instrument = found
    _store(row, attempt, outcome, model, current)
    db.flush()
    released = _release_when_complete(db, admin, attempt, request, instrument, current)
    db.commit()
    if isinstance(outcome, str):
        return {"item_id": item_id, "result": "sent_to_person", "issue": outcome}
    return {
        "item_id": item_id,
        "result": "marked",
        "mark": float(outcome[0]),
        "released": released,
    }


def mark_attempt(
    db: Session, admin: AdminUser | None, company_id: UUID, attempt_id: UUID, *, retry: bool
) -> dict:
    """Claim, mark and release one attempt's waiting written answers.

    Returns ``{"answers": [...], "busy": bool, "released": bool}``. ``busy``:
    another run holds every waiting answer. The claim is always given back.
    """
    token, ids = _claim(db, company_id, attempt_id, retry)
    if ids:
        _log_ai(db, admin, company_id, attempt_id, "marking_started", items=len(ids))
    outcomes: list[dict] = []
    try:
        for row_id in ids:
            outcomes.append(_mark_one(db, admin, company_id, row_id, token, retry))
    except Exception as error:
        db.rollback()
        _log_ai(db, admin, company_id, attempt_id, "ai_marking_failed", reason=type(error).__name__)
        try:
            error.assessment_logged = True
        except AttributeError:
            pass
        raise
    finally:
        _unclaim(db, company_id, token)
    if ids:
        _log_outcomes(db, admin, company_id, attempt_id, outcomes)
    return {
        "attempt_id": str(attempt_id),
        "answers": outcomes,
        "busy": not ids,
        "released": any(entry.get("released") for entry in outcomes),
    }


# ---- spec 021: Logs entries (counts and issue codes only, never marks or answers) --


def _log_ai(
    db: Session,
    admin: AdminUser | None,
    company_id: UUID,
    attempt_id: UUID,
    event_type: str,
    **details,
) -> None:
    """One entry in its own short transaction (this module commits per answer)."""
    try:
        found = db.execute(
            select(HciAssignment.employee_id, AssessmentExamRequest.instrument_id)
            .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
            .where(HciAssignment.id == attempt_id, HciAssignment.company_id == company_id)
        ).first()
        fields = {
            "company_id": company_id,
            "employee_id": found[0] if found else None,
            "attempt_id": attempt_id,
            "instrument_id": found[1] if found else None,
            "admin_user_id": admin.id if admin else None,
        }
        if event_type == "ai_marking_failed":
            reason = str(details.get("reason") or details.get("issue") or "error")[:60]
            assessment_log.error(
                db,
                event_type,
                summary=f"AI marking failed ({reason})",
                details=details,
                group_key=f"ai_marking_failed:{reason}:marking",
                **fields,
            )
        else:
            word = "started" if event_type == "marking_started" else "finished"
            assessment_log.activity(
                db,
                event_type,
                summary=f"Marking {word} (AI)",
                details={"by": "ai", **details},
                **fields,
            )
        db.commit()
    except Exception as error:  # noqa: BLE001 - a log write must never stop marking
        db.rollback()
        logger.warning(
            "assessment AI marking log write failed (%s): %s", event_type, type(error).__name__
        )


def _log_outcomes(
    db: Session, admin: AdminUser | None, company_id: UUID, attempt_id: UUID, outcomes: list
) -> None:
    marked = sum(1 for entry in outcomes if entry.get("result") == "marked")
    sent = [entry.get("issue") for entry in outcomes if entry.get("result") == "sent_to_person"]
    _log_ai(
        db,
        admin,
        company_id,
        attempt_id,
        "marking_finished",
        marked=marked,
        sent_to_person=len(sent),
    )
    for issue in sorted({str(value) for value in sent if value}):
        _log_ai(
            db,
            admin,
            company_id,
            attempt_id,
            "ai_marking_failed",
            issue=issue,
            items=sum(1 for value in sent if value == issue),
        )


# ---- entry points -----------------------------------------------------------


def after_submit(bind: Engine, company_id: UUID, attempt_id: UUID) -> None:
    """Background task after a submit. Never raises; logs only the error type."""
    if not settings.assessments_enabled or not assessment_openai.configured(
        settings.openai_marking_model
    ):
        return
    try:
        with Session(bind=bind) as db:
            waiting = db.scalar(
                select(AssessmentItemMark.id)
                .where(
                    AssessmentItemMark.company_id == company_id,
                    AssessmentItemMark.attempt_id == attempt_id,
                    AssessmentItemMark.state == "pending",
                )
                .limit(1)
            )
            if waiting is not None:  # only tests marked by AI have rows
                mark_attempt(db, None, company_id, attempt_id, retry=False)
    except Exception as error:  # noqa: BLE001 - the worker picks up what is left
        logger.warning("AI marking after submit did not finish: %s", type(error).__name__)
        if not getattr(error, "assessment_logged", False):
            with Session(bind=bind) as db:
                _log_ai(
                    db,
                    None,
                    company_id,
                    attempt_id,
                    "ai_marking_failed",
                    reason=type(error).__name__,
                )


def _require_set_up() -> None:
    if not assessment_openai.configured(settings.openai_marking_model):
        raise ApiError("ASSESSMENT_AI_NOT_SET_UP", "AI marking is not set up.", 409)


def mark_now(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    """HR's "Mark with AI now" for one attempt. Returns when marking finishes."""
    access.require_hr()
    _require_set_up()
    company = access.admin.company_id
    found = _attempt_rows(db, company, attempt_id, lock=False)
    if found is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    attempt = found[0]
    if results.marking_of(results.packet_of(attempt), found[2].marker_mode) != "ai":
        raise ApiError(
            "ASSESSMENT_NOT_AI_MARKED", "This attempt is not on a test marked by AI.", 409
        )
    if not _awaiting(attempt):
        raise ApiError("ASSESSMENT_NOT_AWAITING_MARKS", "This attempt is not awaiting marks.", 409)
    waiting = db.scalar(
        select(AssessmentItemMark.id)
        .where(
            AssessmentItemMark.company_id == company,
            AssessmentItemMark.attempt_id == attempt.id,
            _waiting(True),
        )
        .limit(1)
    )
    if waiting is None:
        raise ApiError(
            "ASSESSMENT_NOTHING_FOR_AI",
            "No written answer of this attempt is waiting for AI marking.",
            409,
        )
    return _run_for_hr(db, access, attempt.id)


def _run_for_hr(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    company = access.admin.company_id
    record_audit_log(
        db,
        access.admin,
        "assessment_ai_marking_requested",
        "hci_assignment",
        entity_id=attempt_id,
        details={"model": settings.openai_marking_model.strip()[:80]},
    )
    commit(db)
    return mark_attempt(db, access.admin, company, attempt_id, retry=True)


def mark_waiting(db: Session, access: AssessmentAccess, attempt_ids: list[UUID] | None) -> dict:
    """HR's "Mark all waiting with AI": at most 20 attempts per call."""
    access.require_hr()
    _require_set_up()
    company = access.admin.company_id
    if attempt_ids is not None and len(attempt_ids) > BULK_LIMIT:
        raise ApiError("ASSESSMENT_TOO_MANY", f"Mark at most {BULK_LIMIT} attempts at a time.", 422)
    query = (
        select(AssessmentItemMark.attempt_id, AssessmentItemMark.created_at)
        .join(HciAssignment, HciAssignment.id == AssessmentItemMark.attempt_id)
        .where(
            AssessmentItemMark.company_id == company,
            HciAssignment.company_id == company,
            HciAssignment.status == "submitted",
            HciAssignment.reset_at.is_(None),
            HciAssignment.result_released_at.is_(None),
            HciAssignment.result_held_at.is_(None),
            _waiting(True),
        )
        .order_by(AssessmentItemMark.created_at, AssessmentItemMark.attempt_id)
    )
    if attempt_ids is not None:
        query = query.where(AssessmentItemMark.attempt_id.in_(attempt_ids))
    ordered = list(dict.fromkeys(row[0] for row in db.execute(query).all()))
    db.rollback()
    chosen = ordered[:BULK_LIMIT]
    return {
        "attempts": [_run_for_hr(db, access, attempt_id) for attempt_id in chosen],
        "more_waiting": len(ordered) > len(chosen),
    }


def mark_pending(db: Session, admin: AdminUser, limit: int = 10) -> dict:
    """Worker safety net: attempts with answers no run has marked yet, oldest first."""
    if not settings.assessments_enabled:
        return {"enabled": False}
    rows = db.execute(
        select(AssessmentItemMark.attempt_id, AssessmentItemMark.created_at)
        .where(
            AssessmentItemMark.company_id == admin.company_id,
            AssessmentItemMark.state == "pending",
        )
        .order_by(AssessmentItemMark.created_at, AssessmentItemMark.attempt_id)
        .limit(limit * 10)
    ).all()
    db.rollback()
    attempt_ids = list(dict.fromkeys(row[0] for row in rows))[:limit]
    counts: dict[str, int] = {}
    for attempt_id in attempt_ids:
        run = mark_attempt(db, admin, admin.company_id, attempt_id, retry=False)
        for answer in run["answers"]:
            counts[answer["result"]] = counts.get(answer["result"], 0) + 1
        if run["busy"]:
            counts["busy"] = counts.get("busy", 0) + 1
    return {
        "enabled": True,
        "answers": counts,
        "more_work_likely": len(attempt_ids) == limit,
    }
