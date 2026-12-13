"""Spec 013 — exam-station sign-in, redeem, attempt, autosave, submit, finalize_expired.

Owner: agent A. Contract: specs/013-employee-assessments/contracts.md section 3.

Trust chain on every call: a registered device credential (``X-Exam-Device``),
then an opaque station session token (``kxs_…``, stored as SHA-256, never a
JWT) bound to that device and one employee, then a one-use code bound to that
employee's approved request. A new sign-in ends every earlier open session on
the device, so a second employee can never land in a previous session.

Answers: exam attempts seal ``{"answers": {...}, "flags": [...]}`` with
``hci_private.seal`` purpose ``answers`` (flags live inside the same sealed
envelope; nothing about them is stored in plain columns).

Timer: ``deadline = started_at + time_limit_minutes`` and never pauses. After
the deadline only the saved answers count: the next station call submits them,
and ``finalize_expired`` does the same from the HCI maintenance job.

Spec 014 candidates: a candidate signs in here with his temporary password
(hash on ``assessment_candidates``), enters one candidate code that covers all
his untaken exams, picks an exam from his list and takes it with the same
screens. He never receives a result: no response he can reach carries a score,
pass / not yet, section scores, pass mark, feedback or keys.

Never log codes, credentials, tokens, answers or keys.
"""

import json
from datetime import datetime, timedelta
from hashlib import sha256
from uuid import UUID, uuid4

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, undefer

from app.domain.assessments import arabic
from app.core.assessment_secrets import (
    candidate_code_hash,
    exam_code_hash,
    new_secret_token,
    token_hash,
)
from app.core.exceptions import ApiError
from app.core.hci_content_identity import question_set_fingerprint
from app.core.hci_private import seal
from app.core.security import verify_password
from app.domain.assessments import candidates as candidate_rules
from app.domain.assessments import exam_codes
from app.domain.hci.projection import employee_item
from app.domain.hci.scoring import validate_answers, validate_rules
from app.models import AdminUser, Employee
from app.models.assessments import (
    AssessmentCandidate,
    AssessmentCandidateCode,
    AssessmentExamCode,
    AssessmentExamCodeFailure,
    AssessmentExamDevice,
    AssessmentExamRequest,
    AssessmentExamStationSession,
    AssessmentSubject,
)
from app.models.hci_content import HciContentAsset, HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment
from app.schemas.assessments import StationAnswers, StationStart
from app.services import assessment_exams as core
from app.services import assessment_results as results
from app.services.assessment_access import candidates_enabled, require_not_author
from app.services.hci_attempts import available_languages
from app.services.hci_configuration import source_rules

STATION_RULES = [
    "The timer starts when you press Start and never pauses.",
    "Your answers are saved as you go. You can flag questions and come back to them.",
    "When the time runs out, your saved answers are submitted automatically.",
    "Your score is not shown on this device. It appears in My assessments.",
    "Copy and paste are turned off. Leave your phone with the supervisor.",
]
# Spec 014: a candidate never sees a score, so the fourth rule differs.
CANDIDATE_STATION_RULES = [
    STATION_RULES[0],
    STATION_RULES[1],
    STATION_RULES[2],
    "No score is shown to you, on this device or anywhere else.",
    STATION_RULES[4],
]
_RETENTION_WORDS = dict(
    enumerate("one two three four five six seven eight nine ten eleven twelve".split(), start=1)
)
# ---- wrong-code counter --------------------------------------------------------
# The decision uses a per-employee count: one assessment_exam_code_failures row
# per wrong code, counted over exam_codes.CODE_FAILURE_WINDOW across sign-ins and
# devices. The employee row is locked (FOR NO KEY UPDATE) before counting, so
# parallel wrong codes from one or several devices are serialized and cannot
# both slip under the limit. The session column failed_redemptions is still
# kept as a per-session record; nothing decides on it.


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


def _reset_session_counter(session: AssessmentExamStationSession) -> None:
    # Per-session record only; the per-employee count is not touched.
    session.failed_redemptions = 0


# ---- errors --------------------------------------------------------------------


