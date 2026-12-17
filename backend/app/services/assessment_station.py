"""Spec 013/014/015 — /exam sign-in, code, exam list, attempt, autosave, submit.

Owner: agent A. Contracts: specs/015-exam-access/contracts.md (exam API),
specs/013-employee-assessments/contracts.md section 3 (attempt screens).

Spec 015: exams open in any browser; there is no exam device. Trust chain:
an opaque exam session token (``kxs_…``, stored as SHA-256, never a JWT) for
one person, created by an email + password sign-in (or, for an employee, by
a valid portal token at ``/sign-in/portal``; the portal session itself never
opens an exam). One active exam session per person: a new sign-in ends the
older ones (``replaced``) and carries over a running attempt (saved answers,
original deadline) and, for an employee, the code list.

- Employee: after sign-in he enters the one code HR revealed for him; it
  covers every exam ready at reveal (``assessment_exam_code_requests``). The
  list stays open until all its exams are submitted.
- Candidate (spec 014): the password alone opens his list while the account
  is open and at least one assigned exam is not submitted. He never receives
  a result: no response he can reach carries a score, pass / not yet, section
  scores, pass mark, feedback or keys.

Sign-in lock: 5 wrong passwords for one email within 15 minutes lock exam
sign-in for that email. Failures are counted under an HMAC of the email, so
unknown emails lock exactly like real ones, and one error text covers
unknown email, wrong password and refused candidate.

Answers: exam attempts seal ``{"answers": {...}, "flags": [...]}`` with
``hci_private.seal`` purpose ``answers``.

Timer: ``deadline = started_at + time_limit_minutes`` and never pauses. After
the deadline only the saved answers count: the next exam call (or sign-in)
submits them, and ``finalize_expired`` does the same from the maintenance job.
Every submit made during a request is noted (``submitted_attempts``) so the
route can start AI marking after the response.

Never log codes, passwords, tokens, answers or keys.
"""

import json
from datetime import datetime, timedelta
from hashlib import sha256
from uuid import UUID, uuid4

from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, undefer

from app.core.assessment_secrets import (
    exam_code_hash,
    new_secret_token,
    sign_in_account_key,
    token_hash,
)
from app.core.exceptions import ApiError
from app.core.hci_content_identity import question_set_fingerprint
from app.core.hci_private import seal
from app.core.security import verify_password
from app.domain.assessments import arabic
from app.domain.assessments import availability
from app.domain.assessments import bank_rules
from app.domain.assessments import candidates as candidate_rules
from app.domain.assessments import exam_codes
from app.domain.assessments import exam_exits as exit_rules
from app.domain.hci.projection import employee_item
from app.domain.hci.scoring import validate_answers, validate_rules
from app.models import AdminUser, Company, Employee
from app.models.assessments import (
    AssessmentCandidate,
    AssessmentExamCode,
    AssessmentExamExit,
    AssessmentExamCodeFailure,
    AssessmentExamCodeRequest,
    AssessmentExamRequest,
    AssessmentExamSignInFailure,
    AssessmentExamStationSession,
    AssessmentLogEvent,
    AssessmentSubject,
    AssessmentTrackerFocusEvent,
)
from app.models.hci_content import HciContentAsset, HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment
from app.schemas.assessments import StationAnswers, StationExit, StationStart
from app.services import assessment_exam_exits as exits
from app.services import assessment_exams as core
from app.services import assessment_log
from app.services import assessment_results as results
from app.services.assessment_access import candidates_enabled
from app.services.assigned_device import assigned_device, device_change_pending
from app.services.hci_attempts import available_languages
from app.services.hci_configuration import source_rules

STATION_RULES = [
    "The timer starts when you press Start and never pauses.",
    "Your answers are saved as you go. You can flag questions and come back to them.",
    "When the time runs out, your saved answers are submitted automatically.",
    "Your score is not shown on the exam page. It appears in My assessments.",
    "Copy and paste are turned off. Leave your phone with the supervisor.",
]
# Spec 014: a candidate never sees a score, so the fourth rule differs.
CANDIDATE_STATION_RULES = [
    STATION_RULES[0],
    STATION_RULES[1],
    STATION_RULES[2],
    "No score is shown to you, on the exam page or anywhere else.",
    STATION_RULES[4],
]
_RETENTION_WORDS = dict(
    enumerate("one two three four five six seven eight nine ten eleven twelve".split(), start=1)
)
EMPLOYEE, CANDIDATE = "employee", "candidate"
_SUBMITTED = "assessment_exam_submitted"


def submitted_attempts(db: Session) -> list[tuple[UUID, UUID]]:
    """(company_id, attempt_id) of every exam submitted in this request; read once.

    Includes submits made because the time ran out (any exam call, sign-in)."""
    return db.info.pop(_SUBMITTED, [])


# ---- wrong-code counter --------------------------------------------------------
# The decision uses a per-employee count: one assessment_exam_code_failures row
# per wrong code, counted over exam_codes.CODE_FAILURE_WINDOW across sign-ins.
# The employee row is locked (FOR NO KEY UPDATE) before counting, so parallel
# wrong codes are serialized and cannot both slip under the limit. The session
# column failed_redemptions is still kept as a per-session record.


def _lock_employee(db: Session, session: AssessmentExamStationSession) -> None:
    # NO KEY UPDATE: serializes redeems of this employee without blocking
    # inserts elsewhere that only reference the employee (KEY SHARE).
    db.execute(
        select(Employee.id)
        .where(Employee.id == session.employee_id, Employee.company_id == session.company_id)
        .with_for_update(key_share=True)
    )


def _failure_scope(session: AssessmentExamStationSession) -> list:
    return [
        AssessmentExamCodeFailure.company_id == session.company_id,
        AssessmentExamCodeFailure.employee_id == session.employee_id,
    ]


def _recent_failures(db: Session, session: AssessmentExamStationSession, current: datetime) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(AssessmentExamCodeFailure)
            .where(
                *_failure_scope(session),
                AssessmentExamCodeFailure.failed_at > exam_codes.failure_window_start(current),
            )
        )
        or 0
    )


def _prune_failures(db: Session, session: AssessmentExamStationSession, current: datetime) -> None:
    db.execute(
        delete(AssessmentExamCodeFailure)
        .where(
            *_failure_scope(session),
            AssessmentExamCodeFailure.failed_at <= exam_codes.failure_window_start(current),
        )
        .execution_options(synchronize_session=False)
    )


def _record_failure(db: Session, session: AssessmentExamStationSession, current: datetime) -> int:
    """Store one wrong code; return the employee's count within the window.

    The caller holds the employee lock (``_lock_employee``)."""
    db.add(
        AssessmentExamCodeFailure(
            company_id=session.company_id, employee_id=session.employee_id, failed_at=current
        )
    )
    table = AssessmentExamStationSession
    session.failed_redemptions = db.execute(
        update(table)
        .where(table.id == session.id)
        .values(failed_redemptions=table.failed_redemptions + 1)
        .returning(table.failed_redemptions)
        .execution_options(synchronize_session=False)
    ).scalar_one()
    db.flush()
    return _recent_failures(db, session, current)


def _clear_employee_failures(db: Session, session: AssessmentExamStationSession) -> None:
    """A correct code clears the employee's wrong-code count."""
    db.execute(
        delete(AssessmentExamCodeFailure)
        .where(*_failure_scope(session))
        .execution_options(synchronize_session=False)
    )
    session.failed_redemptions = 0


# ---- errors --------------------------------------------------------------------


def _session_ended() -> ApiError:
    return ApiError("EXAM_SESSION_ENDED", "This exam session has ended. Sign in again.", 401)


def _wrong_sign_in() -> ApiError:
    return ApiError("UNAUTHORIZED", "Email or password is incorrect.", 401)


def _sign_in_locked() -> ApiError:
    return ApiError("EXAM_SIGN_IN_LOCKED", "Too many attempts. Try again in 15 minutes.", 429)


def _code_invalid() -> ApiError:
    return ApiError("EXAM_CODE_INVALID", "This code can't be used. Ask HR for a new one.", 422)


def _code_required() -> ApiError:
    return ApiError("EXAM_CODE_REQUIRED", "Enter the code HR gave you.", 409)


def _not_on_list() -> ApiError:
    return ApiError("EXAM_NOT_ON_LIST", "This exam is not on your list.", 404)


def _taken() -> ApiError:
    return ApiError("EXAM_ALREADY_TAKEN", "You have already taken this exam.", 409)


def _expired() -> ApiError:
    return ApiError(
        "EXAM_ATTEMPT_EXPIRED", "Time is up. Your saved answers have been submitted.", 409
    )


def _no_attempt() -> ApiError:
    return ApiError("EXAM_NO_ATTEMPT", "Open an exam from your list first.", 404)


# ---- sessions ------------------------------------------------------------------


OWN_DEVICE, CODE_ACCESS = "own_device", "code"


def _session_invalid() -> ApiError:
    return ApiError(
        "EXAM_SESSION_INVALID", "This exam can only be continued in the Khaliduo tracker.", 401
    )


def _window_matches(row: AssessmentExamStationSession, window_key: str | None) -> bool:
    """Spec 022 (R05): an own-device session needs its tracker window key on
    every request; any other session ignores the header."""
    if row.access != OWN_DEVICE:
        return True
    if not window_key or len(window_key) > 200 or not row.window_key_hash:
        return False
    return sha256(window_key.encode("utf-8")).hexdigest() == row.window_key_hash


def _log_window_mismatch(db: Session, row: AssessmentExamStationSession) -> None:
    if _logged_recently(
        db, row.company_id, row.employee_id, "own_device_window_mismatch", LOG_REPEAT_SECONDS
    ):
        return
    assessment_log.error(
        db,
        "own_device_window_mismatch",
        company_id=row.company_id,
        summary="Own-device exam request without the tracker window key",
        employee_id=row.employee_id,
        attempt_id=row.attempt_id,
        details={"error_code": "EXAM_SESSION_INVALID", "status": 401},
        group_key="own_device_window_mismatch:EXAM_SESSION_INVALID",
    )


