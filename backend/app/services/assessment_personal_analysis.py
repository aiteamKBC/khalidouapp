"""Spec 024 phase 4: the AI personal analysis ("about the person" tests only).

Contract: specs/024-questionnaires/contracts.md section 4.

- Submitting a personal test queues one analysis (``note_submission``, in the
  submit transaction under a savepoint, never calling OpenAI). HR may queue one
  on demand. At most one waits per person, and the worker lets a burst of
  submissions settle first, so several tests in a row give one analysis.
- The worker (``run_due``) builds the data from an allow-list
  (``personal_ai.check_data``): team, job title, and topic scores with their
  scale and month. Never a name, contact detail, code, id or single answer, and
  never a test marked ``ai_excluded``, well-being, or a topic about leaving.
- The reply is validated and retried, never shortened, and stored sealed. The
  employee and HR read the same text; a team leader never does.
- Nothing here logs a prompt, a reply, a score or a name.
"""

import hashlib
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.assessments import candidates as candidate_rules
from app.domain.assessments import personal_ai
from app.domain.assessments.open_schedule import is_wellbeing
from app.domain.assessments.period_figures import month_of
from app.domain.assessments.personal_wording import private_wording
from app.domain.assessments.plan_rules import languages_for
from app.models import Employee
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.models.questionnaires import AssessmentPersonalAnalysis as Analysis
from app.services import (
    assessment_ai_criteria,
    assessment_openai,
    assessment_periods,
    assessment_plans,
    questionnaire_results,
)
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_delivery import now, utc
from app.services.hci_foundation import commit

logger = logging.getLogger(__name__)

SEAL_PURPOSE = "personal_analysis"
# After the latest submission, so a burst of tests gives one analysis.
SETTLE = timedelta(minutes=5)
CLAIM_STALE = timedelta(minutes=12)
TRIES = 3
MONTHS_SENT = 6


def _model() -> str:
    return (settings.openai_personal_model or settings.openai_plan_model or "").strip()


def configured() -> bool:
    return bool(_model()) and assessment_openai.configured(_model())


# ---- queue --------------------------------------------------------------------------------


def _is_personal(db: Session, attempt: HciAssignment) -> bool:
    """The attempt belongs to a test this analysis may read."""
    row = db.execute(
        select(
            HciInstrument.code,
            HciInstrument.assessment_kind,
            HciInstrument.family,
            HciInstrument.ai_excluded,
        )
        .join(HciContentVersion, HciContentVersion.instrument_id == HciInstrument.id)
        .join(HciCampaign, HciCampaign.version_id == HciContentVersion.id)
        .where(
            HciCampaign.id == attempt.campaign_id,
            HciInstrument.company_id == attempt.company_id,
        )
    ).first()
    return (
        row is not None
        and row.family == "person"
        and not row.ai_excluded
        and not is_wellbeing(row.code, row.assessment_kind)
    )


def _queue(
    db: Session, employee: Employee, *, trigger: str, requested_by: UUID | None = None
) -> None:
    """One waiting analysis per person: a second request joins the waiting one."""
    company, current = employee.company_id, now()
    joined = db.execute(
        update(Analysis)
        .where(
            Analysis.company_id == company,
            Analysis.employee_id == employee.id,
            Analysis.state == "queued",
        )
        .values(
            updated_at=current,
            **(
                {"trigger": "hr", "requested_by_admin_user_id": requested_by}
                if trigger == "hr"
                else {}
            ),
        )
    )
    if joined.rowcount:
        return
    zone = assessment_periods.company_timezone(db, company)
    db.add(
        Analysis(
            company_id=company,
            employee_id=employee.id,
            period=month_of(current, zone),
            state="queued",
            trigger=trigger,
            language=assessment_plans.language_preference(db, company, employee.id),
            requested_by_admin_user_id=requested_by,
            created_at=current,
            updated_at=current,
        )
    )
    db.flush()


