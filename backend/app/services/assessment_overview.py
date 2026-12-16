"""Spec 019 part B: the Assessments overview statistics (read only).

Contract: specs/019-assessments-dashboard/contracts.md section 2.

- HR and General Admin: company-wide. Team rule as the export: an employee's
  request's frozen team, a candidate's team applied to.
- Team leaders: attempts in ``assessment_results.leader_request_scope`` only,
  never candidates.
- "Taken": released, non-reset, submitted exam attempts submitted inside the
  period (``assessment_export_data`` conditions); candidates past retention
  and deleted people never count. Scores come from ``score_total`` / ``passed``
  only: no sealed result is ever opened here.
- Six SQL statements per call whatever the data size (time zone, period
  aggregate, by test, by team, recent, point-in-time counts), aggregated in
  SQL. ``needs_action`` reuses the list endpoints' own queries.
- A 60 second in-process cache, bounded, keyed by company, HR or the leader
  (his id and sorted team ids) and the filters.
"""

import copy
import threading
import time
from collections import OrderedDict
from datetime import date, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import and_, case, exists, func, or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import candidates as candidate_rules
from app.domain.assessments import overview as rules
from app.models import Employee, Team
from app.models.assessments import (
    AssessmentCandidate,
    AssessmentExamRequest,
    AssessmentProblemReport,
)
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_employees_list as employees_list
from app.services import assessment_export_data as export
from app.services import assessment_results as results
from app.services import assessment_results_list as listing
from app.services.assessment_access import AssessmentAccess, candidates_enabled
from app.services.assessment_candidates import EXAM_REQUEST_STATUSES, _taken_condition

PERSON_TYPES = ("employee", "candidate")
CACHE_SECONDS = 60
CACHE_SIZE = 256

_cache: OrderedDict[tuple, tuple[float, dict]] = OrderedDict()
_cache_lock = threading.Lock()
# The cache clock (tests replace it).
_clock = time.monotonic


def clear_cache() -> None:
    with _cache_lock:
        _cache.clear()


def _cached(key: tuple) -> dict | None:
    with _cache_lock:
        entry = _cache.get(key)
        if entry is None:
            return None
        stored_at, value = entry
        if _clock() - stored_at >= CACHE_SECONDS:
            del _cache[key]
            return None
        _cache.move_to_end(key)
        return copy.deepcopy(value)


def _store(key: tuple, value: dict) -> None:
    with _cache_lock:
        _cache[key] = (_clock(), copy.deepcopy(value))
        _cache.move_to_end(key)
        while len(_cache) > CACHE_SIZE:
            _cache.popitem(last=False)


def _scope_key(access: AssessmentAccess) -> tuple:
    """HR shares one entry per company; a leader's entry is his own: his teams
    decide the attempts, and his id the marking queue and own-request rules."""
    if access.is_hr:
        return ("hr",)
    return ("leader", str(access.admin.id), tuple(sorted(str(t) for t in access.leader_team_ids)))


# ---- inputs ----------------------------------------------------------------------------


def _zone(db: Session, company: UUID) -> ZoneInfo:
    """The company's scheduling time zone (the one ``assessment_people.day_bounds`` uses)."""
    from app.services.hci_governance import active_catalog

    name = active_catalog(db, company)["configuration"]["scheduling"]["timezone"]
    return ZoneInfo(name or "UTC")


def _check_access(access: AssessmentAccess, team_id: UUID | None, person_type: str | None):
    access.require_leader_or_hr()
    if person_type is not None and person_type not in PERSON_TYPES:
        raise ApiError("VALIDATION_ERROR", "person_type must be employee or candidate.", 422)
    if not access.is_hr and person_type == "candidate":
        raise ApiError("ASSESSMENTS_FORBIDDEN", "Candidate results are for HR only.", 403)
    if team_id is not None:
        # 404 for a team that is not his, as every other assessments list.
        access.require_team(team_id)


# ---- SQL pieces ------------------------------------------------------------------------


def _team_condition(team_id: UUID):
    """The export's team rule (``assessment_export_data._attempt_conditions``)."""
    return or_(
        and_(AssessmentCandidate.id.is_(None), AssessmentExamRequest.team_id == team_id),
        AssessmentCandidate.applied_team_id == team_id,
    )


