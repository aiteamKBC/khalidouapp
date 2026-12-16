"""Spec 013/015 — exam catalogue, requests, approvals, direct assign, codes, sessions, resets.

Owner: agent A. Contract: specs/013-employee-assessments/contracts.md section 3.

Rules kept here (all enforced on the server):
- An employee sees and requests only exam-track instruments with a published
  version that an active "on request" assignment rule offers him
  (``assessment_delivery.offered``; owner request 13 Dec replaced team mapping).
- Level N+1 stays locked until level N is passed (``domain.assessments.levels``),
  unless the test turns level order off. Per-test limits (attempts, waiting
  time, prerequisite) and the approval mode (none | leader | hr |
  leader_then_hr) apply to requests made by people.
- One open request per employee and exam (partial unique index).
- The author of a test may be assigned it like anyone else (owner, 14 Dec).
- Codes are created at reveal, stored only as a keyed hash, and never logged.
  Spec 015: one code per employee covers every exam ready at reveal.
"""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.assessment_secrets import exam_code_hash, new_exam_code
from app.core.exceptions import ApiError
from app.domain.assessments import candidates as candidate_rules
from app.domain.assessments import assignment_rules as policy
from app.domain.assessments import availability, bank_rules, exam_codes, levels
from app.models import AdminUser, Device, Employee, Team, TeamMember, TeamOwner
from app.models.assessments import (
    AssessmentAttemptReset,
    AssessmentExamCode,
    AssessmentExamCodeRequest,
    AssessmentExamRequest,
    AssessmentExamStationSession,
    AssessmentSubject,
)
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment
from app.schemas.assessments import AttemptReset, ExamDecision, ExamDirectAssign, ExamRequestCreate
from app.services import assessment_delivery, assessment_log, assessment_notifications
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, paged, revision_matches
from app.services.permissions import TEAM_MANAGER
from app.services.task_workflow import team_owner_admin_for_employee

OPEN_STATUSES = ("pending_leader", "pending_hr", "approved")
CLOSED_STATUSES = ("declined", "cancelled", "completed")
STAGES = {
    "leader": ("pending_leader",),
    "hr": ("pending_hr",),
    "approved": ("approved",),
    "closed": CLOSED_STATUSES,
}


def now() -> datetime:
    """The one clock for spec 013 exam services (tests monkeypatch it)."""
    return datetime.now(UTC)


def utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def iso(value: datetime | None) -> str | None:
    return utc(value).isoformat() if value else None


def score_number(value) -> float | None:
    return float(value) if value is not None else None


# ---- shared lookups ----------------------------------------------------------


def window_open_clause(current: datetime):
    """Spec 022: SQL for "the request's availability window is open now"."""
    return and_(
        or_(
            AssessmentExamRequest.available_from.is_(None),
            AssessmentExamRequest.available_from <= current,
        ),
        or_(
            AssessmentExamRequest.available_until.is_(None),
            AssessmentExamRequest.available_until > current,
        ),
    )


def company_time_zone(db: Session, company_id: UUID) -> str:
    """The company's scheduling time zone name (windows are shown in it)."""
    from zoneinfo import ZoneInfo

    from app.services.hci_governance import active_catalog

    try:
        name = active_catalog(db, company_id)["configuration"]["scheduling"]["timezone"]
        ZoneInfo(name or "UTC")
    except Exception:  # noqa: BLE001 - a missing catalog shows times in UTC
        return "UTC"
    return name or "UTC"


def window_fields(row: AssessmentExamRequest, current: datetime) -> dict:
    """The window as every list shows it (UTC on the wire)."""
    return {
        "available_from": iso(row.available_from),
        "available_until": iso(row.available_until),
        "window_state": availability.window_state(current, row.available_from, row.available_until),
    }


def non_staff_ids(company_id: UUID):
    """Spec 014: ids of people who are not staff (candidates), for ``not_in``.

    Candidates have their own screens; spec 013 staff lists leave them out.
    """
    return select(Employee.id).where(
        Employee.company_id == company_id,
        Employee.status.in_(candidate_rules.STAFF_EXCLUDED_STATUSES),
    )


def is_candidate(db: Session, company_id: UUID, employee_id: UUID) -> bool:
    return (
        db.scalar(
            select(Employee.status).where(
                Employee.id == employee_id, Employee.company_id == company_id
            )
        )
        == candidate_rules.CANDIDATE_STATUS
    )


def active_teams(db: Session, employee: Employee) -> list[tuple[UUID, str]]:
    """The employee's active memberships on active teams, ordered by name."""
    return [
        (row.id, row.name)
        for row in db.execute(
            select(Team.id, Team.name)
            .join(TeamMember, TeamMember.team_id == Team.id)
            .where(
                TeamMember.employee_id == employee.id,
                TeamMember.status == "active",
                Team.company_id == employee.company_id,
                Team.status == "active",
            )
            .order_by(Team.name, Team.id)
            .limit(100)
        )
    ]


def frozen_team(employee: Employee, teams: list[tuple[UUID, str]]) -> UUID | None:
    """Leader scope for a request: his primary team if active, else first by name."""
    ids = [team_id for team_id, _ in teams]
    if employee.primary_team_id in ids:
        return employee.primary_team_id
    return ids[0] if ids else None


def published_version_ids(db: Session, company_id: UUID, instrument_ids) -> dict[UUID, UUID]:
    """Latest published version per instrument."""
    ids = list(instrument_ids)
    if not ids:
        return {}
    rows = db.execute(
        select(HciContentVersion.instrument_id, HciContentVersion.id)
        .where(
            HciContentVersion.company_id == company_id,
            HciContentVersion.instrument_id.in_(ids),
            HciContentVersion.status == "published",
        )
        .order_by(HciContentVersion.instrument_id, HciContentVersion.sequence.desc())
    ).all()
    latest: dict[UUID, UUID] = {}
    for instrument_id, version_id in rows:
        latest.setdefault(instrument_id, version_id)
    return latest


def exam_instrument(db: Session, company_id: UUID, instrument_id: UUID) -> HciInstrument | None:
    return db.scalar(
        select(HciInstrument).where(
            HciInstrument.id == instrument_id,
            HciInstrument.company_id == company_id,
            HciInstrument.track == "exam",
            HciInstrument.is_active.is_(True),
        )
    )


def subject_names(db: Session, company_id: UUID, subject_ids) -> dict[UUID, AssessmentSubject]:
    ids = {value for value in subject_ids if value}
    if not ids:
        return {}
    return {
        row.id: row
        for row in db.scalars(
            select(AssessmentSubject).where(
                AssessmentSubject.company_id == company_id, AssessmentSubject.id.in_(ids)
            )
        )
    }


def passed_record(db: Session, company_id: UUID, employee_id: UUID):
    """Released, passed, non-reset exam attempts: (subject_id, level, instrument_id)."""
    return db.execute(
        select(HciInstrument.subject_id, HciInstrument.level, HciInstrument.id)
        .join(AssessmentExamRequest, AssessmentExamRequest.instrument_id == HciInstrument.id)
        .join(HciAssignment, HciAssignment.exam_request_id == AssessmentExamRequest.id)
        .where(
            HciAssignment.company_id == company_id,
            HciAssignment.employee_id == employee_id,
            HciAssignment.track == "exam",
            HciAssignment.passed.is_(True),
            HciAssignment.result_released_at.is_not(None),
            HciAssignment.reset_at.is_(None),
            AssessmentExamRequest.company_id == company_id,
            HciInstrument.company_id == company_id,
        )
        .distinct()
    ).all()


def live_attempt(db: Session, company_id: UUID, request_id: UUID, *, lock=False):
    query = select(HciAssignment).where(
        HciAssignment.company_id == company_id,
        HciAssignment.exam_request_id == request_id,
        HciAssignment.reset_at.is_(None),
    )
    return db.scalar(query.with_for_update() if lock else query)


# ---- catalogue (E2) ---------------------------------------------------------


