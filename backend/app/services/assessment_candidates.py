"""Spec 014/015 — candidates: create, edit, exams, password, outcome, deletion.

Owner: agent A. Contract: specs/014-candidate-assessments/contracts.md section 3.

A candidate is an ``employees`` row with status ``candidate`` plus one
``assessment_candidates`` row. He is not staff: no portal password, no team
membership until hired, and he signs in only at /exam with a temporary
password whose bcrypt hash lives on the candidate row (spec 015: no candidate
code; the password alone opens his exam list).

Rules kept here (all enforced on the server):
- HR / General Admin manage candidates. A team leader reads only candidates
  whose applied team is one of his teams; HR-only fields are omitted for him.
- The temporary password is returned once in the HTTP response and are never logged, emailed, audited or stored in plain
  text. Audit entries name the action, the actor and the candidate only.
- No notification or email is ever created for a candidate. Hiring sends the
  normal employee invitation, because he is then an employee.
- Personal details, attempts and results are deleted at ``delete_after``
  (one transaction per candidate), never for a hired candidate.
"""

import math
from datetime import date, datetime
from uuid import UUID

from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, undefer

from app.application.ports.runtime import TaskScheduler
from app.core.assessment_secrets import new_candidate_password
from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.security import hash_password
from app.domain.assessments import candidates as rules
from app.models import AdminUser, AuditLog, Employee, TaskNotification, Team, TeamMember
from app.models.assessments import (
    AssessmentAttemptReset,
    AssessmentCandidate,
    AssessmentCandidateCode,
    AssessmentDevPlan,
    AssessmentEmployeeSetting,
    AssessmentExamCode,
    AssessmentExamRequest,
    AssessmentExamStationSession,
    AssessmentItemMark,
    AssessmentLogEvent,
    AssessmentMarkSuggestion,
    AssessmentProblemReport,
)
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment, HciDevelopmentAction, HciNotification
from app.models.hci_response_asset import HciResponseAsset
from app.schemas.assessment_candidates import (
    CandidateCreate,
    CandidateExamsAdd,
    CandidateExtend,
    CandidateOutcomeInput,
    CandidateUpdate,
)
from app.services import assessment_exams as core
from app.services import assessment_delivery, assessment_log, assessment_people
from app.services import assessment_results as results
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, paged, revision_matches

ENTITY = "assessment_candidate"
LIST_STATUSES = ("open", "hired", "not_hired", "all")
EXAM_REQUEST_STATUSES = ("approved", "completed")
CODE_SCAN_LIMIT = 5000
SEQUENCE_RETRIES = 5
DELETE_BATCH_LIMIT = 20


# ---- errors -------------------------------------------------------------------


def _not_found() -> ApiError:
    # Also for a leader outside scope: another team's candidate is not confirmed.
    return ApiError("CANDIDATE_NOT_FOUND", "Candidate not found.", 404)


def _decided() -> ApiError:
    return ApiError("CANDIDATE_DECIDED", "An outcome was already recorded for this candidate.", 409)


def _forbidden() -> ApiError:
    return ApiError(
        "ASSESSMENTS_FORBIDDEN", "You do not have access to this assessment action.", 403
    )


def _require_hr(access: AssessmentAccess) -> None:
    if not access.is_hr:
        raise _forbidden()


def _require_reader(access: AssessmentAccess) -> None:
    # Owner decision 2026-12-13: candidates are HR only. A team leader no
    # longer sees the list, a candidate's page or his results.
    if not access.is_hr:
        raise _forbidden()


# ---- lookups -------------------------------------------------------------------


def _load(
    db: Session, access: AssessmentAccess, candidate_id: UUID, *, lock: bool = False
) -> tuple[Employee, AssessmentCandidate]:
    """The candidate (by his employee id) inside the caller's company and scope."""
    company = access.admin.company_id
    query = (
        select(Employee, AssessmentCandidate)
        .join(AssessmentCandidate, AssessmentCandidate.employee_id == Employee.id)
        .where(
            Employee.id == candidate_id,
            Employee.company_id == company,
            AssessmentCandidate.company_id == company,
        )
    )
    if lock:
        query = query.with_for_update(of=AssessmentCandidate)
    found = db.execute(query).first()
    if found is None:
        raise _not_found()
    employee, candidate = found
    if not access.is_hr and candidate.applied_team_id not in access.leader_team_ids:
        raise _not_found()
    return employee, candidate


def _active_team(db: Session, company_id: UUID, team_id: UUID | None) -> Team | None:
    if team_id is None:
        return None
    team = db.scalar(
        select(Team).where(
            Team.id == team_id, Team.company_id == company_id, Team.status == "active"
        )
    )
    if team is None:
        raise ApiError("CANDIDATE_TEAM_INVALID", "Choose an active team.", 422)
    return team