def _scope_conditions(
    db: Session,
    access: AssessmentAccess,
    team_id: UUID | None,
    person_type: str | None,
) -> list:
    """Taken attempts (any date) this admin may count, with the filters."""
    company = access.admin.company_id
    parsed = {
        "source": "results",
        "people": None,
        "team_id": team_id,
        "instrument_id": None,
        "date_from": None,
        "date_to": None,
        "person_type": person_type,
        "outcome": None,
    }
    where = export._person_conditions(company, parsed) + export._attempt_conditions(
        db, company, parsed
    )
    if not access.is_hr:
        where.append(results.leader_request_scope(access))
    return where


def _waiting_conditions(
    access: AssessmentAccess, team_id: UUID | None, person_type: str | None
) -> list:
    """Submitted, not released, not held, not reset exam attempts in scope (any date)."""
    company = access.admin.company_id
    parsed = {"source": "results", "people": None, "person_type": person_type}
    where = export._person_conditions(company, parsed) + [
        HciAssignment.company_id == company,
        AssessmentExamRequest.company_id == company,
        HciInstrument.company_id == company,
        HciAssignment.track == "exam",
        HciAssignment.status == "submitted",
        HciAssignment.reset_at.is_(None),
        HciAssignment.result_released_at.is_(None),
        HciAssignment.result_held_at.is_(None),
    ]
    if team_id is not None:
        where.append(_team_condition(team_id))
    if not access.is_hr:
        where.append(results.leader_request_scope(access))
    return where


def _count(statement):
    """A list query's total (``hci_foundation.paged``) as a scalar subquery."""
    return (
        statement.with_only_columns(func.count(), maintain_column_froms=True)
        .order_by(None)
        .scalar_subquery()
    )


def _held_query(db: Session, access: AssessmentAccess):
    """HR's held results: exactly the Results list's ``state=held_for_review``
    query (its own conditions: candidates while the switch is on, never past
    retention, no deleted people)."""
    return listing._query(db, access, listing.ResultFilters(state="held_for_review"), None)


FORCED_DAYS = 30


def _forced_query(db: Session, access: AssessmentAccess, zone: ZoneInfo):
    """Spec 021: force-submitted exams of the last 30 days (released or waiting,
    not reset): exactly the Results list's ``submit_reason=forced`` rows, so the
    count matches the page the item links to (same scope and conditions)."""
    today = core.now().astimezone(zone).date()
    lower = rules.day_start(today - timedelta(days=FORCED_DAYS - 1), zone)
    filters = listing.ResultFilters(submit_reason="forced")
    return listing._query(db, access, filters, None).where(HciAssignment.submitted_at >= lower)


def _candidates_in_progress_query(company: UUID, team_id: UUID | None):
    """Open candidates (not deleted, not past retention, no outcome) with at least
    one exam (the Candidates list's ``exams_assigned``) not yet submitted."""
    now = core.now()
    not_submitted = exists().where(
        AssessmentExamRequest.company_id == company,
        AssessmentExamRequest.employee_id == AssessmentCandidate.employee_id,
        AssessmentExamRequest.status.in_(EXAM_REQUEST_STATUSES),
        ~exists().where(
            HciAssignment.company_id == company,
            HciAssignment.exam_request_id == AssessmentExamRequest.id,
            _taken_condition(),
        ),
    )
    query = (
        select(AssessmentCandidate)
        .join(Employee, Employee.id == AssessmentCandidate.employee_id)
        .where(
            AssessmentCandidate.company_id == company,
            Employee.company_id == company,
            Employee.status != "deleted",
            or_(
                AssessmentCandidate.delete_after.is_(None),
                AssessmentCandidate.delete_after > now,
            ),
            AssessmentCandidate.outcome.is_(None),
            not_submitted,
        )
    )
    if team_id is not None:
        query = query.where(AssessmentCandidate.applied_team_id == team_id)
    return query


# ---- queries ---------------------------------------------------------------------------


