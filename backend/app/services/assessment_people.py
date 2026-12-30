"""Result views shared by the bank People tab and the per-person table.

One row is one person and one test: the latest request (exam track) or the
latest allocation (identified own-device papers), its latest attempt, and the
earlier attempts. Both views build rows here, so they have one shape.

Access (server side, spec 013 / 014, owner decision 2026-12-13):
- HR and General Admin (``access.is_hr``): everyone, both tracks.
- A team leader: exam rows only. Employees whose request's FROZEN team he
  leads; candidates whose team applied to he leads. Scores only, never keys,
  never a candidate's contact details. Works even when the test's questions
  are withheld from him: nothing here reads questions.
- The anonymous staff survey never appears. Employees and candidates have no
  route to these views.

Queries are bounded and batched: a fixed number per call, never one per row.
"""

from datetime import date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, undefer

from app.core.exceptions import ApiError
from app.domain.assessments import people as rules
from app.models import Employee, Team, TeamMember
from app.models.assessments import AssessmentCandidate, AssessmentExamRequest
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services import assessment_exams as core
from app.services import assessment_results as results
from app.services.assessment_access import AssessmentAccess

# Safety bound on the rows one call reads before paging (one test's people).
MAX_UNITS = 5000
MAX_ATTEMPTS = 20000
PERSON_LIMIT = 300
HIDDEN_KINDS = ("staff_survey",)


# ---- scope -------------------------------------------------------------------------


def _candidate_join(company: UUID):
    return and_(
        AssessmentCandidate.employee_id == AssessmentExamRequest.employee_id,
        AssessmentCandidate.company_id == company,
    )


def _leader_scope(access: AssessmentAccess):
    """Employees whose request's frozen team he leads. Never a candidate.

    Candidates are HR only (owner decision 2026-12-13).
    """
    return and_(
        AssessmentCandidate.employee_id.is_(None),
        AssessmentExamRequest.team_id.in_(access.leader_team_ids),
    )


# ---- reads -------------------------------------------------------------------------


def _exam_requests(
    db: Session,
    access: AssessmentAccess,
    *,
    instrument_id: UUID | None = None,
    employee_id: UUID | None = None,
    person_type: str | None = None,
    team_id: UUID | None = None,
    search: str | None = None,
    limit: int = MAX_UNITS,
) -> list[tuple[AssessmentExamRequest, Employee, AssessmentCandidate | None]]:
    company = access.admin.company_id
    query = (
        select(AssessmentExamRequest, Employee, AssessmentCandidate)
        .join(
            Employee,
            and_(Employee.id == AssessmentExamRequest.employee_id, Employee.company_id == company),
        )
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .outerjoin(AssessmentCandidate, _candidate_join(company))
        .where(
            AssessmentExamRequest.company_id == company,
            HciInstrument.company_id == company,
            HciInstrument.assessment_kind.not_in(HIDDEN_KINDS),
            Employee.status != "deleted",
        )
    )
    if not access.is_hr:
        query = query.where(_leader_scope(access))
    if instrument_id is not None:
        query = query.where(AssessmentExamRequest.instrument_id == instrument_id)
    if employee_id is not None:
        query = query.where(AssessmentExamRequest.employee_id == employee_id)
    if person_type == "candidate":
        query = query.where(AssessmentCandidate.employee_id.is_not(None))
    elif person_type == "employee":
        query = query.where(AssessmentCandidate.employee_id.is_(None))
    if team_id is not None:
        query = query.where(
            or_(
                and_(
                    AssessmentCandidate.employee_id.is_(None),
                    AssessmentExamRequest.team_id == team_id,
                ),
                AssessmentCandidate.applied_team_id == team_id,
            )
        )
    if search:
        query = query.where(func.lower(Employee.name).contains(search.strip().lower()))
    return [
        tuple(row)
        for row in db.execute(
            query.order_by(AssessmentExamRequest.created_at, AssessmentExamRequest.id).limit(limit)
        ).all()
    ]


def _exam_attempts(db: Session, company: UUID, request_ids: list[UUID]) -> list[HciAssignment]:
    if not request_ids:
        return []
    return list(
        db.scalars(
            select(HciAssignment)
            .where(
                HciAssignment.company_id == company,
                HciAssignment.track == "exam",
                HciAssignment.exam_request_id.in_(request_ids),
            )
            .order_by(HciAssignment.created_at, HciAssignment.id)
            .limit(MAX_ATTEMPTS)
        )
    )