def _email_taken(
    db: Session, company_id: UUID, email: str, *, except_employee_id: UUID | None = None
) -> None:
    """Refuse an email already used by an employee, a candidate or an admin user.

    Admin users count too: portal and identity checks match employees by email,
    so a candidate with an admin's email would block that admin's portal login.
    """
    query = select(Employee).where(
        Employee.company_id == company_id, func.lower(Employee.email) == email
    )
    if except_employee_id is not None:
        query = query.where(Employee.id != except_employee_id)
    owner = db.scalar(query.limit(1))
    if owner is not None:
        record = db.scalar(
            select(AssessmentCandidate).where(
                AssessmentCandidate.company_id == company_id,
                AssessmentCandidate.employee_id == owner.id,
            )
        )
        if owner.status == rules.CANDIDATE_STATUS and record is not None:
            if record.outcome is None:
                message = "This email belongs to another open candidate."
            elif record.delete_after is not None:
                until = core.utc(record.delete_after).date().isoformat()
                message = (
                    "This email belongs to a past candidate whose record is kept "
                    f"until {until}. It can be used again after that date."
                )
            else:
                message = "This email belongs to a past candidate."
        else:
            message = "This email already belongs to an employee."
        raise ApiError("CANDIDATE_EMAIL_TAKEN", message, 409)
    if db.scalar(
        select(AdminUser.id)
        .where(AdminUser.company_id == company_id, func.lower(AdminUser.email) == email)
        .limit(1)
    ):
        raise ApiError("CANDIDATE_EMAIL_TAKEN", "This email already belongs to an admin user.", 409)


def _exam_instruments(db: Session, company_id: UUID, instrument_ids) -> list[HciInstrument]:
    """Published exam-track tests with a time limit, in the order given."""
    ids = list(dict.fromkeys(instrument_ids))
    if not ids:
        return []
    found = {
        row.id: row
        for row in db.scalars(
            select(HciInstrument).where(
                HciInstrument.company_id == company_id,
                HciInstrument.id.in_(ids),
                HciInstrument.track == "exam",
                HciInstrument.is_active.is_(True),
            )
        )
    }
    published = core.published_version_ids(db, company_id, list(found))
    if set(ids) - (set(found) & set(published)):
        raise ApiError("ASSESSMENT_EXAM_UNAVAILABLE", "Choose published exams only.", 409)
    if any(not found[value].time_limit_minutes for value in ids):
        raise ApiError(
            "ASSESSMENT_TIME_LIMIT_REQUIRED", "Every chosen exam needs a time limit.", 409
        )
    return [found[value] for value in ids]


def _schedule_deletion(candidate: AssessmentCandidate) -> None:
    candidate.delete_after = rules.delete_after(
        outcome=candidate.outcome,
        outcome_at=core.utc(candidate.outcome_at),
        account_expires_at=core.utc(candidate.account_expires_at),
        retention_months=settings.candidate_retention_months,
    )


def refusal(candidate: AssessmentCandidate, employee_status: str, now: datetime):
    """``candidates.sign_in_refusal`` for a stored candidate (None = may sign in)."""
    return rules.sign_in_refusal(
        rules.SignInState(
            status=employee_status,
            outcome=candidate.outcome,
            account_expires_at=core.utc(candidate.account_expires_at),
            has_password=bool(candidate.temp_password_hash),
        ),
        now,
    )


# ---- serialization ------------------------------------------------------------


def _days_left(expires_at: datetime, now: datetime) -> int:
    seconds = (core.utc(expires_at) - now).total_seconds()
    return max(0, math.ceil(seconds / 86400))


def _taken_condition():
    return and_(HciAssignment.reset_at.is_(None), HciAssignment.status == "submitted")


def _rows(
    db: Session, company_id: UUID, pairs: list[tuple[Employee, AssessmentCandidate]], hr: bool
) -> list[dict]:
    if not pairs:
        return []
    employee_ids = [employee.id for employee, _ in pairs]
    assigned = dict(
        db.execute(
            select(AssessmentExamRequest.employee_id, func.count(AssessmentExamRequest.id))
            .where(
                AssessmentExamRequest.company_id == company_id,
                AssessmentExamRequest.employee_id.in_(employee_ids),
                AssessmentExamRequest.status.in_(EXAM_REQUEST_STATUSES),
            )
            .group_by(AssessmentExamRequest.employee_id)
        ).all()
    )
    done = dict(
        db.execute(
            select(
                AssessmentExamRequest.employee_id,
                func.count(func.distinct(AssessmentExamRequest.id)),
            )
            .join(HciAssignment, HciAssignment.exam_request_id == AssessmentExamRequest.id)
            .where(
                AssessmentExamRequest.company_id == company_id,
                HciAssignment.company_id == company_id,
                AssessmentExamRequest.employee_id.in_(employee_ids),
                AssessmentExamRequest.status.in_(EXAM_REQUEST_STATUSES),
                _taken_condition(),
            )
            .group_by(AssessmentExamRequest.employee_id)
        ).all()
    )
    team_ids = {candidate.applied_team_id for _, candidate in pairs if candidate.applied_team_id}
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
    current = core.now()
    output = []
    for employee, candidate in pairs:
        row = {
            "id": str(employee.id),
            "name": employee.name,
            "position": candidate.position,
            "applied_team": {
                "id": str(candidate.applied_team_id),
                "name": teams.get(candidate.applied_team_id, ""),
            }
            if candidate.applied_team_id
            else None,
            "interview_date": candidate.interview_date.isoformat()
            if candidate.interview_date
            else None,
            "exams_done": int(done.get(employee.id, 0)),
            "exams_assigned": int(assigned.get(employee.id, 0)),
            "account_expires_at": core.iso(candidate.account_expires_at),
            "days_left": _days_left(candidate.account_expires_at, current),
            "outcome": candidate.outcome,
            "outcome_at": core.iso(candidate.outcome_at),
            "created_at": core.iso(candidate.created_at),
        }
        if hr:
            row.update(
                {
                    "email": employee.email,
                    "phone": candidate.phone,
                    "employee_code": employee.employee_code,
                    "delete_after": core.iso(candidate.delete_after),
                    "revision": candidate.revision,
                }
            )
        output.append(row)
    return output


