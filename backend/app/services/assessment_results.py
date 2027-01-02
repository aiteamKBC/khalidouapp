"""Spec 013 — auto scoring/release, level unlock, team grid, marking, employee profile tab.

Owner: agent A. Contract: specs/013-employee-assessments/contracts.md section 3.

Scoring (independent of who reads it):
- Auto-scored items (single choice, numeric entry) are 1 point when they match
  the sealed key, else 0. A blank answer on a submitted exam is wrong.
- Human-marked items: every ``free_text`` item, and when the marking is
  ``human`` every auto-scorable item too (rubric 0-1). ``mixed`` (owner
  request 14 Dec) scores choices and numbers from the keys and queues only
  the written items. The marking is frozen in the attempt's packet when it
  starts (older attempts fall back to the test's current setting). A mark
  counts as its share of the rubric range.
- Total = 10 x (sum of weight x item share) / (sum of weights), one decimal
  half up (``levels.weighted_total``). Weights are per question (default 1,
  sealed in the rules); with every weight 1 and auto-only items this equals
  ``levels.exam_total``.
- Scale items never count toward the total; their sections use the source mean.
- Released results show total, sections, pass / not yet and feedback. Keys and
  correct answers are never part of any result payload.

Level unlock is not stored: the catalogue derives it from released, passed,
non-reset attempts, so passing level N opens N+1 on the next read.

Result release (owner request 13 Dec): a test with ``result_release =
hr_review`` is scored as usual but held (``result_held_at``) with
``result_released_at`` empty until HR releases it from Results
(``release_held``). Until then the employee sees "waiting for HR review", no
level unlocks and no plan refresh happens. Candidates are never held (they
never see a result anyway).
"""

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, undefer

from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.assessments import levels, marking_ai
from app.domain.hci import scale_points
from app.domain.hci.scoring import score_dimensions
from app.models import Employee, Team, TeamMember
from app.models.assessments import (
    AssessmentLogEvent,
    AssessmentDevPlan,
    AssessmentExamRequest,
    AssessmentItemMark,
    AssessmentMarkSuggestion,
)
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.schemas.assessments import HumanMarks
from app.services import assessment_exams as core
from app.services import (
    assessment_delivery,
    assessment_log,
    assessment_notifications,
    assessment_plans,
)
from app.services.assessment_access import AssessmentAccess, withheld_instrument_ids
from app.services.assigned_device import device_view, exam_device, exam_device_view
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, paged, revision_matches

AUTO_KINDS = {"single_choice", "numeric_entry"}


# ---- sealed payload helpers ---------------------------------------------------


def packet_of(attempt: HciAssignment) -> dict:
    return unseal(attempt.encrypted_form, attempt.company_id, attempt.id, "form")


def answers_of(attempt: HciAssignment) -> tuple[dict, list]:
    """Exam attempts seal ``{"answers": {...}, "flags": [...]}`` as purpose ``answers``."""
    if not attempt.encrypted_answers:
        return {}, []
    envelope = unseal(attempt.encrypted_answers, attempt.company_id, attempt.id, "answers")
    return dict(envelope.get("answers", {})), list(envelope.get("flags", []))


def result_of(attempt: HciAssignment) -> dict:
    if not attempt.encrypted_result:
        return {}
    return unseal(attempt.encrypted_result, attempt.company_id, attempt.id, "result")


def _human_bounds(rules: dict) -> dict[str, tuple]:
    bounds = {}
    for dimension in rules.get("dimensions", []):
        if dimension.get("method") == "human":
            for key in dimension["item_ids"]:
                bounds[key] = (dimension.get("mark_min", 1), dimension.get("mark_max", 10))
    return bounds


def marking_of(packet: dict, marker_mode: str) -> str:
    """The attempt's frozen marking, else the test's current one (older attempts)."""
    return packet.get("marker_mode") or marker_mode


def human_items(packet: dict, marker_mode: str) -> list[tuple[dict, object, object]]:
    """(item, mark_min, mark_max) for each item a person must mark.

    Written items always; choices and numbers only when the marking is
    ``human`` (``mixed`` and ``auto`` score them from the sealed keys).
    """
    bounds = _human_bounds(packet["rules"])
    mode = marking_of(packet, marker_mode)
    output = []
    for item in packet["items"]:
        if item["kind"] == "free_text":
            low, high = bounds.get(item["original_id"], (0, 10))
            output.append((item, low, high))
        elif mode == "human" and item["kind"] in AUTO_KINDS:
            output.append((item, 0, 1))
    return output


def mark_step(packet: dict, item_id: str):
    for dimension in packet["rules"].get("dimensions", []):
        if dimension.get("method") == "human" and item_id in dimension["item_ids"]:
            return dimension.get("mark_step", 1)
    return 1


def weight_of(packet: dict, item_id: str) -> int:
    """A question's weight (default 1), sealed in the rules at publish."""
    return int(packet["rules"].get("weights", {}).get(item_id, 1) or 1)


def guide_of(packet: dict, item_id: str) -> str:
    return packet["rules"].get("guides", {}).get(item_id, "")


def _total(packet: dict, shares: dict):
    keys = list(shares)
    return levels.weighted_total(
        [shares[key] for key in keys], [weight_of(packet, key) for key in keys]
    )


def _shares(
    packet: dict, answers: dict, marker_mode: str, marks: dict, overrides: dict | None = None
) -> dict[str, object]:
    """0-1 share per scored item. ``marks`` maps item id to a human mark.

    ``overrides`` (spec 020): a keyed question's 0-1 mark set by HR's
    correction or a re-mark from the current keys, used instead of the
    frozen key.
    """
    keys = packet["rules"].get("keys", {})
    overrides = overrides or {}
    human = {
        item["original_id"]: (low, high) for item, low, high in human_items(packet, marker_mode)
    }
    shares = {}
    for item in packet["items"]:
        key = item["original_id"]
        if key in human:
            low, high = human[key]
            shares[key] = levels.mark_fraction(marks[key], low, high)
        elif item["kind"] in AUTO_KINDS and key in overrides:
            shares[key] = Decimal(str(overrides[key]))
        elif item["kind"] in AUTO_KINDS:
            correct = levels.is_objective_correct(item, answers.get(key), keys.get(key))
            shares[key] = 1 if correct else 0
    return shares


def _sections(packet: dict, dimensions: dict, shares: dict) -> list[dict]:
    output = []
    for dimension in packet["rules"].get("dimensions", []):
        name = dimension["name"]
        if dimension.get("method") == "mean":
            source = dimensions.get(name, {})
            output.append(
                {"name": name, "score": source.get("score"), "state": source.get("state", "")}
            )
            continue
        ids = [key for key in dimension["item_ids"] if key in shares]
        score = float(_total(packet, {key: shares[key] for key in ids})) if ids else None
        output.append({"name": name, "score": score, "state": "complete"})
    return output


# ---- submission and release ---------------------------------------------------


def needs_marking(packet: dict, marker_mode: str) -> bool:
    return bool(human_items(packet, marker_mode))


# ---- AI marking of written answers (owner decision 14 Dec) ----------------------
# On a test set to "ai" marking, each written answer gets an AssessmentItemMark
# row at submission. services.assessment_ai_marking marks pending rows (after
# submit, from HR's button, or from the worker); what it cannot mark goes to
# the marking queue as "needs_person". A person may mark a waiting answer at
# any time, which cancels the AI for that answer.

DONE_STATES = ("ai", "person")
RETRYABLE_ISSUES = ("failed", "not_set_up")


def item_marks(db: Session, company_id: UUID, attempt_ids: list) -> dict:
    """``{(attempt_id, item_id): AssessmentItemMark}`` in one query."""
    if not attempt_ids:
        return {}
    rows = db.scalars(
        select(AssessmentItemMark).where(
            AssessmentItemMark.company_id == company_id,
            AssessmentItemMark.attempt_id.in_(attempt_ids),
        )
    ).all()
    return {(row.attempt_id, row.item_id): row for row in rows}


def ai_issue(row: AssessmentItemMark | None) -> str | None:
    """Why AI marking sent a written answer to a person, else None."""
    return (row.issue or "failed") if row is not None and row.state == "needs_person" else None