def _attempt_facts(db: Session, company_id: UUID, employee_id: UUID, ids) -> tuple:
    """(submitted attempts, last submitted at) per exam, for per-test limits.

    Reset and voided attempts do not count.
    """
    ids = list(ids)
    if not ids:
        return {}, {}
    counts, last = {}, {}
    for instrument_id, count, latest in db.execute(
        select(
            AssessmentExamRequest.instrument_id,
            func.count(HciAssignment.id),
            func.max(HciAssignment.submitted_at),
        )
        .join(HciAssignment, HciAssignment.exam_request_id == AssessmentExamRequest.id)
        .where(
            AssessmentExamRequest.company_id == company_id,
            HciAssignment.company_id == company_id,
            AssessmentExamRequest.employee_id == employee_id,
            AssessmentExamRequest.instrument_id.in_(ids),
            HciAssignment.status == "submitted",
            HciAssignment.reset_at.is_(None),
        )
        .group_by(AssessmentExamRequest.instrument_id)
    ):
        counts[instrument_id], last[instrument_id] = count, latest
    return counts, last


def limit_problem(instrument: HciInstrument, counts, last, passed_instruments, current):
    return policy.limit_problem(
        max_attempts=instrument.max_attempts,
        used_attempts=counts.get(instrument.id, 0),
        retake_wait_days=instrument.retake_wait_days,
        last_submitted_at=last.get(instrument.id),
        current=current,
        prerequisite_required=instrument.prerequisite_instrument_id is not None,
        prerequisite_passed=instrument.prerequisite_instrument_id in passed_instruments,
    )


def _catalogue_state(db: Session, employee: Employee):
    """What the exam catalogue offers this person, with level states.

    Returns (teams, instruments, states, passed_levels, offering rules,
    passed instrument ids).
    """
    company = employee.company_id
    teams = active_teams(db, employee)
    rules = assessment_delivery.offered(db, employee, "exam")
    instruments = (
        list(
            db.scalars(
                select(HciInstrument)
                .where(
                    HciInstrument.company_id == company,
                    HciInstrument.id.in_(list(rules)),
                    HciInstrument.track == "exam",
                    HciInstrument.is_active.is_(True),
                )
                .order_by(HciInstrument.level, HciInstrument.code)
                .limit(500)
            )
        )
        if rules
        else []
    )
    published = published_version_ids(db, company, [row.id for row in instruments])
    instruments = [row for row in instruments if row.id in published]
    passed_levels: dict[UUID | None, set[int]] = {}
    passed_instruments = set()
    for subject_id, level, instrument_id in passed_record(db, company, employee.id):
        passed_instruments.add(instrument_id)
        if subject_id is not None and level is not None:
            passed_levels.setdefault(subject_id, set()).add(level)
    existing: dict[UUID, set[int]] = {}
    for row in instruments:
        if row.subject_id is not None and row.level is not None and row.level_order:
            existing.setdefault(row.subject_id, set()).add(row.level)
    states = {}
    for row in instruments:
        if row.id in passed_instruments:
            states[row.id] = ("passed", None)
        elif row.subject_id is None or row.level is None or not row.level_order:
            # Level order off for this test: no level locking (owner request 13 Dec).
            states[row.id] = ("available", None)
        else:
            state = levels.level_state(
                row.level, passed_levels.get(row.subject_id, set()), existing[row.subject_id]
            )
            required = (
                levels.prerequisite_level(row.level, existing[row.subject_id])
                if state == "locked"
                else None
            )
            states[row.id] = (state, required)
    return teams, instruments, states, passed_levels, rules, passed_instruments


def catalogue(db: Session, employee: Employee) -> dict:
    company = employee.company_id
    void_unstarted_attempts(db, company, employee_id=employee.id)
    _, instruments, states, _, _, passed_instruments = _catalogue_state(db, employee)
    ids = [row.id for row in instruments]
    counts, last = _attempt_facts(db, company, employee.id, ids)
    current = now()
    open_requests = (
        dict(
            db.execute(
                select(AssessmentExamRequest.instrument_id, AssessmentExamRequest.status).where(
                    AssessmentExamRequest.company_id == company,
                    AssessmentExamRequest.employee_id == employee.id,
                    AssessmentExamRequest.instrument_id.in_(ids),
                    AssessmentExamRequest.status.in_(OPEN_STATUSES),
                )
            ).all()
        )
        if ids
        else {}
    )
    last_results = {}
    if ids:
        for instrument_id, score, passed, released in db.execute(
            select(
                AssessmentExamRequest.instrument_id,
                HciAssignment.score_total,
                HciAssignment.passed,
                HciAssignment.result_released_at,
            )
            .join(HciAssignment, HciAssignment.exam_request_id == AssessmentExamRequest.id)
            .where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.employee_id == employee.id,
                AssessmentExamRequest.instrument_id.in_(ids),
                HciAssignment.company_id == company,
                HciAssignment.reset_at.is_(None),
                HciAssignment.result_released_at.is_not(None),
            )
            .order_by(HciAssignment.result_released_at.desc())
            .limit(1000)
        ):
            last_results.setdefault(
                instrument_id,
                {
                    "score_total": score_number(score),
                    "passed": passed,
                    "released_at": iso(released),
                },
            )
    subjects = subject_names(db, company, [row.subject_id for row in instruments])
    grouped: dict[UUID, list] = {}
    unlevelled = []
    for row in instruments:
        state, required = states[row.id]
        entry = {
            "instrument_id": str(row.id),
            "code": row.code,
            "title": row.title,
            "level": row.level,
            "state": state,
            "requires_level": required,
            "time_limit_minutes": row.time_limit_minutes,
            "pass_mark": float(row.pass_mark),
            "languages": list(row.languages or ["en"]),
            "open_request": open_requests.get(row.id),
            "last_result": last_results.get(row.id),
            # Why it cannot be requested now (attempts, waiting time, prerequisite).
            "limit": _limit_message(limit_problem(row, counts, last, passed_instruments, current)),
        }
        if row.subject_id is None or row.subject_id not in subjects:
            unlevelled.append(entry)
        else:
            grouped.setdefault(row.subject_id, []).append(entry)
    return {
        "subjects": [
            {
                "subject_id": str(subject_id),
                "code": subjects[subject_id].code,
                "name": subjects[subject_id].name,
                "name_ar": subjects[subject_id].name_ar,
                "exams": sorted(exams, key=lambda value: (value["level"] or 0, value["code"])),
            }
            for subject_id, exams in sorted(
                grouped.items(), key=lambda pair: subjects[pair[0]].name
            )
        ],
        "unlevelled": unlevelled,
    }


def _limit_message(problem: str | None) -> str | None:
    return policy.LIMIT_MESSAGES[problem] if problem else None


def progress(db: Session, employee: Employee) -> list[dict]:
    """Per subject: passed levels and the next level he may request."""
    _, instruments, states, passed_levels, _, _ = _catalogue_state(db, employee)
    subjects = subject_names(
        db, employee.company_id, set(passed_levels) | {row.subject_id for row in instruments}
    )
    output = []
    for subject_id, subject in sorted(subjects.items(), key=lambda pair: pair[1].name):
        available = sorted(
            row.level
            for row in instruments
            if row.subject_id == subject_id
            and row.level is not None
            and states[row.id][0] == "available"
        )
        output.append(
            {
                "subject": subject.name,
                "subject_id": str(subject_id),
                "passed_levels": sorted(passed_levels.get(subject_id, set())),
                "next_level": available[0] if available else None,
            }
        )
    return output


# ---- serialization -----------------------------------------------------------