def _exam_state(live: HciAssignment | None, voided: bool) -> str:
    if live is None:
        return "voided" if voided else "not_started"
    if live.status == "assigned":
        return "opened"
    if live.status == "in_progress":
        return "in_progress"
    return "released" if live.result_released_at is not None else "awaiting_marking"


def _score_text(value) -> str | None:
    """Scores as text with one decimal ("8.5" out of 10), as the web contract says."""
    return None if value is None else f"{float(value):.1f}"


def _exams(db: Session, employee: Employee, hr: bool, decided: bool) -> list[dict]:
    company = employee.company_id
    requests = list(
        db.scalars(
            select(AssessmentExamRequest)
            .where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.employee_id == employee.id,
                AssessmentExamRequest.status.in_(EXAM_REQUEST_STATUSES),
            )
            .order_by(AssessmentExamRequest.created_at, AssessmentExamRequest.id)
            .limit(100)
        )
    )
    if not requests:
        return []
    attempts: dict[UUID, list[HciAssignment]] = {}
    for attempt in db.scalars(
        select(HciAssignment)
        .options(undefer(HciAssignment.encrypted_result))
        .where(
            HciAssignment.company_id == company,
            HciAssignment.employee_id == employee.id,
            HciAssignment.exam_request_id.in_([row.id for row in requests]),
        )
        .order_by(HciAssignment.created_at)
        .limit(1000)
    ):
        attempts.setdefault(attempt.exam_request_id, []).append(attempt)
    instruments = {
        row.id: row
        for row in db.scalars(
            select(HciInstrument).where(
                HciInstrument.company_id == company,
                HciInstrument.id.in_({row.instrument_id for row in requests}),
            )
        )
    }
    subjects = core.subject_names(db, company, [row.subject_id for row in instruments.values()])
    output = []
    for request in requests:
        rows = attempts.get(request.id, [])
        live = next((row for row in reversed(rows) if row.reset_at is None), None)
        voided = any(row.status == core.VOIDED_STATUS for row in rows)
        only_voided = all(row.status == core.VOIDED_STATUS for row in rows)
        instrument = instruments.get(request.instrument_id)
        subject = subjects.get(instrument.subject_id) if instrument else None
        released = live is not None and live.result_released_at is not None
        result = results.result_of(live) if released else {}
        output.append(
            {
                "request_id": str(request.id),
                "instrument_id": str(request.instrument_id),
                "title": instrument.title if instrument else "",
                "code": instrument.code if instrument else "",
                "subject": subject.name if subject else None,
                "level": instrument.level if instrument else None,
                "time_limit_minutes": instrument.time_limit_minutes if instrument else None,
                "state": _exam_state(live, voided),
                "attempt_id": str(live.id) if live else None,
                "submitted_at": core.iso(live.submitted_at) if live else None,
                # Spec 021 (HR only): why it was submitted, and HR's exemption.
                "submit_reason": live.submit_reason if live else None,
                "forced": bool(live and live.submit_reason == "forced"),
                "exit_exempt": (live.exit_exempt_at if live else request.exit_exempt_at)
                is not None,
                "score_total": _score_text(live.score_total) if released else None,
                "passed": live.passed if released else None,
                "sections": [
                    {"name": section["name"], "score": _score_text(section.get("score"))}
                    for section in result.get("sections", [])
                ],
                "can_remove": bool(
                    hr and not decided and request.status == "approved" and only_voided
                ),
            }
        )
    return output


def _detail(
    db: Session,
    access: AssessmentAccess,
    employee: Employee,
    candidate: AssessmentCandidate,
    *,
    hr: bool,
) -> dict:
    data = _rows(db, employee.company_id, [(employee, candidate)], hr)[0]
    data["exams"] = _exams(db, employee, hr, candidate.outcome is not None)
    # Spec 013/014 unified per-person table (same rows as the employee profile tab).
    data["assessments"] = assessment_people.person_rows(
        db,
        access,
        employee,
        removable={row["request_id"] for row in data["exams"] if row["can_remove"]},
    )
    if hr:
        data["password_issued_at"] = core.iso(candidate.password_issued_at)
        data["can_sign_in"] = refusal(candidate, employee.status, core.now()) is None
    return data


def _audit(
    db: Session,
    access: AssessmentAccess,
    action: str,
    employee: Employee,
    details: dict | None = None,
) -> None:
    # entity_name is the CAND code, never the person's name or email: audit rows
    # outlive the scheduled deletion of his personal details.
    record_audit_log(
        db,
        access.admin,
        action,
        ENTITY,
        entity_id=employee.id,
        entity_name=employee.employee_code,
        details=details,
    )


# ---- list, options, detail ---------------------------------------------------------


# Spec 019 part C: longest created-date period (as the Results list).
MAX_LIST_DAYS = 366
# Spec 019 part C: sort keys of the Candidates list (stable tiebreak: id).
LIST_SORTS = {
    "created_at": AssessmentCandidate.created_at,
    "name": func.lower(Employee.name),
    "interview_date": AssessmentCandidate.interview_date,
    "expires_at": AssessmentCandidate.account_expires_at,
}