def ai_can_mark(row: AssessmentItemMark | None) -> bool:
    """HR's button may (re)try this answer: not reached yet, or AI unreachable / not set up."""
    return row is not None and (
        row.state == "pending" or (row.state == "needs_person" and row.issue in RETRYABLE_ISSUES)
    )


def person_items(
    packet: dict, marker_mode: str, marks: dict, attempt_id
) -> list[tuple[dict, object, object]]:
    """The items a person marks now. On AI marking: every answer without a mark yet."""
    items = human_items(packet, marker_mode)
    if marking_of(packet, marker_mode) != "ai":
        return items
    return [
        (item, low, high)
        for item, low, high in items
        if (row := marks.get((attempt_id, item["original_id"]))) is None
        or row.state not in DONE_STATES
    ]


def queue_ai_marks(
    db: Session, attempt: HciAssignment, packet: dict, answers: dict, current: datetime
) -> dict | None:
    """Create a mark row per written answer at submission. Never calls OpenAI.

    An answer under three words gets the lowest mark at once. Without a
    marking model the answer goes straight to a person. Returns every mark
    when all written answers are already marked (the attempt can be released),
    else None.
    """
    configured = marking_ai_configured()
    marks: dict[str, object] = {}
    items = [entry for entry in human_items(packet, "ai") if entry[0]["kind"] == "free_text"]
    for item, low, _ in items:
        key = item["original_id"]
        row = AssessmentItemMark(
            company_id=attempt.company_id,
            attempt_id=attempt.id,
            item_id=key,
            state="pending",
            model="",
            created_at=current,
            updated_at=current,
        )
        text = _response_text(item, answers.get(key), None)
        if marking_ai.too_short(text):
            row.state, row.source = "ai", "ai"
            row.mark = Decimal(str(low))
            row.marked_at = current
            row.encrypted_reason = seal(
                {"reason": marking_ai.SHORT_REASON}, attempt.company_id, attempt.id, "item_mark"
            )
            marks[key] = row.mark
        elif not configured:
            row.state, row.issue = "needs_person", "not_set_up"
        db.add(row)
    return marks if len(marks) == len(items) else None


def mark_sources_of(result: dict) -> dict:
    return dict(result.get("mark_sources") or {})


def marked_by_ai(result: dict) -> bool:
    """True when at least one mark in a released result was given by AI."""
    return "ai" in mark_sources_of(result).values()


def finalize_submission(
    db: Session,
    attempt: HciAssignment,
    instrument: HciInstrument,
    request: AssessmentExamRequest,
    current: datetime,
) -> None:
    """Freeze a submitted exam attempt; release it now when fully auto-scored.

    The caller has already sealed the final answers and holds row locks.
    """
    packet = packet_of(attempt)
    answers, _ = answers_of(attempt)
    attempt.status, attempt.submitted_at = "submitted", current
    attempt.next_notification_at = None
    dimensions = score_dimensions(packet["items"], answers, packet["rules"])["dimensions"]
    if needs_marking(packet, instrument.marker_mode):
        if marking_of(packet, instrument.marker_mode) == "ai":
            # Owner decision 14 Dec: the worker marks written answers later; the
            # submit never waits on OpenAI and never fails because of it.
            marks = queue_ai_marks(db, attempt, packet, answers, current)
            if marks is not None:
                release(
                    db,
                    attempt,
                    instrument,
                    request,
                    packet,
                    answers,
                    dimensions,
                    marks,
                    {},
                    "",
                    current,
                    mark_sources={key: "ai" for key in marks},
                )
                return
        attempt.encrypted_result = seal(
            {"state": "awaiting_marking", "dimensions": dimensions},
            attempt.company_id,
            attempt.id,
            "result",
        )
        attempt.revision += 1
        return
    release(db, attempt, instrument, request, packet, answers, dimensions, {}, {}, "", current)


def release(
    db: Session,
    attempt: HciAssignment,
    instrument: HciInstrument,
    request: AssessmentExamRequest,
    packet: dict,
    answers: dict,
    dimensions: dict,
    marks: dict,
    item_feedback: dict,
    feedback: str,
    released_at: datetime,
    mark_review: dict | None = None,
    mark_sources: dict | None = None,
) -> None:
    shares = _shares(packet, answers, instrument.marker_mode, marks)
    total = _total(packet, shares) if shares else None
    attempt.encrypted_result = seal(
        {
            "state": "released",
            "dimensions": dimensions,
            "sections": _sections(packet, dimensions, shares),
            "score_total": str(total) if total is not None else None,
            "feedback": feedback,
            "item_feedback": item_feedback,
            "marks": {key: str(value) for key, value in marks.items()},
            # Which marks a person confirmed from an AI suggestion, and whether
            # they changed it (owner request 14 Dec). Empty without suggestions.
            "mark_review": mark_review or {},
            # Who gave each mark: "ai" or "person" (owner decision 14 Dec).
            "mark_sources": mark_sources or {key: "person" for key in marks},
        },
        attempt.company_id,
        attempt.id,
        "result",
    )
    attempt.score_total = total
    # The pass mark is frozen when the attempt starts; later edits to the test
    # must not change how an attempt already taken is judged.
    pass_mark = packet.get("pass_mark", instrument.pass_mark)
    attempt.passed = levels.is_pass(total, pass_mark) if total is not None else None
    attempt.revision += 1
    request.status, request.revision = "completed", request.revision + 1
    if core.is_candidate(db, attempt.company_id, attempt.employee_id):
        # Spec 014: a candidate never receives a result, a notice or a plan.
        attempt.result_released_at = released_at
        log_released(db, attempt, instrument.id)
        return
    if instrument.result_release == "hr_review":
        # Scored, but the employee sees it only after HR releases it.
        attempt.result_held_at = released_at
        return
    attempt.result_released_at = released_at
    log_released(db, attempt, instrument.id)
    _result_ready(db, attempt, instrument)


def log_released(
    db: Session, attempt: HciAssignment, instrument_id, admin_id: UUID | None = None
) -> None:
    """Spec 021: one ``result_released`` Logs entry (never the score)."""
    assessment_log.activity(
        db,
        "result_released",
        company_id=attempt.company_id,
        summary="Result released" + (" by HR" if admin_id else ""),
        employee_id=attempt.employee_id,
        attempt_id=attempt.id,
        instrument_id=instrument_id,
        admin_user_id=admin_id,
        details={"held_for_review": admin_id is not None},
    )


def log_marking(
    db: Session,
    attempt: HciAssignment,
    instrument_id,
    event_type: str,
    by: str,
    admin_id: UUID | None = None,
    **details,
) -> None:
    """Spec 021: ``marking_started``/``marking_finished`` (counts only, never marks)."""
    word = "started" if event_type == "marking_started" else "finished"
    assessment_log.activity(
        db,
        event_type,
        company_id=attempt.company_id,
        summary=f"Marking {word} ({'AI' if by == 'ai' else 'person'})",
        employee_id=attempt.employee_id,
        attempt_id=attempt.id,
        instrument_id=instrument_id,
        admin_user_id=admin_id,
        details={"by": by, **details},
    )


def _result_ready(db: Session, attempt: HciAssignment, instrument: HciInstrument) -> None:
    assessment_notifications.notify(
        db,
        company_id=attempt.company_id,
        employee_id=attempt.employee_id,
        kind="exam_result_ready",
        title="Your result is ready",
        body=f"Your result for {instrument.title} is ready.",
        link="/employee",
    )
    assessment_plans.request_refresh(
        db, company_id=attempt.company_id, employee_id=attempt.employee_id, trigger="result"
    )


# ---- serialization ------------------------------------------------------------


def _context(db: Session, company_id: UUID, rows: list[tuple]) -> tuple[dict, dict, dict]:
    """Employee names, instruments and subjects for (attempt, request) pairs."""
    employees = (
        dict(
            db.execute(
                select(Employee.id, Employee.name).where(
                    Employee.company_id == company_id,
                    Employee.id.in_({attempt.employee_id for attempt, _ in rows}),
                )
            ).all()
        )
        if rows
        else {}
    )
    instruments = (
        {
            row.id: row
            for row in db.scalars(
                select(HciInstrument).where(
                    HciInstrument.company_id == company_id,
                    HciInstrument.id.in_({request.instrument_id for _, request in rows}),
                )
            )
        }
        if rows
        else {}
    )
    subjects = core.subject_names(db, company_id, [row.subject_id for row in instruments.values()])
    return employees, instruments, subjects