def request_rows(
    db: Session, company_id: UUID, rows: list[AssessmentExamRequest], *, admin_view: bool
) -> list[dict]:
    if not rows:
        return []
    employees = dict(
        db.execute(
            select(Employee.id, Employee.name).where(
                Employee.company_id == company_id,
                Employee.id.in_({row.employee_id for row in rows}),
            )
        ).all()
    )
    team_ids = {row.team_id for row in rows if row.team_id}
    teams = (
        dict(
            db.execute(
                select(Team.id, Team.name).where(
                    Team.company_id == company_id, Team.id.in_(team_ids)
                )
            ).all()
        )
        if team_ids
        else {}
    )
    instruments = {
        row.id: row
        for row in db.scalars(
            select(HciInstrument).where(
                HciInstrument.company_id == company_id,
                HciInstrument.id.in_({row.instrument_id for row in rows}),
            )
        )
    }
    subjects = subject_names(db, company_id, [row.subject_id for row in instruments.values()])
    admin_ids = {
        value for row in rows for value in (row.leader_admin_user_id, row.hr_admin_user_id) if value
    }
    admins = (
        dict(
            db.execute(
                select(AdminUser.id, AdminUser.name).where(
                    AdminUser.company_id == company_id, AdminUser.id.in_(admin_ids)
                )
            ).all()
        )
        if admin_ids
        else {}
    )
    codes = {}
    if admin_view:
        ids = [row.id for row in rows]
        # Spec 013 codes name one request; spec 015 codes cover several.
        for code, request_id in db.execute(
            select(AssessmentExamCode, AssessmentExamCodeRequest.request_id)
            .join(
                AssessmentExamCodeRequest,
                AssessmentExamCodeRequest.code_id == AssessmentExamCode.id,
            )
            .where(
                AssessmentExamCode.company_id == company_id,
                AssessmentExamCodeRequest.company_id == company_id,
                AssessmentExamCodeRequest.request_id.in_(ids),
            )
            .order_by(AssessmentExamCode.revealed_at.desc())
        ):
            codes.setdefault(request_id, code)
        for code in db.scalars(
            select(AssessmentExamCode)
            .where(
                AssessmentExamCode.company_id == company_id,
                AssessmentExamCode.request_id.in_(ids),
            )
            .order_by(AssessmentExamCode.revealed_at.desc())
        ):
            newest = codes.get(code.request_id)
            if newest is None or utc(code.revealed_at) > utc(newest.revealed_at):
                codes[code.request_id] = code
    current = now()
    output = []
    for row in rows:
        instrument = instruments.get(row.instrument_id)
        subject = subjects.get(instrument.subject_id) if instrument else None
        data = {
            "id": str(row.id),
            "employee": {"id": str(row.employee_id), "name": employees.get(row.employee_id, "")},
            "team": {"id": str(row.team_id), "name": teams.get(row.team_id, "")}
            if row.team_id
            else None,
            "exam": {
                "instrument_id": str(row.instrument_id),
                "code": instrument.code if instrument else "",
                "title": instrument.title if instrument else "",
                "subject": subject.name if subject else None,
                "level": instrument.level if instrument else None,
            },
            "origin": row.origin,
            "status": row.status,
            "note": row.employee_note,
            "decline_reason": row.decline_reason,
            "leader": {
                "name": admins.get(row.leader_admin_user_id, ""),
                "decided_at": iso(row.leader_decided_at),
            }
            if row.leader_admin_user_id
            else None,
            "hr": {
                "name": admins.get(row.hr_admin_user_id, ""),
                "decided_at": iso(row.hr_decided_at),
            }
            if row.hr_admin_user_id
            else None,
            "created_at": iso(row.created_at),
            "revision": row.revision,
            **window_fields(row, current),
        }
        if admin_view:
            code = codes.get(row.id)
            if code is None or code.revoked_at is not None:
                state, expires = "none", None
            elif code.redeemed_at is not None:
                state, expires = "used", iso(code.expires_at)
            elif current >= utc(code.expires_at):
                state, expires = "expired", iso(code.expires_at)
            else:
                state, expires = "active", iso(code.expires_at)
            data["code_state"] = state
            data["code_expires_at"] = expires
        output.append(data)
    return output


def request_data(db: Session, row: AssessmentExamRequest, *, admin_view: bool) -> dict:
    return request_rows(db, row.company_id, [row], admin_view=admin_view)[0]


# ---- employee requests (E3, E4) ---------------------------------------------


def _leaders_to_ask(db: Session, company_id: UUID, team_id: UUID | None, employee_id: UUID):
    """Active leader admins of ``team_id`` other than the requester himself."""
    if team_id is None:
        return []
    if team_owner_admin_for_employee(
        db, company_id=company_id, team_id=team_id, employee_id=employee_id
    ):
        return []  # A leader requesting for himself goes straight to HR.
    return list(
        db.scalars(
            select(AdminUser.id)
            .join(TeamOwner, TeamOwner.admin_user_id == AdminUser.id)
            .where(
                TeamOwner.team_id == team_id,
                AdminUser.company_id == company_id,
                AdminUser.role == TEAM_MANAGER,
                AdminUser.status == "active",
                or_(AdminUser.employee_id.is_(None), AdminUser.employee_id != employee_id),
            )
            .order_by(AdminUser.id)
            .limit(10)
        )
    )


def _replay(db: Session, company_id: UUID, request_key: str):
    return db.scalar(
        select(AssessmentExamRequest).where(
            AssessmentExamRequest.company_id == company_id,
            AssessmentExamRequest.request_key == request_key,
        )
    )


def _open_request_error():
    return ApiError(
        "ASSESSMENT_REQUEST_OPEN", "There is already an open request for this exam.", 409
    )


