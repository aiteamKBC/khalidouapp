"""Owner request of 13 Dec 2026, part B — the AI reading of the staff survey. Owner: agent A.

Contract: specs/014-candidate-assessments/assignments-contract.md section 3.

- Figures are computed in code (``app.domain.assessments.survey_reading``).
  Only those figures, team names and dimension labels go to OpenAI, through
  ``assessment_openai.complete_json`` with ``OPENAI_SURVEY_MODEL``. Never an
  individual response, a name, an employee id or a window id. Nothing here
  logs the prompt, the reply or the key.
- Readings are made only by the worker (``run_due``, from the HCI maintenance
  job), never in a web request: automatically at most once an hour while the
  open window's response count has changed since the last reading; once when
  a window closes (trigger ``close``); and when HR presses "Analyse again"
  (trigger ``manual``, at most once a minute). An automatic or closing reading
  whose figures equal the last ready reading's is skipped.
- A queued reading is claimed with a skip-locked window lock and marked
  ``running`` before the model is called, so two workers never read the same
  window at once and no transaction is held while the model answers.

States: queued | running | ready | error | not_configured.
"""

import hashlib
import json
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import Session, aliased

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.assessments import survey_reading as rules
from app.models import Team
from app.models.assessments import (
    AssessmentSurveyReading,
    AssessmentSurveyResponse,
    AssessmentSurveyWindow,
)
from app.services import assessment_openai, assessment_survey
from app.services.assessment_access import AssessmentAccess
from app.services.hci_delivery import utc

AUTO_GAP = timedelta(hours=1)
MANUAL_GAP = timedelta(minutes=1)
# A running reading not finished after this long was interrupted: claim it again.
CLAIM_STALE = timedelta(minutes=10)
ATTEMPTS = 2
FINISHED = ("ready", "error", "not_configured")
WAITING = ("queued", "running")
# A queued reading asked for again keeps the strongest reason.
PRIORITY = {"auto": 0, "close": 1, "manual": 2}
HISTORY_ROWS = 20


def now() -> datetime:
    return assessment_survey.now()


def _iso(value: datetime | None) -> str | None:
    return utc(value).isoformat() if value else None


def configured() -> bool:
    return assessment_openai.configured(settings.openai_survey_model)


def fingerprint(payload: dict) -> str:
    text = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _readings(company_id: UUID, window_id: UUID):
    return select(AssessmentSurveyReading).where(
        AssessmentSurveyReading.company_id == company_id,
        AssessmentSurveyReading.window_id == window_id,
    )


def response_count(db: Session, company_id: UUID, window_id: UUID) -> int:
    return db.scalar(
        select(func.count())
        .select_from(AssessmentSurveyResponse)
        .where(
            AssessmentSurveyResponse.company_id == company_id,
            AssessmentSurveyResponse.window_id == window_id,
        )
    )


# ---- queueing (web requests and the job; never calls OpenAI) -------------------


def queue(
    db: Session,
    company_id: UUID,
    window_id: UUID,
    trigger: str,
    current: datetime,
    admin_id: UUID | None = None,
) -> AssessmentSurveyReading:
    """Queue a reading of this window, or reuse the one already waiting. Flushes only."""
    if trigger not in PRIORITY:
        raise ValueError("Unknown survey reading trigger.")
    row = db.scalar(
        _readings(company_id, window_id)
        .where(AssessmentSurveyReading.state == "queued")
        .order_by(AssessmentSurveyReading.created_at.desc())
        .limit(1)
    )
    if row is not None:
        if PRIORITY[trigger] > PRIORITY.get(row.trigger, 0):
            row.trigger = trigger
            row.requested_by_admin_user_id = admin_id
            if trigger == "manual":
                row.created_at = current  # the once-a-minute limit counts from here
        db.flush()
        return row
    row = AssessmentSurveyReading(
        company_id=company_id,
        window_id=window_id,
        state="queued",
        trigger=trigger,
        requested_by_admin_user_id=admin_id,
        created_at=current,
        updated_at=current,
    )
    db.add(row)
    db.flush()
    return row