def _session_ended() -> ApiError:
    return ApiError("EXAM_SESSION_ENDED", "This exam session has ended. Sign in again.", 401)


def _code_invalid() -> ApiError:
    return ApiError("EXAM_CODE_INVALID", "This code can't be used. Ask HR for a new one.", 422)


def _expired() -> ApiError:
    return ApiError(
        "EXAM_ATTEMPT_EXPIRED", "Time is up. Your saved answers have been submitted.", 409
    )


def _no_attempt() -> ApiError:
    return ApiError("EXAM_NO_ATTEMPT", "Enter your exam code first.", 404)


# ---- sessions ------------------------------------------------------------------


def authenticate_session(
    db: Session, device: AssessmentExamDevice, token: str | None
) -> AssessmentExamStationSession:
    if not token or not token.startswith("kxs_") or len(token) > 200:
        raise _session_ended()
    row = db.scalar(
        select(AssessmentExamStationSession)
        .where(
            AssessmentExamStationSession.token_hash == token_hash(token),
            AssessmentExamStationSession.company_id == device.company_id,
            AssessmentExamStationSession.device_id == device.id,
        )
        .with_for_update()
    )
    if row is None or row.ended_at is not None:
        db.commit()
        raise _session_ended()
    current = core.now()
    if current >= core.utc(row.expires_at):
        row.ended_at, row.end_reason = current, "expired"
        db.commit()
        raise _session_ended()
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
    db.commit()
    raise _session_ended()


def _candidate_may_sign_in(db: Session, company_id: UUID, employee_id: UUID, now: datetime) -> bool:
    if not candidates_enabled():
        return False
    candidate = db.scalar(
        select(AssessmentCandidate).where(
            AssessmentCandidate.company_id == company_id,
            AssessmentCandidate.employee_id == employee_id,
        )
    )
    return candidate is not None and _refusal(candidate, now) is None


def _expired_during_running_exam(
    db: Session, session: AssessmentExamStationSession, now: datetime
) -> bool:
    """True only when expiry is the sole refusal and this session holds a
    started exam whose deadline has not passed."""
    if not candidates_enabled() or session.attempt_id is None:
        return False
    candidate = db.scalar(
        select(AssessmentCandidate).where(
            AssessmentCandidate.company_id == session.company_id,
            AssessmentCandidate.employee_id == session.employee_id,
        )
    )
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
    return (
        db.scalar(
            select(Employee.status).where(
                Employee.id == session.employee_id, Employee.company_id == session.company_id
            )
        )
        == candidate_rules.CANDIDATE_STATUS
    )


def _require_employee_session(db: Session, session: AssessmentExamStationSession) -> None:
    if is_candidate_session(db, session):
        raise ApiError(
            "EXAM_STATION_EMPLOYEE_ONLY", "Candidates use their candidate code instead.", 403
        )


def _require_candidate_session(db: Session, session: AssessmentExamStationSession) -> None:
    if not is_candidate_session(db, session):
        raise ApiError("EXAM_STATION_CANDIDATE_ONLY", "This step is for candidates only.", 403)


def _match_employee(db: Session, company_id: UUID, email: str, password: str) -> Employee | None:
    """The portal's password rule, limited to the device's company and to people
    who already exist as employees (no account is created here)."""
    normalized = email.strip().lower()
    matches: dict[UUID, Employee] = {}
    for candidate in db.scalars(
        select(Employee)
        .where(
            Employee.company_id == company_id,
            func.lower(Employee.email) == normalized,
            Employee.status == "active",
            Employee.portal_password_hash.is_not(None),
        )
        .limit(10)
    ):
        if verify_password(password, candidate.portal_password_hash):
            matches[candidate.id] = candidate
    if not matches:
        for admin in db.scalars(
            select(AdminUser)
            .where(
                AdminUser.company_id == company_id,
                func.lower(AdminUser.email) == normalized,
                AdminUser.status == "active",
                AdminUser.employee_id.is_not(None),
            )
            .limit(10)
        ):
            if verify_password(password, admin.password_hash):
                linked = db.scalar(
                    select(Employee).where(
                        Employee.id == admin.employee_id,
                        Employee.company_id == company_id,
                        Employee.status == "active",
                    )
                )
                if linked is not None:
                    matches[linked.id] = linked
    return next(iter(matches.values())) if len(matches) == 1 else None


