"""Spec 024 phases 3 and 5: AI readings of a month (company, team) and of a team's mix.

Contract: specs/024-questionnaires/contracts.md sections 3 and 5.

- The model gets aggregate figures and names of tests and teams only
  (``app.domain.assessments.period_reading``). Prompts and replies are never logged.
- Web requests only queue; the worker (``run_due``) asks the model. A reading
  is claimed (``working``) and committed first, so no lock is held meanwhile.
- When a month becomes final, a reading of the company and of each team with
  enough answers is queued by itself, in English; Arabic is made on request.
- Fewer than three answers (or people): ``too_small``, and the AI is not asked.
"""

import json
import logging
from datetime import date, datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.assessments import period_figures, period_reading as rules
from app.models import Team
from app.models.hci_content import HciInstrument
from app.models.questionnaires import AssessmentPeriod, AssessmentPeriodReading
from app.services import assessment_openai
from app.services.assessment_survey_reading import fingerprint
from app.services.hci_delivery import now, utc

logger = logging.getLogger(__name__)

CLAIM_STALE = timedelta(minutes=10)
ATTEMPTS = 2
HISTORY_ROWS = 20
COMPANY_MONTH, TEAM_MONTH, TEAM_MIX = "company_month", "team_month", rules.MIX


def model() -> str:
    """The survey model, or the plan model when it is empty."""
    return (settings.openai_survey_model or settings.openai_plan_model).strip()


def configured() -> bool:
    return assessment_openai.configured(model())


def excluded_tests(db: Session, company_id: UUID) -> set[str]:
    """Ids of the tests that are never sent to the AI."""
    return {
        str(value)
        for value in db.scalars(
            select(HciInstrument.id).where(
                HciInstrument.company_id == company_id, HciInstrument.ai_excluded.is_(True)
            )
        )
    }


def _subject(
    db: Session, company_id: UUID, kind: str, period: date, compare: date | None, team_id
) -> dict | None:
    """The figures to read, or None when they are too small."""
    from app.services import assessment_company_insights, assessment_team_analysis

    if kind == TEAM_MIX:
        return assessment_team_analysis.mix_payload(db, company_id, team_id, period)
    insights = assessment_company_insights.build(db, company_id, period, compare)
    return rules.month_payload(
        insights, excluded_tests(db, company_id), str(team_id) if team_id else None
    )


def _criteria(db: Session, company_id: UUID, kind: str) -> tuple[int | None, str]:
    if kind != TEAM_MIX:
        return None, ""
    from app.services import assessment_ai_criteria

    return assessment_ai_criteria.current(db, company_id, "team")


def _mark(payload: dict, criteria_version: int | None) -> str:
    return fingerprint({"figures": payload, "criteria": criteria_version})


def ask(payload: dict, kind: str, language: str, criteria: str = "") -> dict:
    """Ask the model, once more after a refusal. ``{"result"}`` or ``{"code"}``."""
    system = rules.system_prompt(kind, language, criteria)
    figures = user = json.dumps(payload, ensure_ascii=False, sort_keys=True)
    code = "invalid_reply"
    for attempt in range(1, ATTEMPTS + 1):
        try:
            reply = assessment_openai.complete_json(
                system,
                user,
                schema=rules.reply_schema(kind),
                schema_name="questionnaire_reading",
                model=model(),
            )
            return {"result": rules.validate(reply, payload, kind, language)}
        except assessment_openai.OpenAIUnavailable as error:
            code = error.code
            if code == "not_configured":
                break
        except rules.InvalidReply as error:
            code = error.code
            # The reason is one of our fixed sentences, never the reply.
            user = f"{figures}\n\nYour previous reply was refused: {rules.REFUSALS[code]}."
            logger.warning("questionnaire reading attempt %s refused: %s", attempt, code)
    return {"code": code}


# ---- queueing ------------------------------------------------------------------------


def _readings(company_id: UUID, kind: str, period: date, team_id: UUID | None, language: str):
    return (
        select(AssessmentPeriodReading)
        .where(
            AssessmentPeriodReading.company_id == company_id,
            AssessmentPeriodReading.kind == kind,
            AssessmentPeriodReading.period == period,
            AssessmentPeriodReading.scope_key
            == (str(team_id) if team_id else period_figures.COMPANY),
            AssessmentPeriodReading.language == language,
        )
        .order_by(AssessmentPeriodReading.created_at.desc(), AssessmentPeriodReading.id)
        .limit(HISTORY_ROWS)
    )