def _own_device_revoked() -> ApiError:
    return ApiError(
        "EXAM_SESSION_INVALID",
        "Exams without a code are no longer available on this computer. Ask HR for a code.",
        401,
    )


def own_device_still_allowed(db: Session, session: AssessmentExamStationSession) -> bool:
    """Spec 022 (R05/R08): an own-device session lists and opens exams only
    while HR's switch is on and its computer is still the employee's assigned
    device with no change pending. A code session is not affected."""
    if session.access != OWN_DEVICE:
        return True
    from app.services.assessment_own_device import own_device_exams_enabled

    if not own_device_exams_enabled(db, session.company_id):
        return False
    device = assigned_device(db, session.employee_id, session.company_id)
    return (
        device is not None
        and device.id == session.tracker_device_id
        and not device_change_pending(db, device)
    )


def _guard_own_device(db: Session, session: AssessmentExamStationSession) -> None:
    """Refuse the list, opening and starting once the session's computer is
    no longer allowed. An attempt already in progress keeps saving and can be
    submitted (``open_exam`` lets it continue; answers are never lost)."""
    if not own_device_still_allowed(db, session):
        db.commit()
        raise _own_device_revoked()


def authenticate_session(
    db: Session, token: str | None, window_key: str | None = None
) -> AssessmentExamStationSession:
    if not token or not token.startswith("kxs_") or len(token) > 200:
        raise _session_ended()
    row = db.scalar(
        select(AssessmentExamStationSession)
        .where(AssessmentExamStationSession.token_hash == token_hash(token))
        .with_for_update()
    )
    if row is None or row.ended_at is not None:
        if row is not None:
            _log_session_invalid(db, row, row.end_reason or "ended")
        db.commit()
        raise _session_ended()
    current = core.now()
    if current >= core.utc(row.expires_at):
        row.ended_at, row.end_reason = current, "expired"
        _log_session_invalid(db, row, "expired")
        db.commit()
        raise _session_ended()
    if not _window_matches(row, window_key):
        # The session itself stays open: only the tracker window may use it.
        _log_window_mismatch(db, row)
        db.commit()
        raise _session_invalid()
    status = db.scalar(
        select(Employee.status).where(
            Employee.id == row.employee_id, Employee.company_id == row.company_id
        )
    )
    if status == "active":
        return row
    # Spec 014: a live candidate (not expired, no outcome, password set).
    if status == candidate_rules.CANDIDATE_STATUS and _candidate_may_sign_in(
        db, row.company_id, row.employee_id, current
    ):
        return row
    # Owner decision: account expiry never ends an exam that is already
    # running; it finishes and is submitted normally. Only new sign-ins are
    # refused after expiry. An HR outcome still ends the session.
    if status == candidate_rules.CANDIDATE_STATUS and _expired_during_running_exam(
        db, row, current
    ):
        return row
    row.ended_at, row.end_reason = current, "signed_out"
    _log_session_invalid(db, row, "account_closed")
    db.commit()
    raise _session_ended()


# ---- spec 021: Logs entries (ids and counts only) ----------------------------------

LOG_REPEAT_SECONDS = 60


def _logged_recently(
    db: Session, company: UUID, employee_id: UUID, event_type: str, seconds: int
) -> bool:
    """One indexed lookup; keeps a polling page from writing one entry per poll."""
    since = core.now() - timedelta(seconds=seconds)
    return (
        db.scalar(
            select(AssessmentLogEvent.id)
            .where(
                AssessmentLogEvent.company_id == company,
                AssessmentLogEvent.employee_id == employee_id,
                AssessmentLogEvent.event_type == event_type,
                AssessmentLogEvent.occurred_at >= since,
            )
            .limit(1)
        )
        is not None
    )


def _log_session_invalid(db: Session, row: AssessmentExamStationSession, reason: str) -> None:
    if _logged_recently(db, row.company_id, row.employee_id, "session_invalid", LOG_REPEAT_SECONDS):
        return
    assessment_log.error(
        db,
        "session_invalid",
        company_id=row.company_id,
        summary=f"Exam session refused ({reason})",
        employee_id=row.employee_id,
        attempt_id=row.attempt_id,
        details={"reason": reason, "error_code": "EXAM_SESSION_ENDED", "status": 401},
        group_key=f"session_invalid:EXAM_SESSION_ENDED:{reason}",
    )


def _log_sign_in_refused(db: Session, email: str, *, locked: bool) -> None:
    """A refused sign-in is filed under the person the email belongs to, if any."""
    found = db.execute(
        select(Employee.id, Employee.company_id)
        .where(func.lower(Employee.email) == email)
        .order_by(Employee.created_at, Employee.id)
        .limit(1)
    ).first()
    if found is None:
        return
    employee_id, company = found
    assessment_log.activity(
        db,
        "exam_sign_in",
        company_id=company,
        summary="Exam sign-in refused",
        employee_id=employee_id,
        details={"ok": False, "locked": locked},
    )
    if locked:
        assessment_log.error(
            db,
            "lockout",
            company_id=company,
            summary="Exam sign-in locked after too many attempts",
            employee_id=employee_id,
            details={"error_code": "EXAM_SIGN_IN_LOCKED", "status": 429, "step": "sign_in"},
            group_key="lockout:EXAM_SIGN_IN_LOCKED:sign-in",
        )


def _log_code(db: Session, session: AssessmentExamStationSession, ok: bool) -> None:
    assessment_log.activity(
        db,
        "code_entered",
        company_id=session.company_id,
        summary="Exam code accepted" if ok else "Exam code refused",
        employee_id=session.employee_id,
        details={"ok": ok},
    )
    if not ok:
        assessment_log.error(
            db,
            "code_wrong",
            company_id=session.company_id,
            summary="Wrong or unusable exam code",
            employee_id=session.employee_id,
            details={"error_code": "EXAM_CODE_INVALID", "status": 422},
            group_key="code_wrong:EXAM_CODE_INVALID:redeem",
        )


def _instrument_id(db: Session, attempt: HciAssignment) -> UUID | None:
    if attempt.exam_request_id is None:
        return None
    return db.scalar(
        select(AssessmentExamRequest.instrument_id).where(
            AssessmentExamRequest.id == attempt.exam_request_id,
            AssessmentExamRequest.company_id == attempt.company_id,
        )
    )


def _log_list_opened(db: Session, session: AssessmentExamStationSession, count: int) -> None:
    if _logged_recently(
        db, session.company_id, session.employee_id, "exam_list_opened", LOG_REPEAT_SECONDS
    ):
        return
    assessment_log.activity(
        db,
        "exam_list_opened",
        company_id=session.company_id,
        summary=f"Exam list opened ({count} exam(s))",
        employee_id=session.employee_id,
        details={"exams": count},
    )


def _candidate_row(db: Session, company_id: UUID, employee_id: UUID) -> AssessmentCandidate | None:
    return db.scalar(
        select(AssessmentCandidate).where(
            AssessmentCandidate.company_id == company_id,
            AssessmentCandidate.employee_id == employee_id,
        )
    )


def _candidate_may_sign_in(db: Session, company_id: UUID, employee_id: UUID, now: datetime) -> bool:
    if not candidates_enabled():
        return False
    candidate = _candidate_row(db, company_id, employee_id)
    return candidate is not None and _refusal(candidate, now) is None


def _expired_during_running_exam(
    db: Session, session: AssessmentExamStationSession, now: datetime
) -> bool:
    """True only when expiry is the sole refusal and this session holds a
    started exam whose deadline has not passed."""
    if not candidates_enabled() or session.attempt_id is None:
        return False
    candidate = _candidate_row(db, session.company_id, session.employee_id)
    if candidate is None or _refusal(candidate, now) != "expired":
        return False
    attempt = db.scalar(
        select(HciAssignment).where(
            HciAssignment.id == session.attempt_id,
            HciAssignment.company_id == session.company_id,
            HciAssignment.employee_id == session.employee_id,
            HciAssignment.track == "exam",
            HciAssignment.reset_at.is_(None),
        )
    )
    return (
        attempt is not None
        and attempt.status == "in_progress"
        and attempt.deadline is not None
        and now < core.utc(attempt.deadline)
    )


def _refusal(candidate: AssessmentCandidate, now: datetime):
    return candidate_rules.sign_in_refusal(
        candidate_rules.SignInState(
            status=candidate_rules.CANDIDATE_STATUS,
            outcome=candidate.outcome,
            account_expires_at=core.utc(candidate.account_expires_at),
            has_password=bool(candidate.temp_password_hash),
        ),
        now,
    )


def is_candidate_session(db: Session, session: AssessmentExamStationSession) -> bool:
    if session.person is not None:
        return session.person == CANDIDATE
    return (
        db.scalar(
            select(Employee.status).where(
                Employee.id == session.employee_id, Employee.company_id == session.company_id
            )
        )
        == candidate_rules.CANDIDATE_STATUS
    )


def _match_employee(db: Session, email: str, password: str) -> Employee | None:
    """The portal's password rule (any company, people who already exist as
    active employees; no account is created here). Ambiguous matches fail."""
    matches: dict[UUID, Employee] = {}
    for row in db.scalars(
        select(Employee)
        .where(
            func.lower(Employee.email) == email,
            Employee.status == "active",
            Employee.portal_password_hash.is_not(None),
        )
        .limit(10)
    ):
        if verify_password(password, row.portal_password_hash):
            matches[row.id] = row
    if not matches:
        for admin in db.scalars(
            select(AdminUser)
            .where(
                func.lower(AdminUser.email) == email,
                AdminUser.status == "active",
                AdminUser.employee_id.is_not(None),
            )
            .limit(10)
        ):
            if verify_password(password, admin.password_hash):
                linked = db.scalar(
                    select(Employee).where(
                        Employee.id == admin.employee_id,
                        Employee.company_id == admin.company_id,
                        Employee.status == "active",
                    )
                )
                if linked is not None:
                    matches[linked.id] = linked
    return next(iter(matches.values())) if len(matches) == 1 else None