def _state(attempt: HciAssignment) -> str:
    if attempt.result_released_at is not None:
        return "released"
    # hr_review: computed, waiting for HR ("Result waiting for HR review").
    return "held_for_review" if attempt.result_held_at is not None else "awaiting_marking"


def attempt_results(
    db: Session,
    company_id: UUID,
    rows: list[tuple],
    *,
    show_held: bool = False,
    staff: bool = False,
) -> list[dict]:
    """``show_held``: HR sees a held result's score and sections; nobody else does.

    ``staff``: HR and leaders who see the result also get why it was submitted
    (spec 021 ``submit_reason``/``forced``); the person's own list never does."""
    employees, instruments, subjects = _context(db, company_id, rows)
    output = []
    for attempt, request in rows:
        instrument = instruments[request.instrument_id]
        subject = subjects.get(instrument.subject_id)
        state = _state(attempt)
        released = state == "released" or (show_held and state == "held_for_review")
        result = result_of(attempt) if released else {}
        output.append(
            {
                "attempt_id": str(attempt.id),
                "employee": {
                    "id": str(attempt.employee_id),
                    "name": employees.get(attempt.employee_id, ""),
                },
                "exam": {
                    "instrument_id": str(instrument.id),
                    "code": instrument.code,
                    "title": instrument.title,
                    "subject": subject.name if subject else None,
                    "level": instrument.level,
                    "kind": instrument.assessment_kind,
                },
                "submitted_at": core.iso(attempt.submitted_at),
                "released_at": core.iso(attempt.result_released_at),
                "score_total": core.score_number(attempt.score_total) if released else None,
                "passed": attempt.passed if released else None,
                "pass_mark": float(instrument.pass_mark),
                "sections": [
                    {"name": row["name"], "score": row["score"], "state": row["state"]}
                    for row in result.get("sections", [])
                ],
                "feedback": result.get("feedback", ""),
                "marked_by_ai": marked_by_ai(result),
                "state": state,
                "track": "exam",
                "revision": attempt.revision,
            }
        )
        if staff:
            output[-1]["submit_reason"] = attempt.submit_reason
            output[-1]["forced"] = attempt.submit_reason == "forced"
    return output


# Identified papers taken on the employee's own device whose scores HR may list.
# Check-ins, wellbeing and the staff survey stay out: they have their own screens.
OPEN_RESULT_KINDS = ("questionnaire", "conduct", "reasoning")


def _open_sections(attempt: HciAssignment) -> list[dict]:
    """Dimension names and scores from the sealed open-track result. Never answers."""
    try:
        result = result_of(attempt)
    except Exception:  # noqa: BLE001 - an unreadable result simply has no sections
        return []
    dimensions = result.get("dimensions") if isinstance(result, dict) else None
    if not isinstance(dimensions, dict):
        return []
    sections = []
    for name, value in list(dimensions.items())[:30]:
        value = value if isinstance(value, dict) else {}
        score = value.get("score")
        sections.append(
            {
                "name": str(name)[:120],
                "score": float(score) if isinstance(score, int | float) else None,
                "state": str(value.get("state", ""))[:40],
            }
        )
    return sections


def open_result(attempt: HciAssignment, instrument: HciInstrument, name: str) -> dict:
    return {
        "attempt_id": str(attempt.id),
        "track": "open",
        "employee": {"id": str(attempt.employee_id), "name": name},
        "exam": {
            "instrument_id": str(instrument.id),
            "code": instrument.code,
            "title": instrument.title,
            "subject": None,
            "level": None,
            "kind": instrument.assessment_kind,
        },
        "submitted_at": core.iso(attempt.submitted_at),
        "released_at": None,
        "score_total": None,
        "passed": None,
        "pass_mark": None,
        "sections": _open_sections(attempt),
        "feedback": "",
        "marked_by_ai": False,
        "state": "submitted",
    }


def _attempt_query(company_id: UUID):
    return (
        select(HciAssignment, AssessmentExamRequest)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .options(undefer(HciAssignment.encrypted_result))
        .where(
            HciAssignment.company_id == company_id,
            AssessmentExamRequest.company_id == company_id,
            HciInstrument.company_id == company_id,
            HciAssignment.track == "exam",
            HciAssignment.status == "submitted",
            HciAssignment.reset_at.is_(None),
        )
    )


def leader_request_scope(access: AssessmentAccess):
    """SQL condition: requests a leader may see (results list and profile tab).

    The rule is the request's FROZEN team (``AssessmentExamRequest.team_id``,
    set when the request is made), never the employee's current teams: a
    leader sees a request and its result iff he leads that frozen team, even
    after the employee moves. A request without a frozen team is HR only
    (``NULL IN (...)`` is never true). Not used for HR.

    Candidates are HR only (owner decision 2026-12-13): a candidate's request
    is never in a leader's scope, whatever team he applied to.
    """
    return and_(
        AssessmentExamRequest.team_id.in_(access.leader_team_ids),
        AssessmentExamRequest.employee_id.not_in(core.non_staff_ids(access.admin.company_id)),
    )


# ---- employee (E6) ------------------------------------------------------------


def my_results(db: Session, employee: Employee) -> dict:
    rows = db.execute(
        _attempt_query(employee.company_id)
        .where(HciAssignment.employee_id == employee.id)
        .order_by(HciAssignment.submitted_at.desc(), HciAssignment.id)
        .limit(100)
    ).all()
    return {
        "results": attempt_results(db, employee.company_id, [tuple(row) for row in rows]),
        "progress": core.progress(db, employee),
    }


# ---- admin results (L2, H9) ---------------------------------------------------
# The Results list itself is ``assessment_results_list.results`` (spec 019).


GRID_MEMBER_LIMIT = 500


def results_grid(
    db: Session, access: AssessmentAccess, team_id: UUID | None, subject_id: UUID | None
) -> dict:
    access.require_leader_or_hr()
    company = access.admin.company_id
    if team_id is not None:
        access.require_team(team_id)
        team_ids = [team_id]
    elif access.is_hr:
        team_ids = list(
            db.scalars(select(Team.id).where(Team.company_id == company, Team.status == "active"))
        )
    else:
        team_ids = list(access.leader_team_ids)
    members = db.execute(
        select(Employee.id, Employee.name, Team.name)
        .join(TeamMember, TeamMember.employee_id == Employee.id)
        .join(Team, Team.id == TeamMember.team_id)
        .where(
            Employee.company_id == company,
            Employee.status == "active",
            TeamMember.status == "active",
            Team.company_id == company,
            Team.status == "active",
            Team.id.in_(team_ids),
        )
        .order_by(Team.name, Employee.name, Employee.id)
        .limit(GRID_MEMBER_LIMIT + 1)
    ).all()
    if len(members) > GRID_MEMBER_LIMIT:
        raise ApiError("ASSESSMENT_GRID_TOO_LARGE", "Choose one team to see its grid.", 422)
    # Columns: exams an assignment rule (not ended) gives or offers these members.
    papers = assessment_delivery.instruments_reaching(
        db, company, list(dict.fromkeys(row[0] for row in members)), "exam"
    )
    instruments_query = select(HciInstrument).where(
        HciInstrument.company_id == company,
        HciInstrument.track == "exam",
        HciInstrument.id.in_(list(papers)),
    )
    if subject_id is not None:
        instruments_query = instruments_query.where(HciInstrument.subject_id == subject_id)
    instruments = list(db.scalars(instruments_query.order_by(HciInstrument.code).limit(200)))
    subjects = core.subject_names(db, company, [row.subject_id for row in instruments])
    instruments.sort(
        key=lambda row: (
            subjects[row.subject_id].name if row.subject_id in subjects else "~",
            row.level or 0,
            row.code,
        )
    )
    employee_ids = list(dict.fromkeys(row[0] for row in members))
    cells: dict[tuple, dict] = {}
    if employee_ids and instruments:
        for employee_id, instrument_id, score, passed, released, reset in db.execute(
            select(
                HciAssignment.employee_id,
                AssessmentExamRequest.instrument_id,
                HciAssignment.score_total,
                HciAssignment.passed,
                HciAssignment.result_released_at,
                HciAssignment.reset_at,
            )
            .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
            .where(
                HciAssignment.company_id == company,
                AssessmentExamRequest.company_id == company,
                HciAssignment.track == "exam",
                # A voided attempt was never started, so it is not an attempt.
                HciAssignment.status != "voided",
                HciAssignment.employee_id.in_(employee_ids),
                AssessmentExamRequest.instrument_id.in_([row.id for row in instruments]),
            )
            .order_by(HciAssignment.result_released_at)
        ):
            cell = cells.setdefault(
                (employee_id, instrument_id),
                {"score_total": None, "passed": None, "attempts": 0, "released": None},
            )
            cell["attempts"] += 1
            if released is not None and reset is None:
                # Latest released, non-reset attempt wins.
                cell.update(score_total=core.score_number(score), passed=passed, released=released)
    levels_by_id = {row.id: row.level for row in instruments}
    rows = []
    seen = set()
    for employee_id, name, team_name in members:
        if employee_id in seen:
            continue
        seen.add(employee_id)
        row_cells = {}
        for instrument in instruments:
            cell = cells.get((employee_id, instrument.id))
            row_cells[str(instrument.id)] = (
                {
                    "level": levels_by_id[instrument.id],
                    "score_total": cell["score_total"],
                    "passed": cell["passed"],
                    "attempts": cell["attempts"],
                }
                if cell
                else None
            )
        rows.append(
            {
                "employee": {"id": str(employee_id), "name": name},
                "team": team_name,
                "cells": row_cells,
            }
        )
    return {
        "columns": [
            {
                "subject_id": str(row.subject_id) if row.subject_id in subjects else None,
                "subject": subjects[row.subject_id].name if row.subject_id in subjects else "",
                "level": row.level,
                "instrument_id": str(row.id),
                "code": row.code,
                "title": row.title,
            }
            for row in instruments
        ],
        "rows": rows,
    }