def _ratio_columns(condition):
    """count, judged (has a pass/fail), passes and average score under ``condition``."""
    return (
        func.sum(case((condition, 1), else_=0)),
        func.sum(case((and_(condition, HciAssignment.passed.is_not(None)), 1), else_=0)),
        func.sum(case((and_(condition, HciAssignment.passed.is_(True)), 1), else_=0)),
        func.avg(case((condition, HciAssignment.score_total), else_=None)),
    )


def _bucket_condition(current, index: int):
    low, high = rules.bucket_bounds(index)
    parts = [current, HciAssignment.score_total.is_not(None)]
    if low is not None:
        parts.append(HciAssignment.score_total >= low)
    if high is not None:
        parts.append(HciAssignment.score_total < high)
    return and_(*parts)


def _tile(value: int, previous: int) -> dict:
    return {"value": value, "previous": previous}


def _compute(
    db: Session,
    access: AssessmentAccess,
    zone: ZoneInfo,
    period: tuple[date, date],
    team_id: UUID | None,
    person_type: str | None,
) -> dict:
    company = access.admin.company_id
    start, end = period
    previous_from, previous_to = rules.previous_period(start, end)
    lower = rules.day_start(start, zone)
    upper = _next_day_start(end, zone)
    previous_lower = rules.day_start(previous_from, zone)
    submitted = HciAssignment.submitted_at
    current = and_(submitted >= lower, submitted < upper)
    previous = and_(submitted >= previous_lower, submitted < lower)
    where = _scope_conditions(db, access, team_id, person_type)

    # 1. Period aggregate: tiles, distribution and weekly counts in one row.
    weeks = rules.week_starts(start, end)
    pass_mark = HciInstrument.pass_mark
    pass_mark_columns = (
        func.min(case((current, pass_mark), else_=None)),
        func.max(case((current, pass_mark), else_=None)),
        func.sum(case((and_(current, pass_mark.is_(None)), 1), else_=0)),
    )
    week_columns = []
    for monday in weeks:
        week_lower = max(rules.day_start(monday, zone), lower)
        week_upper = min(_next_day_start(monday, zone, days=7), upper)
        week_columns.append(
            func.sum(case((and_(submitted >= week_lower, submitted < week_upper), 1), else_=0))
        )
    bucket_columns = [
        func.sum(case((_bucket_condition(current, index), 1), else_=0))
        for index in range(rules.SCORE_BUCKETS)
    ]
    row = db.execute(
        export._joined(
            select(
                *_ratio_columns(current),
                *_ratio_columns(previous),
                *bucket_columns,
                *pass_mark_columns,
                *week_columns,
            ),
            company,
        ).where(*where, submitted >= previous_lower, submitted < upper)
    ).one()
    values = list(row)
    taken, judged, passes, avg = values[0:4]
    prev_taken, prev_judged, prev_passes, prev_avg = values[4:8]
    marks_at = 8 + rules.SCORE_BUCKETS
    buckets = values[8:marks_at]
    lowest_mark, highest_mark, without_mark = values[marks_at : marks_at + 3]
    weekly = values[marks_at + 3 :]

    # 2. By test (most taken first, at most 20).
    count_column = func.count(HciAssignment.id)
    by_test = db.execute(
        export._joined(
            select(
                HciInstrument.id,
                HciInstrument.code,
                HciInstrument.title,
                HciInstrument.pass_mark,
                count_column,
                *_ratio_columns(HciAssignment.id.is_not(None))[1:],
            ),
            company,
        )
        .where(*where, current)
        .group_by(
            HciInstrument.id, HciInstrument.code, HciInstrument.title, HciInstrument.pass_mark
        )
        .order_by(count_column.desc(), HciInstrument.code, HciInstrument.id)
        .limit(rules.BY_TEST_LIMIT)
    ).all()

    # 3. By team: an employee's frozen request team, a candidate's applied team.
    team_key = case(
        (AssessmentCandidate.id.is_(None), AssessmentExamRequest.team_id),
        else_=AssessmentCandidate.applied_team_id,
    ).label("team_id")
    per_attempt = (
        export._joined(select(team_key, HciAssignment.passed), company)
        .where(*where, current)
        .subquery()
    )
    team_count = func.count()
    by_team = db.execute(
        select(
            per_attempt.c.team_id,
            Team.name,
            team_count,
            func.sum(case((per_attempt.c.passed.is_not(None), 1), else_=0)),
            func.sum(case((per_attempt.c.passed.is_(True), 1), else_=0)),
        )
        .join(Team, and_(Team.id == per_attempt.c.team_id, Team.company_id == company))
        .group_by(per_attempt.c.team_id, Team.name)
        .order_by(Team.name, per_attempt.c.team_id)
        .limit(500)
    ).all()

    # 4. Recent: the last ten released in scope and period, newest first.
    recent = db.execute(
        export._joined(
            select(
                HciAssignment.id,
                HciAssignment.employee_id,
                Employee.name,
                Employee.status,
                AssessmentCandidate.id,
                HciInstrument.code,
                HciInstrument.title,
                HciAssignment.score_total,
                HciAssignment.passed,
                HciAssignment.result_released_at,
            ),
            company,
        )
        .where(*where, current)
        .order_by(HciAssignment.result_released_at.desc(), HciAssignment.id.desc())
        .limit(rules.RECENT_LIMIT)
    ).all()

    # 5. Point-in-time counts in one statement (the list endpoints' own queries).
    counts = {
        "waiting_marking": _count(
            export._joined(select(HciAssignment.id), company).where(
                *_waiting_conditions(access, team_id, person_type)
            )
        )
    }
    capabilities = access.capabilities
    if access.is_hr and person_type != "employee" and candidates_enabled():
        counts["candidates_in_progress"] = _count(_candidates_in_progress_query(company, team_id))
    if "assessments.requests.hr_decide" in capabilities:
        counts["requests"] = _count(core.admin_requests_query(access, "hr", None))
    elif "assessments.requests.leader_decide" in capabilities:
        counts["requests"] = _count(core.admin_requests_query(access, "leader", None))
    if "assessments.codes.reveal" in capabilities:
        counts["codes_ready"] = _count(core.ready_for_code_query(company, None))
    if "assessments.marking" in capabilities or access.is_leader:
        counts["to_mark"] = _count(results.awaiting_marking_query(access))
    # Spec 021: HR and leaders, each in the Results list's own scope.
    counts["forced_to_review"] = _count(_forced_query(db, access, zone))
    if access.is_hr:
        counts["held_results"] = _count(_held_query(db, access))
        # Spec 021: problem reports not yet resolved (Assessments > Logs, HR only).
        counts["open_problem_reports"] = _count(
            select(AssessmentProblemReport.id).where(
                AssessmentProblemReport.company_id == company,
                AssessmentProblemReport.status.in_(("open", "looking")),
            )
        )
    if person_type != "candidate":
        # Spec 020: the Employees list's people, and those of them with an
        # attempt taken in the period (the tiles' own conditions).
        listed = employees_list.people_conditions(access, team_id, None)
        tested = (
            export._joined(select(HciAssignment.employee_id), company)
            .where(*where, current)
            .correlate(None)
        )
        counts["employees_total"] = _count(select(Employee.id).where(*listed))
        counts["employees_assessed"] = _count(
            select(Employee.id).where(*listed, Employee.id.in_(tested))
        )
    point = db.execute(select(*(value.label(key) for key, value in counts.items()))).one()
    point = dict(zip(counts, (int(value or 0) for value in point), strict=True))

    # None (tile hidden) for leaders and when the filter leaves candidates out.
    candidates_in_progress = point.get("candidates_in_progress")
    employees_assessed = (
        {"assessed": point["employees_assessed"], "total": point["employees_total"]}
        if "employees_total" in point
        else None
    )
    return {
        "period": {
            "date_from": start.isoformat(),
            "date_to": end.isoformat(),
            "previous_from": previous_from.isoformat(),
            "previous_to": previous_to.isoformat(),
        },
        "scope": "company" if access.is_hr else "teams",
        "tiles": {
            "exams_taken": _tile(int(taken or 0), int(prev_taken or 0)),
            "pass_rate": {
                "value": rules.rate(int(passes or 0), int(judged or 0)),
                "previous": rules.rate(int(prev_passes or 0), int(prev_judged or 0)),
            },
            "average_score": {"value": rules.average(avg), "previous": rules.average(prev_avg)},
            "waiting_marking": {"value": point["waiting_marking"]},
            "candidates_in_progress": {"value": candidates_in_progress},
        },
        # Spec 020: null when only candidates are asked for.
        "employees_assessed": employees_assessed,
        "needs_action": {
            key: point.get(key)
            for key in (
                "requests",
                "codes_ready",
                "to_mark",
                "held_results",
                "open_problem_reports",
                "forced_to_review",
            )
        },
        "by_test": [
            {
                "instrument_id": str(instrument_id),
                "code": code,
                "title": title,
                "taken": int(count),
                "average_score": rules.average(test_avg),
                "pass_rate": rules.rate(int(test_passes or 0), int(test_judged or 0)),
                "pass_mark": core.score_number(pass_mark),
            }
            for instrument_id, code, title, pass_mark, count, test_judged, test_passes, test_avg in (
                by_test
            )
        ],
        "distribution": [
            {"from": index, "to": index + 1, "count": int(value or 0)}
            for index, value in enumerate(buckets)
        ],
        # The pass mark every test taken in the period shares, else null.
        "distribution_pass_mark": core.score_number(
            rules.shared_pass_mark(
                lowest_mark, highest_mark, int(without_mark or 0), int(taken or 0)
            )
        ),
        "by_team": [
            _team_row(team, name, int(count), int(team_judged or 0), int(team_passes or 0))
            for team, name, count, team_judged, team_passes in by_team
        ],
        "weekly": [
            {"week_start": monday.isoformat(), "taken": int(value or 0)}
            for monday, value in zip(weeks, weekly, strict=True)
        ],
        "recent": [
            {
                "attempt_id": str(attempt_id),
                "person_id": str(employee_id),
                "name": name or "",
                "person_type": "candidate"
                if candidate_id is not None or status == candidate_rules.CANDIDATE_STATUS
                else "employee",
                "code": code,
                "title": title,
                "score": core.score_number(score),
                "passed": passed,
                "released_at": core.iso(released_at),
            }
            for (
                attempt_id,
                employee_id,
                name,
                status,
                candidate_id,
                code,
                title,
                score,
                passed,
                released_at,
            ) in recent
        ],
        "generated_at": core.iso(core.now()),
    }