def list_candidates(
    db: Session,
    access: AssessmentAccess,
    status: str,
    search: str | None,
    page: int,
    page_size: int,
    *,
    team_id: UUID | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    sort: str = "created_at",
    direction: str = "desc",
):
    """HR's candidates. ``team_id`` is the team applied to; ``date_from`` /
    ``date_to`` the created day in the company zone (inclusive). Rows without
    an interview date sort last whatever the direction."""
    _require_reader(access)
    if status not in LIST_STATUSES:
        raise ApiError("VALIDATION_ERROR", "Unknown candidate status filter.", 422)
    if sort not in LIST_SORTS or direction not in ("asc", "desc"):
        raise ApiError("VALIDATION_ERROR", "Unknown sort.", 422)
    if date_from and date_to and date_from > date_to:
        raise ApiError("VALIDATION_ERROR", "date_from must not be after date_to.", 400)
    if date_from and date_to and (date_to - date_from).days + 1 > MAX_LIST_DAYS:
        raise ApiError(
            "VALIDATION_ERROR", f"The period can cover at most {MAX_LIST_DAYS} days.", 400
        )
    company = access.admin.company_id
    query = (
        select(Employee, AssessmentCandidate)
        .join(AssessmentCandidate, AssessmentCandidate.employee_id == Employee.id)
        .where(Employee.company_id == company, AssessmentCandidate.company_id == company)
    )
    if not access.is_hr:
        query = query.where(AssessmentCandidate.applied_team_id.in_(access.leader_team_ids))
    if status == "open":
        query = query.where(AssessmentCandidate.outcome.is_(None))
    elif status in ("hired", "not_hired"):
        query = query.where(AssessmentCandidate.outcome == status)
    text = (search or "").strip().lower()[:120]
    if text:
        pattern = f"%{text}%"
        fields = [
            func.lower(Employee.name).like(pattern),
            func.lower(AssessmentCandidate.position).like(pattern),
        ]
        if access.is_hr:
            fields += [
                func.lower(Employee.email).like(pattern),
                func.lower(Employee.employee_code).like(pattern),
            ]
        query = query.where(or_(*fields))
    if team_id is not None:
        query = query.where(AssessmentCandidate.applied_team_id == team_id)
    if date_from or date_to:
        lower, upper = assessment_people.day_bounds(db, company, date_from, date_to)
        if lower is not None:
            query = query.where(AssessmentCandidate.created_at >= lower)
        if upper is not None:
            query = query.where(AssessmentCandidate.created_at < upper)
    column = LIST_SORTS[sort]
    order = [column.is_(None).asc()] if sort == "interview_date" else []
    order.append(column.desc() if direction == "desc" else column.asc())
    query = query.order_by(*order, AssessmentCandidate.id)
    rows, meta = paged(db, query, page, page_size)
    return _rows(db, company, [(row[0], row[1]) for row in rows], access.is_hr), meta


def exam_options(db: Session, access: AssessmentAccess, search: str | None) -> list[dict]:
    """Published exam-track tests from any team (contract: CandidateExamOption)."""
    _require_hr(access)
    company = access.admin.company_id
    query = select(HciInstrument).where(
        HciInstrument.company_id == company,
        HciInstrument.track == "exam",
        HciInstrument.is_active.is_(True),
    )
    text = (search or "").strip().lower()[:120]
    if text:
        pattern = f"%{text}%"
        query = query.where(
            or_(
                func.lower(HciInstrument.title).like(pattern),
                func.lower(HciInstrument.code).like(pattern),
            )
        )
    instruments = list(db.scalars(query.order_by(HciInstrument.code, HciInstrument.id).limit(500)))
    published = core.published_version_ids(db, company, [row.id for row in instruments])
    instruments = [row for row in instruments if row.id in published][:200]
    subjects = core.subject_names(db, company, [row.subject_id for row in instruments])
    return [
        {
            "instrument_id": str(row.id),
            "title": row.title,
            "code": row.code,
            "subject": subjects[row.subject_id].name if row.subject_id in subjects else None,
            "level": row.level,
            "time_limit_minutes": row.time_limit_minutes,
        }
        for row in instruments
    ]


def detail(db: Session, access: AssessmentAccess, candidate_id: UUID) -> dict:
    _require_reader(access)
    employee, candidate = _load(db, access, candidate_id)
    return _detail(db, access, employee, candidate, hr=access.is_hr)


# ---- create, edit, exams ---------------------------------------------------------------


def _add_requests(
    db: Session,
    access: AssessmentAccess,
    employee: Employee,
    candidate: AssessmentCandidate,
    instruments: list[HciInstrument],
    request_key: str,
) -> int:
    """Approved ``hr_assign`` requests: no leader step, no level prerequisite.

    Owner request 13 Dec: each is recorded under an assignment rule with source
    ``candidate`` and a ``people`` audience (created or extended; HR only).
    """
    if not instruments:
        return 0
    if db.scalar(
        select(AssessmentExamRequest.id)
        .where(
            AssessmentExamRequest.company_id == employee.company_id,
            AssessmentExamRequest.employee_id == employee.id,
            AssessmentExamRequest.instrument_id.in_([row.id for row in instruments]),
            AssessmentExamRequest.status.in_(core.OPEN_STATUSES),
        )
        .limit(1)
    ):
        raise ApiError(
            "ASSESSMENT_REQUEST_OPEN", "One of these exams is already assigned and not taken.", 409
        )
    current = core.now()
    for instrument in instruments:
        request = AssessmentExamRequest(
            company_id=employee.company_id,
            employee_id=employee.id,
            instrument_id=instrument.id,
            team_id=candidate.applied_team_id,
            origin="hr_assign",
            status="approved",
            hr_admin_user_id=access.admin.id,
            hr_decided_at=current,
            request_key=f"{request_key[:40]}:{instrument.id}",
            revision=1,
        )
        db.add(request)
        db.flush()
        assessment_delivery.candidate_grant(
            db, access.admin, instrument, employee.id, request, current
        )
    return len(instruments)


