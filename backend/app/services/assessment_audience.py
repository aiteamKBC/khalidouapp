"""Evaluate "Who is this for?" audiences with bounded, batched SQL (part C1/C7).

The single place that turns an audience (``app.domain.assessments.audience``)
into people. Every caller (rule preview, the worker, the employee catalogue,
the hidden-questions rule) goes through here, so these guarantees hold
everywhere:

- Staff are employees with status ``active``. Candidates are employees with
  status ``candidate`` whose candidate record has no outcome yet. Nobody
  archived, deleted, not hired or otherwise inactive is ever returned.
- A team leader's scope (``led_team_ids``) is applied in SQL: the result is
  always intersected with active members of the teams he leads, and
  candidates are never returned for him.
- ``exclude_ids`` (e.g. the test's author) are never returned.
- One query per call; no per-person queries. Lists are paged and capped.
"""

from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from sqlalchemy import Select, and_, false, func, not_, or_, select, true
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import audience as rules
from app.models import AdminUser, Employee, Team, TeamMember, TeamOwner
from app.models.assessments import AssessmentAudience, AssessmentCandidate
from app.services.permissions import TEAM_MANAGER

MAX_LIST = 200
BATCH = 500


@dataclass(frozen=True)
class Scope:
    """Who is asking. ``led_team_ids`` is None for HR (no team limit)."""

    led_team_ids: frozenset[UUID] | None = None

    @property
    def is_leader(self) -> bool:
        return self.led_team_ids is not None


HR = Scope()


def parse_or_422(raw) -> rules.Audience:
    try:
        return rules.parse(raw)
    except rules.AudienceError as error:
        raise ApiError("ASSESSMENT_AUDIENCE_INVALID", str(error), 422) from None


def check_scope(audience: rules.Audience, scope: Scope) -> None:
    """Refuse (403) an audience a team leader may not use."""
    if not scope.is_leader:
        return
    try:
        rules.check_leader_scope(audience, set(scope.led_team_ids or ()))
    except rules.AudienceError as error:
        raise ApiError("ASSESSMENT_AUDIENCE_FORBIDDEN", str(error), 403) from None


def _today() -> date:
    return datetime.now(UTC).date()


def _members_of(company_id: UUID, team_ids) -> Select:
    query = (
        select(TeamMember.employee_id)
        .join(Team, Team.id == TeamMember.team_id)
        .where(
            Team.company_id == company_id,
            Team.status == "active",
            TeamMember.status == "active",
        )
    )
    if team_ids is not None:
        query = query.where(TeamMember.team_id.in_(list(team_ids)))
    return query


def _leaders_of(company_id: UUID, team_ids) -> Select:
    query = (
        select(AdminUser.employee_id)
        .join(TeamOwner, TeamOwner.admin_user_id == AdminUser.id)
        .join(Team, Team.id == TeamOwner.team_id)
        .where(
            AdminUser.company_id == company_id,
            AdminUser.role == TEAM_MANAGER,
            AdminUser.status == "active",
            AdminUser.employee_id.is_not(None),
            Team.company_id == company_id,
            Team.status == "active",
        )
    )
    if team_ids is not None:
        query = query.where(TeamOwner.team_id.in_(list(team_ids)))
    return query


def _lower_in(column, values) -> object:
    return func.lower(func.coalesce(column, "")).in_([value.lower() for value in values])


def _started_on():
    return func.coalesce(Employee.start_date, func.date(Employee.created_at))


