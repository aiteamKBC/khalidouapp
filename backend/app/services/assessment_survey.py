"""Spec 013 — staff survey windows, responses, participation, insights, actions, capture pause.

Owner: agent B (spec 013); live results and close-now: agent A (owner request
of 13 Dec 2026, specs/014-candidate-assessments/assignments-contract.md part A).

Storage (spec 013 section 1, owner decision of 13 Dec 2026):
- ``assessment_survey_responses`` holds window, optional respondent-chosen team
  and sealed answers keyed by the response's random id. No employee, device,
  IP, session or timestamp. The response id never leaves this module.
- ``assessment_survey_participation`` is the yes/no flag (no response id, no
  timestamp). ``submit`` writes the flag and the response in two separate
  transactions, flag first; if the response cannot be saved the flag is
  removed again, so there is never a flag without an answer or an answer
  without a flag.
- Results are live: HR sees insights for an open window as answers arrive.
  The holding table and the shuffle at closing are gone, so the guarantee
  that a response could not be paired with a flag by transaction order no
  longer holds; the notice says that with few answers a response may be
  recognisable.
- Nothing here logs answers, writes audit rows for a submission, or returns
  who has or has not answered. HR sees counts only.
- No minimum group size for this survey (owner decision).
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, undefer

from app.domain.assessments import arabic as arabic_texts
from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.assessments import open_schedule, survey_anonymity
from app.domain.hci.projection import HIDDEN_SECTION
from app.domain.hci import scale_points
from app.domain.hci.scoring import score_dimensions, validate_answers
from app.core.config import settings
from app.models import AdminUser, Device, Employee, Team, TeamMember
from app.models.assessments import (
    AssessmentCapturePause,
    AssessmentCapturePauseUsage,
    AssessmentSurveyAction,
    AssessmentSurveyParticipation,
    AssessmentSurveyResponse,
    AssessmentSurveyWindow,
)
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.schemas.assessments import (
    SurveyActionInput,
    SurveyActionUpdate,
    SurveyCloseNow,
    SurveySettings,
    SurveySubmit,
)
from app.services.assessment_access import AssessmentAccess
from app.services.assessment_notifications import notify_many
from app.services.hci_delivery import utc
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, revision_matches

KIND = "staff_survey"
OFF = "off"  # a disabled upcoming window that only carries the saved settings
SEALED_PURPOSE = "survey"
MAX_RESPONSES = 5000
MAX_EMPLOYEES = 5000
SURVEY_LINK = "/employee?tab=assessments"
ITEM_KEYS = {
    "original_id",
    "prompt",
    "kind",
    "numeric_format",
    "scale_min",
    "scale_max",
    "stimulus_text",
    "passage_id",
    "table",
    "allow_na",
    "section",
}
# A desktop seen this recently may be capturing: wait for it to confirm a pause.
CAPTURE_DEVICE_RECENT_SECONDS = 300
# Usage rows outlive their window a little, for HR's paused-minutes count.
PAUSE_USAGE_KEEP_DAYS = 90
ALREADY_ANSWERED = ("SURVEY_ALREADY_ANSWERED", "You have already answered this month's survey.")
NOT_SAVED = (
    "SURVEY_NOT_SAVED",
    "Your answers could not be saved. Nothing was recorded; please try again.",
)
# Open and reminder notifications say what the notice says (results are live).
NOTIFICATION_PRIVACY = (
    "No name or employee ID is stored with your answers. HR can see the results as soon "
    "as you submit; in a small team, or while few people have answered, answers may be "
    "recognisable."
)


def now() -> datetime:
    return datetime.now(UTC)


def _iso(value: datetime | None) -> str | None:
    return utc(value).isoformat() if value else None


def _timezone(db: Session, company_id: UUID) -> str:
    from app.services.hci_governance import active_catalog

    return active_catalog(db, company_id)["configuration"]["scheduling"]["timezone"]


def _window_times(timezone: str, period: date) -> tuple[datetime, datetime]:
    return open_schedule.month_window(
        period, survey_anonymity.SURVEY_OPEN_DAY, survey_anonymity.SURVEY_OPEN_DAYS, timezone
    )


def _current_period(timezone: str, current: datetime) -> date:
    period, _opens, _closes = open_schedule.current_or_next_window(
        current, survey_anonymity.SURVEY_OPEN_DAY, survey_anonymity.SURVEY_OPEN_DAYS, timezone
    )
    return period


# ---- windows ---------------------------------------------------------------


def _windows(company_id: UUID):
    return select(AssessmentSurveyWindow).where(
        AssessmentSurveyWindow.company_id == company_id, AssessmentSurveyWindow.kind == KIND
    )


def window_or_404(db: Session, company_id: UUID, window_id: UUID, *, lock=False):
    query = _windows(company_id).where(
        AssessmentSurveyWindow.id == window_id, AssessmentSurveyWindow.status != OFF
    )
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise ApiError("SURVEY_NOT_FOUND", "Survey window was not found.", 404)
    return row


def open_window(db: Session, company_id: UUID, current: datetime | None = None):
    current = current or now()
    return db.scalar(
        _windows(company_id)
        .where(
            AssessmentSurveyWindow.status == "open",
            AssessmentSurveyWindow.opens_at <= current,
            AssessmentSurveyWindow.closes_at > current,
        )
        .order_by(AssessmentSurveyWindow.period.desc())
        .limit(1)
    )


def _latest(db: Session, company_id: UUID):
    return db.scalar(_windows(company_id).order_by(AssessmentSurveyWindow.period.desc()).limit(1))


def eligible_count(db: Session, company_id: UUID) -> int:
    return db.scalar(
        select(func.count())
        .select_from(Employee)
        .where(Employee.company_id == company_id, Employee.status == "active")
    )


def _counts(db: Session, company_id: UUID, window_ids: list[UUID]) -> dict:
    if not window_ids:
        return {}
    responses = dict(
        db.execute(
            select(AssessmentSurveyResponse.window_id, func.count())
            .where(
                AssessmentSurveyResponse.company_id == company_id,
                AssessmentSurveyResponse.window_id.in_(window_ids),
            )
            .group_by(AssessmentSurveyResponse.window_id)
        ).all()
    )
    flags = dict(
        db.execute(
            select(AssessmentSurveyParticipation.window_id, func.count())
            .where(
                AssessmentSurveyParticipation.company_id == company_id,
                AssessmentSurveyParticipation.window_id.in_(window_ids),
            )
            .group_by(AssessmentSurveyParticipation.window_id)
        ).all()
    )
    return {wid: (responses.get(wid, 0), flags.get(wid, 0)) for wid in window_ids}


def window_summary(row: AssessmentSurveyWindow, counts: tuple[int, int], eligible: int) -> dict:
    return {
        "id": str(row.id),
        "period": row.period.strftime("%Y-%m"),
        "opens_at": _iso(row.opens_at),
        "closes_at": _iso(row.closes_at),
        "status": row.status,
        "response_count": counts[0],
        "participation_count": counts[1],
        "eligible_count": eligible,
    }


def summaries(db: Session, company_id: UUID, rows: list) -> list[dict]:
    counts = _counts(db, company_id, [row.id for row in rows])
    eligible = eligible_count(db, company_id) if rows else 0
    paused = (
        dict(
            db.execute(
                select(
                    AssessmentCapturePauseUsage.scope_id,
                    func.sum(AssessmentCapturePauseUsage.granted_seconds),
                )
                .where(
                    AssessmentCapturePauseUsage.company_id == company_id,
                    AssessmentCapturePauseUsage.reason == "survey",
                    AssessmentCapturePauseUsage.scope_id.in_([row.id for row in rows]),
                )
                .group_by(AssessmentCapturePauseUsage.scope_id)
            ).all()
        )
        if rows
        else {}
    )
    return [
        {
            **window_summary(row, counts[row.id], eligible),
            # A total for the window, never per employee.
            "paused_minutes": int(paused.get(row.id) or 0) // 60,
        }
        for row in rows
    ]


def recent_windows(db: Session, company_id: UUID, limit: int = 24) -> list[dict]:
    rows = list(
        db.scalars(
            _windows(company_id)
            .where(AssessmentSurveyWindow.status != OFF)
            .order_by(AssessmentSurveyWindow.period.desc())
            .limit(limit)
        )
    )
    return summaries(db, company_id, rows)


def list_windows(db: Session, access: AssessmentAccess) -> list[dict]:
    access.require("assessments.survey.insights")
    return recent_windows(db, access.admin.company_id)


def _published_snapshot(db: Session, company_id: UUID, instrument_ids: list[UUID]) -> list[dict]:
    """Latest published, scorable version of each instrument, in the given order."""
    from app.services.hci_configuration import source_rules

    instruments = {
        row.id: row
        for row in db.scalars(
            select(HciInstrument).where(
                HciInstrument.company_id == company_id,
                HciInstrument.id.in_(instrument_ids),
                HciInstrument.is_active.is_(True),
            )
        )
    }
    snapshot = []
    for instrument_id in instrument_ids:
        instrument = instruments.get(instrument_id)
        if instrument is None:
            continue
        version = db.scalar(
            select(HciContentVersion)
            .options(undefer(HciContentVersion.items))
            .where(
                HciContentVersion.company_id == company_id,
                HciContentVersion.instrument_id == instrument.id,
                HciContentVersion.status == "published",
            )
            .order_by(HciContentVersion.sequence.desc())
            .limit(1)
        )
        if version is None:
            continue
        try:
            source_rules(db, company_id, version.id, version)
        except ApiError:
            continue
        snapshot.append(
            {
                "instrument_id": str(instrument.id),
                "instrument_code": instrument.code,
                "title": instrument.title,
                "version_id": str(version.id),
            }
        )
    return snapshot


def _survey_order(rows: list[HciInstrument]) -> list[HciInstrument]:
    preferred = {code: index for index, code in enumerate(survey_anonymity.STAFF_SURVEY_CODES)}
    return sorted(rows, key=lambda row: (preferred.get(row.code, 99), row.code))


def settings_view(db: Session, access: AssessmentAccess) -> dict:
    access.require("assessments.schedule.manage")
    company_id = access.admin.company_id
    latest = _latest(db, company_id)
    current = open_window(db, company_id)
    upcoming = db.scalar(
        _windows(company_id)
        .where(AssessmentSurveyWindow.status == "scheduled")
        .order_by(AssessmentSurveyWindow.period)
        .limit(1)
    )
    shown = summaries(db, company_id, [row for row in (current, upcoming) if row is not None])
    by_id = {item["id"]: item for item in shown}
    return {
        "enabled": latest is not None and latest.status != OFF,
        "notice_text": latest.notice_text if latest else "",
        "effective_notice": (latest.notice_text if latest else "")
        or survey_anonymity.SURVEY_NOTICE_DEFAULT,
        "default_notice": survey_anonymity.SURVEY_NOTICE_DEFAULT,
        "instruments": list(latest.version_snapshot or []) if latest else [],
        "current_window": by_id.get(str(current.id)) if current else None,
        "next_window": by_id.get(str(upcoming.id)) if upcoming else None,
    }


def save_settings(db: Session, access: AssessmentAccess, payload: SurveySettings) -> dict:
    """Save notice, instruments and on/off on the next survey window that has not opened.

    A window that is already open keeps running; the change applies from the
    next one.
    """
    access.require("assessments.schedule.manage")
    company_id = access.admin.company_id
    notice = payload.notice_text.strip()
    if notice == survey_anonymity.SURVEY_NOTICE_DEFAULT:
        notice = ""
    problems = survey_anonymity.notice_problems(notice) if notice else []
    if problems:
        raise ApiError("SURVEY_NOTICE_INVALID", " ".join(problems), 422, {"problems": problems})
    instrument_ids = list(dict.fromkeys(payload.instrument_ids))
    rows = list(
        db.scalars(
            select(HciInstrument).where(
                HciInstrument.company_id == company_id, HciInstrument.id.in_(instrument_ids)
            )
        )
    )
    if len(rows) != len(instrument_ids) or any(
        row.assessment_kind != KIND and row.code not in survey_anonymity.STAFF_SURVEY_CODES
        for row in rows
    ):
        raise ApiError(
            "SURVEY_INSTRUMENT_INVALID", "Choose staff-survey instruments of this company.", 422
        )
    snapshot = _published_snapshot(db, company_id, [row.id for row in _survey_order(rows)])
    if payload.enabled and len(snapshot) != len(rows):
        raise ApiError(
            "SURVEY_INSTRUMENT_NOT_READY",
            "Every survey instrument needs a published version with reviewed scoring.",
            409,
        )
    timezone = _timezone(db, company_id)
    period = _current_period(timezone, now())
    row = db.scalar(
        _windows(company_id).where(AssessmentSurveyWindow.period == period).with_for_update()
    )
    if row is not None and row.status in {"open", "closed"}:
        period = open_schedule.add_months(period, 1)
        row = db.scalar(
            _windows(company_id).where(AssessmentSurveyWindow.period == period).with_for_update()
        )
    if row is None:
        opens, closes = _window_times(timezone, period)
        row = AssessmentSurveyWindow(
            company_id=company_id,
            kind=KIND,
            period=period,
            opens_at=opens,
            closes_at=closes,
            created_by_admin_user_id=access.admin.id,
        )
        db.add(row)
    row.version_snapshot = snapshot
    row.notice_text = notice
    row.status = "scheduled" if payload.enabled else OFF
    commit(db)
    return settings_view(db, access)


def _active_employee_ids(db: Session, company_id: UUID) -> list[UUID]:
    return list(
        db.scalars(
            select(Employee.id)
            .where(Employee.company_id == company_id, Employee.status == "active")
            .order_by(Employee.id)
            .limit(MAX_EMPLOYEES)
        )
    )


def _closing_text(row: AssessmentSurveyWindow) -> str:
    return utc(row.closes_at).strftime("%d %b %Y")


def tick(db: Session, company_id: UUID, current: datetime | None = None) -> dict:
    """Job step: close, open and create monthly windows. Flushes; the caller commits."""
    current = current or now()
    result = {"opened": 0, "closed": 0, "created": 0, "notified": 0, "attention": 0}
    closing = list(
        db.scalars(
            _windows(company_id)
            .where(
                AssessmentSurveyWindow.status.in_(["open", "scheduled"]),
                AssessmentSurveyWindow.closes_at <= current,
            )
            .order_by(AssessmentSurveyWindow.period)
            .limit(24)
            .with_for_update(skip_locked=True)
        )
    )
    for row in closing:
        was_open = row.status == "open"
        row.status = "closed"
        result["closed"] += 1
        if was_open:
            # One AI reading of the final figures (made later by the worker).
            _queue_reading(db, row, "close", current)
    due = list(
        db.scalars(
            _windows(company_id)
            .where(
                AssessmentSurveyWindow.status == "scheduled",
                AssessmentSurveyWindow.opens_at <= current,
                AssessmentSurveyWindow.closes_at > current,
            )
            .order_by(AssessmentSurveyWindow.period)
            .limit(2)
            .with_for_update(skip_locked=True)
        )
    )
    for row in due:
        ids = [UUID(entry["instrument_id"]) for entry in row.version_snapshot or []]
        snapshot = _published_snapshot(db, company_id, ids) if ids else []
        if not snapshot:
            result["attention"] += 1
            continue
        # Frozen at opening: every response in this window uses these versions.
        row.version_snapshot = snapshot
        row.status = "open"
        result["opened"] += 1
        result["notified"] += notify_many(
            db,
            company_id=company_id,
            kind="survey_open",
            title="The monthly staff survey is open",
            body=(
                f"The monthly staff survey is open until {_closing_text(row)}. "
                + NOTIFICATION_PRIVACY
            ),
            employee_ids=_active_employee_ids(db, company_id),
            dedupe_scope=f"survey:{row.id}:open",
            link=SURVEY_LINK,
        )
    db.flush()
    latest = _latest(db, company_id)
    if latest is not None and latest.status in {"open", "closed"}:
        timezone = _timezone(db, company_id)
        period = max(open_schedule.add_months(latest.period, 1), _current_period(timezone, current))
        opens, closes = _window_times(timezone, period)
        try:
            with db.begin_nested():
                db.add(
                    AssessmentSurveyWindow(
                        company_id=company_id,
                        kind=KIND,
                        period=period,
                        opens_at=opens,
                        closes_at=closes,
                        version_snapshot=list(latest.version_snapshot or []),
                        notice_text=latest.notice_text,
                        status="scheduled",
                    )
                )
                db.flush()
            result["created"] += 1
        except IntegrityError:
            pass  # a concurrent run created it
    return result


# ---- employee: form and response -----------------------------------


def employee_teams(db: Session, employee: Employee) -> list[tuple[UUID, str]]:
    return [
        (identity, name)
        for identity, name in db.execute(
            select(Team.id, Team.name)
            .join(TeamMember, TeamMember.team_id == Team.id)
            .where(
                TeamMember.employee_id == employee.id,
                TeamMember.status == "active",
                Team.company_id == employee.company_id,
                Team.status == "active",
            )
            .order_by(Team.name, Team.id)
            .limit(50)
        ).all()
    ]


def _answered(db: Session, window_id: UUID, employee: Employee) -> bool:
    return (
        db.scalar(
            select(AssessmentSurveyParticipation.id).where(
                AssessmentSurveyParticipation.company_id == employee.company_id,
                AssessmentSurveyParticipation.window_id == window_id,
                AssessmentSurveyParticipation.employee_id == employee.id,
            )
        )
        is not None
    )


def employee_state(db: Session, employee: Employee) -> dict | None:
    row = open_window(db, employee.company_id)
    if row is None:
        return None
    return {
        "window_id": str(row.id),
        "kind": KIND,
        "opens_at": _iso(row.opens_at),
        "closes_at": _iso(row.closes_at),
        "answered": _answered(db, row.id, employee),
    }


def _unanswered_window(db: Session, employee: Employee) -> AssessmentSurveyWindow:
    row = open_window(db, employee.company_id)
    if row is None:
        raise ApiError("SURVEY_CLOSED", "The staff survey is not open.", 404)
    if _answered(db, row.id, employee):
        raise ApiError(*ALREADY_ANSWERED, 409)
    return row


def _versions(db: Session, row: AssessmentSurveyWindow) -> list[tuple[dict, HciContentVersion]]:
    ids = [UUID(entry["version_id"]) for entry in row.version_snapshot or []]
    versions = {
        version.id: version
        for version in db.scalars(
            select(HciContentVersion)
            .options(undefer(HciContentVersion.items))
            .where(HciContentVersion.company_id == row.company_id, HciContentVersion.id.in_(ids))
        )
    }
    return [
        (entry, versions[UUID(entry["version_id"])])
        for entry in row.version_snapshot or []
        if UUID(entry["version_id"]) in versions
    ]


def _shown_sections(db: Session, company_id: UUID, versions: list) -> set[UUID]:
    """Spec 020: instruments among these versions that show section names."""
    ids = {version.instrument_id for version in versions}
    if not ids:
        return set()
    return set(
        db.scalars(
            select(HciInstrument.id).where(
                HciInstrument.company_id == company_id,
                HciInstrument.id.in_(ids),
                HciInstrument.show_sections.is_(True),
            )
        )
    )


def _public_item(item: dict, language: str, show_sections: bool = True) -> dict:
    """Employee projection: never keys, rationale or assessor material."""
    public = {key: value for key, value in item.items() if key in ITEM_KEYS}
    arabic = language == "ar"
    if arabic and item.get("prompt_ar"):
        public["prompt"] = item["prompt_ar"]
    if arabic and item.get("section_ar"):
        public["section"] = item["section_ar"]
    if arabic and item.get("table_ar"):
        public["table"] = item["table_ar"]
    labels = item.get("scale_labels")
    if isinstance(labels, dict):
        public["scale_labels"] = {
            "min": (labels.get("min_ar") if arabic else None) or labels.get("min", ""),
            "max": (labels.get("max_ar") if arabic else None) or labels.get("max", ""),
        }
        points = scale_points.shown_points(labels, arabic)
        if points is not None:
            public["scale_labels"]["points"] = points
    public["choices"] = [
        {
            "id": choice["id"],
            "text": (choice.get("text_ar") if arabic else None) or choice.get("text", ""),
        }
        for choice in item.get("choices", [])
    ]
    if not show_sections:
        # The person sees "Question N"; results still group by the real sections.
        public.update(HIDDEN_SECTION)
    return public


def survey_form(db: Session, employee: Employee, language: str = "en") -> dict:
    row = _unanswered_window(db, employee)
    teams = employee_teams(db, employee)
    versions = _versions(db, row)
    shown = _shown_sections(db, row.company_id, [version for _entry, version in versions])
    return {
        "window_id": str(row.id),
        "closes_at": _iso(row.closes_at),
        "notice": row.notice_text or survey_anonymity.SURVEY_NOTICE_DEFAULT,
        # Arabic only for the default notice; HR's own text has no translation.
        "notice_ar": arabic_texts.arabic_for(
            row.notice_text or survey_anonymity.SURVEY_NOTICE_DEFAULT
        ),
        "teams": [{"id": str(identity), "name": name} for identity, name in teams],
        "sections": [
            {
                "instrument_code": entry["instrument_code"],
                "title": entry.get("title", entry["instrument_code"]),
                "title_ar": (version.source_metadata or {}).get("title_ar", ""),
                "items": [
                    _public_item(item, language, version.instrument_id in shown)
                    for item in version.items
                ],
            }
            for entry, version in versions
        ],
    }


def _lock_open_window(db: Session, employee: Employee, window_id: UUID) -> None:
    """Hold the window FOR SHARE until this transaction commits.

    Closing (the job or HR's "Close survey now") takes FOR UPDATE, so it waits
    for an answer being written and an answer never lands after the close.
    """
    locked = db.scalar(
        select(AssessmentSurveyWindow)
        .where(
            AssessmentSurveyWindow.id == window_id,
            AssessmentSurveyWindow.company_id == employee.company_id,
        )
        .with_for_update(read=True)
    )
    if locked is None or locked.status != "open" or utc(locked.closes_at) <= now():
        raise ApiError("SURVEY_CLOSED", "The staff survey is not open.", 404)


def _remove_flag(db: Session, employee: Employee, window_id: UUID) -> None:
    """Third transaction: the answer was not saved, so the flag goes too."""
    db.execute(
        delete(AssessmentSurveyParticipation).where(
            AssessmentSurveyParticipation.company_id == employee.company_id,
            AssessmentSurveyParticipation.window_id == window_id,
            AssessmentSurveyParticipation.employee_id == employee.id,
        )
    )
    db.commit()


def submit(db: Session, employee: Employee, payload: SurveySubmit) -> dict:
    """Save one answer: the participation flag, then the response, in two transactions.

    1. The flag (who answered) is written and committed on its own. A second
       answer from the same person fails here with 409.
    2. The response (window, optional team, sealed answers) is written in a
       separate transaction. The two rows share no id and no timestamp.
    3. If the response cannot be committed, the flag is deleted again in a
       third transaction and the employee gets an error and can retry.

    Never returns an id. Nothing is logged or audited.
    """
    from app.services.hci_configuration import source_rules

    survey_anonymity.assert_anonymous_payload(payload.model_dump())
    row = _unanswered_window(db, employee)
    window_id = row.id
    team_id = payload.team_id
    if team_id is not None and team_id not in {i for i, _ in employee_teams(db, employee)}:
        raise ApiError("SURVEY_TEAM_INVALID", "Choose one of your own teams, or none.", 422)
    sections = {entry["instrument_code"]: version for entry, version in _versions(db, row)}
    if not set(payload.answers) <= set(sections):
        raise ApiError("SURVEY_INVALID_ANSWER", "An answer refers to another survey.", 422)
    answers, scores = {}, {}
    for code, values in payload.answers.items():
        version = sections[code]
        try:
            validate_answers(version.items, values)
            rules = source_rules(db, employee.company_id, version.id, version)
            scored = score_dimensions(version.items, values, rules)
        except ValueError as error:
            raise ApiError("SURVEY_INVALID_ANSWER", str(error), 422) from None
        answers[code] = values
        for name, entry in scored["dimensions"].items():
            scores[survey_anonymity.dimension_key(code, name)] = entry["score"]
    if not any(value is not None for values in answers.values() for value in values.values()):
        raise ApiError("SURVEY_EMPTY", "Answer at least one question.", 422)
    # Sealed before anything is written, so step 2 has as little as possible left to fail.
    response_id = uuid4()
    sealed = seal(
        {"answers": answers, "scores": scores}, employee.company_id, response_id, SEALED_PURPOSE
    )
    db.rollback()  # end the read transaction; the writes below each get their own

    # 1. Participation flag, committed on its own.
    try:
        _lock_open_window(db, employee, window_id)
        db.add(
            AssessmentSurveyParticipation(
                company_id=employee.company_id, window_id=window_id, employee_id=employee.id
            )
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ApiError(*ALREADY_ANSWERED, 409) from None
    except ApiError:
        db.rollback()
        raise

    # 2. The response, in a separate transaction.
    try:
        _lock_open_window(db, employee, window_id)
        db.add(
            AssessmentSurveyResponse(
                id=response_id,
                company_id=employee.company_id,
                window_id=window_id,
                team_id=team_id,
                encrypted_answers=sealed,
            )
        )
        db.commit()
    except Exception as error:
        db.rollback()
        # 3. Never leave a flag with no answer.
        _remove_flag(db, employee, window_id)
        if isinstance(error, ApiError):
            raise  # closed meanwhile: SURVEY_CLOSED
        raise ApiError(*NOT_SAVED, 503) from None
    return {"answered": True}


# ---- HR: participation counts, reminders, insights, actions ------------------


def participation(db: Session, access: AssessmentAccess, window_id: UUID) -> dict:
    access.require("assessments.survey.insights")
    company_id = access.admin.company_id
    row = window_or_404(db, company_id, window_id)
    responses, flags = _counts(db, company_id, [row.id])[row.id]
    eligible = eligible_count(db, company_id)
    return {
        "window_id": str(row.id),
        "status": row.status,
        "eligible_count": eligible,
        "participation_count": flags,
        "response_count": responses,
        "remaining_count": max(0, eligible - flags),
        "can_remind": row.status == "open" and utc(row.closes_at) > now(),
        "paused_minutes": paused_minutes(db, company_id, row.id),
    }


def remind(db: Session, access: AssessmentAccess, window_id: UUID) -> dict:
    """Remind everyone without a participation flag. HR gets a count, never a list."""
    access.require("assessments.survey.insights")
    company_id = access.admin.company_id
    row = window_or_404(db, company_id, window_id, lock=True)
    current = now()
    if row.status != "open" or utc(row.closes_at) <= current:
        raise ApiError("SURVEY_CLOSED", "Reminders are sent only while the survey is open.", 409)
    answered = select(AssessmentSurveyParticipation.employee_id).where(
        AssessmentSurveyParticipation.company_id == company_id,
        AssessmentSurveyParticipation.window_id == row.id,
    )
    pending = list(
        db.scalars(
            select(Employee.id)
            .where(
                Employee.company_id == company_id,
                Employee.status == "active",
                Employee.id.not_in(answered),
            )
            .order_by(Employee.id)
            .limit(MAX_EMPLOYEES)
        )
    )
    sent = notify_many(
        db,
        company_id=company_id,
        kind="survey_reminder",
        title="Reminder: the monthly staff survey is open",
        body=f"The monthly staff survey closes on {_closing_text(row)}. " + NOTIFICATION_PRIVACY,
        employee_ids=pending,
        # At most one reminder per person per window per day.
        dedupe_scope=f"survey:{row.id}:reminder:{current.date().isoformat()}",
        link=SURVEY_LINK,
    )
    commit(db)
    return {"window_id": str(row.id), "reminders_sent": sent}


def effective_status(row: AssessmentSurveyWindow, current: datetime | None = None) -> str:
    """``open`` while answers are accepted, else the stored status.

    A window past its closing time counts as closed even before the job marks it.
    """
    current = current or now()
    if row.status == "open" and utc(row.closes_at) <= current:
        return "closed"
    return row.status


def insight_window(db: Session, company_id: UUID, window_id: UUID | None):
    """The chosen window, or by default the open one, else the latest closed one."""
    if window_id is not None:
        row = window_or_404(db, company_id, window_id)
    else:
        row = db.scalar(
            _windows(company_id)
            .where(AssessmentSurveyWindow.status.in_(["open", "closed"]))
            .order_by(AssessmentSurveyWindow.period.desc())
            .limit(1)
        )
        if row is None:
            raise ApiError("SURVEY_NOT_FOUND", "No survey window has opened yet.", 404)
    if row.status not in {"open", "closed"}:
        raise ApiError("SURVEY_NOT_STARTED", "This survey window has not opened yet.", 409)
    return row


def scored_responses(
    db: Session, company_id: UUID, window_id: UUID
) -> list[tuple[UUID | None, dict]]:
    """``(team_id, scores)`` of every response of a window. Bounded; never answers."""
    rows = list(
        db.scalars(
            select(AssessmentSurveyResponse)
            .options(undefer(AssessmentSurveyResponse.encrypted_answers))
            .where(
                AssessmentSurveyResponse.company_id == company_id,
                AssessmentSurveyResponse.window_id == window_id,
            )
            .limit(MAX_RESPONSES + 1)
        )
    )
    if len(rows) > MAX_RESPONSES:
        raise ApiError("SURVEY_TOO_LARGE", "This window has too many responses to summarise.", 409)
    return [
        (row.team_id, unseal(row.encrypted_answers, company_id, row.id, SEALED_PURPOSE)["scores"])
        for row in rows
    ]


def insights(
    db: Session, access: AssessmentAccess, window_id: UUID | None, team_id: UUID | None
) -> dict:
    """Live dimension means by company and by stated team. No minimum group size.

    Works for open and closed windows (owner decision, 13 Dec 2026): figures
    change as answers arrive. ``as_of`` is when these figures were computed.
    """
    access.require("assessments.survey.insights")
    company_id = access.admin.company_id
    current = now()
    row = insight_window(db, company_id, window_id)
    company_scores, team_scores = [], {}
    for response_team, scores in scored_responses(db, company_id, row.id):
        company_scores.append(scores)
        if response_team is not None:
            team_scores.setdefault(response_team, []).append(scores)
    names = dict(
        db.execute(
            select(Team.id, Team.name).where(
                Team.company_id == company_id,
                Team.id.in_([team_id] if team_id else list(team_scores)),
            )
        ).all()
    )
    if team_id is not None:
        if team_id not in names:
            raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
        team_scores = {team_id: team_scores.get(team_id, [])}
    keys = sorted({key for scores in company_scores for key in scores})
    teams = [
        {
            "team_id": str(identity),
            "name": names[identity],
            "response_count": len(scores),
            "dimensions": survey_anonymity.dimension_means(scores),
        }
        for identity, scores in team_scores.items()
        if identity in names
    ]
    _responses, flags = _counts(db, company_id, [row.id])[row.id]
    return {
        "window_id": str(row.id),
        "period": row.period.strftime("%Y-%m"),
        "status": effective_status(row, current),
        "opens_at": _iso(row.opens_at),
        "closes_at": _iso(row.closes_at),
        "as_of": current.isoformat(),
        "eligible_count": eligible_count(db, company_id),
        "participation_count": flags,
        "response_count": len(company_scores),
        "minimum_group_size": survey_anonymity.MINIMUM_GROUP_SIZE,
        "dimension_labels": [
            {"key": key, "instrument_code": key.split(":", 1)[0], "dimension": key.split(":", 1)[1]}
            for key in keys
        ],
        "company": {
            "response_count": len(company_scores),
            "dimensions": survey_anonymity.dimension_means(company_scores),
        },
        "teams": sorted(teams, key=lambda team: (team["name"], team["team_id"])),
    }


def _queue_reading(db: Session, row: AssessmentSurveyWindow, trigger: str, current) -> None:
    from app.services import assessment_survey_reading

    assessment_survey_reading.queue(db, row.company_id, row.id, trigger, current)


def close_now(
    db: Session, access: AssessmentAccess, window_id: UUID, payload: SurveyCloseNow
) -> dict:
    """HR's "Close survey now": the window stops taking answers at once.

    ``payload.confirm`` is always true (the schema refuses anything else). The
    window row is locked FOR UPDATE, so an answer being written finishes first.
    Audited; queues the closing AI reading. 409 when the window is not open.
    """
    access.require("assessments.survey.insights")
    access.require_hr()
    company_id = access.admin.company_id
    current = now()
    row = window_or_404(db, company_id, window_id, lock=True)
    if row.status != "open" or utc(row.closes_at) <= current:
        raise ApiError("SURVEY_NOT_OPEN", "This survey window is not open.", 409)
    scheduled_close = row.closes_at
    row.closes_at = current
    row.status = "closed"
    responses, flags = _counts(db, company_id, [row.id])[row.id]
    record_audit_log(
        db,
        access.admin,
        "assessment_survey_closed_early",
        "assessment_survey_window",
        entity_id=row.id,
        entity_name=row.period.strftime("%Y-%m"),
        details={
            "period": row.period.strftime("%Y-%m"),
            "scheduled_close": _iso(scheduled_close),
            "closed_at": current.isoformat(),
            # Counts only, never who answered.
            "participation_count": flags,
            "response_count": responses,
        },
    )
    _queue_reading(db, row, "close", current)
    commit(db)
    return window_summary(row, (responses, flags), eligible_count(db, company_id))


def action_data(row: AssessmentSurveyAction) -> dict:
    return {
        "id": str(row.id),
        "window_id": str(row.window_id) if row.window_id else None,
        "team_id": str(row.team_id) if row.team_id else None,
        "dimension": row.dimension,
        "title": row.title,
        "description": row.description,
        "owner_admin_user_id": str(row.owner_admin_user_id) if row.owner_admin_user_id else None,
        "owner_name": row.owner_name,
        "due_date": row.due_date.isoformat() if row.due_date else None,
        "status": row.status,
        "revision": row.revision,
    }


def _check_refs(db: Session, company_id: UUID, window_id, team_id, owner_id) -> None:
    if window_id is not None:
        window_or_404(db, company_id, window_id)
    if team_id is not None and not db.scalar(
        select(Team.id).where(Team.id == team_id, Team.company_id == company_id)
    ):
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Team was not found.", 404)
    if owner_id is not None and not db.scalar(
        select(AdminUser.id).where(AdminUser.id == owner_id, AdminUser.company_id == company_id)
    ):
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Action owner was not found.", 404)


def list_actions(
    db: Session,
    access: AssessmentAccess,
    window_id: UUID | None = None,
    status: str | None = None,
) -> list[dict]:
    access.require("assessments.survey.insights")
    query = select(AssessmentSurveyAction).where(
        AssessmentSurveyAction.company_id == access.admin.company_id,
        # Spec 024: findings of the named questionnaires have their own list.
        AssessmentSurveyAction.period.is_(None),
    )
    if window_id is not None:
        query = query.where(AssessmentSurveyAction.window_id == window_id)
    if status is not None:
        query = query.where(AssessmentSurveyAction.status == status)
    rows = db.scalars(
        query.order_by(
            AssessmentSurveyAction.due_date.is_(None),
            AssessmentSurveyAction.due_date,
            AssessmentSurveyAction.created_at,
            AssessmentSurveyAction.id,
        ).limit(200)
    )
    return [action_data(row) for row in rows]


def create_action(db: Session, access: AssessmentAccess, payload: SurveyActionInput) -> dict:
    access.require("assessments.survey.insights")
    company_id = access.admin.company_id
    _check_refs(db, company_id, payload.window_id, payload.team_id, payload.owner_admin_user_id)
    row = AssessmentSurveyAction(
        company_id=company_id, **payload.model_dump(), created_by_admin_user_id=access.admin.id
    )
    db.add(row)
    commit(db)
    return action_data(row)


def update_action(
    db: Session, access: AssessmentAccess, action_id: UUID, payload: SurveyActionUpdate
) -> dict:
    access.require("assessments.survey.insights")
    company_id = access.admin.company_id
    row = db.scalar(
        select(AssessmentSurveyAction)
        .where(
            AssessmentSurveyAction.id == action_id,
            AssessmentSurveyAction.company_id == company_id,
        )
        .with_for_update()
    )
    if row is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Action was not found.", 404)
    revision_matches(row.revision, payload.expected_revision)
    changes = payload.model_dump(exclude_unset=True, exclude={"expected_revision"})
    if changes.get("title", "") is None or changes.get("status", "") is None:
        raise ApiError("ASSESSMENTS_INVALID", "Title and status cannot be empty.", 422)
    _check_refs(db, company_id, None, None, changes.get("owner_admin_user_id"))
    for key, value in changes.items():
        setattr(row, key, "" if value is None and key in {"description", "owner_name"} else value)
    row.revision += 1
    commit(db)
    return action_data(row)


# ---- screenshot pause (R09) ------------------------------------------------


def open_checkin_ids(db: Session, employee: Employee, current: datetime | None = None) -> list:
    """His check-in assignments (PSY, RCL, CPC, MWB) that are open right now."""
    current = current or now()
    return list(
        db.scalars(
            select(HciAssignment.id)
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
            .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
            .where(
                HciAssignment.company_id == employee.company_id,
                HciAssignment.employee_id == employee.id,
                HciCampaign.company_id == employee.company_id,
                HciInstrument.company_id == employee.company_id,
                HciAssignment.status.in_(["assigned", "in_progress"]),
                HciCampaign.status == "active",
                HciCampaign.opens_at <= current,
                HciCampaign.closes_at > current,
                or_(HciAssignment.deadline.is_(None), HciAssignment.deadline > current),
                or_(
                    HciCampaign.instrument_code.in_(sorted(open_schedule.CHECKIN_CODES)),
                    HciInstrument.assessment_kind.in_(sorted(open_schedule.CHECKIN_KINDS)),
                ),
            )
            .order_by(HciCampaign.opens_at, HciAssignment.id)
            .limit(20)
        )
    )


def _pause_scope(
    db: Session,
    employee: Employee,
    reason: str,
    current: datetime,
    assignment_id: UUID | None = None,
) -> UUID:
    """What the cap counts in: the open survey window, or the check-in on screen."""
    if reason == "survey":
        row = open_window(db, employee.company_id, current)
        if row is not None and not _answered(db, row.id, employee):
            return row.id
    else:
        ids = open_checkin_ids(db, employee, current)
        if assignment_id is not None:
            if assignment_id in ids:
                return assignment_id
        elif ids:
            # A page loaded before check-ins were named: the first open one.
            return ids[0]
    raise ApiError(
        "CAPTURE_PAUSE_NOT_ALLOWED",
        "Screenshots pause only while the staff survey or your check-in is open.",
        409,
    )


def cap_seconds() -> int:
    return int(settings.assessment_capture_pause_cap_minutes) * 60


def _has_capturing_device(db: Session, employee: Employee, current: datetime) -> bool:
    """An active desktop seen recently could be taking screenshots right now."""
    return (
        db.scalar(
            select(Device.id)
            .where(
                Device.company_id == employee.company_id,
                Device.employee_id == employee.id,
                Device.status == "active",
                Device.revoked_at.is_(None),
                Device.last_seen_at.is_not(None),
                Device.last_seen_at > current - timedelta(seconds=CAPTURE_DEVICE_RECENT_SECONDS),
            )
            .limit(1)
        )
        is not None
    )


def _pause_view(
    db: Session,
    employee: Employee,
    pause: AssessmentCapturePause | None,
    usage: AssessmentCapturePauseUsage | None,
    current: datetime,
) -> dict:
    granted = usage.granted_seconds if usage is not None else 0
    active = pause is not None and utc(pause.expires_at) > current
    confirmed = active and (
        pause.device_confirmed_at is not None or not _has_capturing_device(db, employee, current)
    )
    return {
        "paused_until": _iso(pause.expires_at) if active else None,
        "renew_after_seconds": open_schedule.PAUSE_RENEW_SECONDS,
        "ttl_seconds": open_schedule.PAUSE_TTL_SECONDS,
        "capture_confirmed": bool(confirmed),
        "cap_seconds": cap_seconds(),
        "remaining_seconds": max(0, cap_seconds() - granted),
    }


def start_pause(
    db: Session, employee: Employee, reason: str, assignment_id: UUID | None = None
) -> dict:
    """Pause or renew (TTL 120 s) only while his survey or check-in is really open.

    Pause time is capped per employee per survey window / check-in
    (``ASSESSMENT_CAPTURE_PAUSE_CAP_MINUTES``, default 30). Only time not
    already covered is charged; past the cap a renewal is refused.
    """
    current = now()
    scope = _pause_scope(db, employee, reason, current, assignment_id)
    usage = db.scalar(
        select(AssessmentCapturePauseUsage)
        .where(
            AssessmentCapturePauseUsage.company_id == employee.company_id,
            AssessmentCapturePauseUsage.employee_id == employee.id,
            AssessmentCapturePauseUsage.reason == reason,
            AssessmentCapturePauseUsage.scope_id == scope,
        )
        .with_for_update()
    )
    if usage is None:
        try:
            with db.begin_nested():
                usage = AssessmentCapturePauseUsage(
                    company_id=employee.company_id,
                    employee_id=employee.id,
                    reason=reason,
                    scope_id=scope,
                    granted_seconds=0,
                )
                db.add(usage)
                db.flush()
        except IntegrityError:
            usage = db.scalar(
                select(AssessmentCapturePauseUsage)
                .where(
                    AssessmentCapturePauseUsage.company_id == employee.company_id,
                    AssessmentCapturePauseUsage.employee_id == employee.id,
                    AssessmentCapturePauseUsage.reason == reason,
                    AssessmentCapturePauseUsage.scope_id == scope,
                )
                .with_for_update()
            )
    grant = open_schedule.pause_grant(
        current,
        utc(usage.last_until) if usage.last_until else None,
        usage.granted_seconds,
        cap_seconds(),
    )
    if grant is None:
        raise ApiError(
            "CAPTURE_PAUSE_LIMIT",
            "The screenshot pause for this has reached its time limit.",
            409,
        )
    until, charged = grant
    usage.granted_seconds += charged
    usage.last_until = until
    db.execute(
        delete(AssessmentCapturePause).where(
            AssessmentCapturePause.company_id == employee.company_id,
            AssessmentCapturePause.employee_id == employee.id,
            AssessmentCapturePause.expires_at <= current,
        )
    )
    pause = db.scalar(
        select(AssessmentCapturePause).where(
            AssessmentCapturePause.company_id == employee.company_id,
            AssessmentCapturePause.employee_id == employee.id,
            AssessmentCapturePause.reason == reason,
        )
    )
    if pause is None:
        # A new pause: the desktop has not seen it yet.
        pause = AssessmentCapturePause(
            company_id=employee.company_id,
            employee_id=employee.id,
            reason=reason,
            expires_at=until,
        )
        db.add(pause)
    else:
        # Renewal keeps the device confirmation (the pause never lapsed).
        pause.expires_at = max(utc(pause.expires_at), until)
    db.flush()
    view = _pause_view(db, employee, pause, usage, current)
    commit(db)
    return view


def pause_status(db: Session, employee: Employee, reason: str) -> dict:
    """For the page: is his pause in force and confirmed by his desktop?"""
    current = now()
    pause = db.scalar(
        select(AssessmentCapturePause).where(
            AssessmentCapturePause.company_id == employee.company_id,
            AssessmentCapturePause.employee_id == employee.id,
            AssessmentCapturePause.reason == reason,
            AssessmentCapturePause.expires_at > current,
        )
    )
    usage = None
    if pause is not None:
        usage = db.scalar(
            select(AssessmentCapturePauseUsage)
            .where(
                AssessmentCapturePauseUsage.company_id == employee.company_id,
                AssessmentCapturePauseUsage.employee_id == employee.id,
                AssessmentCapturePauseUsage.reason == reason,
            )
            .order_by(AssessmentCapturePauseUsage.last_until.desc())
            .limit(1)
        )
    return _pause_view(db, employee, pause, usage, current)


def pause_seconds_used(db: Session, company_id: UUID, assignment_ids) -> dict[UUID, int]:
    """Pause time used per check-in attempt (one query; absent: none used)."""
    ids = list(assignment_ids)
    if not ids:
        return {}
    return dict(
        db.execute(
            select(
                AssessmentCapturePauseUsage.scope_id,
                AssessmentCapturePauseUsage.granted_seconds,
            ).where(
                AssessmentCapturePauseUsage.company_id == company_id,
                AssessmentCapturePauseUsage.reason == "wellbeing",
                AssessmentCapturePauseUsage.scope_id.in_(ids),
            )
        ).all()
    )


def reset_pause_time(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    """HR gives one unfinished check-in its full pause allowance again. Audited."""
    access.require_hr()
    company_id = access.admin.company_id
    found = db.execute(
        select(HciAssignment.status, HciCampaign.instrument_code, HciInstrument.assessment_kind)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
        .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
        .where(HciAssignment.id == attempt_id, HciAssignment.company_id == company_id)
    ).one_or_none()
    if found is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    status, code, kind = found
    if status not in {"assigned", "in_progress"} or not open_schedule.is_checkin(code, kind):
        raise ApiError(
            "CAPTURE_PAUSE_NOT_OPEN",
            "Only an unfinished check-in that pauses screenshots can get more time.",
            409,
        )
    usage = db.scalar(
        select(AssessmentCapturePauseUsage)
        .where(
            AssessmentCapturePauseUsage.company_id == company_id,
            AssessmentCapturePauseUsage.reason == "wellbeing",
            AssessmentCapturePauseUsage.scope_id == attempt_id,
        )
        .with_for_update()
    )
    if usage is not None and usage.granted_seconds:
        previous, usage.granted_seconds = usage.granted_seconds, 0
        record_audit_log(
            db,
            access.admin,
            "assessment.pause_time_reset",
            "hci_assignment",
            entity_id=attempt_id,
            details={"instrument_code": code, "previous_seconds": previous},
        )
    commit(db)
    return {"id": str(attempt_id), "remaining_seconds": cap_seconds()}


def stop_pause(db: Session, employee: Employee) -> None:
    """End his pauses now and give back the unused part of the cap."""
    current = now()
    for usage in db.scalars(
        select(AssessmentCapturePauseUsage)
        .where(
            AssessmentCapturePauseUsage.company_id == employee.company_id,
            AssessmentCapturePauseUsage.employee_id == employee.id,
            AssessmentCapturePauseUsage.last_until > current,
        )
        .with_for_update()
    ):
        unused = int((utc(usage.last_until) - current).total_seconds())
        usage.granted_seconds = max(0, usage.granted_seconds - unused)
        usage.last_until = current
    db.execute(
        delete(AssessmentCapturePause).where(
            AssessmentCapturePause.company_id == employee.company_id,
            AssessmentCapturePause.employee_id == employee.id,
        )
    )
    db.commit()


def pause_needs_device(db: Session, company_id: UUID, employee_id: UUID | None) -> bool:
    """Heartbeat hint: a pause his desktop has not fetched yet (poll now)."""
    if employee_id is None:
        return False
    return (
        db.scalar(
            select(AssessmentCapturePause.id)
            .where(
                AssessmentCapturePause.company_id == company_id,
                AssessmentCapturePause.employee_id == employee_id,
                AssessmentCapturePause.expires_at > now(),
                AssessmentCapturePause.device_confirmed_at.is_(None),
            )
            .limit(1)
        )
        is not None
    )


def device_pause_state(db: Session, company_id: UUID, employee_id: UUID | None) -> dict:
    """What this employee's desktop should do. The reason is never returned.

    Fetching a pause confirms it: the page shows the questions only after this.
    """
    current = now()
    until = (
        db.scalar(
            select(func.max(AssessmentCapturePause.expires_at)).where(
                AssessmentCapturePause.company_id == company_id,
                AssessmentCapturePause.employee_id == employee_id,
                AssessmentCapturePause.expires_at > current,
            )
        )
        if employee_id is not None
        else None
    )
    if until is not None:
        db.execute(
            AssessmentCapturePause.__table__.update()
            .where(
                AssessmentCapturePause.company_id == company_id,
                AssessmentCapturePause.employee_id == employee_id,
                AssessmentCapturePause.expires_at > current,
                AssessmentCapturePause.device_confirmed_at.is_(None),
            )
            .values(device_confirmed_at=current)
        )
        db.commit()
    return {
        "paused": until is not None,
        "paused_until": _iso(until),
        "server_time": current.isoformat(),
    }


def paused_minutes(db: Session, company_id: UUID, window_id: UUID) -> int:
    """HR: total screenshot-pause minutes granted in this survey window (a count)."""
    total = db.scalar(
        select(func.coalesce(func.sum(AssessmentCapturePauseUsage.granted_seconds), 0)).where(
            AssessmentCapturePauseUsage.company_id == company_id,
            AssessmentCapturePauseUsage.reason == "survey",
            AssessmentCapturePauseUsage.scope_id == window_id,
        )
    )
    return int(total or 0) // 60


def cleanup_pauses(db: Session, company_id: UUID, current: datetime | None = None) -> int:
    current = current or now()
    db.execute(
        delete(AssessmentCapturePauseUsage).where(
            AssessmentCapturePauseUsage.company_id == company_id,
            AssessmentCapturePauseUsage.last_until.is_not(None),
            AssessmentCapturePauseUsage.last_until
            <= current - timedelta(days=PAUSE_USAGE_KEEP_DAYS),
        )
    )
    result = db.execute(
        delete(AssessmentCapturePause).where(
            AssessmentCapturePause.company_id == company_id,
            AssessmentCapturePause.expires_at <= current,
        )
    )
    return result.rowcount or 0
