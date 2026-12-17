"""Spec 019 part C: the admin Results list with filters and sorting (read only).

Contract: specs/019-assessments-dashboard/contracts.md section 6. Replaces the
spec 013 ``assessment_results.results`` / ``_hr_results`` pair; old params
(``employee_id``, ``team_id``, ``kind``, paging) and the old default order
(newest submitted first, then id) keep working.

- HR: submitted, non-reset exam attempts of employees and (spec 019) of
  candidates not past retention, plus identified open-track papers. Open-track
  rows appear only when the filters can match them: never with
  ``person_type=candidate``, ``outcome`` or ``state``.
- Leaders: unchanged scope, exam attempts of employees in the requests' frozen
  teams he leads (``assessment_results.leader_request_scope``). A candidate
  filter is 403, another team 404.
- Team rule as the export: an employee's request's frozen team, a candidate's
  team applied to; an open-track paper matches a team through active
  membership (spec 013 rule) and carries no team.
- Name search uses ``assessment_export_data.name_contains`` (the export rule).
- Bounded SQL: one count, one page query (rows, names, teams), then the
  fixed lookups of ``attempt_results`` (employees, instruments, subjects) and,
  with dates, the time zone. Never one query per row.
- Scores sort by what the reader may see: HR sees held scores, a leader only
  released ones; rows without a visible score sort last.
"""

from dataclasses import dataclass
from datetime import date
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session, aliased, undefer

from app.core.exceptions import ApiError
from app.domain.assessments import candidates as candidate_rules
from app.domain.assessments import exam_exits
from app.domain.assessments import overview as period_rules
from app.models import Employee, Team, TeamMember
from app.models.assessments import AssessmentCandidate, AssessmentExamRequest
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services import assessment_exams as core
from app.services import assessment_export_data as export
from app.services import assessment_results as base
from app.services.assessment_access import AssessmentAccess, candidates_enabled
from app.services.assessment_people import day_bounds
from app.services.hci_foundation import paged

PERSON_TYPES = ("employee", "candidate")
OUTCOMES = ("pass", "not_yet")
STATES = ("released", "awaiting_marking", "held_for_review")
SORTS = ("submitted_at", "name", "test", "score")
DIRECTIONS = ("desc", "asc")
SEARCH_MAX = 120


@dataclass(frozen=True)
class ResultFilters:
    employee_id: UUID | None = None
    team_id: UUID | None = None
    kind: str | None = None
    search: str | None = None
    instrument_id: UUID | None = None
    person_type: str | None = None
    outcome: str | None = None
    state: str | None = None
    date_from: date | None = None
    date_to: date | None = None
    # Spec 021: person | time_up | forced (exam attempts only).
    submit_reason: str | None = None
    sort: str = "submitted_at"
    direction: str = "desc"


def _invalid(message: str, status: int = 422) -> ApiError:
    return ApiError("VALIDATION_ERROR", message, status)


def _check(access: AssessmentAccess, filters: ResultFilters) -> str | None:
    """Access and validation; returns the cleaned search text."""
    access.require_leader_or_hr()
    for value, allowed, field in (
        (filters.person_type, PERSON_TYPES, "person_type"),
        (filters.outcome, OUTCOMES, "outcome"),
        (filters.state, STATES, "state"),
        (filters.submit_reason, exam_exits.SUBMIT_REASONS, "submit_reason"),
    ):
        if value is not None and value not in allowed:
            raise _invalid(f"{field} must be one of {', '.join(allowed)}.")
    if filters.sort not in SORTS:
        raise _invalid(f"sort must be one of {', '.join(SORTS)}.")
    if filters.direction not in DIRECTIONS:
        raise _invalid("direction must be desc or asc.")
    if filters.date_from and filters.date_to:
        if filters.date_from > filters.date_to:
            raise _invalid("date_from must not be after date_to.", 400)
        if (filters.date_to - filters.date_from).days + 1 > period_rules.MAX_PERIOD_DAYS:
            raise _invalid(
                f"The period can cover at most {period_rules.MAX_PERIOD_DAYS} days.", 400
            )
    if not access.is_hr and filters.person_type == "candidate":
        raise ApiError("ASSESSMENTS_FORBIDDEN", "Candidate results are for HR only.", 403)
    if filters.team_id is not None:
        # 404 for a team that is not his, as every other assessments list.
        access.require_team(filters.team_id)
    text = (filters.search or "").strip()[:SEARCH_MAX]
    return text or None