def note_submission(db: Session, attempt: HciAssignment) -> None:
    """Called inside the submit transaction. Whatever happens, the submission stands."""
    if not settings.assessments_enabled:
        return
    try:
        with db.begin_nested():
            employee = db.get(Employee, attempt.employee_id)
            if (
                employee is not None
                and employee.status not in candidate_rules.STAFF_EXCLUDED_STATUSES
                and _is_personal(db, attempt)
            ):
                _queue(db, employee, trigger="submit")
    except Exception as error:  # noqa: BLE001 - never breaks a submission
        logger.warning("personal analysis was not queued: %s", type(error).__name__)


def forget_attempt(db: Session, attempt: HciAssignment) -> None:
    """Withdrawn or deleted answers: every analysis written (or being written) since
    they were submitted goes too, and a new one is queued from what is left."""
    if attempt.track != "open" or attempt.submitted_at is None or not _is_personal(db, attempt):
        return
    removed = db.execute(
        delete(Analysis).where(
            Analysis.company_id == attempt.company_id,
            Analysis.employee_id == attempt.employee_id,
            Analysis.claimed_at >= attempt.submitted_at,
        )
    )
    if removed.rowcount:
        note_submission(db, attempt)


# ---- the person's data -----------------------------------------------------------------------


def _usable(attempts: list[dict]) -> list[dict]:
    """The attempts the AI may read. ``ai_excluded`` already covers well-being."""
    return [
        row
        for row in attempts
        if row["family"] == "person"
        and not row["ai_excluded"]
        and not private_wording(row["title"])
        and not any(private_wording(topic["name"]) for topic in row["topics"])
        and any(topic["score"] is not None for topic in row["topics"])
    ]


def _last_ready(db: Session, employee: Employee) -> Analysis | None:
    return db.scalar(
        select(Analysis)
        .where(
            Analysis.company_id == employee.company_id,
            Analysis.employee_id == employee.id,
            Analysis.state == "ready",
        )
        .order_by(Analysis.generated_at.desc())
        .limit(1)
    )


def build_data(db: Session, employee: Employee) -> dict | None:
    """The data block without a language, or None when no personal test is answered."""
    company = employee.company_id
    zone = assessment_periods.company_timezone(db, company)
    usable = _usable(questionnaire_results.submitted(db, employee, zone))
    if not usable:
        return None
    last = _last_ready(db, employee)
    seen_until = utc(last.claimed_at or last.generated_at) if last is not None else None
    tests: dict[str, dict] = {}
    for row in usable:  # newest first; only the latest attempt of a month counts
        test = tests.setdefault(
            row["instrument_id"],
            {"test": row["title"], "kind": row["group"] or "profile", "results": []},
        )
        months = [result["month"] for result in test["results"]]
        if row["period"] in months or len(months) >= MONTHS_SENT:
            continue
        at = datetime.fromisoformat(row["submitted_at"])
        test["results"].insert(
            0,
            {
                "month": row["period"],
                "new": seen_until is None or at > seen_until,
                "topics": [
                    {
                        "topic": topic["name"],
                        "score": topic["score"],
                        "scale_min": topic["scale_min"],
                        "scale_max": topic["scale_max"],
                    }
                    for topic in row["topics"]
                    if topic["score"] is not None
                ],
            },
        )
    team = assessment_periods.effective_teams(db, company, [employee.id]).get(employee.id)
    private = [employee.name, employee.email, employee.employee_code]
    sent, last_month = list(tests.values()), f"{last.period:%Y-%m}" if last is not None else None
    return {
        "person": {
            "team": personal_ai.clean_label(team[1] if team else None, private),
            "job_title": personal_ai.clean_label(employee.job_title, private),
        },
        "analysis_month": f"{month_of(now(), zone):%Y-%m}",
        "last_analysis_month": last_month,
        "tests": sent,
        "moves": personal_ai.moves_of(sent, last_month),
    }


# ---- the model ----------------------------------------------------------------------------------