def _new_employee(db: Session, company_id: UUID, payload: CandidateCreate) -> Employee:
    """Insert the candidate's employee row with the next ``CAND-n`` code.

    Two HR users adding candidates at once can pick the same number; the
    unique (company, employee_code) constraint then fails and we try again.
    """
    for _ in range(SEQUENCE_RETRIES):
        codes = list(
            db.scalars(
                select(Employee.employee_code)
                .where(
                    Employee.company_id == company_id,
                    Employee.employee_code.like(f"{rules.EMPLOYEE_CODE_PREFIX}%"),
                )
                .limit(CODE_SCAN_LIMIT)
            )
        )
        employee = Employee(
            company_id=company_id,
            name=payload.name,
            email=payload.email,
            employee_code=rules.employee_code(rules.next_sequence(codes)),
            job_title=payload.position,
            status=rules.CANDIDATE_STATUS,
            portal_password_hash=None,
            primary_team_id=None,
        )
        try:
            with db.begin_nested():
                db.add(employee)
                db.flush()
            return employee
        except IntegrityError:
            # The email may have been taken in the meantime; say so clearly.
            _email_taken(db, company_id, payload.email)
    raise ApiError("HCI_CONFLICT", "Could not number this candidate. Try again.", 409)


def create(db: Session, access: AssessmentAccess, payload: CandidateCreate) -> dict:
    _require_hr(access)
    company = access.admin.company_id
    _email_taken(db, company, payload.email)
    team = _active_team(db, company, payload.applied_team_id)
    instruments = _exam_instruments(db, company, payload.instrument_ids)
    if instruments and db.scalar(
        select(AssessmentExamRequest.id)
        .where(
            AssessmentExamRequest.company_id == company,
            AssessmentExamRequest.request_key.like(f"{payload.request_key[:40]}:%"),
        )
        .limit(1)
    ):
        raise ApiError("HCI_CONFLICT", "This request key was already used.", 409)
    current = core.now()
    employee = _new_employee(db, company, payload)
    password = new_candidate_password()
    expires = rules.account_expires_at(current, settings.candidate_account_days)
    candidate = AssessmentCandidate(
        company_id=company,
        employee_id=employee.id,
        phone=payload.phone or None,
        position=payload.position,
        applied_team_id=team.id if team else None,
        interview_date=payload.interview_date,
        temp_password_hash=hash_password(password),
        password_issued_at=current,
        account_expires_at=expires,
        created_by_admin_user_id=access.admin.id,
        revision=1,
    )
    _schedule_deletion(candidate)
    db.add(candidate)
    db.flush()
    count = _add_requests(db, access, employee, candidate, instruments, payload.request_key)
    _audit(db, access, "candidate.created", employee, {"exam_count": count})
    commit(db)
    return {
        "candidate": _detail(db, access, employee, candidate, hr=True),
        "temporary_password": password,
        "password_issued_at": core.iso(candidate.password_issued_at),
    }


def _open_for_changes(candidate: AssessmentCandidate, employee: Employee) -> None:
    if candidate.outcome is not None or employee.status != rules.CANDIDATE_STATUS:
        raise _decided()


def update(
    db: Session, access: AssessmentAccess, candidate_id: UUID, payload: CandidateUpdate
) -> dict:
    _require_hr(access)
    employee, candidate = _load(db, access, candidate_id, lock=True)
    revision_matches(candidate.revision, payload.expected_revision)
    _open_for_changes(candidate, employee)
    company = employee.company_id
    fields = payload.model_fields_set - {"expected_revision"}
    changed = []
    if "name" in fields and payload.name and payload.name != employee.name:
        employee.name = payload.name
        changed.append("name")
    if "email" in fields and payload.email and payload.email != employee.email.lower():
        _email_taken(db, company, payload.email, except_employee_id=employee.id)
        employee.email = payload.email
        changed.append("email")
    if "phone" in fields and (payload.phone or None) != candidate.phone:
        candidate.phone = payload.phone or None
        changed.append("phone")
    if "position" in fields and payload.position and payload.position != candidate.position:
        candidate.position = employee.job_title = payload.position
        changed.append("position")
    if "applied_team_id" in fields and payload.applied_team_id != candidate.applied_team_id:
        team = _active_team(db, company, payload.applied_team_id)
        candidate.applied_team_id = team.id if team else None
        # Leader scope follows the applied team, for past results too.
        for request in db.scalars(
            select(AssessmentExamRequest).where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.employee_id == employee.id,
            )
        ):
            request.team_id = candidate.applied_team_id
            request.revision += 1
        changed.append("applied_team_id")
    if "interview_date" in fields and payload.interview_date != candidate.interview_date:
        candidate.interview_date = payload.interview_date
        changed.append("interview_date")
    if changed:
        candidate.revision += 1
        _audit(db, access, "candidate.updated", employee, {"fields": sorted(changed)})
        commit(db)
    else:
        db.commit()
    return _detail(db, access, employee, candidate, hr=True)