def _open_assignments(
    db: Session,
    access: AssessmentAccess,
    *,
    instrument_id: UUID | None = None,
    employee_id: UUID | None = None,
    person_type: str | None = None,
    team_id: UUID | None = None,
    search: str | None = None,
    limit: int = MAX_UNITS,
) -> list[tuple[HciAssignment, HciInstrument, Employee]]:
    """Identified own-device papers. HR only; candidates never get these."""
    if not access.is_hr or person_type == "candidate":
        return []
    company = access.admin.company_id
    query = (
        select(HciAssignment, HciInstrument, Employee)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
        .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
        .join(
            Employee, and_(Employee.id == HciAssignment.employee_id, Employee.company_id == company)
        )
        .where(
            HciAssignment.company_id == company,
            HciAssignment.track == "open",
            HciCampaign.company_id == company,
            HciCampaign.classification != "anonymous",
            HciContentVersion.company_id == company,
            HciInstrument.company_id == company,
            HciInstrument.assessment_kind.not_in(HIDDEN_KINDS),
            Employee.status != "deleted",
            HciAssignment.employee_id.not_in(core.non_staff_ids(company)),
        )
    )
    if instrument_id is not None:
        query = query.where(HciInstrument.id == instrument_id)
    if employee_id is not None:
        query = query.where(HciAssignment.employee_id == employee_id)
    if team_id is not None:
        members = select(TeamMember.employee_id).where(
            TeamMember.team_id == team_id, TeamMember.status == "active"
        )
        query = query.where(HciAssignment.employee_id.in_(members))
    if search:
        query = query.where(func.lower(Employee.name).contains(search.strip().lower()))
    return [
        tuple(row)
        for row in db.execute(
            query.order_by(HciAssignment.created_at, HciAssignment.id).limit(limit)
        ).all()
    ]


# ---- rows --------------------------------------------------------------------------


def _facts(attempt: HciAssignment) -> rules.AttemptFacts:
    return rules.AttemptFacts(
        status=attempt.status,
        reset=attempt.reset_at is not None,
        released=attempt.result_released_at is not None,
    )


def _attempt_row(attempt: HciAssignment, track: str) -> dict:
    state = rules.attempt_state(_facts(attempt))
    released = attempt.result_released_at is not None
    return {
        "attempt_id": str(attempt.id),
        "attempt_number": attempt.attempt_number,
        "state": state,
        "started_at": core.iso(attempt.started_at),
        "submitted_at": core.iso(attempt.submitted_at),
        "score_total": core.score_number(attempt.score_total) if released else None,
        "passed": attempt.passed if released else None,
        # The answer sheet exists for submitted exam attempts, reset ones included.
        "can_view_answers": track == "exam" and attempt.status == "submitted",
        # Spec 021: why it was submitted; HR's "No forced submit for this attempt".
        "submit_reason": attempt.submit_reason,
        "forced": attempt.submit_reason == "forced",
        "exit_exempt": attempt.exit_exempt_at is not None,
    }


def _instrument(row: HciInstrument, subjects: dict) -> dict:
    subject = subjects.get(row.subject_id)
    return {
        "instrument_id": str(row.id),
        "code": row.code,
        "title": row.title,
        "kind": row.assessment_kind,
        "track": row.track,
        "subject": subject.name if subject else None,
        "level": row.level,
        "time_limit_minutes": row.time_limit_minutes,
        "pass_mark": float(row.pass_mark) if row.pass_mark is not None else None,
    }


def _person(employee: Employee, candidate: AssessmentCandidate | None, hr: bool) -> dict:
    return {
        "id": str(employee.id),
        "name": employee.name,
        "kind": "candidate" if candidate is not None else "employee",
        # A candidate number is shown to HR only, like the candidate page.
        "code": employee.employee_code if (hr or candidate is None) else None,
    }