def _match_candidate(
    db: Session, company_id: UUID, email: str, password: str, now: datetime
) -> Employee | None:
    """Spec 014: the temporary password of a candidate who may sign in now.

    A refused candidate (expired, decided, no password) is treated exactly like
    a wrong password, so the answer never reveals that the account exists.
    """
    if not candidates_enabled():
        return None
    normalized = email.strip().lower()
    for employee, candidate in db.execute(
        select(Employee, AssessmentCandidate)
        .join(AssessmentCandidate, AssessmentCandidate.employee_id == Employee.id)
        .where(
            Employee.company_id == company_id,
            AssessmentCandidate.company_id == company_id,
            func.lower(Employee.email) == normalized,
            Employee.status == candidate_rules.CANDIDATE_STATUS,
        )
        .limit(2)
    ).all():
        if _refusal(candidate, now) is None and verify_password(
            candidate_rules.normalize_password(password), candidate.temp_password_hash
        ):
            return employee
    return None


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


def sign_in(db: Session, device: AssessmentExamDevice, email: str, password: str) -> dict:
    current = core.now()
    person = "employee"
    employee = _match_employee(db, device.company_id, email, password)
    if employee is None:
        employee = _match_candidate(db, device.company_id, email, password, current)
        person = "candidate"
    if employee is None:
        db.commit()
        raise ApiError("UNAUTHORIZED", "Email or password is incorrect.", 401)
    # Before this device's sessions are replaced: an attempt opened with a code
    # but never started, whose own session already ended, is voided here.
    core.void_unstarted_attempts(
        db, device.company_id, current, employee_id=employee.id, commit_changes=False
    )
    # A new sign-in always ends whatever was open on this device.
    core.end_station_sessions(db, device.company_id, "replaced", device_id=device.id)
    db.flush()
    token = new_secret_token("kxs")
    session = AssessmentExamStationSession(
        company_id=device.company_id,
        device_id=device.id,
        employee_id=employee.id,
        token_hash=token_hash(token),
        expires_at=current + exam_codes.STATION_SESSION_TTL,
    )
    db.add(session)
    db.flush()
    attempt = _resumable_attempt(db, employee)
    if attempt is not None:
        if _expire_if_due(db, attempt, current):
            attempt = None
        else:
            # Resume an attempt already opened with a code (timer keeps running).
            core.end_station_sessions(db, device.company_id, "replaced", attempt_id=attempt.id)
            db.flush()
            session.attempt_id = attempt.id
            attempt.exam_device_id = device.id
    db.commit()
    return {
        "session_token": token,
        "employee_name": employee.name,
        "expires_at": core.iso(session.expires_at),
        "attempt_id": str(session.attempt_id) if session.attempt_id else None,
        "person": person,
    }


def sign_out(db: Session, device: AssessmentExamDevice, token: str | None) -> None:
    if token and token.startswith("kxs_") and len(token) <= 200:
        row = db.scalar(
            select(AssessmentExamStationSession).where(
                AssessmentExamStationSession.token_hash == token_hash(token),
                AssessmentExamStationSession.company_id == device.company_id,
                AssessmentExamStationSession.device_id == device.id,
                AssessmentExamStationSession.ended_at.is_(None),
            )
        )
        if row is not None:
            row.ended_at, row.end_reason = core.now(), "signed_out"
            _reset_session_counter(row)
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


def _submit_now(db: Session, attempt: HciAssignment, current: datetime) -> None:
    request, instrument = _request_and_instrument(db, attempt)
    results.finalize_submission(db, attempt, instrument, request, current)
    candidate = (
        db.scalar(
            select(Employee.status).where(
                Employee.id == attempt.employee_id, Employee.company_id == attempt.company_id
            )
        )
        == candidate_rules.CANDIDATE_STATUS
    )
    if not candidate:
        core.end_station_sessions(db, attempt.company_id, "submitted", attempt_id=attempt.id)
        return
    # Spec 014: the candidate goes back to his exam list in the same session.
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
    _submit_now(db, attempt, deadline)
    return True


