"""Spec 016: a person's assessment report and its AI manager summary.

Contract: specs/016-ai-reports/contracts.md (GET /assessments/people/{id}/report
and POST .../report/summary). HR and general admin only.

- ``build_report`` returns the report view: the person, every submitted exam
  attempt, score tiles and answer sheets of the selected released attempts,
  review notes computed here (never by AI), the live AI summary and the fixed
  footer. It writes nothing. Sheets come from
  ``assessment_results.build_sheet`` (the answer sheet builder) for HR, keys
  included, without an audit row per sheet.
- ``generate_summary`` sends only computed figures and question outcomes
  (``report_ai.build_payload``) to OpenAI, validates the reply, retries once,
  and stores it sealed. The previous live summary is superseded and kept as
  history. Nothing here logs the prompt, the reply or the key; the audit row
  holds ids, language and model only.
- ``fingerprint`` hashes the saved results of a set of attempts; a summary is
  stale when the current fingerprint of its attempts, the selected attempts or
  the language differ from what it was written from.
"""

import hashlib
import json
import logging
from uuid import UUID, uuid4

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.assessments import report_ai
from app.models import AdminUser, Employee, Team
from app.models.assessments import AssessmentCandidate, AssessmentReportSummary
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_log, assessment_openai, assessment_results
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit

logger = logging.getLogger(__name__)

ATTEMPT_LIMIT = 50
HISTORY_LIMIT = 20
SUMMARY_PURPOSE = "report_summary"

FOOTER = {
    "en": {
        "disclaimer": ("AI-assisted reading; not a hiring decision or a psychological assessment."),
        "confidentiality": (
            "Confidential. Contains correct answers: do not share with the person tested."
        ),
    },
    "ar": {
        "disclaimer": ("قراءة بمساعدة الذكاء الاصطناعي؛ ليست قرار توظيف ولا تقييماً نفسياً."),
        "confidentiality": (
            "سرّي. يحتوي على الإجابات الصحيحة: لا تشاركه مع الشخص الذي أدى الاختبار."
        ),
    },
}

_NOTES = {
    "en": {
        "no_key": "Question {n} has no answer key; its mark was given by {who}.",
        "mark_differs": "Question {n}: the saved mark differs from the answer key.",
        "awaiting": "{title} is still waiting for marking.",
        "unreleased": "{title} is not released yet, so it is not in this report.",
        "person": "a person",
        "ai": "AI",
        "nobody": "nobody yet",
    },
    "ar": {
        "no_key": "السؤال {n} بلا إجابة نموذجية؛ وضع درجته {who}.",
        "mark_differs": "السؤال {n}: الدرجة المحفوظة تخالف الإجابة النموذجية.",
        "awaiting": "اختبار «{title}» ما زال ينتظر التصحيح.",
        "unreleased": "نتيجة «{title}» لم تُعلن بعد، لذلك ليست في هذا التقرير.",
        "person": "مصحح",
        "ai": "الذكاء الاصطناعي",
        "nobody": "لم يُصحح بعد",
    },
}


# ---- loading ------------------------------------------------------------------


def _person(db: Session, access: AssessmentAccess, employee_id: UUID) -> Employee:
    company = access.admin.company_id
    employee = db.scalar(
        select(Employee).where(Employee.id == employee_id, Employee.company_id == company)
    )
    if employee is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    return employee


def _attempt_rows(db: Session, access: AssessmentAccess, employee_id: UUID) -> list[tuple]:
    """Every submitted, not reset exam attempt of the person, newest first (bounded)."""
    query = (
        assessment_results.sheet_query(access.admin.company_id)
        .where(HciAssignment.employee_id == employee_id, HciAssignment.reset_at.is_(None))
        .order_by(HciAssignment.submitted_at.desc(), HciAssignment.id)
        .limit(ATTEMPT_LIMIT)
    )
    return [tuple(row) for row in db.execute(query).all()]


def _released(attempt: HciAssignment) -> bool:
    return attempt.result_released_at is not None


def _selection(rows: list[tuple], attempt_ids: list[UUID] | None) -> list[tuple]:
    """Released attempts asked for (default: all released), newest first."""
    released = [row for row in rows if _released(row[0])]
    if not attempt_ids:
        return released
    wanted = {UUID(str(value)) for value in attempt_ids}
    return [row for row in released if row[0].id in wanted]


