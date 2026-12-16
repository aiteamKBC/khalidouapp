"""Spec 020 part 4: the admin Employees list (read only).

Contract: specs/020-choices-and-remark/contracts.md section 4.

- Who: current staff only (not archived, not deleted, never a candidate).
  HR and General Admin: every one in the company. A team leader: active
  members of the teams he leads (``team_id`` must be one of them, else 404).
- Numbers come from the same conditions as the Overview and the export
  (``assessment_export_data._attempt_conditions``): released, non-reset,
  submitted exam attempts, narrowed by test, dates (submitted day, company
  time zone) and team (the request's frozen team). Leaders count attempts in
  ``assessment_results.leader_request_scope`` only, as on their Results.
- ``waiting`` is a point-in-time count: approved (or completed) exam requests
  without a released attempt, i.e. assigned and not taken, awaiting marking
  or held for HR. It follows the test and team filters, not the dates.
- Status: ``never`` = no released attempt in the period (no dates: ever),
  ``waiting`` = waiting > 0, ``all_done`` = at least one released attempt and
  nothing waiting. So "never" and the Overview's "employees assessed" add up
  to the same total for one team and period.
- Bounded SQL: one count and one page query (aggregates in grouped
  subqueries), plus the time zone when dates are given. Never per row.
"""

from dataclasses import dataclass
from datetime import date
from uuid import UUID

from sqlalchemy import case, exists, func, outerjoin, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import overview as period_rules
from app.models import Employee, Team, TeamMember
from app.models.assessments import AssessmentCandidate, AssessmentExamRequest
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_export_data as export
from app.services import assessment_results as base
from app.services.assessment_access import AssessmentAccess
from app.services.assigned_device import (
    device_view,
    exam_device_view,
    exam_devices,
    unchosen_employee_ids,
)
from app.services.employee_archive import current_employee_clause
from app.services.hci_foundation import paged

STATUSES = ("waiting", "all_done", "never")
SORTS = ("name", "team", "done", "average", "last_exam")
DIRECTIONS = ("asc", "desc")
SEARCH_MAX = 120
# Requests that mean the exam was given to the person (pending ones are not yet).
GIVEN_REQUEST_STATUSES = ("approved", "completed")


@dataclass(frozen=True)
class EmployeeFilters:
    search: str | None = None
    team_id: UUID | None = None
    status: str | None = None
    instrument_id: UUID | None = None
    date_from: date | None = None
    date_to: date | None = None
    sort: str = "name"
    direction: str = "asc"
    # Spec 022: "unchosen" = several active devices and no exam device chosen.
    exam_device: str | None = None


def _invalid(message: str, status: int = 422) -> ApiError:
    return ApiError("VALIDATION_ERROR", message, status)


def check(access: AssessmentAccess, filters: EmployeeFilters) -> str | None:
    """Access and validation; returns the cleaned search text."""
    access.require_leader_or_hr()
    if filters.status is not None and filters.status not in STATUSES:
        raise _invalid(f"status must be one of {', '.join(STATUSES)}.")
    if filters.exam_device is not None and filters.exam_device != "unchosen":
        raise _invalid("Unknown exam device filter.")
    if filters.sort not in SORTS:
        raise _invalid(f"sort must be one of {', '.join(SORTS)}.")
    if filters.direction not in DIRECTIONS:
        raise _invalid("direction must be asc or desc.")
    if filters.date_from and filters.date_to:
        if filters.date_from > filters.date_to:
            raise _invalid("date_from must not be after date_to.", 400)
        if (filters.date_to - filters.date_from).days + 1 > period_rules.MAX_PERIOD_DAYS:
            raise _invalid(
                f"The period can cover at most {period_rules.MAX_PERIOD_DAYS} days.", 400
            )
    if filters.team_id is not None:
        # 404 for a team that is not his, as every other assessments list.
        access.require_team(filters.team_id)
    text = (filters.search or "").strip()[:SEARCH_MAX]
    return text or None


# ---- SQL pieces (shared with the Overview and the export) --------------------------------


def _scope_teams(access: AssessmentAccess, team_id: UUID | None) -> list[UUID] | None:
    """The teams whose members appear; None = everyone (HR without a team filter)."""
    if team_id is not None:
        return [team_id]
    if access.is_hr:
        return None
    return sorted(access.leader_team_ids, key=str)