def _guard_deadline(db: Session, attempt: HciAssignment) -> None:
    if _expire_if_due(db, attempt, core.now()):
        db.commit()
        raise _expired()


def _languages(packet: dict) -> list[str]:
    offered = packet.get("languages") or ["en"]
    supported = available_languages(packet)
    return [language for language in ("en", "ar") if language in offered and language in supported]


def _public_item(item: dict, language: str | None) -> dict:
    # Same projection as the bank preview, so "preview as the employee" is exact.
    return employee_item(item, language or "en")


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
    data["items"] = [_public_item(item, attempt.language) for item in packet["items"]]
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
    return {
        "attempt_id": str(attempt.id),
        "employee_name": employee_name,
        "exam": _exam_header(db, attempt, packet),
        "start_by": _start_by(attempt),
        "time_limit_minutes": attempt.duration_minutes,
        "item_count": len(packet["items"]),
        "languages": _languages(packet),
        "rules": CANDIDATE_STATION_RULES if candidate else STATION_RULES,
        "rules_ar": arabic.CANDIDATE_STATION_RULES_AR if candidate else arabic.STATION_RULES_AR,
        "instructions": packet.get("instructions", ""),
        "instructions_ar": packet.get("instructions_ar", ""),
        "revision": attempt.revision,
    }


# ---- redeem, start, resume ---------------------------------------------------------


def _code_locked(db: Session, session: AssessmentExamStationSession, current: datetime) -> ApiError:
    """End the session; the employee's count keeps the lock for the window."""
    session.ended_at, session.end_reason = current, "code_locked"
    _reset_session_counter(session)
    db.commit()
    return ApiError(
        "EXAM_CODE_LOCKED", "Too many wrong codes. Ask HR to help you sign in again.", 429
    )


def _fail_code(db: Session, session: AssessmentExamStationSession, current: datetime) -> ApiError:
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


def redeem(
    db: Session,
    device: AssessmentExamDevice,
    session: AssessmentExamStationSession,
    code: str,
) -> dict:
    _require_employee_session(db, session)
    company = device.company_id
    _guard_bound_attempt(db, company, session)
    current = core.now()
    # Per-employee wrong-code count (15 minutes, across sign-ins and devices).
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
    if row is None:
        raise _fail_code(db, session, current)
    outcome = exam_codes.redeem_outcome(
        exam_codes.CodeState(
            employee_id=row.employee_id,
            request_id=row.request_id,
            expires_at=core.utc(row.expires_at),
            redeemed_at=row.redeemed_at,
            revoked_at=row.revoked_at,
        ),
        employee_id=session.employee_id,
        request_id=None,
        now=current,
    )
    request = core.request_or_404(db, company, row.request_id, lock=True)
    if (
        outcome != "ok"
        or request.status != "approved"
        or request.employee_id != session.employee_id
    ):
        row.failed_attempts += 1
        raise _fail_code(db, session, current)

    def mark_redeemed() -> None:
        row.redeemed_at, row.redeemed_device_id = current, device.id

    return _open_attempt(db, device, session, request, before_commit=mark_redeemed)