def employee_assessments(db: Session, access: AssessmentAccess, employee_id: UUID) -> dict:
    """Profile tab (H9). Leaders see only requests and exam scores whose frozen
    request team they lead (``leader_request_scope``, the results-list rule).

    A leader may open the tab when the employee is in one of his teams now or
    has a request frozen to one of his teams; otherwise 404.

    ``plan`` is the latest development plan (HR, or a leader of the plan's
    team); ``open_assessments`` (status only) is HR only.
    """
    access.require_leader_or_hr()
    company = access.admin.company_id
    employee = db.scalar(
        select(Employee).where(Employee.id == employee_id, Employee.company_id == company)
    )
    if employee is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    attempts = _attempt_query(company).where(HciAssignment.employee_id == employee.id)
    request_query = select(AssessmentExamRequest).where(
        AssessmentExamRequest.company_id == company,
        AssessmentExamRequest.employee_id == employee.id,
    )
    if not access.is_hr:
        attempts = attempts.where(leader_request_scope(access))
        request_query = request_query.where(leader_request_scope(access))
        team_ids = {team for team, _ in core.active_teams(db, employee)}
        if not team_ids & access.leader_team_ids and (
            db.scalar(request_query.with_only_columns(AssessmentExamRequest.id).limit(1)) is None
        ):
            raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    rows = db.execute(
        attempts.order_by(HciAssignment.submitted_at.desc(), HciAssignment.id).limit(100)
    ).all()
    requests = list(
        db.scalars(request_query.order_by(AssessmentExamRequest.created_at.desc()).limit(20))
    )
    results = attempt_results(
        db, company, [tuple(row) for row in rows], show_held=access.is_hr, staff=True
    )
    progress = core.progress(db, employee)
    if not access.is_hr:
        # Passed levels only from results in his scope (the frozen request team).
        seen = {
            (row["exam"]["subject"], row["exam"]["level"])
            for row in results
            if row["passed"] is True
        }
        progress = [
            {
                **entry,
                "passed_levels": [
                    level for level in entry["passed_levels"] if (entry["subject"], level) in seen
                ],
                "next_level": None,
            }
            for entry in progress
        ]
    data = {
        "employee": {"id": str(employee.id), "name": employee.name},
        "results": results,
        "progress": progress,
        "requests": core.request_rows(db, company, requests, admin_view=access.is_hr),
        "open_assessments": None,
        "plan": _latest_plan(db, access, employee),
        # Spec 013/014 unified per-person table (same rows as the candidate page).
        "assessments": _person_rows(db, access, employee),
        # Spec 022: the computer his own-device exams open on (None = none).
        "assigned_device": device_view(exam_device(db, employee).device),
        "exam_device": exam_device_view(exam_device(db, employee)),
    }
    if access.is_hr:
        # Status only; questionnaire answers stay in the existing HCI screens.
        data["open_assessments"] = [
            {
                "id": str(row.id),
                "title": campaign.title,
                "instrument_code": campaign.instrument_code,
                "kind": kind,
                "status": row.status,
                "submitted_at": core.iso(row.submitted_at),
            }
            for row, campaign, kind in db.execute(
                select(HciAssignment, HciCampaign, HciInstrument.assessment_kind)
                .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
                .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
                .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
                .where(
                    HciAssignment.company_id == company,
                    HciCampaign.company_id == company,
                    HciContentVersion.company_id == company,
                    HciInstrument.company_id == company,
                    HciAssignment.employee_id == employee.id,
                    HciCampaign.classification != "anonymous",
                )
                .order_by(HciCampaign.opens_at.desc())
                .limit(50)
            )
        ]
        _add_pause_time(db, company, data)
    return data


def _add_pause_time(db: Session, company: UUID, data: dict) -> None:
    """HR: screenshot-pause seconds used on each unfinished check-in (one query)."""
    from app.services import assessment_survey

    unfinished = {
        row["id"]
        for row in data["open_assessments"]
        if row["status"] in {"assigned", "in_progress"}
    }
    used = assessment_survey.pause_seconds_used(db, company, [UUID(value) for value in unfinished])
    for row in data["assessments"]:
        if row["track"] == "open" and row["attempt_id"] in unfinished:
            row["pause_seconds_used"] = used.get(UUID(row["attempt_id"]), 0)


def _person_rows(db: Session, access: AssessmentAccess, employee: Employee) -> list[dict]:
    from app.services import assessment_people  # imports this module

    return assessment_people.person_rows(db, access, employee)


def _latest_plan(db: Session, access: AssessmentAccess, employee: Employee) -> dict | None:
    """Latest non-superseded plan the caller may read (same scope as the plans list)."""
    statement = select(AssessmentDevPlan).where(
        AssessmentDevPlan.company_id == access.admin.company_id,
        AssessmentDevPlan.employee_id == employee.id,
        AssessmentDevPlan.trigger != "test",
        AssessmentDevPlan.status != "superseded",
    )
    if not access.is_hr:
        statement = statement.where(AssessmentDevPlan.team_id.in_(access.leader_team_ids))
    plan = db.scalar(
        statement.order_by(
            AssessmentDevPlan.period.desc(),
            AssessmentDevPlan.created_at.desc(),
            AssessmentDevPlan.id,
        ).limit(1)
    )
    return assessment_plans.plan_data(db, plan) if plan is not None else None


# ---- marking (H7) -------------------------------------------------------------


def _response_text(item: dict, value, language: str | None) -> str:
    if value is None:
        return ""
    if item["kind"] == "single_choice":
        for choice in item.get("choices", []):
            if choice["id"] == value:
                text = choice.get("text_ar") if language == "ar" else None
                return f"{value}. {text or choice.get('text', '')}"
    if item["kind"] == "scale":
        # Spec 021: "7, Somewhat enjoy" when the point has a label; "Not applicable" for na.
        return scale_points.scale_answer_text(item, value, language == "ar")
    return str(value)


def awaiting_marking_query(access: AssessmentAccess):
    """The marking queue's rows (unordered, nothing undeferred), shared with the
    overview's count: submitted, not released, not held, not reset; a person
    who is not HR sees only tests naming him as marker."""
    company = access.admin.company_id
    query = (
        select(HciAssignment, AssessmentExamRequest, HciInstrument)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .where(
            HciAssignment.company_id == company,
            AssessmentExamRequest.company_id == company,
            HciInstrument.company_id == company,
            HciAssignment.track == "exam",
            HciAssignment.status == "submitted",
            HciAssignment.result_released_at.is_(None),
            HciAssignment.result_held_at.is_(None),
            HciAssignment.reset_at.is_(None),
        )
    )
    if not access.is_hr:
        query = query.where(HciInstrument.marker_admin_user_id == access.admin.id)
    return query


