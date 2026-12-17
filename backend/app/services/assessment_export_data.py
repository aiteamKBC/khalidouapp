"""Spec 018 agent A: the data of a bulk export of assessment results.

Contract: specs/018-results-export/contracts.md ("Domain data"). HR and general
admin only (``access.require_hr()``), Excel/CSV/comparison data only.

- Released, non-reset, submitted exam attempts only (``assessment_report._released``).
- Candidates past retention (``delete_after <= now``) and deleted people are
  never exported.
- The AI summary is the stored live summary (never generated here), with
  ``stale`` from ``assessment_report.is_stale`` against every released attempt
  of the person (the report's default selection) in the summary's own language.
- Per-question outcomes are counted with the spec 016 Part 0 classification
  (the answer sheet's ``outcome`` and ``mark_source``) but no question text,
  answer, key or marking guide leaves this module.
- A fixed number of bounded queries per call, whatever the number of people:
  people and attempts are read with the scope's conditions, never one person
  or one attempt at a time.
"""

from collections.abc import Mapping
from datetime import date
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, undefer

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.hci_private import unseal
from app.domain.assessments import candidates as candidate_rules
from app.models import Employee, Team, TeamMember
from app.models.assessments import (
    AssessmentCandidate,
    AssessmentExamRequest,
    AssessmentItemMark,
    AssessmentReportSummary,
)
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_report as report
from app.services import assessment_report_render as render
from app.services import assessment_results as results
from app.services.assessment_access import AssessmentAccess, candidates_enabled
from app.services.assessment_people import day_bounds

MAX_PEOPLE = 2000
# Safety bound on the attempts one export reads (2,000 people x several tests).
MAX_ATTEMPTS = 20000
# Ids listed for "Generate missing summaries first" (one summaries job holds 50).
MISSING_LIST_LIMIT = 50
SOURCES = ("results", "candidates", "employees")
# Spec 020: the Employees list status filter.
EMPLOYEE_STATUSES = ("waiting", "all_done", "never")
PERSON_TYPES = ("employee", "candidate")
OUTCOMES = ("pass", "not_yet")
SEARCH_MAX = 120


# ---- scope -------------------------------------------------------------------------


def _invalid(message: str) -> ApiError:
    return ApiError("VALIDATION_ERROR", message, 422)


def _uuid(value, field: str) -> UUID | None:
    if value in (None, ""):
        return None
    try:
        return value if isinstance(value, UUID) else UUID(str(value))
    except (TypeError, ValueError):
        raise _invalid(f"{field} is not a valid id.") from None


def _day(value, field: str) -> date | None:
    if value in (None, ""):
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        raise _invalid(f"{field} must be YYYY-MM-DD.") from None


def _choice(value, allowed: tuple[str, ...], field: str) -> str | None:
    if value in (None, ""):
        return None
    if value not in allowed:
        raise _invalid(f"{field} must be one of {', '.join(allowed)}.")
    return value


def _field(container, key: str):
    """``container[key]`` or ``container.key`` (a dict, a pydantic model or the
    route's frozen ``ExportScope``); None when absent."""
    if container is None:
        return None
    if isinstance(container, Mapping):
        return container.get(key)
    try:
        return container[key]
    except (KeyError, TypeError, IndexError):
        return getattr(container, key, None)


def _search(value) -> str | None:
    if value in (None, ""):
        return None
    text = str(value).strip()
    if len(text) > SEARCH_MAX:
        raise _invalid(f"search can be at most {SEARCH_MAX} characters.")
    return text or None