def create_request(db: Session, employee: Employee, payload: ExamRequestCreate) -> dict:
    company = employee.company_id
    previous = _replay(db, company, payload.request_key)
    if previous is not None:
        if previous.employee_id != employee.id or previous.instrument_id != payload.instrument_id:
            raise ApiError("HCI_CONFLICT", "This request key was already used.", 409)
        return request_data(db, previous, admin_view=False)
    teams, instruments, states, _, rules, passed_instruments = _catalogue_state(db, employee)
    instrument = next((row for row in instruments if row.id == payload.instrument_id), None)
    if instrument is None:
        raise ApiError("ASSESSMENT_NOT_ELIGIBLE", "This exam is not available to your team.", 403)
    state, _ = states[instrument.id]
    if state == "passed":
        raise ApiError("ASSESSMENT_ALREADY_PASSED", "You have already passed this exam.", 409)
    if state == "locked":
        raise ApiError(
            "ASSESSMENT_LEVEL_LOCKED", "Pass the previous level before requesting this one.", 409
        )
    counts, last = _attempt_facts(db, company, employee.id, [instrument.id])
    problem = limit_problem(instrument, counts, last, passed_instruments, now())
    if problem:
        raise ApiError("ASSESSMENT_LIMIT_REACHED", policy.LIMIT_MESSAGES[problem], 409)
    if db.scalar(
        select(AssessmentExamRequest.id).where(
            AssessmentExamRequest.company_id == company,
            AssessmentExamRequest.employee_id == employee.id,
            AssessmentExamRequest.instrument_id == instrument.id,
            AssessmentExamRequest.status.in_(OPEN_STATUSES),
        )
    ):
        raise _open_request_error()
    team_id = frozen_team(employee, teams)
    mode = instrument.approval_mode or "leader_then_hr"
    leaders = (
        _leaders_to_ask(db, company, team_id, employee.id)
        if mode in {"leader", "leader_then_hr"}
        else []
    )
    status = policy.first_request_status(mode, bool(leaders))
    row = AssessmentExamRequest(
        company_id=company,
        employee_id=employee.id,
        instrument_id=instrument.id,
        team_id=team_id,
        origin="employee",
        status=status,
        employee_note=payload.note.strip(),
        request_key=payload.request_key,
        revision=1,
        rule_id=rules[instrument.id].id if instrument.id in rules else None,
    )
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        previous = _replay(db, company, payload.request_key)
        if previous is not None and previous.employee_id == employee.id:
            return request_data(db, previous, admin_view=False)
        raise _open_request_error() from None
    if status == "approved":
        # Approval mode "none" (or "leader" with no leader to ask): no decision needed.
        _decided_notice(db, row, True)
    for admin_id in leaders if status == "pending_leader" else ():
        assessment_notifications.notify(
            db,
            company_id=company,
            admin_user_id=admin_id,
            kind="exam_request_submitted",
            title="Exam request waiting for your decision",
            body=f"{employee.name} requested {instrument.title}.",
            link="/assessments/requests",
        )
    assessment_log.activity(
        db,
        "request_made",
        company_id=company,
        summary=f"Requested {instrument.code}",
        employee_id=employee.id,
        instrument_id=instrument.id,
        details={"request_id": str(row.id), "status": status},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise _open_request_error() from None
    return request_data(db, row, admin_view=False)


OWN_REQUEST_FILTERS = (
    "pending_leader",
    "pending_hr",
    "approved",
    "declined",
    "cancelled",
    "completed",
)


def own_requests(
    db: Session, employee: Employee, page: int, page_size: int, status: str | None = None
):
    """The employee's own requests, newest first. ``status="approved"`` gives the
    exams ready to take (approved requests and exams HR assigned directly)."""
    if status is not None and status not in OWN_REQUEST_FILTERS:
        raise ApiError("VALIDATION_ERROR", "Unknown request status.", 422)
    query = (
        select(AssessmentExamRequest)
        .where(
            AssessmentExamRequest.company_id == employee.company_id,
            AssessmentExamRequest.employee_id == employee.id,
        )
        .order_by(AssessmentExamRequest.created_at.desc(), AssessmentExamRequest.id)
    )
    if status is not None:
        query = query.where(AssessmentExamRequest.status == status)
    void_unstarted_attempts(db, employee.company_id, employee_id=employee.id)
    rows, meta = paged(db, query, page, page_size)
    return request_rows(db, employee.company_id, [row[0] for row in rows], admin_view=False), meta


# ---- redeemed but never started (agent G) --------------------------------------

# A redeemed code opens an attempt in ``assigned`` ("ready"). If the employee
# never presses Start, the approval would stay blocked for ever. After this
# long, or as soon as no live station session holds the attempt, it is voided.
UNSTARTED_ATTEMPT_LIMIT_MINUTES = 15
VOIDED_STATUS = "voided"


def unstarted_attempt_voided() -> ApiError:
    return ApiError(
        "EXAM_ATTEMPT_VOIDED",
        "This exam closed because it wasn't started within 15 minutes. Ask HR for a new code.",
        409,
    )


def void_unstarted_attempts(
    db: Session,
    company_id: UUID | None,
    current: datetime | None = None,
    *,
    employee_id: UUID | None = None,
    attempt_id: UUID | None = None,
    limit: int = 100,
    commit_changes: bool = True,
) -> int:
    """Void exam attempts that were opened with a code but never started.

    Due when the attempt is still ``assigned`` 15 minutes after the code was
    opened from the exam list (the attempt row is created then). Signing out
    does not void it: the person can sign in again in any browser and continue
    until then. The row is kept
    (``status = voided``, ``reset_at`` set, no score), a system audit entry is
    written, and the approved request is free again (it returns to the list).
    Returns how many were voided. Bounded by ``limit``; skips locked rows.
    """
    from datetime import timedelta

    from app.models.audit_log import AuditLog

    current = current or now()
    cutoff = current - timedelta(minutes=UNSTARTED_ATTEMPT_LIMIT_MINUTES)
    query = select(HciAssignment).where(
        HciAssignment.track == "exam",
        HciAssignment.status == "assigned",
        HciAssignment.reset_at.is_(None),
        HciAssignment.exam_request_id.is_not(None),
        HciAssignment.created_at <= cutoff,
    )
    if company_id is not None:
        query = query.where(HciAssignment.company_id == company_id)
    if employee_id is not None:
        query = query.where(HciAssignment.employee_id == employee_id)
    if attempt_id is not None:
        query = query.where(HciAssignment.id == attempt_id)
    query = (
        query.order_by(HciAssignment.created_at, HciAssignment.id)
        .limit(limit)
        .with_for_update(of=HciAssignment, skip_locked=True)
    )
    done = 0
    for attempt in list(db.scalars(query)):
        request = request_or_404(db, attempt.company_id, attempt.exam_request_id, lock=True)
        attempt.status = VOIDED_STATUS
        attempt.reset_at = current
        attempt.revision += 1
        revoke_codes(db, request, current)
        if request.status == "approved":
            request.revision += 1
        db.add(
            AuditLog(
                company_id=attempt.company_id,
                admin_user_id=None,
                action="assessment_exam_attempt_voided",
                entity_type="hci_assignment",
                entity_id=attempt.id,
                details={
                    "request_id": str(request.id),
                    "attempt_number": attempt.attempt_number,
                    "reason": "not_started_in_time",
                },
            )
        )
        done += 1
    if done:
        db.flush()
        if commit_changes:
            db.commit()
    return done


def request_or_404(db: Session, company_id: UUID, request_id: UUID, *, lock=False):
    query = select(AssessmentExamRequest).where(
        AssessmentExamRequest.id == request_id,
        AssessmentExamRequest.company_id == company_id,
    )
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    return row


def revoke_codes(db: Session, request: AssessmentExamRequest, current: datetime) -> None:
    for code in db.scalars(
        select(AssessmentExamCode).where(
            AssessmentExamCode.company_id == request.company_id,
            AssessmentExamCode.request_id == request.id,
            AssessmentExamCode.redeemed_at.is_(None),
            AssessmentExamCode.revoked_at.is_(None),
        )
    ):
        code.revoked_at = current


def cancel_request(
    db: Session, employee: Employee, request_id: UUID, expected_revision: int
) -> dict:
    row = request_or_404(db, employee.company_id, request_id, lock=True)
    if row.employee_id != employee.id:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    if row.status == "cancelled":
        return request_data(db, row, admin_view=False)
    revision_matches(row.revision, expected_revision)
    if row.status not in OPEN_STATUSES:
        raise ApiError("ASSESSMENT_REQUEST_CLOSED", "This request is already closed.", 409)
    if live_attempt(db, row.company_id, row.id) is not None:
        raise ApiError("ASSESSMENT_ATTEMPT_EXISTS", "This exam has already been opened.", 409)
    revoke_codes(db, row, now())
    row.status, row.revision = "cancelled", row.revision + 1
    commit(db)
    return request_data(db, row, admin_view=False)


# ---- admin: lists and decisions (L1, H1) ------------------------------------


def admin_requests(
    db: Session,
    access: AssessmentAccess,
    stage: str | None,
    team_id: UUID | None,
    page: int,
    page_size: int,
):
    company = access.admin.company_id
    query = admin_requests_query(access, stage, team_id).order_by(
        AssessmentExamRequest.created_at.desc(), AssessmentExamRequest.id
    )
    rows, meta = paged(db, query, page, page_size)
    return request_rows(db, company, [row[0] for row in rows], admin_view=access.is_hr), meta


def admin_requests_query(access: AssessmentAccess, stage: str | None, team_id: UUID | None):
    """The request list's rows (unordered), shared with the overview's counts."""
    access.require_leader_or_hr()
    company = access.admin.company_id
    query = select(AssessmentExamRequest).where(
        AssessmentExamRequest.company_id == company,
        # Spec 014: candidate exams are managed on the Candidates screens.
        AssessmentExamRequest.employee_id.not_in(non_staff_ids(company)),
    )
    if not access.is_hr:
        # A team leader sees only his own teams' requests waiting for him.
        if stage not in (None, "leader"):
            raise ApiError("ASSESSMENTS_HR_REQUIRED", "This list is for HR only.", 403)
        stage = "leader"
        query = query.where(AssessmentExamRequest.team_id.in_(access.leader_team_ids))
        if access.admin.employee_id is not None:
            query = query.where(AssessmentExamRequest.employee_id != access.admin.employee_id)
    if team_id is not None:
        access.require_team(team_id)
        query = query.where(AssessmentExamRequest.team_id == team_id)
    if stage is not None:
        query = query.where(AssessmentExamRequest.status.in_(STAGES[stage]))
    return query


def _decided_notice(db: Session, row: AssessmentExamRequest, approved: bool) -> None:
    assessment_notifications.notify(
        db,
        company_id=row.company_id,
        employee_id=row.employee_id,
        kind="exam_request_decided",
        title="Your exam request was approved" if approved else "Your exam request was declined",
        body="Open My assessments and press Take the exam. HR gives you a code to start it."
        if approved
        else "Open My assessments to see the reason.",
        link="/employee?view=assessments",
    )


def leader_decision(
    db: Session, access: AssessmentAccess, request_id: UUID, payload: ExamDecision
) -> dict:
    access.require("assessments.requests.leader_decide")
    row = request_or_404(db, access.admin.company_id, request_id, lock=True)
    if row.team_id not in access.leader_team_ids:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    if access.admin.employee_id is not None and access.admin.employee_id == row.employee_id:
        raise ApiError("ASSESSMENTS_FORBIDDEN", "You cannot decide your own exam request.", 403)
    revision_matches(row.revision, payload.expected_revision)
    if row.status != "pending_leader":
        raise ApiError(
            "ASSESSMENT_REQUEST_STAGE", "This request is not waiting for a leader decision.", 409
        )
    row.leader_admin_user_id, row.leader_decided_at = access.admin.id, now()
    if payload.approve:
        mode = db.scalar(
            select(HciInstrument.approval_mode).where(
                HciInstrument.id == row.instrument_id, HciInstrument.company_id == row.company_id
            )
        )
        # Approval mode "leader": the leader's approval is the last step.
        row.status = policy.after_leader_approval(mode or "leader_then_hr")
        if row.status == "approved":
            _decided_notice(db, row, True)
    else:
        row.status, row.decline_reason = "declined", payload.reason.strip()
        _decided_notice(db, row, False)
    row.revision += 1
    _log_decision(db, access, row, payload.approve, "leader")
    record_audit_log(
        db,
        access.admin,
        "assessment_exam_request_leader_decided",
        "assessment_exam_request",
        entity_id=row.id,
        details={"approved": payload.approve},
    )
    commit(db)
    return request_data(db, row, admin_view=False)


def _log_decision(
    db: Session, access: AssessmentAccess, row: AssessmentExamRequest, approve: bool, step: str
) -> None:
    """Spec 021: one Logs entry per request decision (ids only, never the reason)."""
    assessment_log.activity(
        db,
        "request_approved" if approve else "request_refused",
        company_id=row.company_id,
        summary=f"Request {'approved' if approve else 'refused'} ({step})",
        employee_id=row.employee_id,
        instrument_id=row.instrument_id,
        admin_user_id=access.admin.id,
        details={"request_id": str(row.id), "step": step},
    )


def hr_decision(
    db: Session, access: AssessmentAccess, request_id: UUID, payload: ExamDecision
) -> dict:
    access.require("assessments.requests.hr_decide")
    row = request_or_404(db, access.admin.company_id, request_id, lock=True)
    revision_matches(row.revision, payload.expected_revision)
    if row.status != "pending_hr":
        raise ApiError(
            "ASSESSMENT_REQUEST_STAGE", "This request is not waiting for an HR decision.", 409
        )
    if payload.approve:
        instrument = exam_instrument(db, row.company_id, row.instrument_id)
        if instrument is None:
            raise ApiError("ASSESSMENT_EXAM_UNAVAILABLE", "This exam is no longer available.", 409)
    row.hr_admin_user_id, row.hr_decided_at = access.admin.id, now()
    if payload.approve:
        row.status = "approved"
    else:
        row.status, row.decline_reason = "declined", payload.reason.strip()
    _decided_notice(db, row, payload.approve)
    row.revision += 1
    _log_decision(db, access, row, payload.approve, "hr")
    record_audit_log(
        db,
        access.admin,
        "assessment_exam_request_hr_decided",
        "assessment_exam_request",
        entity_id=row.id,
        details={"approved": payload.approve},
    )
    commit(db)
    return request_data(db, row, admin_view=True)


def direct_assign(db: Session, access: AssessmentAccess, payload: ExamDirectAssign) -> list[dict]:
    """Old direct-assign endpoint, kept as a thin wrapper (owner request 13 Dec).

    Creates an active ``assigned`` rule (source ``direct``) with a ``people``
    audience and delivers it now: one ``approved`` request per person, as before.
    Same validations, request keys, response shape and audit action as before.
    """
    from uuid import NAMESPACE_URL, uuid5

    from app.models.assessments import AssessmentAssignmentRule

    access.require("assessments.exams.assign")
    company = access.admin.company_id
    employee_ids = list(dict.fromkeys(payload.employee_ids))
    keys = {
        employee_id: f"{payload.request_key[:40]}:{employee_id}" for employee_id in employee_ids
    }
    previous = list(
        db.scalars(
            select(AssessmentExamRequest).where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.request_key.in_(list(keys.values())),
            )
        )
    )
    if previous:
        if len(previous) == len(keys) and all(
            row.instrument_id == payload.instrument_id and row.origin == "hr_assign"
            for row in previous
        ):
            return request_rows(db, company, previous, admin_view=True)
        raise ApiError("HCI_CONFLICT", "This request key was already used.", 409)
    instrument = exam_instrument(db, company, payload.instrument_id)
    if instrument is None or not published_version_ids(db, company, [instrument.id]):
        raise ApiError("ASSESSMENT_EXAM_UNAVAILABLE", "Choose a published exam.", 409)
    check_window(payload.available_from, payload.available_until, now())
    employees = list(
        db.scalars(
            select(Employee.id)
            .where(
                Employee.company_id == company,
                Employee.id.in_(employee_ids),
                Employee.status == "active",
            )
            .order_by(Employee.id)
        )
    )
    if len(employees) != len(employee_ids):
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Every employee must be active.", 404)
    if db.scalar(
        select(AssessmentExamRequest.id)
        .where(
            AssessmentExamRequest.company_id == company,
            AssessmentExamRequest.employee_id.in_(employee_ids),
            AssessmentExamRequest.instrument_id == instrument.id,
            AssessmentExamRequest.status.in_(OPEN_STATUSES),
        )
        .limit(1)
    ):
        raise _open_request_error()
    current = now()
    rule = AssessmentAssignmentRule(
        id=uuid5(NAMESPACE_URL, f"khaliduo:{company}:direct:{payload.request_key}"),
        company_id=company,
        instrument_id=instrument.id,
        audience={
            "include": [
                {
                    "conditions": [
                        {"type": "people", "employee_ids": [str(value) for value in employee_ids]}
                    ]
                }
            ],
            "exclude": [],
        },
        delivery="assigned",
        repeat="once",
        include_future=False,
        status="active",
        source="direct",
        created_by_admin_user_id=access.admin.id,
        reached_count=0,
        revision=1,
    )
    db.add(rule)
    db.flush()
    assessment_delivery.deliver(
        db, rule, instrument, current, request_key_for=lambda employee_id, _cycle: keys[employee_id]
    )
    assessment_delivery.refresh_reached(db, rule, instrument, current)
    apply_rule_window(db, rule, payload.available_from, payload.available_until)
    rows = list(
        db.scalars(
            select(AssessmentExamRequest)
            .where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.rule_id == rule.id,
            )
            .order_by(AssessmentExamRequest.employee_id)
        )
    )
    record_audit_log(
        db,
        access.admin,
        "assessment_rule_created",
        "assessment_assignment_rule",
        entity_id=rule.id,
        details={"source": "direct", "instrument_id": str(instrument.id), "count": len(rows)},
    )
    record_audit_log(
        db,
        access.admin,
        "assessment_exam_assigned",
        "hci_instrument",
        entity_id=instrument.id,
        entity_name=instrument.code,
        details={"employee_count": len(rows)},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise _open_request_error() from None
    return request_rows(db, company, rows, admin_view=True)


# ---- spec 022: availability window ------------------------------------------------


def check_window(available_from, available_until, current: datetime) -> None:
    problem = availability.window_problem(current, available_from, available_until)
    if problem:
        raise ApiError("ASSESSMENT_WINDOW_INVALID", problem, 422)


def apply_rule_window(db: Session, rule, available_from, available_until) -> int:
    """Put the window on the requests this rule has just created (flush only).

    Spec 022 (M6): the window is stored on the requests, not on the rule, so
    it is refused (422) for a rule that would deliver again later (a repeat,
    people who join later, or the rest left to the worker): those requests
    would have no window. Callers deliver everyone inline before this."""
    if available_from is None and available_until is None:
        return 0
    if rule.repeat != "once" or rule.include_future or rule.next_run_at is not None:
        raise ApiError(
            "ASSESSMENT_WINDOW_NOT_ALLOWED",
            "An availability window can only be set on a one-time assignment that is "
            "given to everyone now. Remove the window or assign the exam again later.",
            422,
        )
    rows = list(
        db.scalars(
            select(AssessmentExamRequest).where(
                AssessmentExamRequest.company_id == rule.company_id,
                AssessmentExamRequest.rule_id == rule.id,
            )
        )
    )
    for row in rows:
        row.available_from = utc(available_from)
        row.available_until = utc(available_until)
    db.flush()
    return len(rows)


def set_availability(
    db: Session, access: AssessmentAccess, request_id: UUID, available_from, available_until
) -> dict:
    """HR sets or clears the window of one request (409 once it was started)."""
    access.require_hr()
    company = access.admin.company_id
    row = request_or_404(db, company, request_id, lock=True)
    if row.status not in OPEN_STATUSES:
        raise ApiError("ASSESSMENT_REQUEST_CLOSED", "This request is already closed.", 409)
    live = live_attempt(db, company, row.id)
    if live is not None and live.status in ("in_progress", "submitted"):
        raise ApiError(
            "ASSESSMENT_ATTEMPT_STARTED", "This exam has started; its window can't change.", 409
        )
    current = now()
    check_window(available_from, available_until, current)
    before = {"from": iso(row.available_from), "until": iso(row.available_until)}
    row.available_from, row.available_until = utc(available_from), utc(available_until)
    row.revision += 1
    record_audit_log(
        db,
        access.admin,
        "assessment_exam_window_updated",
        "assessment_exam_request",
        entity_id=row.id,
        details={
            "before": before,
            "after": {"from": iso(row.available_from), "until": iso(row.available_until)},
        },
    )
    commit(db)
    return request_data(db, row, admin_view=True)


# ---- codes (spec 015: one code per employee) ------------------------------------


def _ready_requests(db: Session, company_id: UUID, employee_ids) -> dict[UUID, list[tuple]]:
    """Exams ready for a code now, per employee: approved requests (rules with
    delivery "assigned" create these too) with no live or submitted attempt,
    on an active, timed exam with a published version. Staff only."""
    ids = list(employee_ids)
    if not ids:
        return {}
    rows = db.execute(
        select(AssessmentExamRequest, HciInstrument)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .where(
            AssessmentExamRequest.company_id == company_id,
            AssessmentExamRequest.employee_id.in_(ids),
            AssessmentExamRequest.status == "approved",
            AssessmentExamRequest.id.not_in(_live_request_ids(company_id)),
            # Spec 022: a request outside its window is never put on a code.
            window_open_clause(now()),
            HciInstrument.company_id == company_id,
            HciInstrument.track == "exam",
            HciInstrument.is_active.is_(True),
            HciInstrument.time_limit_minutes > 0,
        )
        .order_by(AssessmentExamRequest.created_at, AssessmentExamRequest.id)
        .limit(50 * len(ids))
    ).all()
    published = published_version_ids(db, company_id, {row[1].id for row in rows})
    ready: dict[UUID, list[tuple]] = {}
    for request, instrument in rows:
        if instrument.id in published:
            ready.setdefault(request.employee_id, []).append((request, instrument))
    return ready


def _live_request_ids(company_id: UUID):
    """Requests holding a live or submitted attempt (reset and voided ones do not)."""
    return select(HciAssignment.exam_request_id).where(
        HciAssignment.company_id == company_id,
        HciAssignment.exam_request_id.is_not(None),
        HciAssignment.reset_at.is_(None),
    )


def _active_codes(db: Session, company_id: UUID, employee_ids, current: datetime) -> dict:
    """Latest unused, unrevoked, unexpired spec 015 code expiry per employee."""
    ids = list(employee_ids)
    if not ids:
        return {}
    found: dict[UUID, datetime] = {}
    for employee_id, expires_at in db.execute(
        select(AssessmentExamCode.employee_id, AssessmentExamCode.expires_at)
        .where(
            AssessmentExamCode.company_id == company_id,
            AssessmentExamCode.employee_id.in_(ids),
            AssessmentExamCode.request_id.is_(None),
            AssessmentExamCode.redeemed_at.is_(None),
            AssessmentExamCode.revoked_at.is_(None),
            AssessmentExamCode.expires_at > current,
        )
        .order_by(AssessmentExamCode.expires_at.desc())
    ):
        found.setdefault(employee_id, expires_at)
    return found


def ready_for_code_query(company: UUID, search: str | None):
    """Employees with an exam ready for a code (unordered), shared with the overview."""
    ready_people = (
        select(AssessmentExamRequest.employee_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .where(
            AssessmentExamRequest.company_id == company,
            AssessmentExamRequest.status == "approved",
            AssessmentExamRequest.id.not_in(_live_request_ids(company)),
            window_open_clause(now()),
            HciInstrument.company_id == company,
            HciInstrument.track == "exam",
            HciInstrument.is_active.is_(True),
            HciInstrument.time_limit_minutes > 0,
            HciInstrument.id.in_(
                select(HciContentVersion.instrument_id).where(
                    HciContentVersion.company_id == company,
                    HciContentVersion.status == "published",
                )
            ),
        )
    )
    query = select(Employee).where(
        Employee.company_id == company,
        # Active staff only: candidates sign in with their password, no code.
        Employee.status == "active",
        Employee.id.in_(ready_people),
    )
    if search and search.strip():
        pattern = f"%{search.strip().lower()}%"
        query = query.where(
            or_(
                func.lower(Employee.name).like(pattern),
                func.lower(Employee.email).like(pattern),
                func.lower(Employee.employee_code).like(pattern),
            )
        )
    return query


def ready_for_code(
    db: Session, access: AssessmentAccess, search: str | None, page: int, page_size: int
):
    """HR "Codes & sessions": employees with at least one exam ready for a code."""
    access.require("assessments.codes.reveal")
    company = access.admin.company_id
    query = ready_for_code_query(company, search)
    rows, meta = paged(db, query.order_by(Employee.name, Employee.id), page, page_size)
    people = [row[0] for row in rows]
    ids = [person.id for person in people]
    ready = _ready_requests(db, company, ids)
    current = now()
    codes = _active_codes(db, company, ids, current)
    team_ids = {person.primary_team_id for person in people if person.primary_team_id}
    teams = (
        dict(
            db.execute(
                select(Team.id, Team.name).where(Team.company_id == company, Team.id.in_(team_ids))
            ).all()
        )
        if team_ids
        else {}
    )
    return [
        {
            "employee_id": str(person.id),
            "name": person.name,
            "team": teams.get(person.primary_team_id),
            "exams": [
                {
                    "request_id": str(request.id),
                    "title": instrument.title,
                    # Spec 021: HR may exempt it from the forced submit before open.
                    "exit_limit": None
                    if request.exit_exempt_at is not None
                    or instrument.assessment_kind not in bank_rules.EXIT_LIMIT_KINDS
                    else instrument.exam_exit_limit,
                    "exit_exempt": request.exit_exempt_at is not None,
                    **window_fields(request, current),
                }
                for request, instrument in ready.get(person.id, [])
            ],
            "active_code_expires_at": iso(codes.get(person.id)),
        }
        for person in people
    ], meta


def reveal_employee_code(db: Session, access: AssessmentAccess, employee_id: UUID) -> dict:
    """One code covering every exam ready for this employee now (15 minutes, one use).

    Revokes his earlier unused codes. Exams made ready later are not on it."""
    access.require("assessments.codes.reveal")
    company = access.admin.company_id
    employee = db.scalar(
        select(Employee)
        .where(Employee.id == employee_id, Employee.company_id == company)
        .with_for_update()
    )
    if employee is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    if employee.status == candidate_rules.CANDIDATE_STATUS:
        raise ApiError(
            "EXAM_CODE_NOT_FOR_CANDIDATES",
            "Candidates sign in with their password; they need no code.",
            409,
        )
    ready = _ready_requests(db, company, [employee.id]).get(employee.id, [])
    if employee.status != "active" or not ready:
        raise ApiError("EXAM_NOTHING_READY", "No exam is ready for this person.", 409)
    current = now()
    for earlier in db.scalars(
        select(AssessmentExamCode).where(
            AssessmentExamCode.company_id == company,
            AssessmentExamCode.employee_id == employee.id,
            AssessmentExamCode.redeemed_at.is_(None),
            AssessmentExamCode.revoked_at.is_(None),
        )
    ):
        earlier.revoked_at = current
    code = new_exam_code()
    row = AssessmentExamCode(
        company_id=company,
        request_id=None,
        employee_id=employee.id,
        instrument_id=None,
        code_hash=exam_code_hash(code, company),
        revealed_by_admin_user_id=access.admin.id,
        revealed_at=current,
        expires_at=exam_codes.expires_at(current),
    )
    db.add(row)
    db.flush()
    for request, _ in ready:
        db.add(AssessmentExamCodeRequest(company_id=company, code_id=row.id, request_id=request.id))
    record_audit_log(
        db,
        access.admin,
        "assessment_exam_code_revealed",
        "employee",
        entity_id=employee.id,
        details={"exams": len(ready)},
    )
    assessment_log.activity(
        db,
        "code_revealed",
        company_id=company,
        summary=f"Code revealed for {len(ready)} exam(s)",
        employee_id=employee.id,
        admin_user_id=access.admin.id,
        details={"exams": len(ready)},
    )
    commit(db)
    return {
        "code": code,
        "expires_at": iso(row.expires_at),
        "exams": [
            {"request_id": str(request.id), "title": instrument.title}
            for request, instrument in ready
        ],
    }


# ---- sessions and reset (H2) -------------------------------------------------


def _session_state(attempt: HciAssignment | None) -> str:
    if attempt is None or attempt.status == "assigned":
        return "waiting"
    if attempt.status == "in_progress":
        return "in_progress"
    if attempt.result_released_at:
        return "released"
    # Test result_release = hr_review: scored, waiting for HR to release it.
    return "held_for_review" if attempt.result_held_at else "awaiting_marking"


def session_rows(db: Session, company_id: UUID, pairs) -> list[dict]:
    if not pairs:
        return []
    requests = [request for request, _ in pairs]
    employees = dict(
        db.execute(
            select(Employee.id, Employee.name).where(
                Employee.company_id == company_id,
                Employee.id.in_({row.employee_id for row in requests}),
            )
        ).all()
    )
    instruments = {
        row.id: row
        for row in db.scalars(
            select(HciInstrument).where(
                HciInstrument.company_id == company_id,
                HciInstrument.id.in_({row.instrument_id for row in requests}),
            )
        )
    }
    resets: dict[UUID, list] = {}
    for reset, admin_name in db.execute(
        select(AssessmentAttemptReset, AdminUser.name)
        .join(AdminUser, AdminUser.id == AssessmentAttemptReset.reset_by_admin_user_id)
        .where(
            AssessmentAttemptReset.company_id == company_id,
            AssessmentAttemptReset.request_id.in_([row.id for row in requests]),
        )
        .order_by(AssessmentAttemptReset.created_at)
        .limit(1000)
    ):
        resets.setdefault(reset.request_id, []).append(
            {"at": iso(reset.created_at), "by": admin_name, "reason": reset.reason}
        )
    # Codes that were redeemed but never started are voided by the system.
    for request_id, voided_at in db.execute(
        select(HciAssignment.exam_request_id, HciAssignment.reset_at)
        .where(
            HciAssignment.company_id == company_id,
            HciAssignment.exam_request_id.in_([row.id for row in requests]),
            HciAssignment.status == VOIDED_STATUS,
        )
        .limit(1000)
    ):
        resets.setdefault(request_id, []).append(
            {
                "at": iso(voided_at),
                "by": None,
                "reason": "Code closed: the exam was not started within 15 minutes.",
            }
        )
    for entries in resets.values():
        entries.sort(key=lambda entry: entry["at"] or "")
    output = []
    for request, attempt in pairs:
        instrument = instruments.get(request.instrument_id)
        output.append(
            {
                "attempt_id": str(attempt.id) if attempt else None,
                "request_id": str(request.id),
                "employee": {
                    "id": str(request.employee_id),
                    "name": employees.get(request.employee_id, ""),
                },
                "exam": {
                    "code": instrument.code if instrument else "",
                    "title": instrument.title if instrument else "",
                    "level": instrument.level if instrument else None,
                },
                # Spec 015: exam devices are gone; kept for older readers.
                "device": None,
                "state": _session_state(attempt),
                "started_at": iso(attempt.started_at) if attempt else None,
                "deadline": iso(attempt.deadline) if attempt else None,
                "submitted_at": iso(attempt.submitted_at) if attempt else None,
                "attempt_number": attempt.attempt_number if attempt else 0,
                "resets": resets.get(request.id, []),
                "revision": attempt.revision if attempt else request.revision,
            }
        )
    return output


def _session_person(session: AssessmentExamStationSession, status: str) -> str:
    if session.person:
        return session.person
    return "candidate" if status == candidate_rules.CANDIDATE_STATUS else "employee"


def _exams_left(db: Session, company_id: UUID, sessions: list[tuple]) -> dict[UUID, int]:
    """Exams not yet taken per session: the code's list (employee) or every
    assigned exam (candidate). An employee without a code has none yet."""
    code_ids = {row.exam_code_id for row, person in sessions if person == "employee"} - {None}
    by_code: dict[UUID, set] = {}
    if code_ids:
        for code_id, request_id in db.execute(
            select(AssessmentExamCodeRequest.code_id, AssessmentExamCodeRequest.request_id).where(
                AssessmentExamCodeRequest.company_id == company_id,
                AssessmentExamCodeRequest.code_id.in_(code_ids),
            )
        ):
            by_code.setdefault(code_id, set()).add(request_id)
    candidates = {row.employee_id for row, person in sessions if person == "candidate"}
    by_candidate: dict[UUID, set] = {}
    if candidates:
        for employee_id, request_id in db.execute(
            select(AssessmentExamRequest.employee_id, AssessmentExamRequest.id).where(
                AssessmentExamRequest.company_id == company_id,
                AssessmentExamRequest.employee_id.in_(candidates),
                AssessmentExamRequest.status == "approved",
            )
        ):
            by_candidate.setdefault(employee_id, set()).add(request_id)
    wanted = set().union(*by_code.values(), *by_candidate.values())
    open_ids = (
        set(
            db.scalars(
                select(AssessmentExamRequest.id).where(
                    AssessmentExamRequest.company_id == company_id,
                    AssessmentExamRequest.id.in_(wanted),
                    AssessmentExamRequest.status == "approved",
                    AssessmentExamRequest.id.not_in(
                        select(HciAssignment.exam_request_id).where(
                            HciAssignment.company_id == company_id,
                            HciAssignment.exam_request_id.in_(wanted),
                            HciAssignment.reset_at.is_(None),
                            HciAssignment.status == "submitted",
                        )
                    ),
                )
            )
        )
        if wanted
        else set()
    )
    # Spec 022: an own-device session has no code; its list is what is ready now.
    own_device = {row.employee_id for row, person in sessions if row.access == "own_device"}
    ready_now = _ready_requests(db, company_id, own_device) if own_device else {}
    left = {}
    for row, person in sessions:
        if row.access == "own_device" and person == "employee":
            left[row.id] = len(ready_now.get(row.employee_id, []))
            continue
        requests = (
            by_candidate.get(row.employee_id, set())
            if person == "candidate"
            else by_code.get(row.exam_code_id, set())
        )
        left[row.id] = len(requests & open_ids)
    return left


def _running(db: Session, company_id: UUID, attempt_ids) -> dict[UUID, dict]:
    ids = [value for value in attempt_ids if value]
    if not ids:
        return {}
    return {
        attempt_id: {"title": title, "deadline": iso(deadline)}
        for attempt_id, title, deadline in db.execute(
            select(HciAssignment.id, HciInstrument.title, HciAssignment.deadline)
            .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
            .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
            .where(
                HciAssignment.company_id == company_id,
                HciAssignment.id.in_(ids),
                HciAssignment.status == "in_progress",
                HciAssignment.reset_at.is_(None),
                AssessmentExamRequest.company_id == company_id,
                HciInstrument.company_id == company_id,
            )
        )
    }


def _ready(db: Session, company_id: UUID, attempt_ids) -> dict[UUID, dict]:
    """Spec 021: exams opened but not started, where HR may still exempt the
    attempt from the forced submit ("No forced submit for this attempt")."""
    ids = [value for value in attempt_ids if value]
    if not ids:
        return {}
    return {
        attempt_id: {
            "attempt_id": str(attempt_id),
            "title": title,
            "exit_limit": limit,
            "exit_exempt": exempt_at is not None,
            "revision": revision,
        }
        for attempt_id, title, limit, exempt_at, revision in db.execute(
            select(
                HciAssignment.id,
                HciInstrument.title,
                HciAssignment.exit_limit,
                HciAssignment.exit_exempt_at,
                HciAssignment.revision,
            )
            .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
            .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
            .where(
                HciAssignment.company_id == company_id,
                HciAssignment.id.in_(ids),
                HciAssignment.status == "assigned",
                HciAssignment.reset_at.is_(None),
                AssessmentExamRequest.company_id == company_id,
                HciInstrument.company_id == company_id,
            )
        )
    }


def exam_sessions(db: Session, access: AssessmentAccess, page: int, page_size: int):
    """HR "Codes & sessions": the active exam sessions, newest first."""
    access.require("assessments.codes.reveal")
    company = access.admin.company_id
    query = (
        select(AssessmentExamStationSession, Employee.name, Employee.status)
        .join(Employee, Employee.id == AssessmentExamStationSession.employee_id)
        .where(
            AssessmentExamStationSession.company_id == company,
            AssessmentExamStationSession.ended_at.is_(None),
            AssessmentExamStationSession.expires_at > now(),
            Employee.company_id == company,
        )
        .order_by(AssessmentExamStationSession.created_at.desc(), AssessmentExamStationSession.id)
    )
    rows, meta = paged(db, query, page, page_size)
    sessions = [(row, _session_person(row, status)) for row, _, status in rows]
    left = _exams_left(db, company, sessions)
    running = _running(db, company, [row.attempt_id for row, _ in sessions])
    ready = _ready(db, company, [row.attempt_id for row, _ in sessions])
    names = {row.id: name for row, name, _ in rows}
    device_ids = {row.tracker_device_id for row, _ in sessions if row.tracker_device_id}
    device_names = (
        dict(
            db.execute(
                select(Device.id, Device.device_name).where(
                    Device.company_id == company, Device.id.in_(device_ids)
                )
            ).all()
        )
        if device_ids
        else {}
    )
    return [
        {
            "session_id": str(row.id),
            "employee_id": str(row.employee_id),
            "name": names[row.id],
            "person": person,
            "exams_left": left.get(row.id, 0),
            "started_at": iso(row.created_at),
            "expires_at": iso(row.expires_at),
            "running": running.get(row.attempt_id),
            "ready": ready.get(row.attempt_id),
            # Spec 022: "own_device" (tracker, no code) or "code" (HR code / candidate).
            "access": row.access or "code",
            "device_name": device_names.get(row.tracker_device_id),
        }
        for row, person in sessions
    ], meta


def close_session(db: Session, access: AssessmentAccess, session_id: UUID) -> dict:
    """HR ends one exam session. For an employee the code's list ends with it
    (a later sign-in never carries it over). A running attempt keeps its
    answers and deadline; it is submitted at the deadline as usual."""
    access.require("assessments.codes.reveal")
    company = access.admin.company_id
    row = db.scalar(
        select(AssessmentExamStationSession)
        .where(
            AssessmentExamStationSession.id == session_id,
            AssessmentExamStationSession.company_id == company,
        )
        .with_for_update()
    )
    if row is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    if row.ended_at is None:
        row.ended_at, row.end_reason = now(), "closed"
        record_audit_log(
            db,
            access.admin,
            "exam_session_closed",
            "assessment_exam_station_session",
            entity_id=row.id,
            details={"employee_id": str(row.employee_id), "person": row.person},
        )
        commit(db)
    return {"closed": True}


def end_station_sessions(db: Session, company_id: UUID, reason: str, *, attempt_id=None) -> None:
    """End open exam sessions bound to an attempt."""
    conditions = [
        AssessmentExamStationSession.company_id == company_id,
        AssessmentExamStationSession.ended_at.is_(None),
    ]
    if attempt_id is not None:
        conditions.append(AssessmentExamStationSession.attempt_id == attempt_id)
    current = now()
    for session in db.scalars(select(AssessmentExamStationSession).where(*conditions)):
        session.ended_at, session.end_reason = current, reason


def reset_attempt(
    db: Session, access: AssessmentAccess, attempt_id: UUID, payload: AttemptReset
) -> dict:
    access.require("assessments.attempts.reset")
    company = access.admin.company_id
    attempt = db.scalar(
        select(HciAssignment)
        .where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == company,
            HciAssignment.track == "exam",
            HciAssignment.exam_request_id.is_not(None),
        )
        .with_for_update()
    )
    if attempt is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    request = request_or_404(db, company, attempt.exam_request_id, lock=True)
    if attempt.reset_at is not None:
        raise ApiError("ASSESSMENT_ATTEMPT_RESET", "This attempt was already reset.", 409)
    revision_matches(attempt.revision, payload.expected_revision)
    current = now()
    # The attempt row, its answers and result are kept; reset_at only frees the
    # approval for a new attempt and removes it from pass/level computations.
    attempt.reset_at = current
    attempt.revision += 1
    db.add(
        AssessmentAttemptReset(
            company_id=company,
            attempt_id=attempt.id,
            request_id=request.id,
            reset_by_admin_user_id=access.admin.id,
            reason=payload.reason,
        )
    )
    end_station_sessions(db, company, "reset", attempt_id=attempt.id)
    revoke_codes(db, request, current)
    request.status, request.revision = "approved", request.revision + 1
    record_audit_log(
        db,
        access.admin,
        "assessment_exam_attempt_reset",
        "hci_assignment",
        entity_id=attempt.id,
        details={"request_id": str(request.id), "attempt_number": attempt.attempt_number},
    )
    assessment_log.activity(
        db,
        "attempt_reset",
        company_id=company,
        summary=f"Attempt {attempt.attempt_number} reset",
        employee_id=attempt.employee_id,
        attempt_id=attempt.id,
        instrument_id=request.instrument_id,
        admin_user_id=access.admin.id,
        details={"request_id": str(request.id)},
    )
    commit(db)
    return session_rows(db, company, [(request, None)])[0]
