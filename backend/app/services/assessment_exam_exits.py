"""Spec 021 section 2: exits from the exam page, forced submit data, exemption.

The exam page reports every exit (``assessment_station.record_exit``); this
module stores them, keeps the spec 015 ``exam_leave_count/seconds`` totals at
max(counted exits, the page's own autosave totals) so leaves the page never
sent as exits stay visible to HR, builds the HR-only ``exit_log`` block and owns
HR's per-attempt exemption ("No forced submit for this attempt").

Where the exemption lives: on the exam request (``assessment_exam_requests``)
from approval until the person opens the exam, and on the attempt row
(``hci_assignments``) from open until Start. At open the request's exemption is
copied onto the attempt (limit null). HR may also change it on the opened, not
yet started attempt; that is mirrored onto the request so a voided and
re-opened attempt keeps it. After Start neither can change (409).

Never log or return answers, keys or codes; the exemption reason is sealed.
"""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, undefer

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.assessments import bank_rules
from app.models import AdminUser
from app.models.assessments import AssessmentExamExit, AssessmentExamRequest
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_log
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log

_REASON_PURPOSE = "exit_exemption"


# ---- exits ------------------------------------------------------------------------


def find_exit(db: Session, attempt: HciAssignment, client_exit_id: str):
    return db.scalar(
        select(AssessmentExamExit).where(
            AssessmentExamExit.company_id == attempt.company_id,
            AssessmentExamExit.attempt_id == attempt.id,
            AssessmentExamExit.client_exit_id == client_exit_id,
        )
    )


def counted_totals(db: Session, attempt: HciAssignment) -> tuple[int, int]:
    """(counted exits, whole seconds away over counted exits) stored by the server."""
    count, seconds = db.execute(
        select(func.count(), func.coalesce(func.sum(AssessmentExamExit.seconds_away), 0)).where(
            AssessmentExamExit.company_id == attempt.company_id,
            AssessmentExamExit.attempt_id == attempt.id,
            AssessmentExamExit.counted.is_(True),
        )
    ).one()
    return int(count or 0), int(round(float(seconds or 0)))


def sync_leave_totals(db: Session, attempt: HciAssignment) -> int:
    """Spec 015 totals never fall below the counted exits (and never go down:
    autosave totals above them are kept). Returns the counted exits."""
    db.flush()
    used, seconds = counted_totals(db, attempt)
    attempt.exam_leave_count = max(attempt.exam_leave_count or 0, used)
    attempt.exam_leave_seconds = max(attempt.exam_leave_seconds or 0, seconds)
    return used


def instrument_id_of(db: Session, attempt: HciAssignment) -> UUID | None:
    if attempt.exam_request_id is None:
        return None
    return db.scalar(
        select(AssessmentExamRequest.instrument_id).where(
            AssessmentExamRequest.id == attempt.exam_request_id,
            AssessmentExamRequest.company_id == attempt.company_id,
        )
    )


def log_attempt(
    db: Session,
    attempt: HciAssignment,
    event_type: str,
    summary: str,
    details: dict | None = None,
    *,
    instrument_id: UUID | None = None,
    admin_user_id: UUID | None = None,
) -> None:
    assessment_log.activity(
        db,
        event_type,
        company_id=attempt.company_id,
        summary=summary,
        employee_id=attempt.employee_id,
        attempt_id=attempt.id,
        instrument_id=instrument_id or instrument_id_of(db, attempt),
        admin_user_id=admin_user_id,
        details=details,
    )


def exit_rule(attempt: HciAssignment) -> dict:
    """The rule shown on the intro: the limit frozen on the attempt, or count only."""
    return {
        "limit": attempt.exit_limit,
        "exempt": attempt.exit_exempt_at is not None,
        "acknowledged": attempt.exit_rule_acknowledged_at is not None,
        # The page uses the server's threshold to decide if a reload was an exit.
        "threshold_seconds": float(settings.assessment_exit_threshold_seconds),
    }


def exits_by_attempt(db: Session, company_id: UUID, attempt_ids) -> dict[UUID, list]:
    """Stored exits of several attempts in one query (the report builds many sheets)."""
    ids = [value for value in attempt_ids if value]
    found: dict[UUID, list] = {value: [] for value in ids}
    if not ids:
        return found
    for row in db.scalars(
        select(AssessmentExamExit)
        .where(
            AssessmentExamExit.company_id == company_id,
            AssessmentExamExit.attempt_id.in_(ids),
        )
        .order_by(AssessmentExamExit.left_at, AssessmentExamExit.created_at)
    ):
        found[row.attempt_id].append(row)
    return found