def _person_view(db: Session, employee: Employee) -> dict:
    company = employee.company_id
    candidate = db.scalar(
        select(AssessmentCandidate).where(
            AssessmentCandidate.company_id == company,
            AssessmentCandidate.employee_id == employee.id,
        )
    )
    is_candidate = candidate is not None or core.is_candidate(db, company, employee.id)
    if candidate is not None:
        role = candidate.position or ""
        team = (
            db.scalar(
                select(Team.name).where(
                    Team.id == candidate.applied_team_id, Team.company_id == company
                )
            )
            if candidate.applied_team_id
            else None
        )
    else:
        role = employee.job_title or ""
        team = ", ".join(name for _, name in core.active_teams(db, employee)) or None
    return {
        "id": str(employee.id),
        "name": employee.name,
        "kind": "candidate" if is_candidate else "employee",
        "role": role,
        "team": team,
    }


# ---- fingerprint and staleness ----------------------------------------------------


def _attempt_print(attempt: HciAssignment) -> dict:
    result = assessment_results.result_of(attempt) if _released(attempt) else {}
    marks = result.get("marks", {}) if isinstance(result, dict) else {}
    return {
        "id": str(attempt.id),
        "revision": attempt.revision,
        "released_at": core.iso(attempt.result_released_at),
        "score_total": str(attempt.score_total) if attempt.score_total is not None else None,
        "marks": {str(key): str(value) for key, value in sorted(marks.items())},
    }