def _next_day_start(day: date, zone: ZoneInfo, days: int = 1) -> datetime:
    return rules.day_start(day + timedelta(days=days), zone)


def _team_row(team_id, name: str, taken: int, judged: int, passes: int) -> dict:
    """No minimum count (contract section 5): exam results are not anonymous.
    The rate is null only when nothing of the team's was marked."""
    return {
        "team_id": str(team_id),
        "name": name,
        "taken": taken,
        "pass_rate": rules.rate(passes, judged),
    }


# ---- public ----------------------------------------------------------------------------


def overview_stats(
    db: Session,
    access: AssessmentAccess,
    date_from: date | None,
    date_to: date | None,
    team_id: UUID | None,
    person_type: str | None,
    preset: str | None = None,
) -> dict:
    """The overview's numbers (contract sections 2 and 5). Reads only.

    ``preset`` (``7d|30d|90d|year``) is used only without explicit dates."""
    _check_access(access, team_id, person_type)
    company = access.admin.company_id
    zone = _zone(db, company)
    today = core.now().astimezone(zone).date()
    try:
        period = rules.resolve_period(today, date_from, date_to, preset)
    except rules.PeriodError as error:
        raise ApiError("VALIDATION_ERROR", str(error), 400) from None
    key = (
        str(company),
        _scope_key(access),
        # The candidates switch changes who counts.
        candidates_enabled(),
        period[0].isoformat(),
        period[1].isoformat(),
        str(team_id) if team_id else None,
        person_type,
    )
    found = _cached(key)
    if found is not None:
        return found
    value = _compute(db, access, zone, period, team_id, person_type)
    _store(key, value)
    return value


__all__ = ["CACHE_SECONDS", "clear_cache", "overview_stats"]