def parse_scope(scope) -> dict:
    """The request scope (a mapping, a pydantic model or an ``ExportScope``) as
    plain, checked values."""
    if scope is None:
        raise _invalid("The export scope is missing.")
    filters = _field(scope, "filters")
    source = _choice(_field(scope, "source") or "results", SOURCES, "source")
    people = _field(scope, "people")
    if people is not None:
        people = list(dict.fromkeys(_uuid(value, "people") for value in people))
        if len(people) > MAX_PEOPLE:
            raise _too_large()
    parsed = {
        "source": source,
        "people": people,
        "team_id": _uuid(_field(filters, "team_id"), "team_id"),
        "instrument_id": _uuid(_field(filters, "instrument_id"), "instrument_id"),
        "date_from": _day(_field(filters, "date_from"), "date_from"),
        "date_to": _day(_field(filters, "date_to"), "date_to"),
        "person_type": _choice(_field(filters, "person_type"), PERSON_TYPES, "person_type"),
        "outcome": _choice(_field(filters, "outcome"), OUTCOMES, "outcome"),
        "search": _search(_field(filters, "search")),
        "status": _choice(_field(filters, "status"), EMPLOYEE_STATUSES, "status"),
        # Spec 022: the Employees list's "Several devices, none chosen".
        "exam_device": _choice(_field(filters, "exam_device"), ("unchosen",), "exam_device"),
    }
    if source == "candidates":
        parsed["person_type"] = "candidate"
    elif source == "employees":
        # Spec 020: the Employees list's people are staff only.
        parsed["person_type"] = "employee"
    if parsed["date_from"] and parsed["date_to"] and parsed["date_from"] > parsed["date_to"]:
        raise _invalid("date_from must not be after date_to.")
    return parsed


def _too_large() -> ApiError:
    return ApiError(
        "EXPORT_TOO_LARGE",
        f"An export can hold at most {MAX_PEOPLE} people. Narrow the filters.",
        400,
    )


# ---- SQL conditions ------------------------------------------------------------------


def _candidate_join(company: UUID):
    return and_(
        AssessmentCandidate.employee_id == Employee.id,
        AssessmentCandidate.company_id == company,
    )


def _is_candidate():
    """Same rule as ``assessment_report._person_view``: a candidate row or status."""
    return or_(
        AssessmentCandidate.id.is_not(None),
        Employee.status == candidate_rules.CANDIDATE_STATUS,
    )


def name_contains(text: str):
    """Spec 019 search rule (Results list and export): the person's name
    contains ``text``, case-insensitive, LIKE wildcards taken literally."""
    escaped = text.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return func.lower(Employee.name).like(f"%{escaped}%", escape="\\")


def _person_conditions(company: UUID, parsed: dict) -> list:
    """Who may appear at all, plus the person filters (type, team) without ticked rows."""
    now = core.now()
    conditions = [
        Employee.company_id == company,
        Employee.status != "deleted",
        # Rule 5: never a candidate past retention.
        or_(
            AssessmentCandidate.id.is_(None),
            AssessmentCandidate.delete_after.is_(None),
            AssessmentCandidate.delete_after > now,
        ),
    ]
    if not candidates_enabled():
        # Candidates switch off: no candidate counts or exports (the Results list rule).
        conditions.append(~_is_candidate())
    person_type = parsed["person_type"]
    if parsed["people"] is not None:
        conditions.append(Employee.id.in_(parsed["people"]))
        # Ticked rows on the Candidates screen stay candidates (Employees: staff).
        if parsed["source"] == "candidates":
            conditions.append(_is_candidate())
        elif parsed["source"] == "employees":
            conditions.append(~_is_candidate())
        return conditions
    if person_type == "candidate":
        conditions.append(_is_candidate())
    elif person_type == "employee":
        conditions.append(~_is_candidate())
    # Spec 019: the name search, like the type and team, only without ticked rows.
    if parsed.get("search"):
        conditions.append(name_contains(parsed["search"]))
    return conditions