def _query(db: Session, access: AssessmentAccess, filters: ResultFilters, search: str | None):
    company = access.admin.company_id
    hr = access.is_hr
    with_candidates = hr and candidates_enabled()
    instrument_id = func.coalesce(
        AssessmentExamRequest.instrument_id, HciContentVersion.instrument_id
    )
    is_candidate = export._is_candidate()
    exam_rows = and_(
        HciAssignment.track == "exam",
        AssessmentExamRequest.id.is_not(None),
        AssessmentExamRequest.company_id == company,
        HciAssignment.reset_at.is_(None),
    )
    if not with_candidates:
        exam_rows = and_(exam_rows, ~is_candidate)
    if not hr:
        exam_rows = and_(exam_rows, base.leader_request_scope(access))
    # Open-track rows (HR only) can never match a candidate, outcome or state filter.
    open_allowed = hr and not (
        filters.person_type == "candidate"
        or filters.outcome
        or filters.state
        or filters.submit_reason
    )
    open_rows = and_(
        HciAssignment.track == "open",
        HciCampaign.id.is_not(None),
        HciCampaign.company_id == company,
        HciCampaign.classification != "anonymous",
        HciContentVersion.company_id == company,
        HciInstrument.assessment_kind.in_(base.OPEN_RESULT_KINDS),
        ~is_candidate,
    )
    team_key = case(
        (AssessmentCandidate.id.is_not(None), AssessmentCandidate.applied_team_id),
        else_=AssessmentExamRequest.team_id,
    )
    row_team = aliased(Team)
    query = (
        select(
            HciAssignment,
            AssessmentExamRequest,
            HciInstrument,
            Employee.name,
            Employee.status,
            AssessmentCandidate.id,
            row_team.id,
            row_team.name,
        )
        .outerjoin(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .outerjoin(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .outerjoin(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
        .join(HciInstrument, HciInstrument.id == instrument_id)
        .join(Employee, Employee.id == HciAssignment.employee_id)
        .outerjoin(AssessmentCandidate, export._candidate_join(company))
        .outerjoin(
            row_team,
            and_(
                row_team.id == team_key,
                row_team.company_id == company,
                HciAssignment.track == "exam",
            ),
        )
        .options(undefer(HciAssignment.encrypted_result))
        .where(
            HciAssignment.company_id == company,
            HciInstrument.company_id == company,
            Employee.company_id == company,
            # As the export and the overview: deleted people never appear.
            Employee.status != "deleted",
            HciAssignment.status == "submitted",
            or_(exam_rows, open_rows) if open_allowed else exam_rows,
            # Rule 5 of the export: never a candidate past retention.
            or_(
                AssessmentCandidate.id.is_(None),
                AssessmentCandidate.delete_after.is_(None),
                AssessmentCandidate.delete_after > core.now(),
            ),
        )
    )
    if filters.person_type == "candidate":
        query = query.where(is_candidate)
    elif filters.person_type == "employee":
        query = query.where(~is_candidate)
    if filters.team_id is not None:
        team = filters.team_id
        exam_team = and_(
            HciAssignment.track == "exam",
            or_(
                and_(AssessmentCandidate.id.is_(None), AssessmentExamRequest.team_id == team),
                AssessmentCandidate.applied_team_id == team,
            ),
        )
        if open_allowed:
            members = select(TeamMember.employee_id).where(
                TeamMember.team_id == team, TeamMember.status == "active"
            )
            exam_team = or_(
                exam_team,
                and_(HciAssignment.track == "open", HciAssignment.employee_id.in_(members)),
            )
        query = query.where(exam_team)
    if filters.employee_id is not None:
        query = query.where(HciAssignment.employee_id == filters.employee_id)
    if filters.kind is not None:
        query = query.where(HciInstrument.assessment_kind == filters.kind)
    if filters.instrument_id is not None:
        query = query.where(HciInstrument.id == filters.instrument_id)
    if filters.submit_reason is not None:
        query = query.where(HciAssignment.submit_reason == filters.submit_reason)
    if search:
        query = query.where(export.name_contains(search))
    if filters.date_from or filters.date_to:
        lower, upper = day_bounds(db, company, filters.date_from, filters.date_to)
        if lower is not None:
            query = query.where(HciAssignment.submitted_at >= lower)
        if upper is not None:
            query = query.where(HciAssignment.submitted_at < upper)
    released = HciAssignment.result_released_at.is_not(None)
    held = and_(~released, HciAssignment.result_held_at.is_not(None))
    # What this reader may see: HR also sees held scores, a leader released only.
    visible = or_(released, held) if hr else released
    if filters.state == "released":
        query = query.where(released)
    elif filters.state == "held_for_review":
        query = query.where(held)
    elif filters.state == "awaiting_marking":
        query = query.where(~released, HciAssignment.result_held_at.is_(None))
    if filters.outcome is not None:
        query = query.where(
            HciAssignment.track == "exam",
            visible,
            HciAssignment.passed.is_(filters.outcome == "pass"),
        )
    return query.order_by(*_order(filters, visible))


def _order(filters: ResultFilters, visible) -> list:
    descending = filters.direction == "desc"

    def way(column):
        return column.desc() if descending else column.asc()

    if filters.sort == "name":
        keys = [way(func.lower(Employee.name))]
    elif filters.sort == "test":
        keys = [way(func.lower(HciInstrument.title)), way(HciInstrument.code)]
    elif filters.sort == "score":
        score = case(
            (and_(HciAssignment.track == "exam", visible), HciAssignment.score_total),
            else_=None,
        )
        # Rows without a visible score last, whatever the direction.
        keys = [score.is_(None).asc(), way(score)]
    else:
        keys = []
    # The default (and every tie): newest submitted first, then id (spec 013 order).
    if filters.sort == "submitted_at":
        keys.append(way(HciAssignment.submitted_at))
    else:
        keys.append(HciAssignment.submitted_at.desc())
    keys.append(HciAssignment.id)
    return keys


def results(
    db: Session,
    access: AssessmentAccess,
    filters: ResultFilters,
    page: int,
    page_size: int,
):
    """The admin Results list (contract section 6). Reads only."""
    search = _check(access, filters)
    company = access.admin.company_id
    rows, meta = paged(db, _query(db, access, filters, search), page, page_size)
    exams = [(row[0], row[1]) for row in rows if row[1] is not None]
    exam_data = {
        row["attempt_id"]: row
        for row in base.attempt_results(db, company, exams, show_held=access.is_hr, staff=True)
    }
    output = []
    for attempt, request, instrument, name, status, candidate_id, team_id, team_name in rows:
        if request is not None:
            row = exam_data[str(attempt.id)]
        else:
            row = base.open_result(attempt, instrument, name or "")
            row["submit_reason"], row["forced"] = None, False
        is_candidate = candidate_id is not None or status == candidate_rules.CANDIDATE_STATUS
        row["person_type"] = "candidate" if is_candidate else "employee"
        row["team"] = {"id": str(team_id), "name": team_name} if team_id is not None else None
        output.append(row)
    return output, meta


__all__ = ["ResultFilters", "results"]