def _queue(
    db: Session,
    company_id: UUID,
    kind: str,
    period: date,
    compare: date | None,
    team_id: UUID | None,
    language: str,
    current: datetime,
    admin_id: UUID | None = None,
) -> None:
    """Add a reading unless one is waiting. The caller holds the month's lock."""
    if any(
        row.state in ("queued", "working")
        for row in db.scalars(_readings(company_id, kind, period, team_id, language))
    ):
        return
    db.add(
        AssessmentPeriodReading(
            company_id=company_id,
            kind=kind,
            period=period,
            compare_period=compare,
            scope_key=str(team_id) if team_id else period_figures.COMPANY,
            team_id=team_id,
            language=language,
            state="queued",
            trigger="manual" if admin_id else "auto",
            requested_by_admin_user_id=admin_id,
            created_at=current,
            updated_at=current,
        )
    )
    db.flush()


def queue_month(db: Session, company_id: UUID, period: date, current: datetime) -> None:
    """A month became final: queue its readings. Older months of a backfill are left
    for HR to ask for, so a first run never sends a burst of calls."""
    from app.services import assessment_company_insights, assessment_periods

    timezone = assessment_periods.company_timezone(db, company_id)
    last_month = period_figures.add_months(period_figures.month_of(current, timezone), -1)
    if period != last_month or not configured():
        return
    months = assessment_company_insights.months_with_data(
        db,
        company_id,
        [test.id for test in assessment_company_insights.company_tests(db, company_id)],
    )
    if all(row.period != period for row in months):
        return
    insights = assessment_company_insights.build(db, company_id, period)
    excluded = excluded_tests(db, company_id)
    compare = assessment_company_insights.parse_period(insights["compare"])
    if rules.month_payload(insights, excluded) is not None:
        _queue(db, company_id, COMPANY_MONTH, period, compare, None, "en", current)
    for team in insights["teams"]:
        if team["key"] == period_figures.NO_TEAM:
            continue
        if rules.month_payload(insights, excluded, team["key"]) is not None:
            _queue(db, company_id, TEAM_MONTH, period, compare, UUID(team["key"]), "en", current)


# ---- HR: read and ask ------------------------------------------------------------------


def _check_team(db: Session, company_id: UUID, team_id: UUID | None) -> None:
    if team_id is not None and not db.scalar(
        select(Team.id).where(Team.id == team_id, Team.company_id == company_id)
    ):
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Team was not found.", 404)


def _view(rows: list, language: str, payload: dict | None, mark: str | None) -> dict:
    ready = next((row for row in rows if row.state == "ready"), None)
    latest = rows[0] if rows else None
    waiting = next((row for row in rows if row.state in ("queued", "working")), None)
    if payload is None:
        state = "too_small"
    elif waiting is not None:
        state = waiting.state
    elif latest is not None and latest.state == "ready":
        state = "ready"
    elif not configured():
        state = "not_configured"
    elif latest is not None and latest.state == "error":
        state = "error"
    else:
        state = "ready" if ready else "none"
    shown = ready if payload is not None else None
    return {
        "state": state,
        "language": language,
        "stale": bool(shown is not None and shown.fingerprint != mark),
        "generated_at": utc(shown.generated_at).isoformat() if shown else None,
        "error_code": latest.error_code if state == "error" else None,
        "result": shown.result if shown else None,
    }


def view(
    db: Session, company_id: UUID, kind: str, period: date, team_id: UUID | None, language: str
) -> dict:
    """The latest reading and its state. The caller checked HR access."""
    _check_team(db, company_id, team_id)
    rows = list(db.scalars(_readings(company_id, kind, period, team_id, language)))
    ready = next((row for row in rows if row.state == "ready"), None)
    payload = _subject(
        db, company_id, kind, period, ready.compare_period if ready else None, team_id
    )
    mark = _mark(payload, _criteria(db, company_id, kind)[0]) if payload else None
    return _view(rows, language, payload, mark)