def _attempt_conditions(db: Session, company: UUID, parsed: dict) -> list:
    """Released, non-reset exam attempts narrowed by test, dates, outcome (and team)."""
    conditions = [
        HciAssignment.company_id == company,
        AssessmentExamRequest.company_id == company,
        HciInstrument.company_id == company,
        HciAssignment.track == "exam",
        HciAssignment.status == "submitted",
        HciAssignment.reset_at.is_(None),
        HciAssignment.result_released_at.is_not(None),
    ]
    if parsed["instrument_id"] is not None:
        conditions.append(AssessmentExamRequest.instrument_id == parsed["instrument_id"])
    lower, upper = day_bounds(db, company, parsed["date_from"], parsed["date_to"])
    if lower is not None:
        conditions.append(HciAssignment.submitted_at >= lower)
    if upper is not None:
        conditions.append(HciAssignment.submitted_at < upper)
    if parsed["outcome"] == "pass":
        conditions.append(HciAssignment.passed.is_(True))
    elif parsed["outcome"] == "not_yet":
        conditions.append(HciAssignment.passed.is_(False))
    team = parsed["team_id"]
    if team is not None and parsed["people"] is None:
        # Same team rule as the People tables: an employee's request's frozen
        # team, a candidate's team applied to.
        conditions.append(
            or_(
                and_(AssessmentCandidate.id.is_(None), AssessmentExamRequest.team_id == team),
                AssessmentCandidate.applied_team_id == team,
            )
        )
    return conditions


def _joined(query, company: UUID):
    return (
        query.join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .join(Employee, Employee.id == HciAssignment.employee_id)
        .outerjoin(AssessmentCandidate, _candidate_join(company))
    )


# ---- the plan: people and attempt ids (shared by preview and collect) ------------------


def _plan(db: Session, access: AssessmentAccess, scope) -> dict:
    access.require_hr()
    company = access.admin.company_id
    parsed = parse_scope(scope)
    where = _person_conditions(company, parsed) + _attempt_conditions(db, company, parsed)
    listed = None
    if parsed["source"] == "employees" and parsed["people"] is None:
        # Spec 020: the Employees list's own query decides who is in, never
        # assessed people included; their attempts follow the same filters.
        listed = _employees_listed(db, access, parsed)
        where.append(HciAssignment.employee_id.in_(listed))
    keys = db.execute(
        _joined(select(HciAssignment.id, HciAssignment.employee_id), company)
        .where(*where)
        .order_by(HciAssignment.id)
        .limit(MAX_ATTEMPTS + 1)
    ).all()
    if len(keys) > MAX_ATTEMPTS:
        raise _too_large()
    if listed is not None:
        wanted = set(listed)
    elif parsed["people"] is not None:
        wanted = set(parsed["people"])
    else:
        wanted = {row[1] for row in keys}
    if len(wanted) > MAX_PEOPLE:
        raise _too_large()
    people = _people(db, company, parsed, wanted)
    attempts = {attempt_id for attempt_id, employee_id in keys if employee_id in people}
    tested = {employee_id for _, employee_id in keys if employee_id in people}
    return {
        "tested": tested,
        "company": company,
        "parsed": parsed,
        "where": where,
        "people": people,
        "attempt_ids": attempts,
    }


def _employees_listed(db: Session, access: AssessmentAccess, parsed: dict) -> list[UUID]:
    """The Employees list's people for these filters (at most ``MAX_PEOPLE``)."""
    from app.services import assessment_employees_list as listing

    filters = listing.EmployeeFilters(
        search=parsed["search"],
        team_id=parsed["team_id"],
        status=parsed["status"],
        exam_device=parsed["exam_device"],
        instrument_id=parsed["instrument_id"],
        date_from=parsed["date_from"],
        date_to=parsed["date_to"],
    )
    ids = listing.employee_ids(db, access, filters, MAX_PEOPLE + 1)
    if len(ids) > MAX_PEOPLE:
        raise _too_large()
    return ids