def add_exams(
    db: Session, access: AssessmentAccess, candidate_id: UUID, payload: CandidateExamsAdd
) -> dict:
    _require_hr(access)
    employee, candidate = _load(db, access, candidate_id, lock=True)
    company = employee.company_id
    instrument_ids = list(dict.fromkeys(payload.instrument_ids))
    keys = [f"{payload.request_key[:40]}:{value}" for value in instrument_ids]
    previous = list(
        db.scalars(
            select(AssessmentExamRequest).where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.request_key.in_(keys),
            )
        )
    )
    if previous:
        if len(previous) == len(keys) and all(row.employee_id == employee.id for row in previous):
            db.commit()
            return _detail(db, access, employee, candidate, hr=True)  # a retried request
        raise ApiError("HCI_CONFLICT", "This request key was already used.", 409)
    revision_matches(candidate.revision, payload.expected_revision)
    _open_for_changes(candidate, employee)
    instruments = _exam_instruments(db, company, payload.instrument_ids)
    count = _add_requests(db, access, employee, candidate, instruments, payload.request_key)
    candidate.revision += 1
    _audit(db, access, "candidate.exams_added", employee, {"exam_count": count})
    commit(db)
    return _detail(db, access, employee, candidate, hr=True)


def remove_exam(
    db: Session,
    access: AssessmentAccess,
    candidate_id: UUID,
    request_id: UUID,
    expected_revision: int,
) -> dict:
    _require_hr(access)
    employee, candidate = _load(db, access, candidate_id, lock=True)
    revision_matches(candidate.revision, expected_revision)
    _open_for_changes(candidate, employee)
    request = core.request_or_404(db, employee.company_id, request_id, lock=True)
    if request.employee_id != employee.id or request.status not in EXAM_REQUEST_STATUSES:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    started = db.scalar(
        select(HciAssignment.id)
        .where(
            HciAssignment.company_id == employee.company_id,
            HciAssignment.exam_request_id == request.id,
            HciAssignment.status != core.VOIDED_STATUS,
        )
        .limit(1)
    )
    if started is not None or request.status != "approved":
        raise ApiError(
            "CANDIDATE_EXAM_STARTED", "This exam was already started and cannot be removed.", 409
        )
    request.status, request.revision = "cancelled", request.revision + 1
    core.revoke_codes(db, request, core.now())
    candidate.revision += 1
    _audit(db, access, "candidate.exam_removed", employee, {"request_id": str(request.id)})
    assessment_log.activity(
        db,
        "assignment_removed",
        company_id=employee.company_id,
        summary="Exam removed from candidate",
        employee_id=employee.id,
        instrument_id=request.instrument_id,
        admin_user_id=access.admin.id,
        details={"request_id": str(request.id)},
    )
    commit(db)
    return _detail(db, access, employee, candidate, hr=True)


# ---- secrets -------------------------------------------------------------------------


def new_password(
    db: Session, access: AssessmentAccess, candidate_id: UUID, expected_revision: int
) -> dict:
    """Reset password: a new one replaces the old at once, and every open exam
    session of the candidate ends (spec 015). A running attempt keeps its saved
    answers and deadline. Returned once; only the hash is kept."""
    _require_hr(access)
    employee, candidate = _load(db, access, candidate_id, lock=True)
    revision_matches(candidate.revision, expected_revision)
    _open_for_changes(candidate, employee)
    password = new_candidate_password()
    candidate.temp_password_hash = hash_password(password)
    candidate.password_issued_at = core.now()
    candidate.revision += 1
    _end_sessions(db, employee, "password_reset")
    _audit(db, access, "candidate_password_reset", employee)
    commit(db)
    return {
        "temporary_password": password,
        "password_issued_at": core.iso(candidate.password_issued_at),
    }


def _end_sessions(db: Session, employee: Employee, reason: str) -> None:
    current = core.now()
    for session in db.scalars(
        select(AssessmentExamStationSession).where(
            AssessmentExamStationSession.company_id == employee.company_id,
            AssessmentExamStationSession.employee_id == employee.id,
            AssessmentExamStationSession.ended_at.is_(None),
        )
    ):
        session.ended_at, session.end_reason = current, reason


# ---- expiry and outcome -----------------------------------------------------------------


def extend(
    db: Session, access: AssessmentAccess, candidate_id: UUID, payload: CandidateExtend
) -> dict:
    _require_hr(access)
    employee, candidate = _load(db, access, candidate_id, lock=True)
    revision_matches(candidate.revision, payload.expected_revision)
    _open_for_changes(candidate, employee)
    base = max(core.utc(candidate.account_expires_at), core.now())
    candidate.account_expires_at = rules.account_expires_at(base, payload.days)
    _schedule_deletion(candidate)
    candidate.revision += 1
    _audit(db, access, "candidate.extended", employee, {"days": payload.days})
    commit(db)
    return _detail(db, access, employee, candidate, hr=True)