def exit_log(db: Session, attempt: HciAssignment, rows: list | None = None) -> dict:
    """HR-only block on the answer sheet and the 017 report. ``rows``: the
    attempt's exits when already fetched (``exits_by_attempt``)."""
    if rows is None:
        rows = exits_by_attempt(db, attempt.company_id, [attempt.id])[attempt.id]
    reason = None
    if attempt.encrypted_exit_exempt_reason:
        reason = unseal(
            attempt.encrypted_exit_exempt_reason,
            attempt.company_id,
            attempt.id,
            _REASON_PURPOSE,
        ).get("reason")
    return {
        "limit": attempt.exit_limit,
        "exempt": attempt.exit_exempt_at is not None,
        "exempt_reason": reason,
        "acknowledged_at": core.iso(attempt.exit_rule_acknowledged_at),
        "submit_reason": attempt.submit_reason,
        # Leaves the page counted in its autosave totals beyond the exits it
        # sent (blocked requests, a tampered page); 0 when they agree.
        "unsent_leaves": max(0, (attempt.exam_leave_count or 0) - len(rows)),
        "exits": [
            {
                "left_at": core.iso(row.left_at),
                "returned_at": core.iso(row.returned_at),
                "seconds_away": float(row.seconds_away),
                "counted": bool(row.counted),
                # Spec 022: a tracker window took focus; stored, never counted.
                "tracker_window": bool(row.tracker_window),
            }
            for row in rows
        ],
    }


# ---- HR exemption -------------------------------------------------------------------


def _seal_reason(company_id: UUID, record_id: UUID, reason: str) -> str:
    return seal({"reason": reason.strip()}, company_id, record_id, _REASON_PURPOSE)


def _reason_of(row, company_id: UUID) -> str | None:
    if not row.encrypted_exit_exempt_reason:
        return None
    return unseal(row.encrypted_exit_exempt_reason, company_id, row.id, _REASON_PURPOSE).get(
        "reason"
    )


def _not_changeable() -> ApiError:
    return ApiError(
        "EXAM_ATTEMPT_STARTED",
        "This exam has already started. The exemption can only change before Start.",
        409,
    )


def _exam_attempt(db: Session, access: AssessmentAccess, attempt_id: UUID) -> HciAssignment:
    attempt = db.scalar(
        select(HciAssignment)
        .options(undefer(HciAssignment.encrypted_form))
        .where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == access.admin.company_id,
            HciAssignment.track == "exam",
            HciAssignment.exam_request_id.is_not(None),
            HciAssignment.reset_at.is_(None),
        )
        .with_for_update()
    )
    if attempt is None:
        raise ApiError("ASSESSMENT_ATTEMPT_NOT_FOUND", "Attempt was not found.", 404)
    if attempt.status != "assigned":
        raise _not_changeable()
    return attempt


def _request_of(db: Session, company_id: UUID, request_id: UUID) -> AssessmentExamRequest | None:
    return db.scalar(
        select(AssessmentExamRequest)
        .where(
            AssessmentExamRequest.id == request_id,
            AssessmentExamRequest.company_id == company_id,
        )
        .with_for_update()
    )


def _admin_ref(db: Session, admin_user_id: UUID | None) -> dict | None:
    if admin_user_id is None:
        return None
    name = db.scalar(select(AdminUser.name).where(AdminUser.id == admin_user_id))
    return {"id": str(admin_user_id), "name": name or ""}


def _exemption_view(
    db: Session, attempt: HciAssignment | None, request: AssessmentExamRequest | None
) -> dict:
    """The attempt when one is open, else the request (limit: the test's rule)."""
    source = attempt if attempt is not None else request
    company = source.company_id
    if attempt is not None:
        limit, revision = attempt.exit_limit, attempt.revision
    else:
        limit, revision = (
            (None if request.exit_exempt_at is not None else request_exit_limit(db, request)),
            None,
        )
    return {
        "request_id": str(request.id) if request is not None else None,
        "attempt_id": str(attempt.id) if attempt is not None else None,
        "exempt": source.exit_exempt_at is not None,
        "exempt_at": core.iso(source.exit_exempt_at),
        "exempt_by": _admin_ref(db, source.exit_exempt_by_admin_user_id),
        "reason": _reason_of(source, company),
        "limit": limit,
        "revision": revision,
    }


def request_exit_limit(db: Session, request: AssessmentExamRequest) -> int | None:
    """The test's current rule (what open would freeze), kind-checked."""
    row = db.execute(
        select(HciInstrument.exam_exit_limit, HciInstrument.assessment_kind).where(
            HciInstrument.id == request.instrument_id,
            HciInstrument.company_id == request.company_id,
        )
    ).first()
    if row is None or row[1] not in bank_rules.EXIT_LIMIT_KINDS:
        return None
    return row[0]