def marking_queue(
    db: Session,
    access: AssessmentAccess,
    page: int,
    page_size: int,
    submit_reason: str | None = None,
):
    company = access.admin.company_id
    query = (
        awaiting_marking_query(access)
        .options(undefer(HciAssignment.encrypted_form), undefer(HciAssignment.encrypted_answers))
        .order_by(HciAssignment.submitted_at, HciAssignment.id)
    )
    if submit_reason is not None:
        # Spec 021: e.g. only force-submitted exams.
        query = query.where(HciAssignment.submit_reason == submit_reason)
    rows, meta = paged(db, query, page, page_size)
    employees = (
        dict(
            db.execute(
                select(Employee.id, Employee.name).where(
                    Employee.company_id == company,
                    Employee.id.in_({row[0].employee_id for row in rows}),
                )
            ).all()
        )
        if rows
        else {}
    )
    suggestions = _suggestions(db, company, [row[0].id for row in rows])
    marks = item_marks(db, company, [row[0].id for row in rows])
    withheld = withheld_instrument_ids(db, access, [row[2] for row in rows]) if rows else set()
    ai_set_up = marking_ai_configured()
    output = []
    for attempt, _, instrument in rows:
        packet = packet_of(attempt)
        answers, _ = answers_of(attempt)
        # The marking guide is sealed like the keys: a leader who could be
        # given this test never sees it, nor a suggestion built from it.
        guide_visible = instrument.id not in withheld
        marking = marking_of(packet, instrument.marker_mode)
        output.append(
            {
                "attempt_id": str(attempt.id),
                "employee": {
                    "id": str(attempt.employee_id),
                    "name": employees.get(attempt.employee_id, ""),
                },
                "exam": {"code": instrument.code, "title": instrument.title},
                "submitted_at": core.iso(attempt.submitted_at),
                "submit_reason": attempt.submit_reason,
                "forced": attempt.submit_reason == "forced",
                "items": [
                    {
                        "item_id": item["original_id"],
                        "prompt": (item.get("prompt_ar") if attempt.language == "ar" else None)
                        or item.get("prompt", ""),
                        "response": _response_text(
                            item, answers.get(item["original_id"]), attempt.language
                        ),
                        "mark_min": float(low),
                        "mark_max": float(high),
                        "kind": item["kind"],
                        "weight": weight_of(packet, item["original_id"]),
                        "marking_guide": guide_of(packet, item["original_id"])
                        if guide_visible
                        else None,
                        "can_suggest": guide_visible and item["kind"] == "free_text",
                        "suggestion": _suggestion_view(
                            attempt, suggestions.get((attempt.id, item["original_id"]))
                        )
                        if guide_visible
                        else None,
                        # Why AI marking sent this answer to a person (codes in
                        # domain.assessments.marking_ai.ISSUES); None otherwise.
                        "ai_issue": ai_issue(marks.get((attempt.id, item["original_id"])))
                        if marking == "ai"
                        else None,
                        # AI marking has not reached it yet; a person may mark it anyway.
                        "ai_waiting": marking == "ai"
                        and (row := marks.get((attempt.id, item["original_id"]))) is not None
                        and row.state == "pending",
                    }
                    for item, low, high in person_items(
                        packet, instrument.marker_mode, marks, attempt.id
                    )
                ],
                # HR's "Mark with AI now": answers waiting, or sent to a person
                # because the AI was unreachable or not set up.
                "can_mark_with_ai": access.is_hr
                and marking == "ai"
                and any(
                    ai_can_mark(row)
                    for (attempt_id, _), row in marks.items()
                    if attempt_id == attempt.id
                ),
                "ai_marked": sum(
                    1
                    for (attempt_id, _), row in marks.items()
                    if attempt_id == attempt.id and row.state in DONE_STATES and row.source == "ai"
                ),
                "marking": marking,
                "ai_set_up": ai_set_up,
                "revision": attempt.revision,
            }
        )
    return output, meta


def marking_ai_configured() -> bool:
    from app.core.config import settings
    from app.services import assessment_openai

    return assessment_openai.configured(settings.openai_marking_model)


def _suggestions(db: Session, company, attempt_ids: list) -> dict:
    if not attempt_ids:
        return {}
    rows = db.scalars(
        select(AssessmentMarkSuggestion).where(
            AssessmentMarkSuggestion.company_id == company,
            AssessmentMarkSuggestion.attempt_id.in_(attempt_ids),
        )
    ).all()
    return {(row.attempt_id, row.item_id): row for row in rows}


def _suggestion_view(attempt: HciAssignment, row: AssessmentMarkSuggestion | None):
    if row is None:
        return None
    reason = unseal(row.encrypted_reason, attempt.company_id, attempt.id, "mark_suggestion")
    return {
        "mark": float(row.suggested_mark),
        "reason": reason.get("reason", ""),
        "model": row.model,
        "created_at": core.iso(row.created_at),
    }


def save_marks(
    db: Session, access: AssessmentAccess, attempt_id: UUID, payload: HumanMarks
) -> dict:
    company = access.admin.company_id
    found = db.execute(
        select(HciAssignment, AssessmentExamRequest)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .options(
            undefer(HciAssignment.encrypted_form),
            undefer(HciAssignment.encrypted_answers),
            undefer(HciAssignment.encrypted_result),
        )
        .where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == company,
            AssessmentExamRequest.company_id == company,
            HciAssignment.track == "exam",
        )
        .with_for_update(of=HciAssignment)
    ).first()
    if found is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    attempt, request = found
    instrument = db.scalar(
        select(HciInstrument).where(
            HciInstrument.id == request.instrument_id, HciInstrument.company_id == company
        )
    )
    if instrument is None or not access.can_mark(instrument):
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    revision_matches(attempt.revision, payload.expected_revision)
    if (
        attempt.status != "submitted"
        or attempt.result_released_at is not None
        or attempt.result_held_at is not None
        or attempt.reset_at is not None
    ):
        raise ApiError("ASSESSMENT_NOT_AWAITING_MARKS", "This attempt is not awaiting marks.", 409)
    request = db.scalar(
        select(AssessmentExamRequest)
        .where(AssessmentExamRequest.id == request.id, AssessmentExamRequest.company_id == company)
        .with_for_update()
    )
    packet = packet_of(attempt)
    current = core.now()
    rows = item_marks(db, company, [attempt.id])
    expected = {
        item["original_id"]: (low, high)
        for item, low, high in person_items(packet, instrument.marker_mode, rows, attempt.id)
    }
    given = {mark.item_id: mark for mark in payload.marks}
    if len(given) != len(payload.marks) or set(given) != set(expected):
        raise ApiError("ASSESSMENT_MARKS_INCOMPLETE", "Mark every listed item exactly once.", 422)
    for key, mark in given.items():
        low, high = expected[key]
        if not float(low) <= mark.mark <= float(high):
            raise ApiError(
                "ASSESSMENT_MARK_OUT_OF_RANGE", f"The mark for {key} is outside its range.", 422
            )
    answers, _ = answers_of(attempt)
    dimensions = (
        result_of(attempt).get("dimensions")
        or score_dimensions(packet["items"], answers, packet["rules"])["dimensions"]
    )
    attempt.marked_by_admin_user_id, attempt.marked_at = access.admin.id, current
    # AI marking: the answers the AI marked keep their AI mark; the person's
    # marks fill in the rest and are recorded on the same rows.
    all_marks: dict = {key: mark.mark for key, mark in given.items()}
    sources = {key: "person" for key in given}
    if marking_of(packet, instrument.marker_mode) == "ai":
        for (_, key), row in rows.items():
            if key in given:
                # A person's mark cancels the AI for this answer: a run still
                # holding it finds it marked and changes nothing.
                row.claim_token = row.claimed_at = None
                row.state, row.source, row.mark = "person", "person", Decimal(str(given[key].mark))
                row.marked_by_admin_user_id, row.marked_at, row.updated_at = (
                    access.admin.id,
                    current,
                    current,
                )
            elif row.state in DONE_STATES and row.mark is not None:
                all_marks[key], sources[key] = row.mark, row.source or "ai"
    # Every mark is the person's own entry. Where AI suggested one, record that
    # this person confirmed it and whether they changed it.
    suggested = {
        key: row.suggested_mark
        for (_, key), row in _suggestions(db, company, [attempt.id]).items()
        if key in given
    }
    mark_review = {
        key: {
            "suggested": str(value),
            "changed": Decimal(str(given[key].mark)) != Decimal(value),
            "confirmed_by": str(access.admin.id),
        }
        for key, value in suggested.items()
    }
    release(
        db,
        attempt,
        instrument,
        request,
        packet,
        answers,
        dimensions,
        all_marks,
        {key: mark.feedback for key, mark in given.items() if mark.feedback},
        payload.feedback.strip(),
        current,
        mark_review,
        sources,
    )
    log_marking(
        db,
        attempt,
        instrument.id,
        "marking_finished",
        "person",
        access.admin.id,
        items=len(given),
    )
    record_audit_log(
        db,
        access.admin,
        "assessment_exam_marked",
        "hci_assignment",
        entity_id=attempt.id,
        details={
            "request_id": str(request.id),
            "ai_suggested": len(mark_review),
            "ai_changed": sum(1 for entry in mark_review.values() if entry["changed"]),
        },
    )
    commit(db)
    return attempt_results(db, company, [(attempt, request)], show_held=access.is_hr, staff=True)[0]