def outcome(
    db: Session,
    access: AssessmentAccess,
    candidate_id: UUID,
    payload: CandidateOutcomeInput,
    background_tasks: TaskScheduler,
) -> dict:
    _require_hr(access)
    employee, candidate = _load(db, access, candidate_id, lock=True)
    revision_matches(candidate.revision, payload.expected_revision)
    _open_for_changes(candidate, employee)
    current = core.now()
    candidate.outcome, candidate.outcome_at = payload.outcome, current
    candidate.outcome_by_admin_user_id = access.admin.id
    candidate.temp_password_hash = None
    candidate.revision += 1
    _end_sessions(db, employee, "signed_out")
    if payload.outcome == "not_hired":
        _schedule_deletion(candidate)
        _audit(db, access, "candidate.not_hired", employee)
        commit(db)
        return _detail(db, access, employee, candidate, hr=True)
    return _hire(db, access, employee, candidate, background_tasks)


def _hire(
    db: Session,
    access: AssessmentAccess,
    employee: Employee,
    candidate: AssessmentCandidate,
    background_tasks: TaskScheduler,
) -> dict:
    """Convert into a normal employee and send the usual invitation (People flow)."""
    from app.services.email import enqueue_employee_invitation_email
    from app.services.employee_invitations import issue_employee_invitation
    from app.services.work_profiles import get_or_create_work_profile

    team = (
        db.scalar(
            select(Team).where(
                Team.id == candidate.applied_team_id,
                Team.company_id == employee.company_id,
                Team.status == "active",
            )
        )
        if candidate.applied_team_id
        else None
    )
    employee.status = "invited"
    employee.portal_password_hash = None
    employee.primary_team_id = team.id if team else None
    candidate.delete_after = None
    if team is not None:
        membership = db.scalar(
            select(TeamMember).where(
                TeamMember.team_id == team.id, TeamMember.employee_id == employee.id
            )
        )
        if membership is None:
            db.add(TeamMember(team_id=team.id, employee_id=employee.id, status="active"))
        else:
            membership.status = "active"
    db.flush()
    get_or_create_work_profile(db, employee)
    _invitation, token = issue_employee_invitation(db, employee)
    _audit(
        db,
        access,
        "candidate.hired",
        employee,
        {"team_id": str(team.id) if team else None},
    )
    commit(db)
    sent = enqueue_employee_invitation_email(
        db,
        background_tasks,
        company_id=employee.company_id,
        to=employee.email,
        name=employee.name,
        token=token,
        expires_in_hours=settings.employee_invitation_expire_hours,
    )
    return {"employee_id": str(employee.id), "invitation_sent": bool(sent)}


# ---- deletion -------------------------------------------------------------------------------


def _remove(db: Session, company_id: UUID, employee_id: UUID) -> None:
    """Delete everything a candidate left behind, then the person. Caller commits.

    Order respects foreign keys: dependants of his attempts first, then the
    attempts, codes and requests, then the candidate and employee rows.
    """
    attempt_ids = list(
        db.scalars(
            select(HciAssignment.id).where(
                HciAssignment.company_id == company_id, HciAssignment.employee_id == employee_id
            )
        )
    )
    request_ids = list(
        db.scalars(
            select(AssessmentExamRequest.id).where(
                AssessmentExamRequest.company_id == company_id,
                AssessmentExamRequest.employee_id == employee_id,
            )
        )
    )
    plan_ids = list(
        db.scalars(
            select(AssessmentDevPlan.id).where(
                AssessmentDevPlan.company_id == company_id,
                AssessmentDevPlan.employee_id == employee_id,
            )
        )
    )

    def run(statement) -> None:
        db.execute(statement.execution_options(synchronize_session=False))

    run(
        delete(AssessmentExamStationSession).where(
            AssessmentExamStationSession.company_id == company_id,
            or_(
                AssessmentExamStationSession.employee_id == employee_id,
                AssessmentExamStationSession.attempt_id.in_(attempt_ids),
            ),
        )
    )
    run(
        delete(AssessmentCandidateCode).where(
            AssessmentCandidateCode.company_id == company_id,
            AssessmentCandidateCode.employee_id == employee_id,
        )
    )
    # Spec 021: his Logs entries and problem reports go with him (the
    # employee FK cascade covers Postgres; this covers every database).
    log_rows = [AssessmentLogEvent.employee_id == employee_id]
    report_rows = [AssessmentProblemReport.employee_id == employee_id]
    if attempt_ids:
        log_rows.append(AssessmentLogEvent.attempt_id.in_(attempt_ids))
        report_rows.append(AssessmentProblemReport.attempt_id.in_(attempt_ids))
    run(
        delete(AssessmentLogEvent).where(
            AssessmentLogEvent.company_id == company_id, or_(*log_rows)
        )
    )
    run(
        delete(AssessmentProblemReport).where(
            AssessmentProblemReport.company_id == company_id, or_(*report_rows)
        )
    )
    run(
        delete(AssessmentAttemptReset).where(
            AssessmentAttemptReset.company_id == company_id,
            or_(
                AssessmentAttemptReset.attempt_id.in_(attempt_ids),
                AssessmentAttemptReset.request_id.in_(request_ids),
            ),
        )
    )
    if attempt_ids:
        run(delete(HciNotification).where(HciNotification.assignment_id.in_(attempt_ids)))
        run(delete(HciResponseAsset).where(HciResponseAsset.assignment_id.in_(attempt_ids)))
    development = [HciDevelopmentAction.employee_id == employee_id]
    if attempt_ids:
        development.append(HciDevelopmentAction.follow_up_assignment_id.in_(attempt_ids))
    if plan_ids:
        development.append(HciDevelopmentAction.plan_id.in_(plan_ids))
    run(
        delete(HciDevelopmentAction).where(
            HciDevelopmentAction.company_id == company_id, or_(*development)
        )
    )
    run(
        delete(AssessmentDevPlan).where(
            AssessmentDevPlan.company_id == company_id,
            AssessmentDevPlan.employee_id == employee_id,
        )
    )
    run(
        delete(AssessmentEmployeeSetting).where(
            AssessmentEmployeeSetting.company_id == company_id,
            AssessmentEmployeeSetting.employee_id == employee_id,
        )
    )
    run(
        delete(AssessmentExamCode).where(
            AssessmentExamCode.company_id == company_id,
            AssessmentExamCode.employee_id == employee_id,
        )
    )
    run(
        delete(AssessmentMarkSuggestion).where(
            AssessmentMarkSuggestion.company_id == company_id,
            AssessmentMarkSuggestion.attempt_id.in_(
                select(HciAssignment.id).where(
                    HciAssignment.company_id == company_id,
                    HciAssignment.employee_id == employee_id,
                )
            ),
        )
    )
    run(
        delete(AssessmentItemMark).where(
            AssessmentItemMark.company_id == company_id,
            AssessmentItemMark.attempt_id.in_(
                select(HciAssignment.id).where(
                    HciAssignment.company_id == company_id,
                    HciAssignment.employee_id == employee_id,
                )
            ),
        )
    )
    run(
        delete(HciAssignment).where(
            HciAssignment.company_id == company_id, HciAssignment.employee_id == employee_id
        )
    )
    run(
        delete(AssessmentExamRequest).where(
            AssessmentExamRequest.company_id == company_id,
            AssessmentExamRequest.employee_id == employee_id,
        )
    )
    run(
        delete(TaskNotification).where(
            TaskNotification.company_id == company_id, TaskNotification.employee_id == employee_id
        )
    )
    run(
        delete(AssessmentCandidate).where(
            AssessmentCandidate.company_id == company_id,
            AssessmentCandidate.employee_id == employee_id,
        )
    )
    run(
        delete(Employee).where(
            Employee.id == employee_id,
            Employee.company_id == company_id,
            Employee.status == rules.CANDIDATE_STATUS,
        )
    )