def _build(
    db: Session,
    access: AssessmentAccess,
    exam_rows: list,
    open_rows: list,
) -> list[dict]:
    """Group into one row per (person, test); no sections yet (see ``_with_sections``)."""
    company = access.admin.company_id
    attempts = _exam_attempts(db, company, [request.id for request, *_ in exam_rows])
    by_request: dict[UUID, list[HciAssignment]] = {}
    for attempt in attempts:
        by_request.setdefault(attempt.exam_request_id, []).append(attempt)

    instrument_ids = {request.instrument_id for request, *_ in exam_rows} | {
        instrument.id for _, instrument, _ in open_rows
    }
    instruments = (
        {
            row.id: row
            for row in db.scalars(
                select(HciInstrument).where(
                    HciInstrument.company_id == company, HciInstrument.id.in_(instrument_ids)
                )
            )
        }
        if instrument_ids
        else {}
    )
    subjects = core.subject_names(db, company, [row.subject_id for row in instruments.values()])
    team_ids = {request.team_id for request, *_ in exam_rows if request.team_id} | {
        candidate.applied_team_id
        for _, _, candidate in exam_rows
        if candidate is not None and candidate.applied_team_id
    }
    teams = (
        dict(
            db.execute(
                select(Team.id, Team.name).where(Team.company_id == company, Team.id.in_(team_ids))
            ).all()
        )
        if team_ids
        else {}
    )

    grouped: dict[tuple[UUID, UUID], dict] = {}
    for request, employee, candidate in exam_rows:
        key = (employee.id, request.instrument_id)
        unit = grouped.setdefault(
            key, {"employee": employee, "candidate": candidate, "requests": []}
        )
        unit["requests"].append(request)

    output: list[dict] = []
    for (_, instrument_id), unit in grouped.items():
        requests = unit["requests"]  # oldest first
        latest = requests[-1]
        employee, candidate = unit["employee"], unit["candidate"]
        latest_attempts = by_request.get(latest.id, [])
        every = [attempt for request in requests for attempt in by_request.get(request.id, [])]
        live = next((row for row in reversed(latest_attempts) if row.reset_at is None), None)
        team_id = candidate.applied_team_id if candidate is not None else latest.team_id
        status = rules.exam_status(
            latest.status, latest.origin, [_facts(a) for a in latest_attempts]
        )
        released = live is not None and live.result_released_at is not None
        output.append(
            {
                "key": f"exam:{employee.id}:{instrument_id}",
                "track": "exam",
                "person": _person(employee, candidate, access.is_hr),
                "team": ({"id": str(team_id), "name": teams.get(team_id, "")} if team_id else None),
                "instrument": _instrument(instruments[instrument_id], subjects),
                "status": status,
                "origin": latest.origin,
                "request_id": str(latest.id),
                "requested_at": core.iso(latest.created_at),
                "attempt_id": str(live.id) if live is not None else None,
                "taken_at": core.iso(live.submitted_at) if live is not None else None,
                "submit_reason": live.submit_reason if live is not None else None,
                "forced": live is not None and live.submit_reason == "forced",
                # Spec 021: before open the exemption lives on the request.
                "exit_exempt": (live.exit_exempt_at if live is not None else latest.exit_exempt_at)
                is not None,
                "score_total": core.score_number(live.score_total) if released else None,
                "passed": live.passed if released else None,
                "sections": [],
                "feedback": "",
                "can_view_answers": live is not None and live.status == "submitted",
                "attempt_count": len(every),
                "attempts": [_attempt_row(attempt, "exam") for attempt in reversed(every)],
                "can_remove": False,
                "_live": live,
                "_sort": live.submitted_at if live is not None and live.submitted_at else None,
                "_created": latest.created_at,
            }
        )

    open_grouped: dict[tuple[UUID, UUID], dict] = {}
    for assignment, instrument, employee in open_rows:
        unit = open_grouped.setdefault(
            (employee.id, instrument.id), {"employee": employee, "assignments": []}
        )
        unit["assignments"].append(assignment)
    for (_, instrument_id), unit in open_grouped.items():
        assignments = unit["assignments"]
        latest = assignments[-1]
        employee = unit["employee"]
        status = rules.open_status(latest.status)
        output.append(
            {
                "key": f"open:{employee.id}:{instrument_id}",
                "track": "open",
                "person": _person(employee, None, access.is_hr),
                "team": None,
                "instrument": _instrument(instruments[instrument_id], subjects),
                "status": status,
                "origin": "rollout",
                "request_id": None,
                "requested_at": core.iso(latest.created_at),
                "attempt_id": str(latest.id),
                "taken_at": core.iso(latest.submitted_at),
                "submit_reason": None,
                "forced": False,
                "exit_exempt": False,
                "score_total": None,
                "passed": None,
                "sections": [],
                "feedback": "",
                "can_view_answers": False,
                "attempt_count": sum(1 for row in assignments if row.status == "submitted"),
                "attempts": [_attempt_row(row, "open") for row in reversed(assignments)],
                "can_remove": False,
                "_live": latest if latest.status == "submitted" else None,
                "_sort": latest.submitted_at,
                "_created": latest.created_at,
            }
        )
    output.sort(key=_order)
    return output


