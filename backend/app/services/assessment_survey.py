"""Spec 013 — anonymous staff survey windows, responses, participation, insights, actions, capture pause.

Owner: agent B. Contract: specs/013-employee-assessments/contracts.md.

Anonymity (spec 013 section 1, plan section 4):
- ``assessment_survey_responses`` holds window, optional respondent-chosen team
  and sealed answers keyed by the response's random id. No employee, device,
  IP, session or timestamp. The response id never leaves this module.
- ``assessment_survey_participation`` is the yes/no flag. While the window is
  open the answers wait in ``assessment_survey_pending_responses`` (written
  with the flag). When the window closes they are moved, shuffled and
  re-sealed under new ids, into ``assessment_survey_responses`` in one
  transaction and the holding rows are deleted, so a response never shares a
  transaction id (PostgreSQL xmin) or an insertion order with a flag.
- Nothing here logs answers, writes audit rows for a submission, or returns
  who has or has not answered. HR sees counts only.
- No minimum group size for this survey (owner decision); insights are
  released only once a window has closed, so a live mean cannot be diffed
  against the moment one person submits.
"""

import secrets
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import delete, func, insert, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, undefer

from app.domain.assessments import arabic as arabic_texts
from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.assessments import open_schedule, survey_anonymity
from app.domain.hci.scoring import score_dimensions, validate_answers
from app.core.config import settings
from app.models import AdminUser, Device, Employee, Team, TeamMember
from app.models.assessments import (
    AssessmentCapturePause,
    AssessmentCapturePauseUsage,
    AssessmentSurveyAction,
    AssessmentSurveyParticipation,
    AssessmentSurveyPendingResponse,
    AssessmentSurveyResponse,
    AssessmentSurveyWindow,
)
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.schemas.assessments import (
    SurveyActionInput,
    SurveyActionUpdate,
    SurveySettings,
    SurveySubmit,
)
from app.services.assessment_access import AssessmentAccess
from app.services.assessment_notifications import notify_many
from app.services.hci_delivery import utc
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
    for window_id, count in db.execute(
        select(AssessmentSurveyPendingResponse.window_id, func.count())
        .where(
            AssessmentSurveyPendingResponse.company_id == company_id,
            AssessmentSurveyPendingResponse.window_id.in_(window_ids),
        )
        .group_by(AssessmentSurveyPendingResponse.window_id)
    ).all():
        responses[window_id] = responses.get(window_id, 0) + count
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
    result = {"opened": 0, "closed": 0, "created": 0, "notified": 0, "attention": 0, "moved": 0}
    for row in db.scalars(
        _windows(company_id)
        .where(
            AssessmentSurveyWindow.status.in_(["open", "scheduled"]),
            AssessmentSurveyWindow.closes_at <= current,
        )
        .order_by(AssessmentSurveyWindow.period)
        .limit(24)
        .with_for_update(skip_locked=True)
    ):
        row.status = "closed"
        result["closed"] += 1
        result["moved"] += move_pending(db, row)
    # A window closed some other way (or by an interrupted run) still has its
    # answers waiting: move them now.
    for row in db.scalars(
        _windows(company_id)
        .where(
            AssessmentSurveyWindow.status == "closed",
            AssessmentSurveyWindow.id.in_(
                select(AssessmentSurveyPendingResponse.window_id).where(
                    AssessmentSurveyPendingResponse.company_id == company_id
                )
            ),
        )
        .limit(24)
        .with_for_update(skip_locked=True)
    ):
        result["moved"] += move_pending(db, row)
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
                f"The monthly staff survey is open until {_closing_text(row)}. No name or "
                "employee ID is stored with your answers."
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


def move_pending(db: Session, row: AssessmentSurveyWindow) -> int:
    """Move a closed window's waiting answers into the response table.

    The caller holds the window row FOR UPDATE (submit holds it FOR SHARE, so
    no answer can be added meanwhile) and commits. Every answer is re-sealed
    under a new random id and all are inserted in one statement in a shuffled
    order, so the stored rows share one transaction id and their order says
    nothing about who answered when. The holding rows are then deleted.
    """
    pending = list(
        db.scalars(
            select(AssessmentSurveyPendingResponse)
            .options(undefer(AssessmentSurveyPendingResponse.encrypted_answers))
            .where(
                AssessmentSurveyPendingResponse.company_id == row.company_id,
                AssessmentSurveyPendingResponse.window_id == row.id,
            )
            .with_for_update()
        )
    )
    if not pending:
        return 0
    moved = []
    for waiting in pending:
        value = unseal(waiting.encrypted_answers, row.company_id, waiting.id, SEALED_PURPOSE)
        response_id = uuid4()
        moved.append(
            {
                "id": response_id,
                "company_id": row.company_id,
                "window_id": row.id,
                "team_id": waiting.team_id,
                "encrypted_answers": seal(value, row.company_id, response_id, SEALED_PURPOSE),
            }
        )
    secrets.SystemRandom().shuffle(moved)
    db.execute(insert(AssessmentSurveyResponse), moved)
    db.execute(
        delete(AssessmentSurveyPendingResponse).where(
            AssessmentSurveyPendingResponse.company_id == row.company_id,
            AssessmentSurveyPendingResponse.window_id == row.id,
        )
    )
    db.flush()
    return len(moved)


# ---- employee: form and anonymous response -----------------------------------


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