def _apply(row, company_id: UUID, admin_id: UUID | None, reason: str | None, current) -> None:
    """Set (reason given) or clear (None) the three exemption columns of a row."""
    if reason is None:
        row.exit_exempt_at = None
        row.exit_exempt_by_admin_user_id = None
        row.encrypted_exit_exempt_reason = None
        return
    row.exit_exempt_at = current
    row.exit_exempt_by_admin_user_id = admin_id
    row.encrypted_exit_exempt_reason = _seal_reason(company_id, row.id, reason)


def copy_request_exemption(request: AssessmentExamRequest, attempt: HciAssignment) -> None:
    """At open: the request's exemption becomes the attempt's (limit null).
    The reason is sealed again for the attempt row."""
    if request.exit_exempt_at is None:
        return
    attempt.exit_exempt_at = request.exit_exempt_at
    attempt.exit_exempt_by_admin_user_id = request.exit_exempt_by_admin_user_id
    reason = _reason_of(request, request.company_id)
    attempt.encrypted_exit_exempt_reason = (
        _seal_reason(attempt.company_id, attempt.id, reason) if reason else None
    )
    attempt.exit_limit = None


def _change(
    db: Session,
    access: AssessmentAccess,
    attempt: HciAssignment | None,
    request: AssessmentExamRequest,
    reason: str | None,
) -> dict:
    """Set (reason) or remove (None) the exemption on the request and, when the
    exam is open but not started, on its attempt too."""
    current = core.now()
    target = attempt if attempt is not None else request
    was_exempt = target.exit_exempt_at is not None
    _apply(request, request.company_id, access.admin.id, reason, current)
    if attempt is not None:
        from app.services import assessment_results as results

        _apply(attempt, attempt.company_id, access.admin.id, reason, current)
        attempt.exit_limit = (
            None if reason is not None else results.packet_of(attempt).get("exam_exit_limit")
        )
    if reason is None and not was_exempt:
        db.commit()
        return _exemption_view(db, attempt, request)
    if attempt is not None:
        # The person's intro changes (forced-submit rule): a stale Start refreshes.
        attempt.revision += 1
    entity_type, entity_id = (
        ("hci_assignment", attempt.id)
        if attempt is not None
        else ("assessment_exam_request", request.id)
    )
    exempt = reason is not None
    record_audit_log(
        db,
        access.admin,
        "assessment_exit_exemption_set" if exempt else "assessment_exit_exemption_removed",
        entity_type,
        entity_id=entity_id,
        details={"exempt": exempt, "request_id": str(request.id)},
    )
    assessment_log.activity(
        db,
        "exit_exemption_set",
        company_id=request.company_id,
        summary="No forced submit for this attempt"
        if exempt
        else "Forced submit applies again to this attempt",
        employee_id=request.employee_id,
        attempt_id=attempt.id if attempt is not None else None,
        instrument_id=request.instrument_id,
        admin_user_id=access.admin.id,
        details={"exempt": exempt, "request_id": str(request.id)},
    )
    db.commit()
    return _exemption_view(db, attempt, request)


def _attempt_and_request(db: Session, access: AssessmentAccess, attempt_id: UUID):
    attempt = _exam_attempt(db, access, attempt_id)
    request = _request_of(db, attempt.company_id, attempt.exam_request_id)
    if request is None:
        raise ApiError("ASSESSMENT_ATTEMPT_NOT_FOUND", "Attempt was not found.", 404)
    return attempt, request


def set_exemption(db: Session, access: AssessmentAccess, attempt_id: UUID, reason: str) -> dict:
    access.require_hr()
    attempt, request = _attempt_and_request(db, access, attempt_id)
    return _change(db, access, attempt, request, reason)


def clear_exemption(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    access.require_hr()
    attempt, request = _attempt_and_request(db, access, attempt_id)
    return _change(db, access, attempt, request, None)


def _ready_request(db: Session, access: AssessmentAccess, request_id: UUID):
    """An approved exam request with no started attempt, and its open attempt if any."""
    request = _request_of(db, access.admin.company_id, request_id)
    if request is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    live = core.live_attempt(db, request.company_id, request.id, lock=True)
    if request.status == "completed" or (live is not None and live.status != "assigned"):
        raise _not_changeable()
    if request.status != "approved":
        raise ApiError(
            "EXAM_REQUEST_NOT_READY",
            "This exam is not assigned and ready. Approve it before exempting it.",
            409,
        )
    return request, live


def set_request_exemption(
    db: Session, access: AssessmentAccess, request_id: UUID, reason: str
) -> dict:
    """Spec 021: HR exempts an assigned exam before the person opens it."""
    access.require_hr()
    request, live = _ready_request(db, access, request_id)
    return _change(db, access, live, request, reason)


def clear_request_exemption(db: Session, access: AssessmentAccess, request_id: UUID) -> dict:
    access.require_hr()
    request, live = _ready_request(db, access, request_id)
    return _change(db, access, live, request, None)