def _match_candidate(db: Session, email: str, password: str, now: datetime) -> Employee | None:
    """Spec 014/015: the temporary password of a candidate who may sign in now.

    A refused candidate (expired, decided, no password, nothing left to take)
    is treated exactly like a wrong password, so the answer never reveals that
    the account exists.
    """
    if not candidates_enabled():
        return None
    for employee, candidate in db.execute(
        select(Employee, AssessmentCandidate)
        .join(AssessmentCandidate, AssessmentCandidate.employee_id == Employee.id)
        .where(
            AssessmentCandidate.company_id == Employee.company_id,
            func.lower(Employee.email) == email,
            Employee.status == candidate_rules.CANDIDATE_STATUS,
        )
        .limit(2)
    ).all():
        if (
            _refusal(candidate, now) is None
            and verify_password(
                candidate_rules.normalize_password(password), candidate.temp_password_hash
            )
            and _open_exam_count(db, employee.company_id, employee.id) > 0
        ):
            return employee
    return None


def _taken_requests(db: Session, company_id: UUID, employee_id: UUID):
    """Requests of this person with a submitted, non-reset attempt (subquery)."""
    return select(HciAssignment.exam_request_id).where(
        HciAssignment.company_id == company_id,
        HciAssignment.employee_id == employee_id,
        HciAssignment.exam_request_id.is_not(None),
        HciAssignment.reset_at.is_(None),
        HciAssignment.status == "submitted",
    )


def _open_exam_count(db: Session, company_id: UUID, employee_id: UUID) -> int:
    """Assigned exams not yet submitted (a running one counts as not submitted)."""
    return (
        db.scalar(
            select(func.count(AssessmentExamRequest.id)).where(
                AssessmentExamRequest.company_id == company_id,
                AssessmentExamRequest.employee_id == employee_id,
                AssessmentExamRequest.status == "approved",
                AssessmentExamRequest.id.not_in(_taken_requests(db, company_id, employee_id)),
            )
        )
        or 0
    )


def _resumable_attempt(db: Session, employee: Employee) -> HciAssignment | None:
    return db.scalar(
        select(HciAssignment)
        .options(undefer(HciAssignment.encrypted_form), undefer(HciAssignment.encrypted_answers))
        .where(
            HciAssignment.company_id == employee.company_id,
            HciAssignment.employee_id == employee.id,
            HciAssignment.track == "exam",
            HciAssignment.reset_at.is_(None),
            HciAssignment.status.in_(("assigned", "in_progress")),
        )
        .order_by(HciAssignment.created_at.desc())
        .limit(1)
        .with_for_update()
    )


# ---- sign-in lock ----------------------------------------------------------------


def _lock_bucket(db: Session, email: str) -> UUID | None:
    """The company a failure row is filed under. The count itself is keyed by
    the email HMAC only, so this never changes whether an email locks."""
    return db.scalar(
        select(Employee.company_id)
        .where(func.lower(Employee.email) == email)
        .order_by(Employee.created_at, Employee.id)
        .limit(1)
    ) or db.scalar(select(Company.id).order_by(Company.created_at, Company.id).limit(1))


def _sign_in_failures(db: Session, key: str, current: datetime) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(AssessmentExamSignInFailure)
            .where(
                AssessmentExamSignInFailure.account_key == key,
                AssessmentExamSignInFailure.failed_at > exam_codes.sign_in_window_start(current),
            )
        )
        or 0
    )


def _clear_sign_in_failures(db: Session, key: str, *, older_than: datetime | None = None) -> None:
    conditions = [AssessmentExamSignInFailure.account_key == key]
    if older_than is not None:
        conditions.append(AssessmentExamSignInFailure.failed_at <= older_than)
    db.execute(
        delete(AssessmentExamSignInFailure)
        .where(*conditions)
        .execution_options(synchronize_session=False)
    )


def sign_in(db: Session, email: str, password: str) -> dict:
    """Email + password for employees and candidates (one error text for all refusals).

    Counting: every attempt first stores (and commits) a failure row, then
    counts the window including itself. Parallel attempts therefore always see
    each other, on Postgres and SQLite alike: at most five can get past the
    count before the lock, whatever their timing. A successful sign-in removes
    the email's rows, its own included; a refused one keeps its row.
    """
    current = core.now()
    normalized = exam_codes.normalize_email(email)
    key = sign_in_account_key(email)
    _clear_sign_in_failures(db, key, older_than=exam_codes.sign_in_window_start(current))
    bucket = _lock_bucket(db, normalized)
    if bucket is None:
        db.commit()
        raise _wrong_sign_in()
    pending = AssessmentExamSignInFailure(company_id=bucket, account_key=key, failed_at=current)
    db.add(pending)
    db.commit()
    if exam_codes.sign_in_locked(_sign_in_failures(db, key, current) - 1):
        # Already locked: this attempt is not counted, so the lock ends 15
        # minutes after the failures that caused it.
        db.delete(pending)
        _log_sign_in_refused(db, normalized, locked=True)
        db.commit()
        raise _sign_in_locked()
    person, employee = EMPLOYEE, _match_employee(db, normalized, password)
    if employee is None:
        person, employee = CANDIDATE, _match_candidate(db, normalized, password, current)
    if employee is None:
        locked = exam_codes.sign_in_locked(_sign_in_failures(db, key, current))
        _log_sign_in_refused(db, normalized, locked=locked)
        db.commit()
        raise _sign_in_locked() if locked else _wrong_sign_in()
    _clear_sign_in_failures(db, key)
    return _open_session(db, employee, person, current)


def sign_in_portal(db: Session, employee: Employee) -> dict:
    """An employee with a valid portal session skips the password step only.

    A separate exam session is created; the portal session is not touched and
    the code is still needed to see any exam."""
    return _open_session(db, employee, EMPLOYEE, core.now())


def open_own_device_session(
    db: Session,
    employee: Employee,
    current: datetime,
    *,
    device_id: UUID,
    window_key_hash: str,
) -> dict:
    """Spec 022: a redeemed tracker ticket opens a session with no code needed.

    Takeover rules are those of every sign-in. The caller logs and commits the
    ticket; ``_session_id`` in the answer is for the caller only."""
    return _open_session(
        db,
        employee,
        EMPLOYEE,
        current,
        access=OWN_DEVICE,
        tracker_device_id=device_id,
        window_key_hash=window_key_hash,
    )


def _open_session(
    db: Session,
    employee: Employee,
    person: str,
    current: datetime,
    *,
    access: str = CODE_ACCESS,
    tracker_device_id: UUID | None = None,
    window_key_hash: str | None = None,
) -> dict:
    own_device = access == OWN_DEVICE
    company = employee.company_id
    # An attempt opened from a list but never started in time is voided first.
    core.void_unstarted_attempts(
        db, company, current, employee_id=employee.id, commit_changes=False
    )
    previous = list(
        db.scalars(
            select(AssessmentExamStationSession)
            .where(
                AssessmentExamStationSession.company_id == company,
                AssessmentExamStationSession.employee_id == employee.id,
                AssessmentExamStationSession.ended_at.is_(None),
            )
            .order_by(AssessmentExamStationSession.created_at.desc())
            .with_for_update()
        )
    )
    # One active exam session per person: the newest open one hands over its
    # code list (employees). A closed, signed-out or expired one never does.
    carried = None
    if person == EMPLOYEE and not own_device:
        carried = next(
            (
                row.exam_code_id
                for row in previous
                if row.exam_code_id is not None and current < core.utc(row.expires_at)
            ),
            None,
        )
        # A list whose exams are all taken is finished: the employee needs the
        # code HR revealed for his new exams, so it is not handed over.
        if carried is not None and not _code_has_exam_left(db, company, employee.id, carried):
            carried = None
    taken_over = [row for row in previous if current < core.utc(row.expires_at)]
    for row in previous:
        row.ended_at, row.end_reason = current, "replaced"
    db.flush()
    token = new_secret_token("kxs")
    session = AssessmentExamStationSession(
        company_id=company,
        device_id=None,
        employee_id=employee.id,
        token_hash=token_hash(token),
        expires_at=current + exam_codes.STATION_SESSION_TTL,
        person=person,
        exam_code_id=carried,
        access=access,
        tracker_device_id=tracker_device_id if own_device else None,
        window_key_hash=window_key_hash if own_device else None,
    )
    db.add(session)
    db.flush()
    attempt = _resumable_attempt(db, employee)
    # A running attempt carries over with its saved answers and its original
    # deadline; one whose time ran out is submitted here instead.
    if attempt is not None and not _expire_if_due(db, attempt, current):
        session.attempt_id = attempt.id
    assessment_log.activity(
        db,
        "exam_sign_in",
        company_id=company,
        summary=f"Signed in to the exam page ({person})",
        employee_id=employee.id,
        attempt_id=session.attempt_id,
        details={"ok": True, "who": person},
    )
    if taken_over:
        assessment_log.activity(
            db,
            "session_taken_over",
            company_id=company,
            summary="A new sign-in replaced an open exam session",
            employee_id=employee.id,
            attempt_id=session.attempt_id,
            details={"sessions_replaced": len(taken_over)},
        )
    db.commit()
    result = {
        "session_token": token,
        "person": person,
        "name": employee.name,
        "expires_at": core.iso(session.expires_at),
        "attempt_id": str(session.attempt_id) if session.attempt_id else None,
        "list_open": person == CANDIDATE or own_device or session.exam_code_id is not None,
        # Spec 022: "own_device" sessions skip the code screen.
        "access": access,
    }
    if own_device:
        result["_session_id"] = session.id
    return result