def _open_attempt(
    db: Session,
    device: AssessmentExamDevice,
    session: AssessmentExamStationSession,
    request: AssessmentExamRequest,
    *,
    before_commit=None,
    candidate: bool = False,
) -> dict:
    """Open the attempt of an approved request and bind it to this session.

    Shared by the spec 013 code redeem and the spec 014 candidate exam list:
    the same packet is frozen (items, sealed keys, pass mark) at this moment.
    """
    company = device.company_id
    if core.live_attempt(db, company, request.id) is not None:
        raise ApiError("EXAM_ATTEMPT_EXISTS", "This exam is already open.", 409)
    instrument = core.exam_instrument(db, company, request.instrument_id)
    published = core.published_version_ids(db, company, [request.instrument_id])
    if instrument is None or request.instrument_id not in published:
        raise ApiError("ASSESSMENT_EXAM_UNAVAILABLE", "This exam is no longer available.", 409)
    if not instrument.time_limit_minutes:
        raise ApiError("ASSESSMENT_TIME_LIMIT_REQUIRED", "This exam has no time limit.", 409)
    require_not_author(db, instrument, session.employee_id)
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
        exam_device_id=device.id,
        attempt_number=previous_attempts + 1,
        duration_minutes=instrument.time_limit_minutes,
        form_sha256=sha256(
            json.dumps(public_packet, sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest(),
        question_sha256=question_set_fingerprint(items),
        encrypted_form=seal(packet, company, identity, "form"),
        revision=1,
    )
    db.add(attempt)
    if before_commit is not None:
        before_commit()
    request.revision += 1
    try:
        # Insert the attempt before anything that references it (no ORM
        # relationships here, so the flush order is not inferred).
        db.flush()
        session.attempt_id = identity
        # Same transaction as the redeem: a correct code clears the count.
        _clear_employee_failures(db, session)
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
    if attempt.revision != payload.expected_revision:
        raise ApiError(
            "HCI_REVISION_CONFLICT", "Another change was saved. Refresh before trying again.", 409
        )
    if payload.language not in _languages(packet):
        raise ApiError(
            "EXAM_LANGUAGE_UNAVAILABLE", "This exam is not available in that language.", 422
        )
    current = core.now()
    attempt.language = payload.language
    attempt.started_at = attempt.consented_at = current
    attempt.deadline = current + timedelta(minutes=attempt.duration_minutes)
    attempt.status, attempt.revision = "in_progress", attempt.revision + 1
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


def save(db: Session, session: AssessmentExamStationSession, payload: StationAnswers) -> dict:
    attempt = _attempt(db, session)
    if attempt.status == "submitted":
        raise _expired()
    if attempt.status != "in_progress":
        raise ApiError("EXAM_NOT_STARTED", "Start the exam before answering.", 409)
    _guard_deadline(db, attempt)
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
    attempt.encrypted_answers = seal(envelope, attempt.company_id, attempt.id, "answers")
    _submit_now(db, attempt, core.now())
    db.commit()
    _reset_session_counter(session)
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


# ---- spec 014: candidate code and exam list ----------------------------------------


def _code_required() -> ApiError:
    return ApiError("CANDIDATE_CODE_REQUIRED", "Enter your candidate code to see your exams.", 403)


def _valid_candidate_code(
    db: Session, session: AssessmentExamStationSession
) -> AssessmentCandidateCode:
    if session.candidate_code_id is None:
        raise _code_required()
    code = db.scalar(
        select(AssessmentCandidateCode).where(
            AssessmentCandidateCode.id == session.candidate_code_id,
            AssessmentCandidateCode.company_id == session.company_id,
        )
    )
    if (
        code is None
        or candidate_rules.code_outcome(
            candidate_rules.CandidateCodeState(
                employee_id=code.employee_id,
                expires_at=core.utc(code.expires_at),
                revoked_at=code.revoked_at,
            ),
            employee_id=session.employee_id,
            now=core.now(),
        )
        != "ok"
    ):
        db.commit()
        raise _code_required()
    return code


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


def _candidate_list(
    db: Session, session: AssessmentExamStationSession, code: AssessmentCandidateCode
) -> dict:
    """The candidate's assigned exams with their state. Never a score or result."""
    company = session.company_id
    requests = list(
        db.scalars(
            select(AssessmentExamRequest)
            .where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.employee_id == session.employee_id,
                AssessmentExamRequest.status.in_(("approved", "completed")),
            )
            .order_by(AssessmentExamRequest.created_at, AssessmentExamRequest.id)
            .limit(50)
        )
    )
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
    for request in requests:
        instrument = instruments.get(request.instrument_id)
        if instrument is None:
            continue
        status = live.get(request.id)
        if status == "submitted" or request.status == "completed":
            state = "taken"
        elif status in ("assigned", "in_progress"):
            state = "in_progress"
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
            }
        )
    name = db.scalar(
        select(Employee.name).where(
            Employee.id == session.employee_id, Employee.company_id == company
        )
    )
    return {
        "candidate_name": name or "",
        "code_expires_at": core.iso(code.expires_at),
        "notice": candidate_notice(),
        "exams": exams,
    }