def _ask(criteria: str, data: dict) -> dict:
    """One validated text in one language: {"body"} or {"code"}. A refused reply is
    asked again with the reason (a fixed sentence, never the reply)."""
    personal_ai.check_data(data)
    system = personal_ai.system_prompt(
        criteria, json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True)
    )
    request = personal_ai.output_request(data["output_language"])
    user, code = request, "invalid_output"
    for attempt in range(1, TRIES + 1):
        try:
            reply = assessment_openai.complete_json(
                system,
                user,
                schema=personal_ai.REPLY_SCHEMA,
                model=_model(),
                schema_name="personal_analysis",
                timeout_seconds=settings.openai_personal_timeout_seconds,
            )
        except assessment_openai.OpenAIUnavailable as error:
            code = error.code
            if code == "not_configured":
                break
            continue
        try:
            return {"body": personal_ai.validate_reply(reply, data)}
        except ValueError as refused:
            code = "invalid_output"
            logger.warning("personal analysis attempt %s refused: %s", attempt, refused)
            user = (
                f"{request}\n\nYour previous reply was refused: {refused}. "
                "Write it again following every rule; use no digits at all."
            )
    return {"code": code}


def _write(criteria: str, data: dict, language: str) -> dict:
    """{"bodies"} with every requested language, or {"code"}. One call per language."""
    languages = languages_for(language)
    blocks = [{**data, "output_language": item} for item in languages]
    with ThreadPoolExecutor(len(blocks)) as pool:
        answers = list(pool.map(lambda block: _ask(criteria, block), blocks))
    failed = next((answer["code"] for answer in answers if "code" in answer), None)
    if failed:
        return {"code": failed}
    return {
        "bodies": {item: answer["body"] for item, answer in zip(languages, answers, strict=True)}
    }


# ---- worker ----------------------------------------------------------------------------------------


def _claim(db: Session, company_id: UUID, current: datetime) -> tuple[UUID, datetime] | None:
    due = or_(
        and_(
            Analysis.state == "queued",
            or_(Analysis.trigger == "hr", Analysis.updated_at <= current - SETTLE),
        ),
        and_(Analysis.state == "working", Analysis.claimed_at < current - CLAIM_STALE),
    )
    for identity in db.scalars(
        select(Analysis.id)
        .where(Analysis.company_id == company_id, due)
        # What HR asked for goes before the automatic ones.
        .order_by(Analysis.trigger != "hr", Analysis.created_at, Analysis.id)
        .limit(5)
    ).all():
        claimed = db.execute(
            update(Analysis)
            .where(Analysis.id == identity, due)
            .values(state="working", claimed_at=current)
        )
        commit(db)
        if claimed.rowcount == 1:
            return identity, current
    return None