def _auto_queue(db: Session, company_id: UUID, current: datetime) -> int:
    """Queue an hourly reading of the open window when its response count changed."""
    if not configured():
        return 0
    window = assessment_survey.open_window(db, company_id, current)
    if window is None:
        return 0
    rows = list(
        db.scalars(
            _readings(company_id, window.id)
            .order_by(AssessmentSurveyReading.created_at.desc())
            .limit(HISTORY_ROWS)
        )
    )
    if any(row.state in WAITING for row in rows):
        return 0
    last = next((row for row in rows if row.state in FINISHED), None)
    if last is not None and utc(last.created_at) > current - AUTO_GAP:
        return 0
    count = response_count(db, company_id, window.id)
    if count == 0 or (last is not None and last.response_count == count):
        return 0
    queue(db, company_id, window.id, "auto", current)
    return 1


# ---- the worker ------------------------------------------------------------------


def _claim(db: Session, company_id: UUID, current: datetime) -> UUID | None:
    """Mark one waiting reading ``running`` and commit. None when there is none.

    The window row is locked FOR UPDATE SKIP LOCKED while claiming, and a
    window that already has a reading running is passed over, so two workers
    never read the same window at once.
    """
    stale = current - CLAIM_STALE
    other = aliased(AssessmentSurveyReading)
    busy = exists().where(
        other.window_id == AssessmentSurveyReading.window_id,
        other.id != AssessmentSurveyReading.id,
        other.state == "running",
        other.generated_at > stale,
    )
    claimable = and_(
        AssessmentSurveyReading.company_id == company_id,
        or_(
            AssessmentSurveyReading.state == "queued",
            and_(
                AssessmentSurveyReading.state == "running",
                AssessmentSurveyReading.generated_at <= stale,
            ),
        ),
        ~busy,
    )
    candidates = list(
        db.scalars(
            select(AssessmentSurveyReading.id)
            .where(claimable)
            .order_by(AssessmentSurveyReading.created_at, AssessmentSurveyReading.id)
            .limit(5)
        )
    )
    for reading_id in candidates:
        window_id = db.scalar(
            select(AssessmentSurveyReading.window_id).where(
                AssessmentSurveyReading.id == reading_id
            )
        )
        locked = db.scalar(
            select(AssessmentSurveyWindow.id)
            .where(
                AssessmentSurveyWindow.id == window_id,
                AssessmentSurveyWindow.company_id == company_id,
            )
            .with_for_update(skip_locked=True)
        )
        if locked is None:
            continue
        # Checked again under the window lock (a fresh statement sees other claims).
        row = db.scalar(
            select(AssessmentSurveyReading)
            .where(AssessmentSurveyReading.id == reading_id, claimable)
            .with_for_update(of=AssessmentSurveyReading, skip_locked=True)
        )
        if row is None:
            db.rollback()
            continue
        row.state = "running"
        row.generated_at = current
        row.error_code = None
        db.commit()
        return reading_id
    db.rollback()
    return None


def figures(db: Session, window: AssessmentSurveyWindow) -> dict:
    """The computed figures for one window (and up to six earlier closed ones)."""
    company_id = window.company_id
    scored = assessment_survey.scored_responses(db, company_id, window.id)
    team_ids = {team_id for team_id, _ in scored if team_id is not None}
    names = (
        dict(
            db.execute(
                select(Team.id, Team.name).where(
                    Team.company_id == company_id, Team.id.in_(list(team_ids))
                )
            ).all()
        )
        if team_ids
        else {}
    )
    teams = [
        (str(team_id), names[team_id], [scores for team, scores in scored if team == team_id])
        for team_id in team_ids
        if team_id in names
    ]
    earlier_windows = list(
        db.scalars(
            select(AssessmentSurveyWindow)
            .where(
                AssessmentSurveyWindow.company_id == company_id,
                AssessmentSurveyWindow.kind == window.kind,
                AssessmentSurveyWindow.status == "closed",
                AssessmentSurveyWindow.period < window.period,
            )
            .order_by(AssessmentSurveyWindow.period.desc())
            .limit(rules.EARLIER_WINDOWS)
        )
    )
    earlier = [
        (
            row.period.strftime("%Y-%m"),
            [scores for _, scores in assessment_survey.scored_responses(db, company_id, row.id)],
        )
        for row in earlier_windows
    ]
    return rules.build_figures(
        period=window.period.strftime("%Y-%m"),
        company=[scores for _, scores in scored],
        teams=teams,
        earlier=earlier,
    )


