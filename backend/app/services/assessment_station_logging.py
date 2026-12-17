"""Spec 021: Logs entries around the exam page's autosave and submit.

The exam routes call these instead of ``assessment_station.save``/``submit``.
They add, without touching the answers themselves:

- ``answers_saved`` (activity): how many questions hold an answer, never the
  answers. Rapid autosaves are merged: at most one entry per attempt per
  minute, carrying the latest count and how many saves it covers.
- ``save_failed`` (error): a save or submit the server refused (bad answer,
  revision conflict, not started). Time running out is not a failure (the
  exam is submitted then), so ``EXAM_ATTEMPT_EXPIRED`` is not logged here;
  neither is ``EXAM_ATTEMPT_SUBMITTED`` (a late save after a forced or
  earlier submit: the attempt is already in, nothing failed).
"""

from __future__ import annotations

import logging
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models.assessments import AssessmentExamStationSession, AssessmentLogEvent
from app.schemas.assessments import StationAnswers
from app.services import assessment_exams as core
from app.services import assessment_log, assessment_station

logger = logging.getLogger(__name__)

MERGE_SECONDS = 60
NOT_FAILURES = frozenset({"EXAM_ATTEMPT_EXPIRED", "EXAM_ATTEMPT_SUBMITTED"})


def _answered(payload: StationAnswers) -> int:
    return sum(1 for value in payload.answers.values() if value is not None)


def _log_saved(db: Session, session: AssessmentExamStationSession, count: int) -> None:
    attempt_id = session.attempt_id
    if attempt_id is None:
        return
    since = core.now() - timedelta(seconds=MERGE_SECONDS)
    entry = db.scalar(
        select(AssessmentLogEvent)
        .where(
            AssessmentLogEvent.company_id == session.company_id,
            AssessmentLogEvent.attempt_id == attempt_id,
            AssessmentLogEvent.event_type == "answers_saved",
            AssessmentLogEvent.occurred_at >= since,
        )
        .order_by(AssessmentLogEvent.occurred_at.desc())
        .limit(1)
    )
    if entry is not None:
        saves = int((entry.details or {}).get("saves", 1)) + 1
        entry.details = {"count": count, "saves": saves}
        entry.summary = f"Answers saved ({count} answered, {saves} saves)"
        return
    from app.models.hci_delivery import HciAssignment

    attempt = db.get(HciAssignment, attempt_id)
    assessment_log.activity(
        db,
        "answers_saved",
        company_id=session.company_id,
        summary=f"Answers saved ({count} answered)",
        employee_id=session.employee_id,
        attempt_id=attempt_id,
        instrument_id=assessment_station._instrument_id(db, attempt) if attempt else None,
        details={"count": count, "saves": 1},
    )


def _log_failure(
    db: Session, session: AssessmentExamStationSession, step: str, failure: ApiError
) -> None:
    """The refused work is rolled back first; the entry is its own transaction."""
    try:
        db.rollback()
        assessment_log.error(
            db,
            "save_failed",
            company_id=session.company_id,
            summary=f"{step.capitalize()} refused: {failure.code}",
            employee_id=session.employee_id,
            attempt_id=session.attempt_id,
            details={"step": step, "error_code": failure.code, "status": failure.status_code},
            group_key=f"save_failed:{failure.code}:{step}",
        )
        db.commit()
    except Exception:  # noqa: BLE001 - a log write must never change the answer
        db.rollback()
        logger.warning("assessment save_failed log write failed")


def save(db: Session, session: AssessmentExamStationSession, payload: StationAnswers) -> dict:
    attempt_id = session.attempt_id
    try:
        result = assessment_station.save(db, session, payload)
    except ApiError as failure:
        if failure.code not in NOT_FAILURES:
            _log_failure(db, session, "save", failure)
        raise
    try:
        if session.attempt_id == attempt_id:
            _log_saved(db, session, _answered(payload))
            db.commit()
    except Exception:  # noqa: BLE001 - the answers are already saved
        db.rollback()
        logger.warning("assessment answers_saved log write failed")
    return result


def submit(db: Session, session: AssessmentExamStationSession, payload: StationAnswers) -> dict:
    try:
        return assessment_station.submit(db, session, payload)
    except ApiError as failure:
        if failure.code not in NOT_FAILURES:
            _log_failure(db, session, "submit", failure)
        raise