def people_conditions(access: AssessmentAccess, team_id: UUID | None, search: str | None) -> list:
    """Who is listed: current staff in this admin's scope, never a candidate."""
    company = access.admin.company_id
    conditions = [
        Employee.company_id == company,
        current_employee_clause(),
        ~exists().where(
            AssessmentCandidate.employee_id == Employee.id,
            AssessmentCandidate.company_id == company,
        ),
    ]
    teams = _scope_teams(access, team_id)
    if teams is not None:
        conditions.append(
            exists().where(
                TeamMember.employee_id == Employee.id,
                TeamMember.status == "active",
                TeamMember.team_id.in_(teams),
            )
        )
    if search:
        conditions.append(export.name_contains(search))
    return conditions


def attempt_conditions(db: Session, access: AssessmentAccess, filters: EmployeeFilters) -> list:
    """Released attempts that count (the export's and the Overview's rule)."""
    company = access.admin.company_id
    parsed = {
        "people": None,
        "team_id": filters.team_id,
        "instrument_id": filters.instrument_id,
        "date_from": filters.date_from,
        "date_to": filters.date_to,
        "outcome": None,
    }
    where = export._attempt_conditions(db, company, parsed)
    where.append(Employee.company_id == company)
    if not access.is_hr:
        where.append(base.leader_request_scope(access))
    return where


def _done_subquery(db: Session, access: AssessmentAccess, filters: EmployeeFilters):
    company = access.admin.company_id
    return (
        export._joined(
            select(
                HciAssignment.employee_id.label("employee_id"),
                func.count(HciAssignment.id).label("done"),
                func.sum(case((HciAssignment.passed.is_(True), 1), else_=0)).label("passed"),
                func.avg(HciAssignment.score_total).label("average"),
                func.max(HciAssignment.result_released_at).label("last_exam_at"),
            ),
            company,
        )
        .where(*attempt_conditions(db, access, filters))
        .group_by(HciAssignment.employee_id)
        .subquery("done")
    )


def _waiting_subquery(access: AssessmentAccess, filters: EmployeeFilters):
    company = access.admin.company_id
    released = exists().where(
        HciAssignment.exam_request_id == AssessmentExamRequest.id,
        HciAssignment.company_id == company,
        HciAssignment.track == "exam",
        HciAssignment.status == "submitted",
        HciAssignment.reset_at.is_(None),
        HciAssignment.result_released_at.is_not(None),
    )
    conditions = [
        AssessmentExamRequest.company_id == company,
        AssessmentExamRequest.status.in_(GIVEN_REQUEST_STATUSES),
        ~released,
    ]
    if filters.instrument_id is not None:
        conditions.append(AssessmentExamRequest.instrument_id == filters.instrument_id)
    if filters.team_id is not None:
        conditions.append(AssessmentExamRequest.team_id == filters.team_id)
    if not access.is_hr:
        conditions.append(base.leader_request_scope(access))
    return (
        select(
            AssessmentExamRequest.employee_id.label("employee_id"),
            func.count(AssessmentExamRequest.id).label("waiting"),
        )
        .where(*conditions)
        .group_by(AssessmentExamRequest.employee_id)
        .subquery("waiting")
    )


def _shown_team(access: AssessmentAccess, team_id: UUID | None, column):
    """The team shown on a row (``column`` of it): the filter's team, else his
    primary team when it is in scope, else his first in-scope team by name."""
    company = access.admin.company_id
    teams = _scope_teams(access, team_id)
    query = (
        select(column)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(
            TeamMember.employee_id == Employee.id,
            TeamMember.status == "active",
            Team.company_id == company,
        )
    )
    if teams is not None:
        query = query.where(Team.id.in_(teams))
    # Two lookups instead of one ORDER BY on the outer row (SQLite cannot
    # read the outer row in a subquery's ORDER BY).
    primary = query.where(Team.id == Employee.primary_team_id).limit(1)
    first = query.order_by(Team.name, Team.id).limit(1)
    return func.coalesce(
        primary.correlate(Employee).scalar_subquery(),
        first.correlate(Employee).scalar_subquery(),
    )