def ask(computed: dict) -> dict:
    """Call the model (one retry) and validate. ``{"ok": True, "result"}`` or ``{"ok": False, "code"}``."""
    user = json.dumps(rules.ai_payload(computed), ensure_ascii=False, sort_keys=True)
    code = "invalid_reply"
    for _ in range(ATTEMPTS):
        try:
            raw = assessment_openai.complete_json(
                rules.SYSTEM_PROMPT, user, model=settings.openai_survey_model
            )
        except assessment_openai.OpenAIUnavailable as error:
            code = error.code
            if code == "not_configured":
                break
            continue
        try:
            return {"ok": True, "result": rules.validate(raw, computed)}
        except rules.InvalidReply:
            code = rules.InvalidReply.code
    return {"ok": False, "code": code}


def _finish(db: Session, reading_id: UUID, **values) -> None:
    row = db.get(AssessmentSurveyReading, reading_id)
    if row is None or row.state != "running":
        db.rollback()
        return
    for key, value in values.items():
        setattr(row, key, value)
    row.generated_at = now()
    db.commit()


def _drop(db: Session, reading_id: UUID) -> None:
    row = db.get(AssessmentSurveyReading, reading_id)
    if row is not None:
        db.delete(row)
    db.commit()


def process(db: Session, reading_id: UUID) -> str:
    """Make one claimed reading. Commits before calling the model."""
    row = db.get(AssessmentSurveyReading, reading_id)
    if row is None or row.state != "running":
        return "gone"
    window = db.get(AssessmentSurveyWindow, row.window_id)
    if window is None or window.company_id != row.company_id:
        _drop(db, reading_id)
        return "gone"
    if not configured():
        _finish(db, reading_id, state="not_configured", model="", error_code="not_configured")
        return "not_configured"
    try:
        computed = figures(db, window)
    except ApiError:
        _finish(db, reading_id, state="error", error_code="too_large")
        return "error"
    if computed["response_count"] == 0:
        _drop(db, reading_id)  # nothing to read yet
        return "skipped"
    payload = rules.ai_payload(computed)
    mark = fingerprint(payload)
    if row.trigger != "manual":
        last_ready = db.scalar(
            _readings(row.company_id, row.window_id)
            .where(AssessmentSurveyReading.state == "ready")
            .order_by(AssessmentSurveyReading.created_at.desc())
            .limit(1)
        )
        if last_ready is not None and last_ready.fingerprint == mark:
            _drop(db, reading_id)  # same figures as the reading already shown
            return "skipped"
    row.response_count = computed["response_count"]
    row.fingerprint = mark
    row.model = settings.openai_survey_model.strip()[:80]
    db.commit()  # never hold a transaction or row lock while the model answers
    outcome = ask(computed)
    if outcome["ok"]:
        _finish(db, reading_id, state="ready", result=outcome["result"], error_code=None)
        return "ready"
    _finish(db, reading_id, state="error", error_code=outcome["code"][:40])
    return "error"


def run_due(db: Session, company_id: UUID, limit: int = 2) -> dict:
    """Maintenance step (``hci_jobs.maintain``): queue the hourly reading, make a few."""
    if not settings.assessments_enabled:
        return {"enabled": False}
    current = now()
    queued = _auto_queue(db, company_id, current)
    db.commit()
    outcomes: dict[str, int] = {}
    for _ in range(limit):
        reading_id = _claim(db, company_id, current)
        if reading_id is None:
            break
        outcome = process(db, reading_id)
        outcomes[outcome] = outcomes.get(outcome, 0) + 1
    return {"enabled": True, "queued": queued, "processed": outcomes}