def _people(db: Session, company: UUID, parsed: dict, wanted: set[UUID]) -> dict[UUID, dict]:
    """Each wanted person who may be exported: type, name, role and team (two queries)."""
    if not wanted:
        return {}
    applied = Team.__table__.alias("applied_team")
    rows = db.execute(
        select(Employee, AssessmentCandidate, applied.c.name)
        .select_from(Employee)
        .outerjoin(AssessmentCandidate, _candidate_join(company))
        .outerjoin(
            applied,
            and_(
                applied.c.id == AssessmentCandidate.applied_team_id,
                applied.c.company_id == company,
            ),
        )
        .where(*_person_conditions(company, {**parsed, "people": list(wanted)}))
        .limit(MAX_PEOPLE + 1)
    ).all()
    staff = [
        employee.id
        for employee, candidate, _ in rows
        if candidate is None and employee.status != candidate_rules.CANDIDATE_STATUS
    ]
    teams: dict[UUID, list[str]] = {}
    if staff:
        for employee_id, name in db.execute(
            select(TeamMember.employee_id, Team.name)
            .join(Team, Team.id == TeamMember.team_id)
            .where(
                TeamMember.employee_id.in_(staff),
                TeamMember.status == "active",
                Team.company_id == company,
                Team.status == "active",
            )
            .order_by(Team.name, Team.id)
        ):
            teams.setdefault(employee_id, []).append(name)
    output = {}
    for employee, candidate, applied_name in rows:
        is_candidate = candidate is not None or employee.status == candidate_rules.CANDIDATE_STATUS
        output[employee.id] = {
            "employee_id": str(employee.id),
            "type": "candidate" if is_candidate else "employee",
            "name": employee.name or "",
            "role": (candidate.position if candidate is not None else employee.job_title) or "",
            "team": (applied_name or "")
            if candidate is not None
            else ", ".join(teams.get(employee.id, [])),
        }
    return output


# ---- live summaries ----------------------------------------------------------------------


def _summaries(db: Session, company: UUID, people: list[UUID]) -> dict[UUID, dict]:
    """The live summary of each person with ``stale`` (two queries for everyone)."""
    if not people:
        return {}
    live: dict[UUID, AssessmentReportSummary] = {}
    for row in db.scalars(
        select(AssessmentReportSummary)
        .where(
            AssessmentReportSummary.company_id == company,
            AssessmentReportSummary.employee_id.in_(people),
            AssessmentReportSummary.superseded_at.is_(None),
        )
        .order_by(AssessmentReportSummary.generated_at.desc(), AssessmentReportSummary.id)
    ):
        live.setdefault(row.employee_id, row)
    if not live:
        return {}
    # Every submitted, non-reset exam attempt of these people (the report's
    # ``_attempt_rows``): the newest ``ATTEMPT_LIMIT`` per person, released ones selected.
    per_person: dict[UUID, list[HciAssignment]] = {}
    for (attempt,) in db.execute(
        _joined(select(HciAssignment), company)
        .options(undefer(HciAssignment.encrypted_result))
        .where(
            HciAssignment.company_id == company,
            AssessmentExamRequest.company_id == company,
            HciInstrument.company_id == company,
            Employee.company_id == company,
            HciAssignment.track == "exam",
            HciAssignment.status == "submitted",
            HciAssignment.reset_at.is_(None),
            HciAssignment.employee_id.in_(list(live)),
        )
        .order_by(HciAssignment.submitted_at.desc(), HciAssignment.id)
        .limit(MAX_ATTEMPTS)
    ):
        bucket = per_person.setdefault(attempt.employee_id, [])
        if len(bucket) < report.ATTEMPT_LIMIT:
            bucket.append(attempt)
    output = {}
    for employee_id, row in live.items():
        attempts = per_person.get(employee_id, [])
        selected = [attempt.id for attempt in attempts if report._released(attempt)]
        by_id = {attempt.id: attempt for attempt in attempts}
        stale = report.is_stale(row, by_id, selected, row.language)
        stored = unseal(row.encrypted_result, company, row.id, report.SUMMARY_PURPOSE)
        text = stored.get("text", {}) if isinstance(stored, dict) else {}
        output[employee_id] = {
            "text": str(text.get("overview", "")),
            "strengths": [str(value) for value in text.get("strengths", [])],
            "needs_checking": [str(value) for value in text.get("needs_checking", [])],
            "next_step": str(text.get("next_step", "")),
            "language": "ar" if row.language == "ar" else "en",
            "generated_at": core.iso(row.generated_at),
            "stale": stale,
        }
    return output