def candidate_unlock(db: Session, session: AssessmentExamStationSession, code: str) -> dict:
    """Enter the candidate code. Reusable while valid; wrong codes count toward
    the same per-employee 15-minute limit as exam codes (EXAM_CODE_LOCKED)."""
    _require_candidate_session(db, session)
    company = session.company_id
    current = core.now()
    _lock_employee(db, session)
    _prune_failures(db, session, current)
    if exam_codes.failed_redemptions_exhausted(_recent_failures(db, session, current)):
        raise _code_locked(db, session, current)
    if exam_codes.normalize_code(code) is None:
        raise _fail_code(db, session, current)
    try:
        hashed = candidate_code_hash(code, company)
    except ValueError:
        raise _fail_code(db, session, current) from None
    row = db.scalar(
        select(AssessmentCandidateCode).where(
            AssessmentCandidateCode.company_id == company,
            AssessmentCandidateCode.code_hash == hashed,
        )
    )
    if (
        row is None
        or candidate_rules.code_outcome(
            candidate_rules.CandidateCodeState(
                employee_id=row.employee_id,
                expires_at=core.utc(row.expires_at),
                revoked_at=row.revoked_at,
            ),
            employee_id=session.employee_id,
            now=current,
        )
        != "ok"
    ):
        raise _fail_code(db, session, current)
    session.candidate_code_id = row.id
    _clear_employee_failures(db, session)
    core.void_unstarted_attempts(db, company, employee_id=session.employee_id, commit_changes=False)
    data = _candidate_list(db, session, row)
    db.commit()
    return data


def candidate_exams(db: Session, session: AssessmentExamStationSession) -> dict:
    _require_candidate_session(db, session)
    code = _valid_candidate_code(db, session)
    # The 15-minute rule per exam: an opened, unstarted exam returns to the list.
    core.void_unstarted_attempts(
        db, session.company_id, employee_id=session.employee_id, commit_changes=False
    )
    data = _candidate_list(db, session, code)
    db.commit()
    return data


def _taken() -> ApiError:
    return ApiError("CANDIDATE_EXAM_TAKEN", "You have already taken this exam.", 409)


def open_candidate_exam(
    db: Session,
    device: AssessmentExamDevice,
    session: AssessmentExamStationSession,
    request_id: UUID,
) -> dict:
    """Open one exam from the candidate's list (same packet as spec 013 redeem)."""
    _require_candidate_session(db, session)
    _valid_candidate_code(db, session)
    company = device.company_id
    core.void_unstarted_attempts(db, company, employee_id=session.employee_id, commit_changes=False)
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
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    live = core.live_attempt(db, company, request.id, lock=True)
    if request.status == "completed" or (live is not None and live.status == "submitted"):
        db.commit()
        raise _taken()
    if live is not None:
        # Opened earlier (for example before a sign-out): continue it here.
        if session.attempt_id != live.id:
            _guard_bound_attempt(db, company, session)
            core.end_station_sessions(db, company, "replaced", attempt_id=live.id)
            db.flush()
            session.attempt_id = live.id
            live.exam_device_id = device.id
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
        return _intro(db, live, packet, employee_name or "", candidate=True)
    _guard_bound_attempt(db, company, session)
    return _open_attempt(db, device, session, request, candidate=True)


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
    """Delete wrong-code rows that no longer count (bounded; redeem also prunes)."""
    stale = select(AssessmentExamCodeFailure.id).where(
        AssessmentExamCodeFailure.failed_at <= exam_codes.failure_window_start(now)
    )
    if company_id is not None:
        stale = stale.where(AssessmentExamCodeFailure.company_id == company_id)
    ids = list(db.scalars(stale.limit(limit * 10)))
    if ids:
        db.execute(
            delete(AssessmentExamCodeFailure)
            .where(AssessmentExamCodeFailure.id.in_(ids))
            .execution_options(synchronize_session=False)
        )