# ---- HR: read and ask again -------------------------------------------------------


def _view(db: Session, company_id: UUID, window: AssessmentSurveyWindow, rows: list) -> dict:
    ready = next((row for row in rows if row.state == "ready"), None)
    finished = next((row for row in rows if row.state in FINISHED), None)
    waiting = next((row for row in rows if row.state in WAITING), None)
    shown = ready or finished
    count = response_count(db, company_id, window.id)
    failure = (
        finished if finished is not None and shown is not None and finished is not shown else None
    )
    return {
        "window_id": str(window.id),
        "state": shown.state if shown else (waiting.state if waiting else "none"),
        "trigger": shown.trigger if shown else (waiting.trigger if waiting else None),
        "generated_at": _iso(shown.generated_at) if shown else None,
        "response_count": shown.response_count if shown else None,
        "model": shown.model if shown else None,
        "result": shown.result if shown is not None and shown.state == "ready" else None,
        "error_code": shown.error_code if shown else None,
        "configured": configured(),
        "low_data": bool(shown is not None and shown.state == "ready")
        and rules.low_data(shown.response_count),
        "responses_since": max(0, count - shown.response_count) if shown else None,
        # A newer reading waiting for the worker (queued) or being made (running).
        "pending": {
            "state": waiting.state,
            "trigger": waiting.trigger,
            "requested_at": _iso(waiting.created_at),
        }
        if waiting is not None
        else None,
        # A later attempt that failed while an earlier ready reading is shown.
        "last_failure": {
            "state": failure.state,
            "error_code": failure.error_code,
            "at": _iso(failure.generated_at),
        }
        if failure is not None and failure.state != "ready"
        else None,
    }


def _rows(db: Session, company_id: UUID, window_id: UUID) -> list:
    return list(
        db.scalars(
            _readings(company_id, window_id)
            .order_by(AssessmentSurveyReading.created_at.desc(), AssessmentSurveyReading.id)
            .limit(HISTORY_ROWS)
        )
    )


def reading(db: Session, access: AssessmentAccess, window_id: UUID) -> dict:
    """GET: the latest ready reading of a window (or its state), for whoever sees insights."""
    access.require("assessments.survey.insights")
    company_id = access.admin.company_id
    window = assessment_survey.window_or_404(db, company_id, window_id)
    return _view(db, company_id, window, _rows(db, company_id, window.id))


def request_again(db: Session, access: AssessmentAccess, window_id: UUID) -> dict:
    """POST "Analyse again" (HR): queue a manual reading, at most once a minute.

    Never calls OpenAI here; the worker makes it within its next run.
    """
    access.require("assessments.survey.insights")
    access.require_hr()
    company_id = access.admin.company_id
    current = now()
    window = assessment_survey.window_or_404(db, company_id, window_id)
    if window.status not in {"open", "closed"}:
        raise ApiError("SURVEY_NOT_STARTED", "This survey window has not opened yet.", 409)
    recent = db.scalar(
        _readings(company_id, window.id)
        .where(
            AssessmentSurveyReading.trigger == "manual",
            AssessmentSurveyReading.created_at > current - MANUAL_GAP,
        )
        .order_by(AssessmentSurveyReading.created_at.desc())
        .limit(1)
    )
    if recent is not None:
        wait = int((utc(recent.created_at) + MANUAL_GAP - current).total_seconds()) + 1
        raise ApiError(
            "SURVEY_READING_TOO_SOON",
            "A new reading was asked for less than a minute ago.",
            429,
            {"retry_after_seconds": max(1, wait)},
        )
    queue(db, company_id, window.id, "manual", current, access.admin.id)
    db.commit()
    return _view(db, company_id, window, _rows(db, company_id, window.id))