def _statement(db: Session, access: AssessmentAccess, filters: EmployeeFilters, search):
    done = _done_subquery(db, access, filters)
    waiting = _waiting_subquery(access, filters)
    done_count = func.coalesce(done.c.done, 0)
    waiting_count = func.coalesce(waiting.c.waiting, 0)
    team_name = _shown_team(access, filters.team_id, Team.name)
    query = (
        select(
            Employee.id,
            Employee.name,
            Employee.job_title,
            _shown_team(access, filters.team_id, Team.id),
            team_name,
            done_count,
            func.coalesce(done.c.passed, 0),
            done.c.average,
            done.c.last_exam_at,
            waiting_count,
        )
        .select_from(
            outerjoin(Employee, done, done.c.employee_id == Employee.id).outerjoin(
                waiting, waiting.c.employee_id == Employee.id
            )
        )
        .where(*people_conditions(access, filters.team_id, search))
    )
    if filters.status == "never":
        query = query.where(done_count == 0)
    elif filters.status == "waiting":
        query = query.where(waiting_count > 0)
    elif filters.status == "all_done":
        query = query.where(done_count > 0, waiting_count == 0)
    if filters.exam_device == "unchosen":
        query = query.where(Employee.id.in_(unchosen_employee_ids(access.admin.company_id)))
    return query, done, waiting_count, team_name


def _order(filters: EmployeeFilters, done, waiting_count, team_name) -> list:
    descending = filters.direction == "desc"

    def way(column):
        return column.desc() if descending else column.asc()

    name = func.lower(Employee.name)
    if filters.sort == "team":
        keys = [team_name.is_(None).asc(), way(func.lower(team_name))]
    elif filters.sort == "done":
        keys = [way(func.coalesce(done.c.done, 0)), way(waiting_count)]
    elif filters.sort == "average":
        # Never assessed (no average) last, whatever the direction.
        keys = [done.c.average.is_(None).asc(), way(done.c.average)]
    elif filters.sort == "last_exam":
        keys = [done.c.last_exam_at.is_(None).asc(), way(done.c.last_exam_at)]
    else:
        keys = [way(name)]
    return [*keys, name.asc(), Employee.id]


def ordered_query(db: Session, access: AssessmentAccess, filters: EmployeeFilters, search):
    query, done, waiting_count, team_name = _statement(db, access, filters, search)
    return query.order_by(*_order(filters, done, waiting_count, team_name))


def employee_ids(
    db: Session, access: AssessmentAccess, filters: EmployeeFilters, limit: int
) -> list[UUID]:
    """The listed people's ids in list order, at most ``limit`` (the export's people)."""
    search = check(access, filters)
    query = ordered_query(db, access, filters, search)
    return [row[0] for row in db.execute(query.limit(limit)).all()]


def employees(
    db: Session, access: AssessmentAccess, filters: EmployeeFilters, page: int, page_size: int
):
    """The admin Employees list (contract section 4). Reads only."""
    search = check(access, filters)
    rows, meta = paged(db, ordered_query(db, access, filters, search), page, page_size)
    # Spec 022: one query for the page's assigned devices.
    decisions = exam_devices(db, access.admin.company_id, [row[0] for row in rows])
    output = []
    for (
        employee_id,
        name,
        job_title,
        team_id,
        team_name,
        done,
        passed,
        average,
        last_exam_at,
        waiting,
    ) in rows:
        done, waiting = int(done or 0), int(waiting or 0)
        output.append(
            {
                "employee_id": str(employee_id),
                "name": name or "",
                "team": {"id": str(team_id), "name": team_name} if team_id is not None else None,
                "job_title": job_title or None,
                "exams_done": done,
                "exams_total": done + waiting,
                "passed": int(passed or 0),
                "average_score": period_rules.average(average) if done else None,
                "last_exam_at": core.iso(last_exam_at) if done else None,
                "waiting": waiting,
                "assigned_device": device_view(decisions[employee_id].device),
                "exam_device": exam_device_view(decisions[employee_id]),
            }
        )
    return output, meta


__all__ = [
    "STATUSES",
    "EmployeeFilters",
    "attempt_conditions",
    "check",
    "employee_ids",
    "employees",
    "people_conditions",
]