def _order(row: dict):
    """Most recent activity first, then name: stable across pages."""
    moment: datetime = core.utc(row["_sort"] or row["_created"])
    return (-moment.timestamp(), row["person"]["name"].lower(), row["key"])


def _with_sections(db: Session, company: UUID, rows: list[dict]) -> list[dict]:
    """Unseal sections and feedback for the rows shown only (one query)."""
    ids = [row["_live"].id for row in rows if row["_live"] is not None]
    sealed = (
        {
            attempt.id: attempt
            for attempt in db.scalars(
                select(HciAssignment)
                .options(undefer(HciAssignment.encrypted_result))
                .where(HciAssignment.company_id == company, HciAssignment.id.in_(ids))
            )
        }
        if ids
        else {}
    )
    output = []
    for row in rows:
        live = sealed.get(row["_live"].id) if row["_live"] is not None else None
        clean = {key: value for key, value in row.items() if not key.startswith("_")}
        clean["marked_by_ai"] = False
        if live is not None and live.result_released_at is not None and row["track"] == "exam":
            result = results.result_of(live)
            clean["sections"] = [
                {"name": section["name"], "score": section["score"]}
                for section in result.get("sections", [])
            ]
            clean["feedback"] = result.get("feedback", "")
            clean["marked_by_ai"] = results.marked_by_ai(result)
        elif live is not None and row["track"] == "open":
            clean["sections"] = [
                {"name": section["name"], "score": section["score"]}
                for section in results._open_sections(live)
            ]
        output.append(clean)
    return output


# ---- per person (employee profile tab, candidate page) ------------------------------


def person_rows(
    db: Session,
    access: AssessmentAccess,
    employee: Employee,
    *,
    removable: set[str] | frozenset[str] = frozenset(),
) -> list[dict]:
    """Every test this person was given or requested, newest activity first.

    The caller has already decided the caller may open this person. ``removable``
    marks request ids the candidate page lets HR remove.
    """
    exam_rows = _exam_requests(db, access, employee_id=employee.id, limit=PERSON_LIMIT)
    open_rows = _open_assignments(db, access, employee_id=employee.id, limit=PERSON_LIMIT)
    rows = _with_sections(db, access.admin.company_id, _build(db, access, exam_rows, open_rows))
    for row in rows:
        row["can_remove"] = row["request_id"] in removable
    return rows


# ---- per test (bank People tab) ------------------------------------------------------


def day_bounds(
    db: Session, company: UUID, start: date | None, end: date | None
) -> tuple[datetime | None, datetime | None]:
    """Calendar days in the company's scheduling time zone; ``end`` is inclusive."""
    if start is None and end is None:
        return None, None
    from app.services.hci_governance import active_catalog

    name = active_catalog(db, company)["configuration"]["scheduling"]["timezone"]
    zone = ZoneInfo(name or "UTC")
    lower = datetime.combine(start, time.min, zone) if start else None
    upper = datetime.combine(end + timedelta(days=1), time.min, zone) if end else None
    return lower, upper


def _delivered_with_names(db: Session, instrument: HciInstrument) -> bool:
    """Spec 024: a test labelled anonymous that people were nevertheless given by name."""
    return (
        db.scalar(
            select(HciCampaign.id)
            .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
            .where(
                HciCampaign.company_id == instrument.company_id,
                HciContentVersion.company_id == instrument.company_id,
                HciContentVersion.instrument_id == instrument.id,
                HciCampaign.classification != "anonymous",
                HciCampaign.status != "draft",
            )
            .limit(1)
        )
        is not None
    )


def _visible_instrument(
    db: Session, access: AssessmentAccess, instrument_id: UUID
) -> HciInstrument:
    access.require_leader_or_hr()
    instrument = db.scalar(
        select(HciInstrument).where(
            HciInstrument.id == instrument_id,
            HciInstrument.company_id == access.admin.company_id,
        )
    )
    if instrument is None or instrument.assessment_kind in HIDDEN_KINDS:
        raise ApiError("ASSESSMENT_TEST_NOT_FOUND", "This test was not found.", 404)
    if instrument.classification == "anonymous" and not (
        access.is_hr and _delivered_with_names(db, instrument)
    ):
        raise ApiError("ASSESSMENT_TEST_NOT_FOUND", "This test was not found.", 404)
    if not access.is_hr and not access.wrote(instrument):
        # A team leader's bank is the tests he wrote (owner decision 2026-12-13).
        raise ApiError("ASSESSMENT_TEST_NOT_FOUND", "This test was not found.", 404)
    return instrument