def marking_opened(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    """Spec 021: a person-marker opened this attempt in the marking screen.

    Writes ``marking_started {by: "person"}`` once per attempt per marker (an
    existing entry for this attempt, admin and event type is never repeated).
    Only for an attempt this person may mark that is still awaiting marks."""
    company = access.admin.company_id
    found = db.execute(
        awaiting_marking_query(access).where(HciAssignment.id == attempt_id).limit(1)
    ).first()
    if found is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    attempt, _, instrument = found
    if not access.can_mark(instrument):
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    seen = db.scalar(
        select(AssessmentLogEvent.id)
        .where(
            AssessmentLogEvent.company_id == company,
            AssessmentLogEvent.attempt_id == attempt.id,
            AssessmentLogEvent.admin_user_id == access.admin.id,
            AssessmentLogEvent.event_type == "marking_started",
        )
        .limit(1)
    )
    if seen is not None:
        return {"logged": False}
    log_marking(db, attempt, instrument.id, "marking_started", "person", access.admin.id)
    commit(db)
    return {"logged": True}


def _rescore(
    attempt: HciAssignment, instrument: HciInstrument, packet: dict, answers: dict, result: dict
) -> None:
    """Recalculate a scored result after a mark changed. No new notice is sent."""
    marks = {key: Decimal(value) for key, value in result.get("marks", {}).items()}
    shares = _shares(packet, answers, instrument.marker_mode, marks, result.get("key_overrides"))
    total = _total(packet, shares) if shares else None
    result["sections"] = _sections(packet, result.get("dimensions", {}), shares)
    result["score_total"] = str(total) if total is not None else None
    attempt.encrypted_result = seal(result, attempt.company_id, attempt.id, "result")
    attempt.score_total = total
    pass_mark = packet.get("pass_mark", instrument.pass_mark)
    attempt.passed = levels.is_pass(total, pass_mark) if total is not None else None


def change_ai_mark(
    db: Session,
    access: AssessmentAccess,
    attempt_id: UUID,
    item_id: str,
    mark: float,
    expected_revision: int,
) -> dict:
    """HR changes the mark of an answer the AI marked (owner decision 14 Dec).

    The earlier mark (with its source, model, time and reason) is kept in the
    sealed history; the total, sections and pass / not yet are recalculated.
    """
    access.require_hr()
    company = access.admin.company_id
    found = db.execute(
        select(HciAssignment, AssessmentExamRequest, HciInstrument)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .options(
            undefer(HciAssignment.encrypted_form),
            undefer(HciAssignment.encrypted_answers),
            undefer(HciAssignment.encrypted_result),
        )
        .where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == company,
            AssessmentExamRequest.company_id == company,
            HciInstrument.company_id == company,
            HciAssignment.track == "exam",
        )
        .with_for_update(of=HciAssignment)
    ).first()
    if found is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    attempt, request, instrument = found
    revision_matches(attempt.revision, expected_revision)
    if attempt.status != "submitted" or attempt.reset_at is not None:
        raise ApiError("ASSESSMENT_MARK_NOT_CHANGEABLE", "This attempt cannot be changed.", 409)
    row = db.scalar(
        select(AssessmentItemMark)
        .where(
            AssessmentItemMark.company_id == company,
            AssessmentItemMark.attempt_id == attempt.id,
            AssessmentItemMark.item_id == item_id,
        )
        .with_for_update()
    )
    history = _history(attempt, row)
    if (
        row is None
        or row.mark is None
        or not (row.source == "ai" or any(e.get("source") == "ai" for e in history))
    ):
        raise ApiError(
            "ASSESSMENT_MARK_NOT_CHANGEABLE",
            "Only an answer marked by AI can be changed here.",
            409,
        )
    packet = packet_of(attempt)
    bounds = {entry["original_id"]: (low, high) for entry, low, high in human_items(packet, "ai")}
    low, high = bounds.get(item_id, (0, 10))
    if not float(low) <= mark <= float(high):
        raise ApiError("ASSESSMENT_MARK_OUT_OF_RANGE", "The mark is outside its range.", 422)
    current = core.now()
    reason = (
        unseal(row.encrypted_reason, company, attempt.id, "item_mark").get("reason", "")
        if row.encrypted_reason
        else ""
    )
    history.append(
        {
            "mark": str(row.mark),
            "source": row.source,
            "model": row.model,
            "at": core.iso(row.marked_at),
            "by": str(row.marked_by_admin_user_id) if row.marked_by_admin_user_id else None,
            "reason": reason,
        }
    )
    previous = row.mark
    row.encrypted_history = seal(history, company, attempt.id, "item_mark_history")
    row.mark = Decimal(str(mark)).quantize(Decimal("0.01"))
    row.state, row.source, row.encrypted_reason = "person", "person", None
    row.marked_by_admin_user_id, row.marked_at, row.updated_at = access.admin.id, current, current
    if attempt.encrypted_result and (
        attempt.result_released_at is not None or attempt.result_held_at is not None
    ):
        result = result_of(attempt)
        result.setdefault("marks", {})[item_id] = str(row.mark)
        result.setdefault("mark_sources", {})[item_id] = "person"
        _rescore(attempt, instrument, packet, answers_of(attempt)[0], result)
    attempt.revision += 1
    record_audit_log(
        db,
        access.admin,
        "assessment_ai_mark_changed",
        "hci_assignment",
        entity_id=attempt.id,
        details={
            "request_id": str(request.id),
            "item_id": item_id,
            "from": str(previous),
            "to": str(row.mark),
        },
    )
    commit(db)
    return answer_sheet(db, access, attempt.id)


def _history(attempt: HciAssignment, row: AssessmentItemMark | None) -> list[dict]:
    if row is None or not row.encrypted_history:
        return []
    value = unseal(row.encrypted_history, attempt.company_id, attempt.id, "item_mark_history")
    return list(value) if isinstance(value, list) else []