# ---- per attempt (Part 0 counts, no question content leaves) ------------------------------


def _items(
    attempt: HciAssignment, instrument: HciInstrument, packet: dict, result: dict, marks_rows: dict
) -> list[dict]:
    """The HR answer-sheet items of one attempt, as ``assessment_results.build_sheet``
    builds them, without its per-attempt queries. Used only to classify and to
    write review notes; nothing from here is returned."""
    answers, flags = results.answers_of(attempt)
    keys = packet["rules"].get("keys", {})
    human = {
        entry["original_id"]: (low, high)
        for entry, low, high in results.human_items(packet, instrument.marker_mode)
    }
    sheet = {
        "attempt_id": str(attempt.id),
        "exam": {"code": instrument.code},
        "items": [
            results._sheet_item(
                item,
                number,
                answers.get(item["original_id"]),
                arabic=attempt.language == "ar",
                keys=keys,
                human=human,
                marks=result.get("marks", {}),
                item_feedback=result.get("item_feedback", {}),
                flagged=item["original_id"] in flags,
                with_keys=True,
            )
            for number, item in enumerate(packet["items"], start=1)
        ],
    }
    # Spec 020: a keyed question HR corrected or re-marked counts as on the sheet.
    results._add_overrides(sheet, packet, result, attempt.language == "ar", True)
    results._add_ai_marks(sheet, attempt, marks_rows, result, True)
    return sheet["items"]


def counts(items: list[dict]) -> dict[str, int]:
    """Spec 016 Part 0 groups (``assessment_report_render._counts``): correct,
    wrong, not answered, marked by a person, plus marked by AI, so the five
    add up to the number of questions."""
    output = {"correct": 0, "wrong": 0, "not_answered": 0, "person_marked": 0, "ai_marked": 0}
    for item in items:
        outcome = item.get("outcome")
        if outcome == "correct":
            output["correct"] += 1
        elif outcome == "wrong":
            output["wrong"] += 1
        elif outcome == "blank":
            output["not_answered"] += 1
        elif item.get("mark_source") == "ai":
            output["ai_marked"] += 1
        else:
            output["person_marked"] += 1
    return output


def _attempt(
    attempt: HciAssignment, instrument: HciInstrument, packet: dict, result: dict, items: list[dict]
) -> dict:
    return {
        "attempt_id": str(attempt.id),
        "instrument_id": str(instrument.id),
        "code": instrument.code,
        "title": instrument.title,
        "score": core.score_number(attempt.score_total),
        "pass_mark": core.score_number(packet.get("pass_mark", instrument.pass_mark)),
        "passed": attempt.passed,
        "sections": [
            {"name": str(row.get("name") or ""), "score": core.score_number(row.get("score"))}
            for row in result.get("sections", [])
        ],
        **counts(items),
        "submitted_at": core.iso(attempt.submitted_at),
        "time_allowed_minutes": attempt.duration_minutes,
        "left_page_count": attempt.exam_leave_count or 0,
        "left_page_seconds": attempt.exam_leave_seconds or 0,
        "submit_reason": attempt.submit_reason,
        "marking_mode": results.marking_of(packet, instrument.marker_mode),
        "feedback": str(result.get("feedback", "") or ""),
    }


def _item_marks(db: Session, company: UUID, where: list) -> dict:
    """``assessment_results.item_marks`` for every attempt in scope, in one query."""
    in_scope = _joined(select(HciAssignment.id), company).where(*where)
    rows = db.scalars(
        select(AssessmentItemMark).where(
            AssessmentItemMark.company_id == company,
            AssessmentItemMark.attempt_id.in_(in_scope),
        )
    ).all()
    return {(row.attempt_id, row.item_id): row for row in rows}