def session_view(db: Session, session: AssessmentExamStationSession) -> dict:
    name = db.scalar(
        select(Employee.name).where(
            Employee.id == session.employee_id, Employee.company_id == session.company_id
        )
    )
    candidate = is_candidate_session(db, session)
    db.commit()
    return {
        "person": CANDIDATE if candidate else EMPLOYEE,
        "name": name or "",
        "expires_at": core.iso(session.expires_at),
        "attempt_id": str(session.attempt_id) if session.attempt_id else None,
        "list_open": candidate or session.access == OWN_DEVICE or session.exam_code_id is not None,
        "access": session.access or CODE_ACCESS,
    }


def sign_out(db: Session, token: str | None) -> None:
    if token and token.startswith("kxs_") and len(token) <= 200:
        row = db.scalar(
            select(AssessmentExamStationSession).where(
                AssessmentExamStationSession.token_hash == token_hash(token),
                AssessmentExamStationSession.ended_at.is_(None),
            )
        )
        if row is not None:
            row.ended_at, row.end_reason = core.now(), "signed_out"
            row.failed_redemptions = 0
    db.commit()


# ---- attempt helpers -------------------------------------------------------------


def _attempt(db: Session, session: AssessmentExamStationSession) -> HciAssignment:
    if session.attempt_id is None:
        raise _no_attempt()
    row = db.scalar(
        select(HciAssignment)
        .options(undefer(HciAssignment.encrypted_form), undefer(HciAssignment.encrypted_answers))
        .where(
            HciAssignment.id == session.attempt_id,
            HciAssignment.company_id == session.company_id,
            HciAssignment.employee_id == session.employee_id,
            HciAssignment.track == "exam",
        )
        .with_for_update()
    )
    if row is not None and row.status == "assigned" and row.reset_at is None:
        if core.void_unstarted_attempts(
            db, row.company_id, employee_id=row.employee_id, attempt_id=row.id
        ):
            raise core.unstarted_attempt_voided()
    if row is not None and row.status == core.VOIDED_STATUS:
        db.commit()
        raise core.unstarted_attempt_voided()
    if row is None or row.reset_at is not None:
        raise _no_attempt()
    return row


def _request_and_instrument(db: Session, attempt: HciAssignment):
    request = db.scalar(
        select(AssessmentExamRequest)
        .where(
            AssessmentExamRequest.id == attempt.exam_request_id,
            AssessmentExamRequest.company_id == attempt.company_id,
        )
        .with_for_update()
    )
    instrument = db.scalar(
        select(HciInstrument).where(
            HciInstrument.id == request.instrument_id,
            HciInstrument.company_id == attempt.company_id,
        )
    )
    return request, instrument


def _request_and_instrument(db: Session, attempt: HciAssignment):
    request = db.scalar(
        select(AssessmentExamRequest)
        .where(
            AssessmentExamRequest.id == attempt.exam_request_id,
            AssessmentExamRequest.company_id == attempt.company_id,
        )
        .with_for_update()
    )
    instrument = db.scalar(
        select(HciInstrument).where(
            HciInstrument.id == request.instrument_id,
            HciInstrument.company_id == attempt.company_id,
        )
    )
    return request, instrument


_SUBMIT_SUMMARIES = {
    "person": "Exam submitted",
    "time_up": "Exam submitted: time ran out",
    "forced": "Exam submitted: left the exam page too many times",
}


def _submit_now(db: Session, attempt: HciAssignment, current: datetime, reason: str) -> None:
    """The one submit path (person, time_up, forced): finalize, log, free the session."""
    request, instrument = _request_and_instrument(db, attempt)
    results.finalize_submission(db, attempt, instrument, request, current)
    # Spec 021: why it was submitted (HR surfaces); older attempts stay null.
    attempt.submit_reason = reason
    exits.log_attempt(
        db,
        attempt,
        "exam_submitted",
        _SUBMIT_SUMMARIES[reason],
        {"reason": reason},
        instrument_id=request.instrument_id,
    )
    db.info.setdefault(_SUBMITTED, []).append((attempt.company_id, attempt.id))
    # Spec 015: the person goes back to his exam list in the same session.
    for session in db.scalars(
        select(AssessmentExamStationSession).where(
            AssessmentExamStationSession.company_id == attempt.company_id,
            AssessmentExamStationSession.attempt_id == attempt.id,
            AssessmentExamStationSession.ended_at.is_(None),
        )
    ):
        session.attempt_id = None


def _expire_if_due(db: Session, attempt: HciAssignment, current: datetime) -> bool:
    """Submit the saved answers once the deadline has passed. True when it did."""
    if attempt.status != "in_progress" or attempt.deadline is None:
        return False
    deadline = core.utc(attempt.deadline)
    if current < deadline:
        return False
    if attempt.encrypted_answers is None:
        attempt.encrypted_answers = seal(
            {"answers": {}, "flags": []}, attempt.company_id, attempt.id, "answers"
        )
    _submit_now(db, attempt, deadline, "time_up")
    return True


def _guard_deadline(db: Session, attempt: HciAssignment) -> None:
    if _expire_if_due(db, attempt, core.now()):
        db.commit()
        raise _expired()


def _languages(packet: dict) -> list[str]:
    offered = packet.get("languages") or ["en"]
    supported = available_languages(packet)
    return [language for language in ("en", "ar") if language in offered and language in supported]


def _public_item(item: dict, language: str | None, show_sections: bool = True) -> dict:
    # Same projection as the bank preview, so "preview as the employee" is exact.
    return employee_item(item, language or "en", show_sections=show_sections)


def _start_by(attempt: HciAssignment) -> str | None:
    """Ready attempts close this long after the code was redeemed (see core)."""
    if attempt.status != "assigned" or attempt.created_at is None:
        return None
    limit = timedelta(minutes=core.UNSTARTED_ATTEMPT_LIMIT_MINUTES)
    return core.iso(core.utc(attempt.created_at) + limit)


def _subject_name(db: Session, company_id: UUID, packet: dict) -> str | None:
    if not packet.get("subject_id"):
        return None
    return db.scalar(
        select(AssessmentSubject.name).where(
            AssessmentSubject.id == UUID(packet["subject_id"]),
            AssessmentSubject.company_id == company_id,
        )
    )


def _exam_header(db: Session, attempt: HciAssignment, packet: dict) -> dict:
    return {
        "title": packet["title"],
        "title_ar": packet.get("title_ar", ""),
        "code": packet["code"],
        "subject": _subject_name(db, attempt.company_id, packet),
        "level": packet.get("level"),
    }


def _attempt_view(db: Session, attempt: HciAssignment, packet: dict | None = None) -> dict:
    status = {"assigned": "ready", "in_progress": "in_progress"}.get(attempt.status, "submitted")
    packet = packet or results.packet_of(attempt)
    data = {
        "attempt_id": str(attempt.id),
        "exam": _exam_header(db, attempt, packet),
        "start_by": _start_by(attempt),
        "status": status,
        "language": attempt.language,
        "started_at": core.iso(attempt.started_at),
        "deadline": core.iso(attempt.deadline),
        "server_time": core.iso(core.now()),
        "items": [],
        "passages": [],
        "answers": {},
        "flags": [],
        "revision": attempt.revision,
    }
    if status != "in_progress":
        return data
    # Spec 020: frozen when the attempt starts; packets from before it showed sections.
    show_sections = bool(packet.get("show_sections", True))
    data["items"] = [
        _public_item(item, attempt.language, show_sections) for item in packet["items"]
    ]
    used = {item.get("passage_id") for item in packet["items"] if item.get("passage_id")}
    data["passages"] = [
        {
            "id": passage["id"],
            "text": (passage.get("text_ar") if attempt.language == "ar" else None)
            or passage.get("text", ""),
        }
        for passage in packet.get("passages", [])
        if passage.get("id") in used
    ]
    data["answers"], data["flags"] = results.answers_of(attempt)
    return data


def _intro(
    db: Session,
    attempt: HciAssignment,
    packet: dict,
    employee_name: str,
    *,
    candidate: bool = False,
) -> dict:
    rules = list(CANDIDATE_STATION_RULES if candidate else STATION_RULES)
    rules_ar = list(arabic.CANDIDATE_STATION_RULES_AR if candidate else arabic.STATION_RULES_AR)
    if attempt.exit_limit is not None:
        rules.append(exit_rules.rule_en(attempt.exit_limit))
        rules_ar.append(exit_rules.rule_ar(attempt.exit_limit))
    return {
        "attempt_id": str(attempt.id),
        "employee_name": employee_name,
        "exam": _exam_header(db, attempt, packet),
        "start_by": _start_by(attempt),
        "time_limit_minutes": attempt.duration_minutes,
        "item_count": len(packet["items"]),
        "languages": _languages(packet),
        "rules": rules,
        "rules_ar": rules_ar,
        # Spec 021: the forced-submit rule frozen on this attempt (null = count only).
        "exit_rule": exits.exit_rule(attempt),
        "instructions": packet.get("instructions", ""),
        "instructions_ar": packet.get("instructions_ar", ""),
        "revision": attempt.revision,
    }


# ---- code, exam list, open -------------------------------------------------------


def _code_locked(db: Session, session: AssessmentExamStationSession, current: datetime) -> ApiError:
    """End the session; the employee's count keeps the lock for the window."""
    session.ended_at, session.end_reason = current, "code_locked"
    session.failed_redemptions = 0
    assessment_log.error(
        db,
        "lockout",
        company_id=session.company_id,
        summary="Exam code locked after too many wrong codes",
        employee_id=session.employee_id,
        details={"error_code": "EXAM_CODE_LOCKED", "status": 429, "step": "code"},
        group_key="lockout:EXAM_CODE_LOCKED:redeem",
    )
    db.commit()
    return ApiError(
        "EXAM_CODE_LOCKED", "Too many wrong codes. Ask HR to help you sign in again.", 429
    )