def _public_item(item: dict, language: str) -> dict:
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
    public["choices"] = [
        {
            "id": choice["id"],
            "text": (choice.get("text_ar") if arabic else None) or choice.get("text", ""),
        }
        for choice in item.get("choices", [])
    ]
    return public


def survey_form(db: Session, employee: Employee, language: str = "en") -> dict:
    row = _unanswered_window(db, employee)
    teams = employee_teams(db, employee)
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
                "items": [_public_item(item, language) for item in version.items],
            }
            for entry, version in _versions(db, row)
        ],
    }


def submit(db: Session, employee: Employee, payload: SurveySubmit) -> dict:
    """One transaction: participation flag + the answers in the holding table.

    The answers move to the response table only when the window closes (see
    ``move_pending``). Never returns an id.
    """
    from app.services.hci_configuration import source_rules

    survey_anonymity.assert_anonymous_payload(payload.model_dump())
    row = _unanswered_window(db, employee)
    # Hold the window open (FOR SHARE) until commit: closing takes FOR UPDATE,
    # so an answer can never be left behind in the holding table.
    locked = db.scalar(
        select(AssessmentSurveyWindow)
        .where(
            AssessmentSurveyWindow.id == row.id,
            AssessmentSurveyWindow.company_id == employee.company_id,
        )
        .with_for_update(read=True)
    )
    if locked is None or locked.status != "open" or utc(locked.closes_at) <= now():
        raise ApiError("SURVEY_CLOSED", "The staff survey is not open.", 404)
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
    try:
        with db.begin_nested():
            db.add(
                AssessmentSurveyParticipation(
                    company_id=employee.company_id, window_id=row.id, employee_id=employee.id
                )
            )
            db.flush()
    except IntegrityError:
        raise ApiError(*ALREADY_ANSWERED, 409) from None
    response_id = uuid4()
    db.add(
        AssessmentSurveyPendingResponse(
            id=response_id,
            company_id=employee.company_id,
            window_id=row.id,
            team_id=team_id,
            encrypted_answers=seal(
                {"answers": answers, "scores": scores},
                employee.company_id,
                response_id,
                SEALED_PURPOSE,
            ),
        )
    )
    commit(db)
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
        body=(
            f"The monthly staff survey closes on {_closing_text(row)}. No name or employee ID "
            "is stored with your answers."
        ),
        employee_ids=pending,
        # At most one reminder per person per window per day.
        dedupe_scope=f"survey:{row.id}:reminder:{current.date().isoformat()}",
        link=SURVEY_LINK,
    )
    commit(db)
    return {"window_id": str(row.id), "reminders_sent": sent}


def insights(
    db: Session, access: AssessmentAccess, window_id: UUID | None, team_id: UUID | None
) -> dict:
    """Dimension means by company and by stated team. No minimum group size."""
    access.require("assessments.survey.insights")
    company_id = access.admin.company_id
    if window_id is None:
        row = db.scalar(
            _windows(company_id)
            .where(AssessmentSurveyWindow.status == "closed")
            .order_by(AssessmentSurveyWindow.period.desc())
            .limit(1)
        )
        if row is None:
            raise ApiError("SURVEY_NOT_FOUND", "No closed survey window yet.", 404)
    else:
        row = window_or_404(db, company_id, window_id)
    if row.status != "closed":
        raise ApiError(
            "SURVEY_WINDOW_OPEN", "Insights are shown once the survey window has closed.", 409
        )
    # Closed outside the job (or before its next run): move waiting answers now.
    locked = db.scalar(
        select(AssessmentSurveyWindow).where(AssessmentSurveyWindow.id == row.id).with_for_update()
    )
    if move_pending(db, locked):
        commit(db)
    responses = list(
        db.scalars(
            select(AssessmentSurveyResponse)
            .options(undefer(AssessmentSurveyResponse.encrypted_answers))
            .where(
                AssessmentSurveyResponse.company_id == company_id,
                AssessmentSurveyResponse.window_id == row.id,
            )
            .limit(MAX_RESPONSES + 1)
        )
    )
    if len(responses) > MAX_RESPONSES:
        raise ApiError("SURVEY_TOO_LARGE", "This window has too many responses to summarise.", 409)
    company_scores, team_scores = [], {}
    for response in responses:
        sealed = unseal(response.encrypted_answers, company_id, response.id, SEALED_PURPOSE)
        company_scores.append(sealed["scores"])
        if response.team_id is not None:
            team_scores.setdefault(response.team_id, []).append(sealed["scores"])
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
    return {
        "window_id": str(row.id),
        "period": row.period.strftime("%Y-%m"),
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
        AssessmentSurveyAction.company_id == access.admin.company_id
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


def _pause_scope(db: Session, employee: Employee, reason: str, current: datetime) -> UUID:
    """The window the cap counts in: the open survey window, or his check-in."""
    if reason == "survey":
        row = open_window(db, employee.company_id, current)
        if row is not None and not _answered(db, row.id, employee):
            return row.id
    else:
        ids = open_checkin_ids(db, employee, current)
        if ids:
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


def start_pause(db: Session, employee: Employee, reason: str) -> dict:
    """Pause or renew (TTL 120 s) only while his survey or check-in is really open.

    Pause time is capped per employee per survey window / check-in
    (``ASSESSMENT_CAPTURE_PAUSE_CAP_MINUTES``, default 30). Only time not
    already covered is charged; past the cap a renewal is refused.
    """
    current = now()
    scope = _pause_scope(db, employee, reason, current)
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