def ai_marking_summary(db: Session, access: AssessmentAccess) -> dict:
    """ "AI marked N answers, M sent to a person" for the tests this person marks."""
    company = access.admin.company_id
    query = (
        select(AssessmentItemMark.state, AssessmentItemMark.issue, func.count())
        .join(HciAssignment, HciAssignment.id == AssessmentItemMark.attempt_id)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .where(
            AssessmentItemMark.company_id == company,
            HciAssignment.company_id == company,
            HciInstrument.company_id == company,
            HciAssignment.reset_at.is_(None),
        )
        .group_by(AssessmentItemMark.state, AssessmentItemMark.issue)
    )
    if not access.is_hr:
        query = query.where(HciInstrument.marker_admin_user_id == access.admin.id)
    ai_marked = sent = waiting = 0
    for state, issue, count in db.execute(query).all():
        if state == "pending":
            waiting += count
        elif issue:
            sent += count
        else:
            ai_marked += count
    # HR's "Mark all waiting with AI" marks these, oldest first, one at a time.
    can_mark = []
    if access.is_hr:
        rows = db.execute(
            select(AssessmentItemMark.attempt_id, AssessmentItemMark.created_at)
            .join(HciAssignment, HciAssignment.id == AssessmentItemMark.attempt_id)
            .where(
                AssessmentItemMark.company_id == company,
                HciAssignment.company_id == company,
                HciAssignment.status == "submitted",
                HciAssignment.reset_at.is_(None),
                HciAssignment.result_released_at.is_(None),
                HciAssignment.result_held_at.is_(None),
                or_(
                    AssessmentItemMark.state == "pending",
                    and_(
                        AssessmentItemMark.state == "needs_person",
                        AssessmentItemMark.issue.in_(RETRYABLE_ISSUES),
                    ),
                ),
            )
            .order_by(AssessmentItemMark.created_at, AssessmentItemMark.attempt_id)
            .limit(200)
        ).all()
        can_mark = [str(value) for value in dict.fromkeys(row[0] for row in rows)][:20]
    return {
        "ai_marked": ai_marked,
        "sent_to_person": sent,
        "waiting": waiting,
        "ai_set_up": marking_ai_configured(),
        "can_mark_attempt_ids": can_mark,
    }


def release_held(
    db: Session, access: AssessmentAccess, attempt_id: UUID, expected_revision: int
) -> dict:
    """HR releases a result held for review: the employee sees it, levels unlock."""
    access.require_hr()
    company = access.admin.company_id
    found = db.execute(
        select(HciAssignment, AssessmentExamRequest, HciInstrument)
        # The reply shows the released score and sections, sealed in this column.
        .options(undefer(HciAssignment.encrypted_result))
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == company,
            AssessmentExamRequest.company_id == company,
            HciInstrument.company_id == company,
            HciAssignment.track == "exam",
        )
        .with_for_update(of=HciAssignment)
    ).first()
    if found is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    attempt, request, instrument = found
    revision_matches(attempt.revision, expected_revision)
    if (
        attempt.status != "submitted"
        or attempt.result_held_at is None
        or attempt.result_released_at is not None
        or attempt.reset_at is not None
    ):
        raise ApiError(
            "ASSESSMENT_RESULT_NOT_HELD", "This result is not waiting for HR review.", 409
        )
    attempt.result_released_at = core.now()
    attempt.revision += 1
    log_released(db, attempt, instrument.id, access.admin.id)
    _result_ready(db, attempt, instrument)
    record_audit_log(
        db,
        access.admin,
        "assessment_result_released",
        "hci_assignment",
        entity_id=attempt.id,
        details={"request_id": str(request.id)},
    )
    commit(db)
    return attempt_results(db, company, [(attempt, request)], show_held=True, staff=True)[0]


# ---- answer sheet (HR, and the leader of the request's frozen team) -------------------


def _text(entry: dict, field: str, arabic: bool) -> str:
    return (entry.get(f"{field}_ar") if arabic else None) or entry.get(field, "") or ""


def _choice_text(item: dict, choice_id, arabic: bool) -> str:
    for choice in item.get("choices", []):
        if choice["id"] == choice_id:
            return _text(choice, "text", arabic)
    return ""


def is_blank_answer(answer) -> bool:
    """No answer: nothing, only spaces, or only punctuation (display rule, 15 Dec)."""
    if answer is None:
        return True
    if isinstance(answer, str):
        return not any(char.isalnum() for char in answer)
    return False


def _answer_text(item: dict, answer, arabic: bool) -> str:
    if item["kind"] == "single_choice":
        return _choice_text(item, answer, arabic)
    if item["kind"] == "scale":
        return scale_points.scale_answer_text(item, answer, arabic)
    return str(answer)


def _sheet_item(
    item: dict,
    number: int,
    answer,
    *,
    arabic: bool,
    keys: dict,
    human: dict,
    marks: dict,
    item_feedback: dict,
    flagged: bool,
    with_keys: bool,
) -> dict:
    key_id = item["original_id"]
    kind = item["kind"]
    blank = is_blank_answer(answer)
    key = keys.get(key_id)
    keyed = kind in AUTO_KINDS and key not in (None, "")
    if key_id in human:
        low, high = human[key_id]
        mark = marks.get(key_id)
        extra = {
            "mark": float(mark) if mark is not None else None,
            "mark_min": low,
            "mark_max": high,
        }
        if keyed:
            # Display only (owner, 15 Dec): a question with an answer key shows
            # right / wrong from the key even when a person marked the test;
            # the saved mark and the total are untouched.
            correct = not blank and levels.is_objective_correct(item, answer, key)
            outcome = "blank" if blank else "correct" if correct else "wrong"
            if with_keys and mark is not None:
                expected = Decimal(str(high)) if correct else Decimal(str(low))
                extra["mark_differs"] = Decimal(str(mark)) != expected
        elif blank:
            outcome = "blank"
        else:
            outcome = "marked" if mark is not None else "awaiting_marking"
    elif kind in AUTO_KINDS:
        correct = levels.is_objective_correct(item, answer, keys.get(key_id))
        outcome, extra = ("blank" if blank else "correct" if correct else "wrong"), {}
    else:
        outcome, extra = ("blank" if blank else "unscored"), {}
    row = {
        "number": number,
        "item_id": key_id,
        "kind": kind,
        "section": item.get("section") or item.get("dimension") or "",
        "prompt": _text(item, "prompt", arabic),
        "stimulus_text": item.get("stimulus_text", ""),
        "stimulus_asset_id": item.get("stimulus_asset_id"),
        "passage_id": item.get("passage_id"),
        "table": (item.get("table_ar") if arabic else None) or item.get("table"),
        "choices": [
            {
                "id": choice["id"],
                "text": _text(choice, "text", arabic),
                "stimulus_asset_id": choice.get("stimulus_asset_id"),
            }
            for choice in item.get("choices", [])
        ],
        "scale_min": item.get("scale_min"),
        "scale_max": item.get("scale_max"),
        "answer": None if blank else answer,
        "answer_text": "" if blank else _answer_text(item, answer, arabic),
        "outcome": outcome,
        "flagged": flagged,
        "feedback": item_feedback.get(key_id, ""),
        **extra,
    }
    if with_keys and kind in AUTO_KINDS and (key_id not in human or keyed):
        row["correct_answer"] = key
        row["correct_answer_text"] = (
            _choice_text(item, key, arabic) if kind == "single_choice" else (key or "")
        )
    return row


def _add_ai_marks(sheet: dict, attempt: HciAssignment, rows: dict, result: dict, hr: bool):
    """ "Marked by AI" per answer; HR also gets the reason, the history and a change.

    A leader sees the label and the mark only once the result is released.
    """
    sources = mark_sources_of(result)
    changeable = attempt.status == "submitted" and attempt.reset_at is None
    for entry in sheet["items"]:
        row = rows.get((attempt.id, entry["item_id"]))
        if row is None:
            continue
        history = _history(attempt, row) if hr else []
        entry["mark_source"] = sources.get(entry["item_id"]) or (row.source if hr else None)
        if hr:
            if entry.get("mark") is None and row.mark is not None:
                entry["mark"] = float(row.mark)
                if entry["outcome"] != "blank":
                    entry["outcome"] = "marked"
            entry["ai_model"] = row.model if row.source == "ai" else None
            entry["ai_reason"] = (
                unseal(row.encrypted_reason, attempt.company_id, attempt.id, "item_mark").get(
                    "reason", ""
                )
                if row.encrypted_reason and row.source == "ai"
                else None
            )
            entry["ai_issue"] = row.issue
            entry["marked_at"] = core.iso(row.marked_at)
            entry["mark_history"] = [
                {
                    "mark": float(Decimal(e["mark"])),
                    "source": e.get("source"),
                    "model": e.get("model") or None,
                    "at": e.get("at"),
                    "reason": e.get("reason") or None,
                }
                for e in history
            ]
            entry["can_change_mark"] = (
                changeable
                and row.mark is not None
                and (row.source == "ai" or any(e.get("source") == "ai" for e in history))
            )