def _fail_code(db: Session, session: AssessmentExamStationSession, current: datetime) -> ApiError:
    _log_code(db, session, False)
    if exam_codes.failed_redemptions_exhausted(_record_failure(db, session, current)):
        return _code_locked(db, session, current)
    db.commit()
    return _code_invalid()


def _guard_bound_attempt(db: Session, company: UUID, session: AssessmentExamStationSession) -> None:
    """Refuse a new exam while the session holds an open (not submitted) one."""
    if session.attempt_id is None:
        return
    # A bound attempt that was never started in time no longer blocks a code.
    core.void_unstarted_attempts(db, company, attempt_id=session.attempt_id, commit_changes=False)
    bound = db.scalar(
        select(HciAssignment).where(
            HciAssignment.id == session.attempt_id, HciAssignment.company_id == company
        )
    )
    if bound is not None and bound.reset_at is None and bound.status != "submitted":
        raise ApiError("EXAM_ATTEMPT_ACTIVE", "Finish the open exam first.", 409)


def _settle(db: Session, session: AssessmentExamStationSession) -> None:
    """Before any list step: void unstarted attempts past 15 minutes and submit
    a bound attempt whose time ran out (the route starts its AI marking)."""
    core.void_unstarted_attempts(
        db, session.company_id, employee_id=session.employee_id, commit_changes=False
    )
    bound = (
        db.scalar(
            select(HciAssignment)
            .options(
                undefer(HciAssignment.encrypted_form), undefer(HciAssignment.encrypted_answers)
            )
            .where(
                HciAssignment.id == session.attempt_id,
                HciAssignment.company_id == session.company_id,
                HciAssignment.employee_id == session.employee_id,
                HciAssignment.reset_at.is_(None),
            )
            .with_for_update()
        )
        if session.attempt_id is not None
        else None
    )
    if bound is not None:
        _expire_if_due(db, bound, core.now())
    # Kept even when the next step is refused (no code, not on the list).
    db.commit()


def _code_has_exam_left(db: Session, company: UUID, employee_id: UUID, code_id: UUID) -> bool:
    """True while an exam on this code is still approved and not submitted."""
    submitted = (
        select(HciAssignment.id)
        .where(
            HciAssignment.company_id == company,
            HciAssignment.exam_request_id == AssessmentExamRequest.id,
            HciAssignment.reset_at.is_(None),
            HciAssignment.status == "submitted",
        )
        .exists()
    )
    left = db.scalar(
        select(AssessmentExamRequest.id)
        .join(
            AssessmentExamCodeRequest,
            AssessmentExamCodeRequest.request_id == AssessmentExamRequest.id,
        )
        .where(
            AssessmentExamCodeRequest.company_id == company,
            AssessmentExamCodeRequest.code_id == code_id,
            AssessmentExamRequest.company_id == company,
            AssessmentExamRequest.employee_id == employee_id,
            AssessmentExamRequest.status == "approved",
            ~submitted,
        )
        .limit(1)
    )
    return left is not None


def _list_code(db: Session, session: AssessmentExamStationSession) -> AssessmentExamCode:
    """The redeemed code whose list this employee session shows."""
    if session.exam_code_id is None:
        raise _code_required()
    code = db.scalar(
        select(AssessmentExamCode).where(
            AssessmentExamCode.id == session.exam_code_id,
            AssessmentExamCode.company_id == session.company_id,
            AssessmentExamCode.employee_id == session.employee_id,
            AssessmentExamCode.redeemed_at.is_not(None),
        )
    )
    if code is None:
        db.commit()
        raise _code_required()
    return code


def _own_device_requests(
    db: Session, session: AssessmentExamStationSession
) -> list[AssessmentExamRequest]:
    """Spec 022: every exam a code would cover now (approved, not taken, on an
    active timed exam with a published version), also when its window is not
    open (listed as scheduled or closed, never opened), plus the exams taken
    in this session. No code is needed: the session is the assigned computer's."""
    company, employee_id = session.company_id, session.employee_id
    published = select(HciContentVersion.instrument_id).where(
        HciContentVersion.company_id == company, HciContentVersion.status == "published"
    )
    taken_here = select(HciAssignment.exam_request_id).where(
        HciAssignment.company_id == company,
        HciAssignment.employee_id == employee_id,
        HciAssignment.exam_request_id.is_not(None),
        HciAssignment.reset_at.is_(None),
        HciAssignment.status == "submitted",
        HciAssignment.submitted_at >= session.created_at,
    )
    query = (
        select(AssessmentExamRequest)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .where(
            AssessmentExamRequest.company_id == company,
            AssessmentExamRequest.employee_id == employee_id,
            HciInstrument.company_id == company,
            or_(
                and_(
                    AssessmentExamRequest.status == "approved",
                    AssessmentExamRequest.id.not_in(_taken_requests(db, company, employee_id)),
                    HciInstrument.track == "exam",
                    HciInstrument.is_active.is_(True),
                    HciInstrument.time_limit_minutes > 0,
                    HciInstrument.id.in_(published),
                ),
                and_(
                    AssessmentExamRequest.status.in_(("approved", "completed")),
                    AssessmentExamRequest.id.in_(taken_here),
                ),
            ),
        )
    )
    return list(
        db.scalars(
            query.order_by(AssessmentExamRequest.created_at, AssessmentExamRequest.id).limit(50)
        )
    )


def _list_requests(
    db: Session, session: AssessmentExamStationSession, candidate: bool
) -> list[AssessmentExamRequest]:
    """Candidate: every exam assigned to him. Employee: the exams on his code,
    or (spec 022, own-device session) every exam ready for him."""
    if not candidate and session.access == OWN_DEVICE:
        return _own_device_requests(db, session)
    query = select(AssessmentExamRequest).where(
        AssessmentExamRequest.company_id == session.company_id,
        AssessmentExamRequest.employee_id == session.employee_id,
        AssessmentExamRequest.status.in_(("approved", "completed")),
    )
    if not candidate:
        code = _list_code(db, session)
        query = query.where(
            AssessmentExamRequest.id.in_(
                select(AssessmentExamCodeRequest.request_id).where(
                    AssessmentExamCodeRequest.company_id == session.company_id,
                    AssessmentExamCodeRequest.code_id == code.id,
                )
            )
        )
    return list(
        db.scalars(
            query.order_by(AssessmentExamRequest.created_at, AssessmentExamRequest.id).limit(50)
        )
    )


def _exam_list(db: Session, session: AssessmentExamStationSession) -> dict:
    """The person's exams with their state. Never a score or result.

    When every exam is taken the list is done: the session ends with this
    answer (the page shows the finish screen and signs out)."""
    company = session.company_id
    candidate = is_candidate_session(db, session)
    requests = _list_requests(db, session, candidate)
    live = (
        dict(
            db.execute(
                select(HciAssignment.exam_request_id, HciAssignment.status).where(
                    HciAssignment.company_id == company,
                    HciAssignment.employee_id == session.employee_id,
                    HciAssignment.exam_request_id.in_([row.id for row in requests]),
                    HciAssignment.reset_at.is_(None),
                    # One live (or submitted) attempt per request at most; a
                    # voided one would otherwise shadow it in this mapping.
                    HciAssignment.status != core.VOIDED_STATUS,
                )
            ).all()
        )
        if requests
        else {}
    )
    instruments = (
        {
            row.id: row
            for row in db.scalars(
                select(HciInstrument).where(
                    HciInstrument.company_id == company,
                    HciInstrument.id.in_({row.instrument_id for row in requests}),
                )
            )
        }
        if requests
        else {}
    )
    published = core.published_version_ids(db, company, list(instruments))
    versions = (
        {
            row.instrument_id: row
            for row in db.scalars(
                select(HciContentVersion)
                .options(undefer(HciContentVersion.items))
                .where(
                    HciContentVersion.company_id == company,
                    HciContentVersion.id.in_(list(published.values())),
                )
            )
        }
        if published
        else {}
    )
    subjects = core.subject_names(db, company, [row.subject_id for row in instruments.values()])
    exams = []
    current = core.now()
    for request in requests:
        instrument = instruments.get(request.instrument_id)
        if instrument is None:
            continue
        status = live.get(request.id)
        window = availability.window_state(current, request.available_from, request.available_until)
        if status == "submitted" or request.status == "completed":
            state = "taken"
        elif status in ("assigned", "in_progress"):
            state = "in_progress"
        elif window == availability.NOT_YET:
            state = "scheduled"
        elif window == availability.CLOSED:
            state = "closed"
        else:
            state = "available"
        version = versions.get(instrument.id)
        items = list(version.items) if version is not None else []
        languages = (
            _languages(
                {
                    "code": instrument.code,
                    "items": items,
                    "passages": version.source_metadata.get("passages", []),
                    "languages": list(instrument.languages or ["en"]),
                }
            )
            if version is not None
            else []
        )
        subject = subjects.get(instrument.subject_id)
        exams.append(
            {
                "request_id": str(request.id),
                "title": instrument.title,
                "title_ar": (version.source_metadata or {}).get("title_ar", "")
                if version is not None
                else "",
                "subject": subject.name if subject else None,
                "level": instrument.level,
                "time_limit_minutes": instrument.time_limit_minutes or 0,
                "item_count": len(items),
                "languages": languages,
                "state": state,
                # Spec 022: the optional window (UTC); shown in the person's language.
                "available_from": core.iso(request.available_from),
                "available_until": core.iso(request.available_until),
                "window_state": window,
            }
        )
    name = db.scalar(
        select(Employee.name).where(
            Employee.id == session.employee_id, Employee.company_id == company
        )
    )
    all_done = all(row["state"] == "taken" for row in exams)
    if session.access == OWN_DEVICE and not candidate:
        # Nothing may be ready yet on the assigned computer: an empty list is not a finish.
        all_done = bool(exams) and all_done
    if all_done:
        session.ended_at, session.end_reason = core.now(), "submitted"
    return {
        "name": name or "",
        "person": CANDIDATE if candidate else EMPLOYEE,
        "notice": candidate_notice() if candidate else None,
        "exams": exams,
        "all_done": all_done,
        "access": session.access or CODE_ACCESS,
        # Spec 022: exam windows are shown in the company's time zone.
        "time_zone": core.company_time_zone(db, company)
        if any(row["available_from"] or row["available_until"] for row in exams)
        else None,
    }