def report_texts(db: Session, company_id: UUID, insights: dict, language: str) -> dict[str, dict]:
    """The newest finished reading per scope ("company" or a team) for the printed month.

    Only readings that compare with the same month as the report. One query, and
    the model is never asked: a month without a reading prints without one.
    """
    from app.services import assessment_company_insights

    period, compare = (
        assessment_company_insights.parse_period(insights[key]) for key in ("period", "compare")
    )
    excluded = excluded_tests(db, company_id)
    found: dict[str, dict] = {}
    for row in db.scalars(
        select(AssessmentPeriodReading)
        .where(
            AssessmentPeriodReading.company_id == company_id,
            AssessmentPeriodReading.kind.in_((COMPANY_MONTH, TEAM_MONTH)),
            AssessmentPeriodReading.period == period,
            AssessmentPeriodReading.language == language,
            AssessmentPeriodReading.state == "ready",
        )
        .order_by(AssessmentPeriodReading.created_at, AssessmentPeriodReading.id)
    ):
        if row.compare_period != compare:
            continue
        team = None if row.scope_key == period_figures.COMPANY else row.scope_key
        payload = rules.month_payload(insights, excluded, team)
        if payload is not None:  # too few answers left to show a text about them
            found[row.scope_key] = {
                "result": row.result,
                "stale": row.fingerprint != _mark(payload, None),
            }
    return found


def request(
    db: Session,
    company_id: UUID,
    admin_id: UUID,
    kind: str,
    period: date,
    compare: date | None,
    team_id: UUID | None,
    language: str,
) -> dict:
    """HR asks for a reading. Queues only; nothing is queued when it cannot be made."""
    _check_team(db, company_id, team_id)
    if configured() and _subject(db, company_id, kind, period, compare, team_id) is not None:
        # The month's lock keeps a double click from queueing two.
        db.scalar(
            select(AssessmentPeriod.id)
            .where(AssessmentPeriod.company_id == company_id, AssessmentPeriod.period == period)
            .with_for_update()
        )
        _queue(db, company_id, kind, period, compare, team_id, language, now(), admin_id)
        db.commit()
    return view(db, company_id, kind, period, team_id, language)


# ---- the worker --------------------------------------------------------------------------


def _claim(db: Session, company_id: UUID, current: datetime) -> UUID | None:
    row = db.scalar(
        select(AssessmentPeriodReading)
        .where(
            AssessmentPeriodReading.company_id == company_id,
            or_(
                AssessmentPeriodReading.state == "queued",
                and_(
                    AssessmentPeriodReading.state == "working",
                    AssessmentPeriodReading.claimed_at <= current - CLAIM_STALE,
                ),
            ),
        )
        .order_by(AssessmentPeriodReading.created_at, AssessmentPeriodReading.id)
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    if row is None:
        db.rollback()
        return None
    row.state, row.claimed_at, row.error_code = "working", current, None
    db.commit()
    return row.id


def _finish(db: Session, reading_id: UUID, claimed_at: datetime, **values) -> str:
    row = db.scalar(
        select(AssessmentPeriodReading)
        .where(AssessmentPeriodReading.id == reading_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None or row.state != "working" or utc(row.claimed_at) != utc(claimed_at):
        db.rollback()  # another worker took it over
        return "gone"
    for key, value in values.items():
        setattr(row, key, value)
    row.generated_at = now()
    db.commit()
    return values["state"]


def _process(db: Session, reading_id: UUID) -> str:
    row = db.get(AssessmentPeriodReading, reading_id)
    claimed_at, kind, language = row.claimed_at, row.kind, row.language
    if not configured():
        return _finish(
            db, reading_id, claimed_at, state="not_configured", error_code="not_configured"
        )
    try:
        payload = _subject(db, row.company_id, kind, row.period, row.compare_period, row.team_id)
    except ApiError:
        payload = None  # the month or the team is gone
    if payload is None:
        return _finish(db, reading_id, claimed_at, state="error", error_code="too_small")
    version, criteria = _criteria(db, row.company_id, kind)
    db.commit()  # no transaction is open while the model answers
    outcome = ask(payload, kind, language, criteria)
    if "result" not in outcome:
        return _finish(db, reading_id, claimed_at, state="error", error_code=outcome["code"][:40])
    return _finish(
        db,
        reading_id,
        claimed_at,
        state="ready",
        error_code=None,
        result=outcome["result"],
        fingerprint=_mark(payload, version),
        criteria_version=version,
        model=model()[:80],
    )


def run_due(db: Session, company_id: UUID, limit: int = 2) -> dict:
    """Worker step: make a few waiting readings."""
    if not settings.assessments_enabled:
        return {"enabled": False}
    outcomes: dict[str, int] = {}
    for _ in range(limit):
        reading_id = _claim(db, company_id, now())
        if reading_id is None:
            break
        outcome = _process(db, reading_id)
        outcomes[outcome] = outcomes.get(outcome, 0) + 1
    return {
        "enabled": True,
        "processed": outcomes,
        "more_work_likely": sum(outcomes.values()) == limit,
    }