def _add_overrides(sheet: dict, packet: dict, result: dict, arabic: bool, with_keys: bool):
    """Spec 020: a keyed question whose mark HR corrected or re-marked shows
    that mark (0 to 1); after a re-mark HR sees the key it was marked with."""
    overrides = result.get("key_overrides") or {}
    if not overrides:
        return
    remark_keys = result.get("remark_keys") or {}
    items = {item["original_id"]: item for item in packet["items"]}
    for entry in sheet["items"]:
        key_id = entry["item_id"]
        if key_id not in overrides or entry["kind"] not in AUTO_KINDS or "mark_min" in entry:
            continue
        share = Decimal(str(overrides[key_id]))
        entry.update(mark=float(share), mark_min=0, mark_max=1)
        if share == 1:
            entry["outcome"] = "correct"
        elif share > 0:
            entry["outcome"] = "marked"
        elif entry["outcome"] != "blank":
            entry["outcome"] = "wrong"
        if with_keys and key_id in remark_keys:
            key = remark_keys[key_id]
            entry["correct_answer"] = key
            entry["correct_answer_text"] = (
                _choice_text(items[key_id], key, arabic)
                if entry["kind"] == "single_choice"
                else (key or "")
            )


def answer_sheet(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    """One submitted exam attempt, question by question, for HR and leaders.

    Rules (spec 013 section on keys, spec 014, owner decision 2026-12-13):
    - HR sees every question, the answer given, right / wrong, human marks and
      the correct answer.
    - A leader sees attempts of requests whose FROZEN team he leads (the same
      rule as the results list), employees and candidates alike. He never
      receives correct answers. For a test he can be given himself
      (``withheld_instrument_ids``) he gets scores and sections only, no
      questions and no answers.
    - Employees and candidates have no route to this: it is admin-only.
    Every view is audit-logged.
    """
    access.require_leader_or_hr()
    query = sheet_query(access.admin.company_id).where(HciAssignment.id == attempt_id)
    if not access.is_hr:
        query = query.where(leader_request_scope(access))
    found = db.execute(query).first()
    if found is None:
        raise ApiError("ASSESSMENT_ATTEMPT_NOT_FOUND", "This attempt was not found.", 404)
    sheet = build_sheet(db, access, *found)
    record_audit_log(
        db,
        access.admin,
        "assessment_answer_sheet_viewed",
        "hci_assignment",
        entity_id=found[0].id,
        details={
            "keys_included": sheet["keys_included"],
            "content_withheld": sheet["content_withheld"],
        },
    )
    commit(db)
    return sheet


def sheet_query(company: UUID):
    """Submitted exam attempts with request, test and person, sealed parts loaded."""
    return (
        select(HciAssignment, AssessmentExamRequest, HciInstrument, Employee)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .join(Employee, Employee.id == HciAssignment.employee_id)
        .options(
            undefer(HciAssignment.encrypted_form),
            undefer(HciAssignment.encrypted_answers),
            undefer(HciAssignment.encrypted_result),
        )
        .where(
            HciAssignment.company_id == company,
            AssessmentExamRequest.company_id == company,
            HciInstrument.company_id == company,
            Employee.company_id == company,
            HciAssignment.track == "exam",
            HciAssignment.status == "submitted",
        )
    )


def build_sheet(
    db: Session,
    access: AssessmentAccess,
    attempt: HciAssignment,
    request: AssessmentExamRequest,
    instrument: HciInstrument,
    employee: Employee,
    *,
    marks_rows: dict | None = None,
    exit_rows: dict | None = None,
) -> dict:
    """The answer sheet of one loaded attempt (``sheet_query`` row) for this caller.

    No audit row and no commit: ``answer_sheet`` audits each view; the spec
    016 report builds several sheets and audits once. ``marks_rows`` is an
    ``item_marks`` result already fetched for a batch of attempts;
    ``exit_rows`` likewise from ``assessment_exam_exits.exits_by_attempt``.
    """
    from app.services import assessment_exam_exits

    company = access.admin.company_id
    withheld = instrument.id in withheld_instrument_ids(db, access, [instrument])
    with_keys = access.is_hr
    state = _state(attempt)
    # HR also reads a result held for review; a leader only once it is released.
    released = state == "released" or (access.is_hr and state == "held_for_review")
    result = result_of(attempt) if released else {}
    candidate = core.is_candidate(db, company, employee.id)
    team = db.get(Team, request.team_id) if request.team_id else None
    subject = core.subject_names(db, company, [instrument.subject_id]).get(instrument.subject_id)
    packet = packet_of(attempt)
    arabic = attempt.language == "ar"
    sheet = {
        "attempt_id": str(attempt.id),
        "person": {
            "id": str(employee.id),
            "name": employee.name,
            "code": employee.employee_code,
            "kind": "candidate" if candidate else "employee",
        },
        "team": team.name if team is not None and team.company_id == company else None,
        "exam": {
            "instrument_id": str(instrument.id),
            "code": instrument.code,
            "title": packet.get("title") or instrument.title,
            "subject": subject.name if subject else None,
            "level": packet.get("level", instrument.level),
            "time_limit_minutes": attempt.duration_minutes,
        },
        "language": attempt.language or "en",
        "attempt_number": attempt.attempt_number,
        "started_at": core.iso(attempt.started_at),
        "submitted_at": core.iso(attempt.submitted_at),
        "state": state,
        "score_total": core.score_number(attempt.score_total) if released else None,
        "passed": attempt.passed if released else None,
        "pass_mark": float(packet.get("pass_mark", instrument.pass_mark)),
        "sections": [
            {"name": row["name"], "score": row["score"]} for row in result.get("sections", [])
        ],
        "feedback": result.get("feedback", ""),
        "marked_by_ai": marked_by_ai(result),
        "revision": attempt.revision,
        "content_withheld": withheld,
        "keys_included": with_keys and not withheld,
        # Spec 015: leaving the exam page, HR only (null for a team leader);
        # never in any response to the employee or candidate.
        "left_page": {
            "count": attempt.exam_leave_count or 0,
            "seconds": attempt.exam_leave_seconds or 0,
        }
        if access.is_hr
        else None,
        # Spec 021: why it was submitted (HR and leaders who see the sheet), and
        # the exits block (HR only, like left_page; never to the person).
        "submit_reason": attempt.submit_reason,
        "forced": attempt.submit_reason == "forced",
        "exit_log": assessment_exam_exits.exit_log(
            db, attempt, None if exit_rows is None else exit_rows.get(attempt.id, [])
        )
        if access.is_hr
        else None,
        # Spec 015: "Reset attempt" moved here from the old sessions page.
        "can_reset": "assessments.attempts.reset" in access.capabilities
        and attempt.reset_at is None
        and attempt.exam_request_id is not None,
        # Spec 020: HR (and general admin) correct a released result; the
        # date shows to them only, never to a leader or the person.
        "corrected_at": core.iso(attempt.result_corrected_at) if access.is_hr else None,
        "can_correct": access.is_hr
        and attempt.result_released_at is not None
        and attempt.reset_at is None,
        "passages": [],
        "items": [],
    }
    if not withheld:
        answers, flags = answers_of(attempt)
        keys = packet["rules"].get("keys", {})
        human = {
            entry["original_id"]: (low, high)
            for entry, low, high in human_items(packet, instrument.marker_mode)
        }
        marks = result.get("marks", {})
        item_feedback = result.get("item_feedback", {})
        sheet["passages"] = [
            {"id": passage["id"], "text": _text(passage, "text", arabic)}
            for passage in packet.get("passages", [])
        ]
        sheet["items"] = [
            _sheet_item(
                item,
                number,
                answers.get(item["original_id"]),
                arabic=arabic,
                keys=keys,
                human=human,
                marks=marks,
                item_feedback=item_feedback,
                flagged=item["original_id"] in flags,
                with_keys=with_keys,
            )
            for number, item in enumerate(packet["items"], start=1)
        ]
        _add_overrides(sheet, packet, result, arabic, with_keys)
        rows = marks_rows if marks_rows is not None else item_marks(db, company, [attempt.id])
        _add_ai_marks(sheet, attempt, rows, result, access.is_hr)
        if access.is_hr and attempt.result_released_at is None and attempt.result_held_at is None:
            sheet["can_mark_with_ai"] = attempt.reset_at is None and any(
                ai_can_mark(row) for row in rows.values()
            )
            sheet["ai_set_up"] = marking_ai_configured()
    return sheet