def redeem(db: Session, session: AssessmentExamStationSession, code: str) -> dict:
    """Employee: the one code HR revealed opens the list of exams it covers.

    15 minutes from reveal, single use, bound to the employee. Wrong codes
    count toward the per-employee lock (5 within 15 minutes)."""
    if is_candidate_session(db, session):
        raise ApiError("EXAM_STATION_EMPLOYEE_ONLY", "This step is for employees only.", 403)
    company = session.company_id
    current = core.now()
    # Locked first so parallel attempts are counted one after another; at the
    # limit the code is refused without being looked up or consumed.
    _lock_employee(db, session)
    _prune_failures(db, session, current)
    if exam_codes.failed_redemptions_exhausted(_recent_failures(db, session, current)):
        raise _code_locked(db, session, current)
    if exam_codes.normalize_code(code) is None:
        raise _fail_code(db, session, current)
    row = db.scalar(
        select(AssessmentExamCode)
        .where(
            AssessmentExamCode.company_id == company,
            AssessmentExamCode.code_hash == exam_code_hash(code, company),
        )
        .with_for_update()
    )
    # Spec 013 codes (one request each) are not list codes.
    if row is None or row.request_id is not None:
        raise _fail_code(db, session, current)
    outcome = exam_codes.redeem_outcome(
        exam_codes.CodeState(
            employee_id=row.employee_id,
            request_id=None,
            expires_at=core.utc(row.expires_at),
            redeemed_at=row.redeemed_at,
            revoked_at=row.revoked_at,
        ),
        employee_id=session.employee_id,
        request_id=None,
        now=current,
    )
    if outcome != "ok":
        row.failed_attempts += 1
        raise _fail_code(db, session, current)
    row.redeemed_at = current
    session.exam_code_id = row.id
    _clear_employee_failures(db, session)
    _log_code(db, session, True)
    db.flush()
    _settle(db, session)
    data = _exam_list(db, session)
    _log_list_opened(db, session, len(data.get("exams") or []))
    db.commit()
    return data


def exams(db: Session, session: AssessmentExamStationSession) -> dict:
    _guard_own_device(db, session)
    _settle(db, session)
    data = _exam_list(db, session)
    _log_list_opened(db, session, len(data.get("exams") or []))
    db.commit()
    return data


def open_exam(db: Session, session: AssessmentExamStationSession, request_id: UUID) -> dict:
    """Open one exam from the person's list (the packet is frozen now)."""
    candidate = is_candidate_session(db, session)
    company = session.company_id
    allowed = own_device_still_allowed(db, session)
    _settle(db, session)
    if not candidate and request_id not in {row.id for row in _list_requests(db, session, False)}:
        db.commit()
        raise _not_on_list()
    request = db.scalar(
        select(AssessmentExamRequest)
        .where(
            AssessmentExamRequest.id == request_id,
            AssessmentExamRequest.company_id == company,
            AssessmentExamRequest.employee_id == session.employee_id,
        )
        .with_for_update()
    )
    if request is None or request.status not in ("approved", "completed"):
        db.commit()
        raise _not_on_list()
    live = core.live_attempt(db, company, request.id, lock=True)
    if request.status == "completed" or (live is not None and live.status == "submitted"):
        db.commit()
        raise _taken()
    if not allowed and (live is None or live.status != "in_progress"):
        # Spec 022: revoked own-device session; only a running attempt continues.
        db.commit()
        raise _own_device_revoked()
    if live is not None:
        # Opened earlier (for example before a sign-out): continue it here.
        if session.attempt_id != live.id:
            _guard_bound_attempt(db, company, session)
            core.end_station_sessions(db, company, "replaced", attempt_id=live.id)
            db.flush()
            session.attempt_id = live.id
            db.flush()
        live = db.scalar(
            select(HciAssignment)
            .options(undefer(HciAssignment.encrypted_form))
            .where(HciAssignment.id == live.id, HciAssignment.company_id == company)
            .execution_options(populate_existing=True)
        )
        packet = results.packet_of(live)
        employee_name = db.scalar(select(Employee.name).where(Employee.id == session.employee_id))
        db.commit()
        return _intro(db, live, packet, employee_name or "", candidate=candidate)
    _guard_bound_attempt(db, company, session)
    return _open_attempt(db, session, request, candidate=candidate)


def _window_error(state: str) -> ApiError:
    if state == availability.NOT_YET:
        return ApiError("EXAM_NOT_AVAILABLE_YET", "This exam is not available yet.", 409)
    return ApiError("EXAM_WINDOW_CLOSED", "The time to take this exam is over.", 409)


def guard_window(db: Session, request: AssessmentExamRequest, current: datetime) -> None:
    """Spec 022: the one check before an attempt is opened or started."""
    state = availability.window_state(current, request.available_from, request.available_until)
    if state != availability.OPEN:
        db.commit()
        raise _window_error(state)