def fingerprint(attempts: list[HciAssignment]) -> str:
    """sha256 of the saved results of ``attempts`` (order does not matter):
    ids, revisions, release times, totals and saved marks."""
    entries = sorted((_attempt_print(row) for row in attempts), key=lambda entry: entry["id"])
    text = json.dumps(entries, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def is_stale(
    summary: AssessmentReportSummary,
    attempts_by_id: dict[UUID, HciAssignment],
    selected_ids: list[UUID],
    language: str,
) -> bool:
    """The summary no longer matches: its attempts' results changed (or are gone,
    reset or unreleased), a different set of attempts is selected, or the
    report language differs."""
    stored = sorted(str(value) for value in (summary.attempt_ids or []))
    if stored != sorted(str(value) for value in selected_ids) or summary.language != language:
        return True
    current = [attempts_by_id.get(UUID(value)) for value in stored]
    if any(row is None or not _released(row) for row in current):
        return True
    return fingerprint(current) != summary.fingerprint


# ---- review notes ----------------------------------------------------------------


def _review_notes(rows: list[tuple], sheets: list[dict], language: str) -> list[dict]:
    text = _NOTES[language]
    notes = []
    for sheet in sheets:
        code = sheet["exam"]["code"]
        for item in sheet["items"]:
            if "mark_min" in item and "correct_answer" not in item:
                source = item.get("mark_source")
                who = (
                    text["ai"]
                    if source == "ai"
                    else text["person"]
                    if item.get("mark") is not None
                    else text["nobody"]
                )
                notes.append(
                    {
                        "kind": "no_key",
                        "attempt_id": sheet["attempt_id"],
                        "code": code,
                        "item_number": item["number"],
                        "text": text["no_key"].format(n=item["number"], who=who),
                    }
                )
            if item.get("mark_differs") is True:
                notes.append(
                    {
                        "kind": "mark_differs",
                        "attempt_id": sheet["attempt_id"],
                        "code": code,
                        "item_number": item["number"],
                        "text": text["mark_differs"].format(n=item["number"]),
                    }
                )
    for attempt, _, instrument, _ in rows:
        if _released(attempt):
            continue
        kinds = ["awaiting"] if attempt.result_held_at is None else []
        kinds.append("unreleased")
        for kind in kinds:
            notes.append(
                {
                    "kind": kind,
                    "attempt_id": str(attempt.id),
                    "code": instrument.code,
                    "item_number": None,
                    "text": text[kind].format(title=instrument.title),
                }
            )
    return notes


# ---- the report view ----------------------------------------------------------------


def _model() -> str:
    return (settings.openai_report_model or settings.openai_plan_model or "").strip()


def ai_configured() -> bool:
    model = _model()
    return bool(model) and assessment_openai.configured(model)


def _live_summary(db: Session, company: UUID, employee_id: UUID):
    return db.scalar(
        select(AssessmentReportSummary)
        .where(
            AssessmentReportSummary.company_id == company,
            AssessmentReportSummary.employee_id == employee_id,
            AssessmentReportSummary.superseded_at.is_(None),
        )
        .order_by(AssessmentReportSummary.generated_at.desc(), AssessmentReportSummary.id)
        .limit(1)
    )


def _summary_view(
    db: Session,
    company: UUID,
    employee_id: UUID,
    rows: list[tuple],
    selected_ids: list[UUID],
    language: str,
) -> dict | None:
    live = _live_summary(db, company, employee_id)
    if live is None:
        return None
    history = list(
        db.scalars(
            select(AssessmentReportSummary)
            .where(
                AssessmentReportSummary.company_id == company,
                AssessmentReportSummary.employee_id == employee_id,
                AssessmentReportSummary.superseded_at.is_not(None),
            )
            .order_by(AssessmentReportSummary.generated_at.desc(), AssessmentReportSummary.id)
            .limit(HISTORY_LIMIT)
        )
    )
    admin_ids = {row.generated_by_admin_user_id for row in [live, *history]} - {None}
    names = (
        dict(
            db.execute(
                select(AdminUser.id, AdminUser.name).where(
                    AdminUser.company_id == company, AdminUser.id.in_(admin_ids)
                )
            ).all()
        )
        if admin_ids
        else {}
    )
    stored = unseal(live.encrypted_result, company, live.id, SUMMARY_PURPOSE)
    text = stored.get("text", {})
    attempts_by_id = {row[0].id: row[0] for row in rows}
    return {
        "id": str(live.id),
        "language": live.language,
        "model": live.model,
        "generated_at": core.iso(live.generated_at),
        "generated_by": names.get(live.generated_by_admin_user_id, ""),
        "attempt_ids": [str(value) for value in live.attempt_ids or []],
        "stale": is_stale(live, attempts_by_id, selected_ids, language),
        "text": {
            "overview": text.get("overview", ""),
            "strengths": list(text.get("strengths", [])),
            "needs_checking": list(text.get("needs_checking", [])),
            "next_step": text.get("next_step", ""),
        },
        "history": [
            {
                "id": str(row.id),
                "generated_at": core.iso(row.generated_at),
                "generated_by": names.get(row.generated_by_admin_user_id, ""),
                "language": row.language,
            }
            for row in history
        ],
    }


def _sheets(db: Session, access: AssessmentAccess, selected: list[tuple]) -> list[dict]:
    from app.services import assessment_exam_exits

    ids = [row[0].id for row in selected]
    rows = assessment_results.item_marks(db, access.admin.company_id, ids)
    # Spec 021: the HR exits block, one query for every sheet.
    exit_rows = (
        assessment_exam_exits.exits_by_attempt(db, access.admin.company_id, ids)
        if access.is_hr
        else None
    )
    return [
        assessment_results.build_sheet(db, access, *row, marks_rows=rows, exit_rows=exit_rows)
        for row in selected
    ]


def _tile(sheet: dict) -> dict:
    return {
        "attempt_id": sheet["attempt_id"],
        "code": sheet["exam"]["code"],
        "title": sheet["exam"]["title"],
        "score_total": sheet["score_total"],
        "pass_mark": sheet["pass_mark"],
        "passed": sheet["passed"],
        "sections": [{"name": row["name"], "score": row["score"]} for row in sheet["sections"]],
    }


def _language(language: str) -> str:
    if language not in report_ai.LANGUAGES:
        raise ApiError("VALIDATION_ERROR", "Language must be en or ar.", 422)
    return language


def build_report(
    db: Session,
    access: AssessmentAccess,
    employee_id: UUID,
    attempt_ids: list[UUID] | None,
    language: str = "en",
) -> dict:
    """The report view (contract GET shape). HR only. Reads; writes nothing.

    ``attempt_ids`` picks released attempts of this person (others are
    ignored); none given means every released attempt.
    """
    access.require_hr()
    language = _language(language)
    company = access.admin.company_id
    employee = _person(db, access, employee_id)
    rows = _attempt_rows(db, access, employee.id)
    selected = _selection(rows, attempt_ids)
    selected_ids = [row[0].id for row in selected]
    sheets = _sheets(db, access, selected)
    return {
        "person": _person_view(db, employee),
        "language": language,
        "attempts": [
            {
                "attempt_id": str(attempt.id),
                "instrument_code": instrument.code,
                "title": instrument.title,
                "level": instrument.level,
                "submitted_at": core.iso(attempt.submitted_at),
                "state": assessment_results._state(attempt),
                "released": _released(attempt),
                "selected": attempt.id in selected_ids,
            }
            for attempt, _, instrument, _ in rows
        ],
        "tiles": [_tile(sheet) for sheet in sheets],
        "review_notes": _review_notes(rows, sheets, language),
        "sheets": sheets,
        "summary": _summary_view(db, company, employee.id, rows, selected_ids, language),
        "ai": {"configured": ai_configured()},
        "footer": dict(FOOTER[language]),
    }


def report_view(
    db: Session,
    access: AssessmentAccess,
    employee_id: UUID,
    attempt_ids: list[UUID] | None,
    language: str = "en",
) -> dict:
    """``build_report`` for the GET route, audited once (the view carries keys)."""
    view = build_report(db, access, employee_id, attempt_ids, language)
    record_audit_log(
        db,
        access.admin,
        "assessment_report_viewed",
        "employee",
        entity_id=employee_id,
        details={
            "attempt_ids": [row["attempt_id"] for row in view["attempts"] if row["selected"]],
            "language": view["language"],
        },
    )
    commit(db)
    return view


# ---- the AI summary --------------------------------------------------------------


def _ask(payload: dict, language: str, model: str) -> dict:
    """One validated reply, trying twice. Raises ApiError (503 / 502).

    A refused reply is retried with the reason (a fixed sentence, never the
    reply or the person's data). Each failure is logged by reason only.
    """
    system = report_ai.system_prompt(language)
    data = json.dumps(payload, ensure_ascii=False, sort_keys=True)
    user = data
    for attempt in (1, 2):
        try:
            reply = assessment_openai.complete_json(
                system,
                user,
                schema=report_ai.REPLY_SCHEMA,
                model=model,
                schema_name="assessment_report",
                timeout_seconds=settings.openai_report_timeout_seconds,
            )
        except assessment_openai.OpenAIUnavailable as error:
            if error.code == "not_configured":
                raise _not_configured() from None
            logger.warning(
                "report summary attempt %s failed: openai %s (model %s)", attempt, error.code, model
            )
            continue
        try:
            return report_ai.validate_reply(reply, payload)
        except ValueError as refused:
            logger.warning("report summary attempt %s refused: %s", attempt, refused)
            user = (
                f"{data}\n\nYour previous reply was refused: {refused}. "
                "Write it again following every rule; use no digits at all."
            )
            continue
    raise ApiError(
        "REPORT_AI_FAILED",
        "The AI summary could not be written. The previous summary is unchanged.",
        502,
    )


def _not_configured() -> ApiError:
    return ApiError("REPORT_AI_NOT_CONFIGURED", "The AI summary is not set up.", 503)


def generate_summary(
    db: Session,
    access: AssessmentAccess,
    employee_id: UUID,
    attempt_ids: list[UUID] | None,
    language: str = "en",
) -> dict:
    """Write a new AI summary for the selected released attempts and return the view.

    409 REPORT_NOTHING_RELEASED without a released attempt, 503
    REPORT_AI_NOT_CONFIGURED without a model or key, 502 REPORT_AI_FAILED
    after two invalid or failed replies (the live summary is untouched).
    """
    access.require_hr()
    language = _language(language)
    company = access.admin.company_id
    employee = _person(db, access, employee_id)
    rows = _attempt_rows(db, access, employee.id)
    selected = _selection(rows, attempt_ids)
    if not selected:
        raise ApiError("REPORT_NOTHING_RELEASED", "Choose at least one released test result.", 409)
    model = _model()
    if not ai_configured():
        raise _not_configured()
    selected_ids = [row[0].id for row in selected]
    current = fingerprint([row[0] for row in selected])
    sheets = _sheets(db, access, selected)
    payload = report_ai.build_payload(sheets, language)
    figures = [_tile(sheet) for sheet in sheets]
    db.commit()  # never hold a transaction while the model answers
    try:
        text = _ask(payload, language, model)
    except ApiError as failure:
        # Spec 021: the failure (code only) on Assessments > Logs.
        db.rollback()
        assessment_log.error(
            db,
            "ai_summary_failed",
            company_id=company,
            summary=f"AI summary failed ({failure.code})",
            employee_id=employee.id,
            admin_user_id=access.admin.id,
            details={
                "error_code": failure.code,
                "status": failure.status_code,
                "language": language,
                "attempts": len(selected_ids),
            },
            group_key=f"ai_summary_failed:{failure.code}:report",
        )
        db.commit()
        raise

    now = core.now()
    db.execute(
        update(AssessmentReportSummary)
        .where(
            AssessmentReportSummary.company_id == company,
            AssessmentReportSummary.employee_id == employee.id,
            AssessmentReportSummary.superseded_at.is_(None),
        )
        .values(superseded_at=now)
    )
    row_id = uuid4()
    db.add(
        AssessmentReportSummary(
            id=row_id,
            company_id=company,
            employee_id=employee.id,
            language=language,
            attempt_ids=[str(value) for value in selected_ids],
            fingerprint=current,
            model=model[:80],
            encrypted_result=seal(
                {"text": text, "tiles": figures}, company, row_id, SUMMARY_PURPOSE
            ),
            generated_at=now,
            generated_by_admin_user_id=access.admin.id,
        )
    )
    record_audit_log(
        db,
        access.admin,
        "assessment_report_summary_generated",
        "employee",
        entity_id=employee.id,
        details={
            "attempt_ids": [str(value) for value in selected_ids],
            "language": language,
            "model": model[:80],
        },
    )
    commit(db)
    return build_report(db, access, employee.id, selected_ids, language)


# ---- the stored summary alone (spec 019 Results side panel) -----------------------


def stored_summary(db: Session, access: AssessmentAccess, employee_id: UUID) -> dict | None:
    """The person's live stored summary, or None. Never generates.

    Same access as the report (HR only). Cheaper than ``build_report``: no
    answer sheets, three bounded queries after the person check. ``stale`` is
    judged against every released attempt (the report's default selection)
    in the summary's own language, as the export does. A candidate past
    retention is not found. Audited like the report view.
    """
    access.require_hr()
    company = access.admin.company_id
    employee = _person(db, access, employee_id)
    retired = db.scalar(
        select(AssessmentCandidate.id).where(
            AssessmentCandidate.company_id == company,
            AssessmentCandidate.employee_id == employee.id,
            AssessmentCandidate.delete_after.is_not(None),
            AssessmentCandidate.delete_after <= core.now(),
        )
    )
    if retired is not None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    live = _live_summary(db, company, employee.id)
    view = None
    if live is not None:
        rows = _attempt_rows(db, access, employee.id)
        selected_ids = [row[0].id for row in _selection(rows, None)]
        name = (
            db.scalar(
                select(AdminUser.name).where(
                    AdminUser.company_id == company,
                    AdminUser.id == live.generated_by_admin_user_id,
                )
            )
            if live.generated_by_admin_user_id
            else None
        )
        stored = unseal(live.encrypted_result, company, live.id, SUMMARY_PURPOSE)
        text = stored.get("text", {}) if isinstance(stored, dict) else {}
        view = {
            "id": str(live.id),
            "language": live.language,
            "generated_at": core.iso(live.generated_at),
            "generated_by": name or "",
            "attempt_ids": [str(value) for value in live.attempt_ids or []],
            "stale": is_stale(
                live, {row[0].id: row[0] for row in rows}, selected_ids, live.language
            ),
            "text": {
                "overview": text.get("overview", ""),
                "strengths": list(text.get("strengths", [])),
                "needs_checking": list(text.get("needs_checking", [])),
                "next_step": text.get("next_step", ""),
            },
        }
    record_audit_log(
        db,
        access.admin,
        "assessment_report_summary_viewed",
        "employee",
        entity_id=employee.id,
        details={"summary_id": view["id"] if view else None},
    )
    commit(db)
    return view


__all__ = [
    "FOOTER",
    "ai_configured",
    "build_report",
    "fingerprint",
    "generate_summary",
    "is_stale",
    "report_view",
    "stored_summary",
]