def people_rows_for_test(
    db: Session,
    access: AssessmentAccess,
    instrument_id: UUID,
    *,
    person_type: str | None,
    team_id: UUID | None,
    status: str | None,
    taken_from: datetime | None,
    taken_to: datetime | None,
    search: str | None,
) -> tuple[HciInstrument, list[dict], bool]:
    """All rows for one test after filters (no sections), and whether the read hit the bound."""
    instrument = _visible_instrument(db, access, instrument_id)
    if status is not None and status not in rules.STATUSES:
        raise ApiError("ASSESSMENT_INVALID_INPUT", "Unknown status filter.", 422)
    if team_id is not None and not access.is_hr:
        access.require_team(team_id)
    filters = {
        "instrument_id": instrument.id,
        "person_type": person_type,
        "team_id": team_id,
        "search": search,
    }
    exam_rows = _exam_requests(db, access, **filters)
    open_rows = _open_assignments(db, access, **filters)
    truncated = len(exam_rows) >= MAX_UNITS or len(open_rows) >= MAX_UNITS
    rows = [
        row
        for row in _build(db, access, exam_rows, open_rows)
        if (status is None or row["status"] == status)
        and rules.in_range(
            core.utc(row["_live"].submitted_at) if row["_live"] else None,
            core.utc(taken_from),
            core.utc(taken_to),
        )
    ]
    return instrument, rows, truncated


def people_for_test(
    db: Session,
    access: AssessmentAccess,
    instrument_id: UUID,
    *,
    person_type: str | None,
    team_id: UUID | None,
    status: str | None,
    taken_from: datetime | None,
    taken_to: datetime | None,
    search: str | None,
    page: int,
    page_size: int,
) -> tuple[dict, dict]:
    instrument, rows, truncated = people_rows_for_test(
        db,
        access,
        instrument_id,
        person_type=person_type,
        team_id=team_id,
        status=status,
        taken_from=taken_from,
        taken_to=taken_to,
        search=search,
    )
    summary = rules.summarize((row["status"], row["score_total"], row["passed"]) for row in rows)
    total = len(rows)
    pages = max(1, -(-total // page_size))
    start = (page - 1) * page_size
    shown = _with_sections(db, access.admin.company_id, rows[start : start + page_size])
    if instrument.classification == "anonymous":
        # Who was given it and who answered, never one person's scores beside the name.
        for row in shown:
            row["sections"] = []
    return (
        {
            "test": {
                "instrument_id": str(instrument.id),
                "code": instrument.code,
                "title": instrument.title,
                "track": instrument.track,
                "kind": instrument.assessment_kind,
                "pass_mark": float(instrument.pass_mark)
                if instrument.pass_mark is not None
                else None,
            },
            "summary": {
                "assigned": summary.assigned,
                "taken": summary.taken,
                "average_score": summary.average,
                "pass_rate": summary.pass_rate,
                "scored": summary.scored,
            },
            "rows": shown,
            "statuses": list(rules.STATUSES),
            "truncated": truncated,
            "scope": "all" if access.is_hr else "your_teams",
        },
        {"page": page, "page_size": page_size, "total": total, "total_pages": pages},
    )


CSV_COLUMNS = (
    "Name",
    "Type",
    "Number",
    "Team",
    "Status",
    "Requested",
    "Date taken",
    "Score (out of 10)",
    "Pass / not yet",
    "Attempts",
)


def _cell(value) -> str:
    """Spreadsheet-safe text: no formula injection from names or titles."""
    text = "" if value is None else str(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def csv_rows(rows: list[dict]) -> list[list[str]]:
    output = [list(CSV_COLUMNS)]
    for row in rows:
        passed = row["passed"]
        output.append(
            [
                _cell(row["person"]["name"]),
                row["person"]["kind"],
                _cell(row["person"]["code"]),
                _cell(row["team"]["name"] if row["team"] else ""),
                row["status"],
                row["requested_at"] or "",
                row["taken_at"] or "",
                "" if row["score_total"] is None else f"{row['score_total']:.1f}",
                "" if passed is None else ("pass" if passed else "not yet"),
                str(row["attempt_count"]),
            ]
        )
    return output