def process(db: Session, analysis_id: UUID, claimed_at: datetime) -> str:
    """Write one claimed analysis. Commits before calling the model."""
    row = db.get(Analysis, analysis_id, populate_existing=True)
    if row is None:
        return "gone"
    employee = db.get(Employee, row.employee_id)
    active = employee is not None and employee.status == "active" and employee.archived_at is None
    data = build_data(db, employee) if active else None
    if data is None:
        db.delete(row)
        commit(db)
        return "nothing_to_read"
    version, criteria = assessment_ai_criteria.current(db, row.company_id, "personal")
    row.criteria_version = version
    row.language = assessment_plans.language_preference(db, row.company_id, employee.id)
    row.model = _model()[:80]
    row.fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    language, period = row.language, data["analysis_month"]
    commit(db)  # never hold a transaction or row lock while the model answers
    outcome = _write(criteria, data, language)
    row = db.scalar(
        select(Analysis)
        .where(Analysis.id == analysis_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    # Deleted answers took it away, or another worker claimed it again.
    if row is None or row.state != "working" or utc(row.claimed_at) != claimed_at:
        db.rollback()
        return "gone"
    row.period = datetime.strptime(period, "%Y-%m").date()
    row.generated_at = now()
    if "code" in outcome:
        row.state, row.error_code = "error", outcome["code"][:40]
    else:
        row.state, row.error_code = "ready", None
        row.encrypted_result = seal(
            {"bodies": outcome["bodies"]}, row.company_id, row.id, SEAL_PURPOSE
        )
    state = row.state
    commit(db)
    return state


def run_due(db: Session, company_id: UUID, limit: int = 1) -> dict:
    """Maintenance step (``hci_jobs.maintain``). Bounded; does nothing while the
    AI is not set up (a waiting analysis is written once it is)."""
    if not settings.assessments_enabled or not configured():
        return {"enabled": False}
    outcomes: dict[str, int] = {}
    for _ in range(limit):
        claim = _claim(db, company_id, now())
        if claim is None:
            break
        outcome = process(db, *claim)
        outcomes[outcome] = outcomes.get(outcome, 0) + 1
    return {
        "enabled": True,
        "processed": outcomes,
        "more_work_likely": sum(outcomes.values()) == limit,
    }


# ---- what people read --------------------------------------------------------------------------------


def analysis_view(db: Session, employee: Employee, attempts: list[dict]) -> dict:
    """The analysis block of ``own_view``. While a new one is written, or after it
    failed, the last finished text stays readable next to that state."""
    ready = _last_ready(db, employee)
    latest = db.scalar(
        select(Analysis)
        .where(Analysis.company_id == employee.company_id, Analysis.employee_id == employee.id)
        .order_by(Analysis.created_at.desc(), Analysis.id)
        .limit(1)
    )
    if not configured():
        state = "ready" if ready is not None else "not_configured"
    elif latest is not None:
        state = latest.state
    else:
        state = "none" if _usable(attempts) else "waiting_for_answers"
    bodies = {}
    if ready is not None and ready.encrypted_result:
        bodies = unseal(ready.encrypted_result, ready.company_id, ready.id, SEAL_PURPOSE)["bodies"]
    return {
        "state": state,
        "generated_at": utc(ready.generated_at).isoformat() if ready is not None else None,
        "period": f"{ready.period:%Y-%m}" if ready is not None else None,
        "languages": list(bodies),
        "bodies": bodies,
    }


def _require_ready_to_write(db: Session, employee: Employee) -> dict:
    if not configured():
        raise ApiError("ASSESSMENT_AI_NOT_CONFIGURED", "The AI analysis is not set up.", 409)
    data = build_data(db, employee)
    if data is None:
        raise ApiError(
            "ASSESSMENT_AI_NO_ANSWERS", "This employee has not answered a personal test yet.", 409
        )
    return data


def request_analysis(db: Session, access: AssessmentAccess, employee_id: UUID) -> dict:
    """HR asks for a new analysis; the worker writes it."""
    employee = questionnaire_results.staff_member(db, access, employee_id)
    _require_ready_to_write(db, employee)
    working = db.scalar(
        select(Analysis.id).where(
            Analysis.company_id == employee.company_id,
            Analysis.employee_id == employee.id,
            Analysis.state == "working",
            Analysis.claimed_at >= now() - CLAIM_STALE,
        )
    )
    if working is None:
        _queue(db, employee, trigger="hr", requested_by=access.admin.id)
        record_audit_log(
            db,
            access.admin,
            "assessments.personal_analysis.requested",
            "employee",
            entity_id=employee.id,
        )
        commit(db)
    zone = assessment_periods.company_timezone(db, employee.company_id)
    return analysis_view(db, employee, questionnaire_results.submitted(db, employee, zone))


def try_criteria(db: Session, access: AssessmentAccess, employee_id: UUID, body: str) -> dict:
    """HR tests criteria on one employee before saving them. Nothing is stored."""
    employee = questionnaire_results.staff_member(db, access, employee_id)
    data = _require_ready_to_write(db, employee)
    language = assessment_plans.language_preference(db, employee.company_id, employee.id)
    record_audit_log(
        db,
        access.admin,
        "assessments.ai_criteria.tested",
        "employee",
        entity_id=employee.id,
        details={"kind": "personal"},
    )
    commit(db)  # nothing is held open while the model answers
    outcome = _write(body, data, language)
    if "code" in outcome:
        raise ApiError(
            "ASSESSMENT_AI_FAILED", "The AI gave no usable text. Try again in a moment.", 502
        )
    return {"bodies": outcome["bodies"]}