def months_before(today: date, months: int) -> date:
    """The same day ``months`` calendar months earlier (clamped to the 28th)."""
    index = today.year * 12 + (today.month - 1) - months
    return date(index // 12, index % 12 + 1, min(today.day, 28))


def _open_candidate(company_id: UUID) -> Select:
    return select(AssessmentCandidate.employee_id).where(
        AssessmentCandidate.company_id == company_id, AssessmentCandidate.outcome.is_(None)
    )


def _condition(company_id: UUID, condition: rules.Condition, today: date):
    kind = condition.type
    if kind == "everyone":
        return true()
    if kind == "teams":
        return Employee.id.in_(_members_of(company_id, condition.team_ids))
    if kind == "people":
        return Employee.id.in_(list(condition.employee_ids))
    if kind == "job_title":
        return _lower_in(Employee.job_title, condition.values)
    if kind == "seniority":
        return _lower_in(Employee.professional_seniority, condition.values)
    if kind == "stack":
        return _lower_in(Employee.professional_stack, condition.values)
    if kind == "team_role":
        teams = condition.team_ids or None
        leaders = Employee.id.in_(_leaders_of(company_id, teams))
        if condition.role == "leaders":
            return leaders
        return and_(Employee.id.in_(_members_of(company_id, teams)), not_(leaders))
    if kind == "joined_within_days":
        return _started_on() >= today - timedelta(days=condition.days or 0)
    if kind == "employed_over_months":
        return _started_on() < months_before(today, condition.months or 0)
    # candidates
    query = _open_candidate(company_id)
    if condition.scope == "teams":
        query = query.where(AssessmentCandidate.applied_team_id.in_(list(condition.team_ids)))
    elif condition.scope == "positions":
        query = query.where(
            func.lower(AssessmentCandidate.position).in_(
                [value.lower() for value in condition.positions]
            )
        )
    return Employee.id.in_(query)


def _clause(company_id: UUID, clause: rules.Clause, today: date, *, leader: bool):
    staff = Employee.status == "active"
    candidate = and_(Employee.status == "candidate", Employee.id.in_(_open_candidate(company_id)))
    if clause.for_candidates:
        if leader:
            return false()
        population = candidate
    elif all(condition.type == "people" for condition in clause.conditions):
        # Named people may be employees or (for HR) open candidates.
        population = staff if leader else or_(staff, candidate)
    else:
        population = staff
    return and_(
        population,
        *(_condition(company_id, condition, today) for condition in clause.conditions),
    )


def query(
    company_id: UUID,
    audience: rules.Audience,
    *,
    scope: Scope = HR,
    exclude_ids=(),
    today: date | None = None,
) -> Select:
    """``select(Employee.id)`` for everyone the audience reaches. Not executed."""
    today = today or _today()
    leader = scope.is_leader
    statement = select(Employee.id).where(
        Employee.company_id == company_id,
        or_(*(_clause(company_id, clause, today, leader=leader) for clause in audience.include)),
    )
    if audience.exclude:
        statement = statement.where(
            not_(
                or_(
                    *(
                        _clause(company_id, clause, today, leader=False)
                        for clause in audience.exclude
                    )
                )
            )
        )
    if leader:
        statement = statement.where(
            Employee.status == "active",
            Employee.id.in_(_members_of(company_id, scope.led_team_ids or ())),
        )
    excluded = [value for value in exclude_ids if value is not None]
    if excluded:
        statement = statement.where(Employee.id.not_in(excluded))
    return statement


def count(db: Session, company_id: UUID, audience: rules.Audience, **options) -> int:
    inner = query(company_id, audience, **options).subquery()
    return int(db.scalar(select(func.count()).select_from(inner)) or 0)


def contains(
    db: Session, company_id: UUID, audience: rules.Audience, employee_id: UUID, **options
) -> bool:
    statement = query(company_id, audience, **options).where(Employee.id == employee_id)
    return db.scalar(statement.limit(1)) is not None


def matching(
    db: Session, company_id: UUID, audience: rules.Audience, employee_ids, **options
) -> set[UUID]:
    """Which of ``employee_ids`` (at most a few thousand) the audience reaches."""
    ids = list(dict.fromkeys(employee_ids))
    found: set[UUID] = set()
    for offset in range(0, len(ids), BATCH):
        part = ids[offset : offset + BATCH]
        found.update(
            db.scalars(query(company_id, audience, **options).where(Employee.id.in_(part)))
        )
    return found


def batches(
    db: Session, company_id: UUID, audience: rules.Audience, *, size: int = BATCH, **options
) -> Iterator[list[UUID]]:
    """Every id the audience reaches, in id order, ``size`` at a time (keyset paging)."""
    after: UUID | None = None
    base = query(company_id, audience, **options)
    while True:
        statement = base
        if after is not None:
            statement = statement.where(Employee.id > after)
        part = list(db.scalars(statement.order_by(Employee.id).limit(size)))
        if not part:
            return
        yield part
        if len(part) < size:
            return
        after = part[-1]


def people(
    db: Session,
    company_id: UUID,
    audience: rules.Audience,
    *,
    page: int = 1,
    page_size: int = 50,
    search: str | None = None,
    **options,
) -> dict:
    """The exact list for "open the list" before saving: paged, name and kind only.

    Candidate email and phone are never returned here; employee email is
    returned to HR only (callers pass ``show_email``).
    """
    show_email = options.pop("show_email", False)
    page_size = max(1, min(page_size, MAX_LIST))
    page = max(1, page)
    ids = query(company_id, audience, **options).subquery()
    statement = select(Employee.id, Employee.name, Employee.email, Employee.status).where(
        Employee.id.in_(select(ids.c.id))
    )
    if search and search.strip():
        pattern = f"%{search.strip().lower()}%"
        statement = statement.where(
            or_(func.lower(Employee.name).like(pattern), func.lower(Employee.email).like(pattern))
        )
    total = int(db.scalar(select(func.count()).select_from(statement.subquery())) or 0)
    rows = db.execute(
        statement.order_by(func.lower(Employee.name), Employee.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "employee_id": str(identity),
                "name": name,
                "kind": "candidate" if status == "candidate" else "employee",
                "email": email if show_email and status != "candidate" else None,
            }
            for identity, name, email, status in rows
        ],
    }


def resolve(db: Session, company_id: UUID, definition: dict | None, saved_id: UUID | None):
    """The audience a rule uses: its saved audience's current definition when linked."""
    if saved_id is not None:
        saved = db.scalar(
            select(AssessmentAudience).where(
                AssessmentAudience.id == saved_id, AssessmentAudience.company_id == company_id
            )
        )
        if saved is not None and saved.archived_at is None:
            return parse_or_422(saved.definition)
    return parse_or_422(definition)


def team_names(db: Session, company_id: UUID, ids) -> dict[UUID, str]:
    ids = list(ids)
    if not ids:
        return {}
    return dict(
        db.execute(
            select(Team.id, Team.name).where(Team.company_id == company_id, Team.id.in_(ids))
        ).all()
    )


def describe(db: Session, company_id: UUID, audience: rules.Audience) -> str:
    return rules.describe(audience, team_names(db, company_id, audience.team_ids()))