def delete_candidate(
    db: Session, access: AssessmentAccess, candidate_id: UUID, confirm: str
) -> None:
    """HR deletes a candidate early (confirmation = his name). Never a hired one."""
    _require_hr(access)
    employee, candidate = _load(db, access, candidate_id, lock=True)
    if candidate.outcome == "hired" or employee.status != rules.CANDIDATE_STATUS:
        raise ApiError(
            "CANDIDATE_DECIDED",
            "A hired candidate is an employee now and is not deleted here.",
            409,
        )
    typed = " ".join((confirm or "").split()).casefold()
    if typed != " ".join(employee.name.split()).casefold():
        raise ApiError(
            "CANDIDATE_CONFIRM_MISMATCH", "Type the candidate's name to confirm deletion.", 422
        )
    _audit(db, access, "candidate.deleted", employee)
    company, identity = employee.company_id, employee.id
    db.expunge(employee)
    db.expunge(candidate)
    _remove(db, company, identity)
    commit(db)


def delete_due(
    db: Session, now: datetime, limit: int = DELETE_BATCH_LIMIT, *, company_id: UUID | None = None
) -> int:
    """Scheduled deletion (``hci_jobs.maintain``): one transaction per candidate.

    Deletes candidates whose ``delete_after`` has passed and who were not hired.
    Bounded by ``limit``; skips rows locked by a concurrent HR action. The audit
    entry has no admin, names no answers and only says why.
    """
    query = (
        select(AssessmentCandidate.company_id, AssessmentCandidate.employee_id)
        .join(Employee, Employee.id == AssessmentCandidate.employee_id)
        .where(
            AssessmentCandidate.delete_after.is_not(None),
            AssessmentCandidate.delete_after <= now,
            or_(AssessmentCandidate.outcome.is_(None), AssessmentCandidate.outcome != "hired"),
            Employee.company_id == AssessmentCandidate.company_id,
            Employee.status == rules.CANDIDATE_STATUS,
        )
        .order_by(AssessmentCandidate.delete_after, AssessmentCandidate.id)
        .limit(limit)
    )
    if company_id is not None:
        query = query.where(AssessmentCandidate.company_id == company_id)
    due = db.execute(query).all()
    db.commit()
    done = 0
    for company, employee_id in due:
        try:
            row = db.scalar(
                select(AssessmentCandidate)
                .where(
                    AssessmentCandidate.company_id == company,
                    AssessmentCandidate.employee_id == employee_id,
                    AssessmentCandidate.delete_after <= now,
                )
                .with_for_update(skip_locked=True)
            )
            if row is None or row.outcome == "hired":
                db.rollback()
                continue
            code = db.scalar(
                select(Employee.employee_code).where(
                    Employee.id == employee_id, Employee.company_id == company
                )
            )
            db.add(
                AuditLog(
                    company_id=company,
                    admin_user_id=None,
                    action="candidate.deleted_automatically",
                    entity_type=ENTITY,
                    entity_id=employee_id,
                    entity_name=code,
                    details={"reason": "retention"},
                )
            )
            db.expunge(row)
            _remove(db, company, employee_id)
            db.commit()
            done += 1
        except SQLAlchemyError:
            # One stuck candidate must not stop the rest; the next run retries.
            db.rollback()
    return done