def _open_attempt(
    db: Session,
    session: AssessmentExamStationSession,
    request: AssessmentExamRequest,
    *,
    candidate: bool = False,
) -> dict:
    """Open the attempt of an approved request and bind it to this session.

    The same packet is frozen (items, sealed keys, pass mark) at this moment.
    """
    company = session.company_id
    guard_window(db, request, core.now())
    if core.live_attempt(db, company, request.id) is not None:
        raise ApiError("EXAM_ATTEMPT_EXISTS", "This exam is already open.", 409)
    instrument = core.exam_instrument(db, company, request.instrument_id)
    published = core.published_version_ids(db, company, [request.instrument_id])
    if instrument is None or request.instrument_id not in published:
        raise ApiError("ASSESSMENT_EXAM_UNAVAILABLE", "This exam is no longer available.", 409)
    if not instrument.time_limit_minutes:
        raise ApiError("ASSESSMENT_TIME_LIMIT_REQUIRED", "This exam has no time limit.", 409)
    version = db.scalar(
        select(HciContentVersion)
        .options(undefer(HciContentVersion.items))
        .where(
            HciContentVersion.id == published[request.instrument_id],
            HciContentVersion.company_id == company,
        )
    )
    rules = source_rules(db, company, version.id, version)
    items = version.items
    validate_rules(items, rules)
    identity = uuid4()
    packet = {
        "items": items,
        "rules": rules,
        "title": instrument.title,
        "code": instrument.code,
        "instructions": version.source_metadata.get("instructions", ""),
        "instructions_ar": version.source_metadata.get("instructions_ar", ""),
        "title_ar": version.source_metadata.get("title_ar", ""),
        "passages": version.source_metadata.get("passages", []),
        "version_id": str(version.id),
        "source_sha256": version.content_sha256,
        "languages": list(instrument.languages or ["en"]),
        "subject_id": str(instrument.subject_id) if instrument.subject_id else None,
        "level": instrument.level,
        "pass_mark": str(instrument.pass_mark),
        # Frozen like the pass mark: switching the test's marking later never
        # changes which questions of an attempt already taken a person marks.
        "marker_mode": instrument.marker_mode,
        # Spec 020: whether the person sees section names (display only; the
        # sealed items above keep their sections for scoring and reports).
        "show_sections": bool(instrument.show_sections),
        # Spec 021: exits allowed before a forced submit (None = count only).
        "exam_exit_limit": instrument.exam_exit_limit
        if instrument.assessment_kind in bank_rules.EXIT_LIMIT_KINDS
        else None,
    }
    # Public integrity values must not become an oracle for the sealed keys.
    public_packet = {key: value for key, value in packet.items() if key != "rules"}
    previous_attempts = (
        db.scalar(
            select(func.count())
            .select_from(HciAssignment)
            .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
            .where(
                HciAssignment.company_id == company,
                HciAssignment.employee_id == session.employee_id,
                AssessmentExamRequest.instrument_id == instrument.id,
            )
        )
        or 0
    )
    attempt = HciAssignment(
        id=identity,
        company_id=company,
        campaign_id=None,
        employee_id=session.employee_id,
        status="assigned",
        track="exam",
        version_id=version.id,
        exam_request_id=request.id,
        attempt_number=previous_attempts + 1,
        duration_minutes=instrument.time_limit_minutes,
        form_sha256=sha256(
            json.dumps(public_packet, sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest(),
        question_sha256=question_set_fingerprint(items),
        encrypted_form=seal(packet, company, identity, "form"),
        revision=1,
        # Spec 021: frozen with the packet; HR may clear it (exemption) before Start.
        exit_limit=packet["exam_exit_limit"],
    )
    # HR's exemption set on the request before open carries onto the attempt.
    exits.copy_request_exemption(request, attempt)
    db.add(attempt)
    request.revision += 1
    try:
        # Insert the attempt before anything that references it (no ORM
        # relationships here, so the flush order is not inferred).
        db.flush()
        session.attempt_id = identity
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ApiError("EXAM_ATTEMPT_EXISTS", "This exam is already open.", 409) from None
    employee_name = db.scalar(select(Employee.name).where(Employee.id == session.employee_id))
    return _intro(db, attempt, packet, employee_name or "", candidate=candidate)


def start(db: Session, session: AssessmentExamStationSession, payload: StationStart) -> dict:
    attempt = _attempt(db, session)
    packet = results.packet_of(attempt)
    if attempt.status == "in_progress":
        _guard_deadline(db, attempt)
        if attempt.language != payload.language:
            raise ApiError("HCI_LANGUAGE_FROZEN", "The language cannot change after start.", 409)
        db.commit()
        return _attempt_view(db, attempt, packet)
    if attempt.status != "assigned":
        raise _expired() if attempt.status == "submitted" else _no_attempt()
    _guard_own_device(db, session)
    window_request = db.scalar(
        select(AssessmentExamRequest).where(
            AssessmentExamRequest.id == attempt.exam_request_id,
            AssessmentExamRequest.company_id == attempt.company_id,
        )
    )
    if window_request is not None:
        guard_window(db, window_request, core.now())
    if attempt.revision != payload.expected_revision:
        raise ApiError(
            "HCI_REVISION_CONFLICT", "Another change was saved. Refresh before trying again.", 409
        )
    if payload.language not in _languages(packet):
        raise ApiError(
            "EXAM_LANGUAGE_UNAVAILABLE", "This exam is not available in that language.", 422
        )
    current = core.now()
    exempt = attempt.exit_exempt_at is not None
    attempt.exit_limit = None if exempt else packet.get("exam_exit_limit")
    if payload.exit_rule_acknowledged:
        _acknowledge(db, attempt, current)
    if attempt.exit_limit is not None and attempt.exit_rule_acknowledged_at is None:
        db.commit()
        raise ApiError(
            "EXAM_EXIT_RULE_NOT_ACKNOWLEDGED",
            'Tick "I understand" under the rules before you start.',
            409,
        )
    attempt.language = payload.language
    attempt.started_at = attempt.consented_at = current
    attempt.deadline = current + timedelta(minutes=attempt.duration_minutes)
    attempt.status, attempt.revision = "in_progress", attempt.revision + 1
    assessment_log.activity(
        db,
        "exam_started",
        company_id=attempt.company_id,
        summary=f"Exam started ({payload.language})",
        employee_id=attempt.employee_id,
        attempt_id=attempt.id,
        instrument_id=_instrument_id(db, attempt),
        details={"language": payload.language, "attempt_number": attempt.attempt_number},
    )
    db.commit()
    return _attempt_view(db, attempt, packet)


def current_attempt(db: Session, session: AssessmentExamStationSession) -> dict:
    attempt = _attempt(db, session)
    _guard_deadline(db, attempt)
    view = _attempt_view(db, attempt)
    db.commit()
    return view


def intro(db: Session, session: AssessmentExamStationSession) -> dict:
    attempt = _attempt(db, session)
    packet = results.packet_of(attempt)
    employee_name = db.scalar(select(Employee.name).where(Employee.id == session.employee_id))
    candidate = is_candidate_session(db, session)
    db.commit()
    return _intro(db, attempt, packet, employee_name or "", candidate=candidate)


# ---- spec 021: leaving the exam page -----------------------------------------------


def _acknowledge(db: Session, attempt: HciAssignment, current: datetime) -> None:
    """Store the "I understand" tick once (first time wins)."""
    if attempt.exit_rule_acknowledged_at is not None:
        return
    attempt.exit_rule_acknowledged_at = current
    exits.log_attempt(
        db,
        attempt,
        "exit_rule_acknowledged",
        "Agreed to the rule on leaving the exam page",
        {"limit": attempt.exit_limit},
    )


def acknowledge_exits(db: Session, session: AssessmentExamStationSession) -> dict:
    attempt = _attempt(db, session)
    if attempt.status not in ("assigned", "in_progress"):
        raise _submitted_error(attempt)
    _acknowledge(db, attempt, core.now())
    db.commit()
    return {
        "acknowledged_at": core.iso(attempt.exit_rule_acknowledged_at),
        "exit_rule": exits.exit_rule(attempt),
    }


def _submitted_error(attempt: HciAssignment) -> ApiError:
    return ApiError(
        "EXAM_ATTEMPT_SUBMITTED",
        "This exam has already been submitted.",
        409,
        details={"forced": attempt.submit_reason == "forced", "limit": attempt.exit_limit},
    )


def _own_attempt(
    db: Session, session: AssessmentExamStationSession, attempt_id: UUID | None
) -> HciAssignment | None:
    """The person's own attempt named in the body (the session is freed on submit)."""
    if attempt_id is None:
        return None
    return db.scalar(
        select(HciAssignment).where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == session.company_id,
            HciAssignment.employee_id == session.employee_id,
            HciAssignment.track == "exam",
            HciAssignment.reset_at.is_(None),
        )
    )


def _exit_view(row, used: int, limit: int | None, forced: bool) -> dict:
    return {
        "counted": bool(row.counted),
        "seconds_away": float(row.seconds_away),
        "used": used,
        "limit": limit,
        "final_warning": not forced and exit_rules.final_warning(used, limit),
        "forced": forced,
    }


def _focus_device_id(db: Session, session: AssessmentExamStationSession) -> UUID | None:
    """Spec 022 (R05/R08): whose tracker windows may excuse an exit.

    An own-device session: only the tracker computer that opened it. A code
    session (any browser): only the employee's assigned computer now
    (``assigned_device``), the one HR knows as his tracking computer; another
    install of his (an old laptop, a second sign-in) cannot excuse exits.
    Candidates have no tracker: None."""
    if session.access == OWN_DEVICE:
        return session.tracker_device_id
    device = assigned_device(db, session.employee_id, session.company_id)
    return device.id if device is not None else None


def _tracker_window_overlap(
    db: Session,
    session: AssessmentExamStationSession,
    attempt: HciAssignment,
    left: datetime,
    returned: datetime,
    current: datetime,
) -> bool:
    """Spec 022: did a tracker window of this employee's tracking computer
    overlap the exit? (One indexed, bounded query; the rule itself is
    ``exit_rules.overlaps_focus_event``.) No event covers more than
    ``OPEN_FOCUS_EVENT_MAX`` (open or closed), so older ones are not read."""
    device_id = _focus_device_id(db, session)
    if device_id is None:
        return False
    earliest = left - exit_rules.OPEN_FOCUS_EVENT_MAX - exit_rules.FOCUS_MARGIN
    rows = db.execute(
        select(AssessmentTrackerFocusEvent.shown_at, AssessmentTrackerFocusEvent.hidden_at)
        .where(
            AssessmentTrackerFocusEvent.company_id == attempt.company_id,
            AssessmentTrackerFocusEvent.employee_id == attempt.employee_id,
            AssessmentTrackerFocusEvent.device_id == device_id,
            AssessmentTrackerFocusEvent.shown_at <= returned + exit_rules.FOCUS_MARGIN,
            AssessmentTrackerFocusEvent.shown_at >= earliest,
            or_(
                AssessmentTrackerFocusEvent.hidden_at.is_(None),
                AssessmentTrackerFocusEvent.hidden_at >= left - exit_rules.FOCUS_MARGIN,
            ),
        )
        .limit(20)
    ).all()
    return any(
        exit_rules.overlaps_focus_event(left, returned, core.utc(shown), core.utc(hidden), current)
        for shown, hidden in rows
    )


def record_exit(db: Session, session: AssessmentExamStationSession, payload: StationExit) -> dict:
    """One exit from the exam page (spec 021). Idempotent per ``client_exit_id``.

    The server alone decides whether it counts and keeps the count, so a reload
    or a second sign-in never resets it. At the limit the saved answers are
    submitted at once (``forced``) through the same path as a normal submit."""
    from app.core.config import settings

    if session.attempt_id is None or (
        payload.attempt_id is not None and payload.attempt_id != session.attempt_id
    ):
        own = _own_attempt(db, session, payload.attempt_id)
        if own is not None and own.status == "submitted":
            db.commit()
            raise _submitted_error(own)
        raise _no_attempt()
    attempt = _attempt(db, session)
    if attempt.status == "submitted":
        raise _submitted_error(attempt)
    if attempt.status != "in_progress":
        raise ApiError("EXAM_NOT_STARTED", "Start the exam before answering.", 409)
    limit = attempt.exit_limit
    existing = exits.find_exit(db, attempt, payload.client_exit_id)
    if existing is not None:
        used, _ = exits.counted_totals(db, attempt)
        db.commit()
        return _exit_view(existing, used, limit, False)
    current = core.now()
    deadline = core.utc(attempt.deadline)
    until = min(current, deadline) if deadline is not None else current
    left, returned, seconds = exit_rules.place_exit(
        core.utc(payload.left_at),
        core.utc(payload.returned_at),
        core.utc(attempt.started_at),
        until,
        away_ms=payload.away_ms,
        sent_at=core.utc(payload.sent_at),
        received_at=current,
    )
    counted = exit_rules.is_counted(seconds, settings.assessment_exit_threshold_seconds)
    # Spec 022: a tracker window (idle alert, update, ...) took focus meanwhile.
    tracker_window = _tracker_window_overlap(db, session, attempt, left, returned, current)
    if tracker_window:
        counted = False
    row = AssessmentExamExit(
        company_id=attempt.company_id,
        attempt_id=attempt.id,
        client_exit_id=payload.client_exit_id,
        left_at=left,
        returned_at=returned,
        seconds_away=seconds,
        counted=counted,
        tracker_window=tracker_window,
        created_at=current,
    )
    db.add(row)
    used = exits.sync_leave_totals(db, attempt)
    instrument_id = exits.instrument_id_of(db, attempt)
    exits.log_attempt(
        db,
        attempt,
        "exam_exit",
        f"Left the exam page for {float(seconds):g} s"
        + (f" (exit {used} of {limit})" if counted and limit else "")
        + (" (tracker window, not counted)" if tracker_window else "")
        + ("" if counted or tracker_window else " (not counted)"),
        {
            "left_at": core.iso(left),
            "returned_at": core.iso(returned),
            "seconds_away": float(seconds),
            "counted": counted,
            "tracker_window": tracker_window,
            "used": used,
            "limit": limit,
        },
        instrument_id=instrument_id,
    )
    if _expire_if_due(db, attempt, current):
        # Time ran out while away: the exit is kept, the saved answers go in.
        db.commit()
        raise _expired()
    forced = counted and exit_rules.must_force(used, limit)
    if forced:
        if attempt.encrypted_answers is None:
            attempt.encrypted_answers = seal(
                {"answers": {}, "flags": []}, attempt.company_id, attempt.id, "answers"
            )
        _submit_now(db, attempt, current, "forced")
    db.commit()
    if forced:
        session.failed_redemptions = 0
    return _exit_view(row, used, limit, forced)


# ---- autosave and submit ------------------------------------------------------------


def _envelope(packet: dict, payload: StationAnswers) -> dict:
    try:
        validate_answers(packet["items"], payload.answers)
    except ValueError as error:
        raise ApiError("EXAM_INVALID_ANSWER", str(error), 422) from None
    ids = {item["original_id"] for item in packet["items"]}
    flags = list(dict.fromkeys(payload.flags))
    if not set(flags) <= ids:
        raise ApiError("EXAM_INVALID_ANSWER", "A flag refers to a question outside this exam.", 422)
    answers = {key: value for key, value in payload.answers.items() if value is not None}
    return {"answers": answers, "flags": flags}


def _saved(attempt: HciAssignment) -> dict | None:
    if not attempt.encrypted_answers:
        return None
    answers, flags = results.answers_of(attempt)
    return {"answers": answers, "flags": flags}


def _save_view(attempt: HciAssignment) -> dict:
    return {
        "revision": attempt.revision,
        "saved_at": core.iso(core.now()),
        "server_time": core.iso(core.now()),
        "deadline": core.iso(attempt.deadline),
    }


def _record_leave(db: Session, attempt: HciAssignment, payload: StationAnswers) -> None:
    """Spec 015: running totals of leaving the page; kept only while in progress.

    HR reads them on the answer sheet; no response to the person carries them.
    Spec 021: kept even when the page reports exits (``record_exit`` raises
    them to the counted exits at least), so HR sees leaves never sent as exits.
    The forced-submit count uses the stored exits only."""
    if payload.leave is None or attempt.status != "in_progress":
        return
    attempt.exam_leave_count, attempt.exam_leave_seconds = exam_codes.leave_totals(
        (attempt.exam_leave_count or 0, attempt.exam_leave_seconds or 0),
        (payload.leave.count, payload.leave.seconds),
        attempt.duration_minutes or 0,
    )


def save(db: Session, session: AssessmentExamStationSession, payload: StationAnswers) -> dict:
    attempt = _attempt(db, session)
    if attempt.status == "submitted":
        raise _expired()
    if attempt.status != "in_progress":
        raise ApiError("EXAM_NOT_STARTED", "Start the exam before answering.", 409)
    _guard_deadline(db, attempt)
    _record_leave(db, attempt, payload)
    packet = results.packet_of(attempt)
    envelope = _envelope(packet, payload)
    if _saved(attempt) == envelope:
        db.commit()
        return _save_view(attempt)
    if attempt.revision != payload.expected_revision:
        raise ApiError(
            "HCI_REVISION_CONFLICT", "Another change was saved. Refresh before trying again.", 409
        )
    attempt.encrypted_answers = seal(envelope, attempt.company_id, attempt.id, "answers")
    attempt.revision += 1
    db.commit()
    return _save_view(attempt)


def submit(db: Session, session: AssessmentExamStationSession, payload: StationAnswers) -> dict:
    attempt = _attempt(db, session)
    packet = results.packet_of(attempt)
    if attempt.status == "submitted":
        if _saved(attempt) == _envelope(packet, payload):
            return {"status": "submitted"}
        raise ApiError("HCI_SUBMISSION_FROZEN", "A submitted exam cannot be changed.", 409)
    if attempt.status != "in_progress":
        raise ApiError("EXAM_NOT_STARTED", "Start the exam before submitting.", 409)
    _guard_deadline(db, attempt)
    envelope = _envelope(packet, payload)
    if _saved(attempt) != envelope and attempt.revision != payload.expected_revision:
        raise ApiError(
            "HCI_REVISION_CONFLICT", "Another change was saved. Refresh before trying again.", 409
        )
    _record_leave(db, attempt, payload)
    attempt.encrypted_answers = seal(envelope, attempt.company_id, attempt.id, "answers")
    _submit_now(db, attempt, core.now(), "person")
    db.commit()
    session.failed_redemptions = 0
    return {"status": "submitted"}


def figure(db: Session, session: AssessmentExamStationSession, asset_id: UUID):
    from app.services.hci_assets import asset_path

    attempt = _attempt(db, session)
    if attempt.status != "in_progress":
        raise ApiError("HCI_FIGURE_NOT_FOUND", "Figure was not found.", 404)
    _guard_deadline(db, attempt)
    packet = results.packet_of(attempt)
    allowed = {
        str(value)
        for item in packet["items"]
        for value in [
            item.get("stimulus_asset_id"),
            *[choice.get("stimulus_asset_id") for choice in item.get("choices", [])],
        ]
        if value
    }
    if str(asset_id) not in allowed:
        raise ApiError("HCI_FIGURE_NOT_FOUND", "Figure was not found.", 404)
    asset = db.scalar(
        select(HciContentAsset).where(
            HciContentAsset.id == asset_id, HciContentAsset.company_id == attempt.company_id
        )
    )
    if asset is None:
        raise ApiError("HCI_FIGURE_NOT_FOUND", "Figure was not found.", 404)
    path = asset_path(asset)
    if not path.is_file() or path.stat().st_size != asset.byte_size:
        raise ApiError("HCI_FIGURE_UNAVAILABLE", "The figure is unavailable. Tell HR.", 503)
    db.commit()
    return path, asset.content_type


# ---- spec 014: candidate notice ---------------------------------------------------


def _months_text(months: int) -> str:
    word = _RETENTION_WORDS.get(months, str(months))
    return f"{word} month" if months == 1 else f"{word} months"


def _months_ar(months: int) -> str:
    if months == 1:
        return "شهر واحد"
    if months == 2:
        return "شهرين"
    if 3 <= months <= 10:
        return f"{months} أشهر"
    return f"{months} شهراً"


def candidate_notice() -> dict:
    from app.core.config import settings

    months = _months_text(settings.candidate_retention_months)
    return {
        "heading": "Before you start",
        "collected": "We collect your answers to these exams and the scores they receive.",
        # Candidates are HR only (owner decision 2026-12-13): no team leader sees them.
        "who_sees": "Only HR can see them. Your score is not shown to you.",
        "deletion": (
            "If you are not hired, your details, answers and scores are deleted "
            f"{months} after that decision."
        ),
        "heading_ar": "قبل أن تبدأ",
        "collected_ar": "نحفظ إجاباتك عن هذه الاختبارات والدرجات التي تحصل عليها.",
        "who_sees_ar": "لا يطّلع عليها إلا فريق الموارد البشرية. لن تُعرض عليك درجتك.",
        "deletion_ar": (
            "إذا لم يتم تعيينك، تُحذف بياناتك وإجاباتك ودرجاتك بعد "
            f"{_months_ar(settings.candidate_retention_months)} من ذلك القرار."
        ),
    }


# ---- job --------------------------------------------------------------------------


def finalize_expired(
    db: Session, now: datetime, limit: int = 100, *, company_id: UUID | None = None
) -> int:
    """Submit saved answers of exam attempts whose deadline has passed, and void
    attempts that were redeemed but never started (``core.void_unstarted_attempts``).

    Bounded by ``limit``; skips rows locked by a live station call. Flushes
    only: the caller (``hci_jobs.maintain``) commits.
    """
    query = (
        select(HciAssignment)
        .options(undefer(HciAssignment.encrypted_form), undefer(HciAssignment.encrypted_answers))
        .where(
            HciAssignment.track == "exam",
            HciAssignment.status == "in_progress",
            HciAssignment.reset_at.is_(None),
            HciAssignment.deadline <= now,
            HciAssignment.exam_request_id.is_not(None),
        )
        .order_by(HciAssignment.deadline, HciAssignment.id)
        .limit(limit)
        .with_for_update(of=HciAssignment, skip_locked=True)
    )
    if company_id is not None:
        query = query.where(HciAssignment.company_id == company_id)
    done = 0
    for attempt in db.scalars(query):
        if _expire_if_due(db, attempt, now):
            done += 1
    # Attempts opened with a code but never started: void them (agent G).
    core.void_unstarted_attempts(db, company_id, now, limit=limit, commit_changes=False)
    _prune_expired_failures(db, now, limit, company_id=company_id)
    db.flush()
    return done


def _prune_expired_failures(
    db: Session, now: datetime, limit: int, *, company_id: UUID | None = None
) -> None:
    """Delete wrong-code and wrong-password rows that no longer count (bounded;
    redeem and sign-in also prune their own)."""
    for table, window_start in (
        (AssessmentExamCodeFailure, exam_codes.failure_window_start(now)),
        (AssessmentExamSignInFailure, exam_codes.sign_in_window_start(now)),
    ):
        stale = select(table.id).where(table.failed_at <= window_start)
        if company_id is not None:
            stale = stale.where(table.company_id == company_id)
        ids = list(db.scalars(stale.limit(limit * 10)))
        if ids:
            db.execute(
                delete(table).where(table.id.in_(ids)).execution_options(synchronize_session=False)
            )