# ---- public ----------------------------------------------------------------------------


def _order(person: dict) -> tuple:
    return (person["type"], person["name"].casefold(), person["employee_id"])


def preview(db: Session, access: AssessmentAccess, scope) -> dict:
    """How many people and attempts an export would hold, and their summaries' state.

    ``missing_summaries`` counts people with a released attempt in scope and no
    live summary; ``missing_summary_people`` lists up to ``MISSING_LIST_LIMIT``
    of their ids (sorted like ``collect``'s people) for "Generate missing
    summaries first". A ticked person without a released attempt in scope is
    not "missing": there is nothing to summarise.
    """
    plan = _plan(db, access, scope)
    people = plan["people"]
    summaries = _summaries(db, plan["company"], list(people))
    missing = sorted(
        (people[key] for key in plan["tested"] if key not in summaries),
        key=_order,
    )
    return {
        "people_count": len(people),
        "attempt_count": len(plan["attempt_ids"]),
        "missing_summaries": len(missing),
        "missing_summary_people": [row["employee_id"] for row in missing[:MISSING_LIST_LIMIT]],
        "stale_summaries": sum(1 for row in summaries.values() if row["stale"]),
        "sync": len(people) <= settings.assessment_export_sync_limit,
    }


def collect(db: Session, access: AssessmentAccess, scope) -> dict:
    """``ExportData`` (contract): people, their in-scope released attempts, the
    live summaries and the grouped review notes. HR only. Reads; writes nothing."""
    plan = _plan(db, access, scope)
    company, people = plan["company"], plan["people"]
    summaries = _summaries(db, company, list(people))
    loaded = []
    marks_rows: dict = {}
    if plan["attempt_ids"]:
        marks_rows = _item_marks(db, company, plan["where"])
        loaded = [
            tuple(row)
            for row in db.execute(
                results.sheet_query(company)
                .outerjoin(AssessmentCandidate, _candidate_join(company))
                .where(*plan["where"])
                .order_by(HciAssignment.id)
                .limit(MAX_ATTEMPTS)
            ).all()
            if row[0].id in plan["attempt_ids"]
        ]
    by_person: dict[UUID, list] = {}
    tests: dict[UUID, dict] = {}
    for attempt, request, instrument, employee in loaded:
        packet = results.packet_of(attempt)
        result = results.result_of(attempt)
        items = _items(attempt, instrument, packet, result, marks_rows)
        by_person.setdefault(employee.id, []).append(
            (
                _attempt(attempt, instrument, packet, result, items),
                (attempt, request, instrument, employee),
                items,
            )
        )
        tests.setdefault(
            instrument.id,
            {
                "instrument_id": str(instrument.id),
                "code": instrument.code,
                "title": instrument.title,
            },
        )
    output = []
    for employee_id, person in people.items():
        entries = sorted(
            by_person.get(employee_id, []),
            key=lambda entry: (entry[0]["code"], entry[0]["submitted_at"] or ""),
        )
        sheets = [
            {"attempt_id": view["attempt_id"], "exam": {"code": view["code"]}, "items": items}
            for view, _, items in entries
        ]
        notes = report._review_notes([row for _, row, _ in entries], sheets, "en")
        output.append(
            {
                **person,
                "attempts": [view for view, _, _ in entries],
                "summary": summaries.get(employee_id),
                "notes": [
                    {"code": line["ref"], "kind": line["kind"], "text": line["text"]}
                    for line in render.group_notes(notes, sheets, "en")
                ],
            }
        )
    output.sort(key=_order)
    return {
        "people": output,
        "tests": sorted(tests.values(), key=lambda row: (row["code"], row["instrument_id"])),
        "people_count": len(output),
        "attempt_count": sum(len(row["attempts"]) for row in output),
    }


__all__ = ["MAX_PEOPLE", "collect", "counts", "parse_scope", "preview"]
