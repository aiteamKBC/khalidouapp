"""Spec 024 phase 2: monthly snapshots of the named questionnaires.

Contract: specs/024-questionnaires/contracts.md section 2.

- ``AssessmentPeriodScore``: one row per person, test and month (the latest
  submitted attempt), with sealed topic scores, the team at that time and
  quality flags. It is the only table here that knows a person.
- ``AssessmentPeriodFigure`` / ``AssessmentPeriodParticipation``: company and
  team aggregates without any person. They stay when the person rows go.
- Every write to a month holds that month's ``assessment_periods`` row FOR
  UPDATE, so recomputes never overlap. A frozen month is never written again.
- ``record_submission`` runs inside the submit transaction under a savepoint:
  whatever goes wrong here, the submission is kept and the worker repairs the
  month (``run_due``).

Nothing here logs a score, an answer or a name.
"""

import logging
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.hci_private import seal, unseal
from app.domain.assessments import period_figures as rules
from app.domain.assessments.period_figures import month_bounds, month_of
from app.models import Employee, Team, TeamMember
from app.models.assessments import AssessmentCompanySettings
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.models.questionnaires import (
    AssessmentPeriod,
    AssessmentPeriodFigure,
    AssessmentPeriodParticipation,
    AssessmentPeriodScore,
)
from app.services.hci_delivery import now, utc

logger = logging.getLogger(__name__)

SEAL_PURPOSE = "period_scores"
DEFAULT_MIN_SECONDS = Decimal("2.0")
# A submission stamped in the last second of a month may commit just after it.
FREEZE_GRACE = timedelta(minutes=15)
# Counts of an open month are refreshed this often even when nobody submits.
REFRESH_AFTER = timedelta(minutes=10)
PERIODS_PER_RUN = 3
BATCH = 200


def company_timezone(db: Session, company_id: UUID) -> str:
    from app.services.hci_governance import active_catalog

    return active_catalog(db, company_id)["configuration"]["scheduling"]["timezone"]


def min_seconds(db: Session, company_id: UUID) -> Decimal:
    value = db.scalar(
        select(AssessmentCompanySettings.quality_min_seconds).where(
            AssessmentCompanySettings.company_id == company_id
        )
    )
    return DEFAULT_MIN_SECONDS if value is None else value


# ---- teams ---------------------------------------------------------------------------


def memberships(db: Session, company_id: UUID, employee_ids) -> dict[UUID, list[tuple]]:
    """Active teams per person, by name: ``(team_id, name, joined_at)``. One query."""
    ids = list(dict.fromkeys(employee_ids))
    found: dict[UUID, list[tuple]] = {identity: [] for identity in ids}
    if not ids:
        return found
    for employee_id, team_id, name, joined_at in db.execute(
        select(TeamMember.employee_id, Team.id, Team.name, TeamMember.joined_at)
        .join(Team, Team.id == TeamMember.team_id)
        .where(
            Team.company_id == company_id,
            Team.status == "active",
            TeamMember.status == "active",
            TeamMember.employee_id.in_(ids),
        )
    ):
        found[employee_id].append((team_id, name, utc(joined_at) if joined_at else None))
    for rows in found.values():
        rows.sort(key=lambda row: (row[1].casefold(), str(row[0])))
    return found


def pick_team(teams: list[tuple], primary_id, at: datetime | None = None) -> tuple:
    """The primary team when it is an active membership, else the first by name.

    With ``at`` (backfill), a membership that began later is ignored while an
    older one exists. Memberships have no end date, so a team already left is
    not known.
    """
    if at is not None:
        teams = [row for row in teams if row[2] is None or row[2] <= at] or teams
    chosen = next((row for row in teams if row[0] == primary_id), teams[0] if teams else None)
    return (chosen[0], chosen[1]) if chosen else (None, "")


def _primary_ids(db: Session, company_id: UUID, employee_ids) -> dict[UUID, UUID | None]:
    return dict(
        db.execute(
            select(Employee.id, Employee.primary_team_id).where(
                Employee.company_id == company_id, Employee.id.in_(list(employee_ids))
            )
        ).all()
    )


def effective_teams(db: Session, company_id: UUID, employee_ids) -> dict[UUID, tuple]:
    """``{employee_id: (team_id | None, name)}`` today; the name is "" without a team."""
    ids = list(dict.fromkeys(employee_ids))
    if not ids:
        return {}
    primary = _primary_ids(db, company_id, ids)
    teams = memberships(db, company_id, ids)
    return {identity: pick_team(teams[identity], primary.get(identity)) for identity in ids}


# ---- person rows -----------------------------------------------------------------------


@dataclass(frozen=True)
class _Scope:
    """A month of a company, or one test (and one person) of it."""

    company_id: UUID
    period: date
    start: datetime
    end: datetime
    instrument_id: UUID | None = None
    employee_id: UUID | None = None


def _attempts(company_id: UUID, *columns):
    """Named open-track attempts of tests that belong to a family."""
    return (
        select(*columns)
        .select_from(HciAssignment)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
        .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
        .join(Employee, Employee.id == HciAssignment.employee_id)
        .where(
            HciAssignment.company_id == company_id,
            HciAssignment.track == "open",
            HciCampaign.classification != "anonymous",
            HciInstrument.company_id == company_id,
            HciInstrument.family.is_not(None),
            Employee.company_id == company_id,
        )
    )


def _scoped(query, scope: _Scope, instrument, employee):
    if scope.instrument_id is not None:
        query = query.where(instrument == scope.instrument_id)
    if scope.employee_id is not None:
        query = query.where(employee == scope.employee_id)
    return query


def _score_rows(scope: _Scope, *columns):
    query = select(*(columns or (AssessmentPeriodScore,))).where(
        AssessmentPeriodScore.company_id == scope.company_id,
        AssessmentPeriodScore.period == scope.period,
    )
    return _scoped(
        query, scope, AssessmentPeriodScore.instrument_id, AssessmentPeriodScore.employee_id
    )


def _latest(db: Session, scope: _Scope) -> dict[tuple, UUID]:
    """The latest submitted attempt per (test, person) of the month."""
    query = _attempts(
        scope.company_id, HciInstrument.id, HciAssignment.employee_id, HciAssignment.id
    ).where(
        HciAssignment.status == "submitted",
        HciAssignment.submitted_at >= scope.start,
        HciAssignment.submitted_at < scope.end,
        Employee.status == "active",
    )
    query = _scoped(query, scope, HciInstrument.id, HciAssignment.employee_id)
    rows = db.execute(query.order_by(HciAssignment.submitted_at, HciAssignment.id))
    return {(instrument, employee): attempt for instrument, employee, attempt in rows}


def _write_scores(db: Session, scope: _Scope, full: bool, at_submission: bool) -> set[UUID]:
    """Bring the person rows in line with the attempts. Returns the tests that changed."""
    latest = _latest(db, scope)
    rows = {(row.instrument_id, row.employee_id): row for row in db.scalars(_score_rows(scope))}
    kept = set(
        db.scalars(
            select(HciAssignment.id).where(
                HciAssignment.id.in_(_score_rows(scope, AssessmentPeriodScore.attempt_id)),
                HciAssignment.status == "submitted",
            )
        )
    )
    changed: set[UUID] = set()
    for key, row in list(rows.items()):
        # A withdrawn or deleted answer. A person who left keeps the row, uncounted.
        if key not in latest and row.attempt_id not in kept:
            db.delete(row)
            changed.add(key[0])
            del rows[key]
    todo = {
        attempt: key
        for key, attempt in latest.items()
        if full or key not in rows or rows[key].attempt_id != attempt
    }
    if not todo:
        db.flush()
        return changed
    limit = min_seconds(db, scope.company_id)
    people = {employee for _instrument, employee in todo.values()}
    teams = memberships(db, scope.company_id, people)
    primary = _primary_ids(db, scope.company_id, people)
    attempts = list(todo)
    for index in range(0, len(attempts), BATCH):
        for attempt, started, submitted, answers, result in db.execute(
            select(
                HciAssignment.id,
                HciAssignment.started_at,
                HciAssignment.submitted_at,
                HciAssignment.encrypted_answers,
                HciAssignment.encrypted_result,
            ).where(
                HciAssignment.company_id == scope.company_id,
                HciAssignment.id.in_(attempts[index : index + BATCH]),
            )
        ):
            if not result:
                continue
            instrument, employee = key = todo[attempt]
            submitted = utc(submitted)
            row = rows.get(key)
            if row is None:
                row = AssessmentPeriodScore(
                    id=uuid4(),
                    company_id=scope.company_id,
                    period=scope.period,
                    instrument_id=instrument,
                    employee_id=employee,
                )
                db.add(row)
            if row.attempt_id != attempt:
                # The team at the time of answering, written once per attempt.
                row.team_id, row.team_name = pick_team(
                    teams[employee], primary.get(employee), None if at_submission else submitted
                )
            row.attempt_id, row.submitted_at = attempt, submitted
            row.quality_flags = rules.quality_flags(
                unseal(answers, scope.company_id, attempt, "answers") if answers else {},
                (submitted - utc(started)).total_seconds() if started else None,
                limit,
            )
            scores = rules.dimension_scores(unseal(result, scope.company_id, attempt, "result"))
            row.encrypted_scores = seal(
                {"dimensions": scores}, scope.company_id, row.id, SEAL_PURPOSE
            )
            changed.add(instrument)
    db.flush()
    return changed


def open_scores(row: AssessmentPeriodScore) -> dict[str, dict]:
    """The topic scores of one row, in the test's own order."""
    return unseal(row.encrypted_scores, row.company_id, row.id, SEAL_PURPOSE)["dimensions"]


# ---- aggregates --------------------------------------------------------------------------


def scope_key(team_id: UUID | None) -> str:
    return str(team_id) if team_id else rules.NO_TEAM


def _replace(db: Session, model, existing: list, key_fields: tuple, wanted: dict, base: dict):
    """Update, add and delete aggregate rows so that exactly ``wanted`` remains."""
    known = {tuple(getattr(row, field) for field in key_fields): row for row in existing}
    for key, values in wanted.items():
        row = known.pop(key, None)
        if row is None:
            db.add(model(**base, **dict(zip(key_fields, key, strict=True)), **values))
            continue
        for field, value in values.items():
            if getattr(row, field) != value:
                setattr(row, field, value)
    for row in known.values():
        db.delete(row)


def _write_figures(db: Session, scope: _Scope, instruments: set[UUID], rows: list) -> None:
    if not instruments:
        return
    wanted: dict[tuple, dict] = {}
    for instrument in instruments:
        mine = [row for row in rows if row.instrument_id == instrument]
        opened = {row.id: open_scores(row) for row in mine}
        groups: dict[str, tuple] = {rules.COMPANY: (None, "", mine)}
        for row in mine:
            groups.setdefault(scope_key(row.team_id), (row.team_id, row.team_name, []))[2].append(
                row
            )
        for key, (team_id, team_name, members) in groups.items():
            for variant in rules.VARIANTS:
                scores = [
                    opened[row.id] for row in members if variant == "all" or not row.quality_flags
                ]
                for dimension, values in rules.summarise(scores).items():
                    wanted[(instrument, key, dimension, variant)] = {
                        "team_id": team_id,
                        "team_name": team_name,
                        **values,
                    }
    existing = db.scalars(
        select(AssessmentPeriodFigure).where(
            AssessmentPeriodFigure.company_id == scope.company_id,
            AssessmentPeriodFigure.period == scope.period,
            AssessmentPeriodFigure.instrument_id.in_(list(instruments)),
        )
    ).all()
    _replace(
        db,
        AssessmentPeriodFigure,
        existing,
        ("instrument_id", "scope_key", "dimension", "variant"),
        wanted,
        {"company_id": scope.company_id, "period": scope.period},
    )


def _assigned(db: Session, scope: _Scope) -> set[tuple]:
    """(test, person) pairs who had the test open in the month.

    An attempt already submitted in an earlier month is not asked for again.
    """
    query = (
        _attempts(scope.company_id, HciInstrument.id, HciAssignment.employee_id)
        .where(
            Employee.status == "active",
            HciAssignment.status.not_in(["withdrawn", "purged"]),
            HciCampaign.opens_at < scope.end,
            HciCampaign.closes_at > scope.start,
            or_(HciAssignment.submitted_at.is_(None), HciAssignment.submitted_at >= scope.start),
        )
        .distinct()
    )
    query = _scoped(query, scope, HciInstrument.id, HciAssignment.employee_id)
    return {(instrument, employee) for instrument, employee in db.execute(query)}


def assigned_people(db: Session, company_id: UUID, period: date) -> set[tuple]:
    """(test, person) pairs who had a test of a family open in the month; active people only."""
    bounds = month_bounds(period, company_timezone(db, company_id))
    return _assigned(db, _Scope(company_id, period, *bounds))


def _participation_rows(scope: _Scope):
    query = select(AssessmentPeriodParticipation).where(
        AssessmentPeriodParticipation.company_id == scope.company_id,
        AssessmentPeriodParticipation.period == scope.period,
    )
    if scope.instrument_id is not None:
        query = query.where(AssessmentPeriodParticipation.instrument_id == scope.instrument_id)
    return query


def _write_participation(db: Session, scope: _Scope, rows: list, existing: list) -> None:
    submitted = {(row.instrument_id, row.employee_id): row for row in rows}
    assigned = _assigned(db, scope) | set(submitted)
    waiting = {employee for _instrument, employee in assigned - set(submitted)}
    teams = effective_teams(db, scope.company_id, waiting)
    wanted: dict[tuple, dict] = {}
    for instrument, employee in assigned:
        row = submitted.get((instrument, employee))
        team_id, name = (row.team_id, row.team_name) if row else teams[employee]
        for key, team, team_name in (
            (rules.COMPANY, None, ""),
            (scope_key(team_id), team_id, name),
        ):
            entry = wanted.setdefault(
                (instrument, key),
                {
                    "team_id": team,
                    "team_name": team_name,
                    "assigned_count": 0,
                    "submitted_count": 0,
                    "flagged_count": 0,
                },
            )
            entry["assigned_count"] += 1
            entry["submitted_count"] += row is not None
            entry["flagged_count"] += bool(row is not None and row.quality_flags)
    _replace(
        db,
        AssessmentPeriodParticipation,
        existing,
        ("instrument_id", "scope_key"),
        wanted,
        {"company_id": scope.company_id, "period": scope.period},
    )


def _compute(db: Session, scope: _Scope, *, full=False, at_submission=False) -> None:
    """Recompute under the month's lock. ``scope`` may be one person and test."""
    changed = _write_scores(db, scope, full, at_submission)
    test_scope = replace(scope, employee_id=None)
    # Only people who are active now are counted.
    rows = db.scalars(
        _score_rows(test_scope)
        .join(Employee, Employee.id == AssessmentPeriodScore.employee_id)
        .where(Employee.status == "active")
        .execution_options(populate_existing=True)
    ).all()
    participation = db.scalars(_participation_rows(test_scope)).all()
    counted: dict[UUID, int] = {}
    for row in rows:
        counted[row.instrument_id] = counted.get(row.instrument_id, 0) + 1
    stored = {
        row.instrument_id: row.submitted_count
        for row in participation
        if row.scope_key == rules.COMPANY
    }
    tests = set(counted) | set(stored) | changed
    if not full:
        # A test whose stored count differs lost someone who left the company.
        tests = changed | {test for test in tests if counted.get(test, 0) != stored.get(test, 0)}
    _write_figures(db, scope, tests, rows)
    _write_participation(db, test_scope, rows, participation)
    db.flush()


# ---- the month row -------------------------------------------------------------------------


def _locked_period(db: Session, company_id: UUID, period: date) -> AssessmentPeriod:
    """The month's row, created when missing, locked until the transaction ends."""
    query = (
        select(AssessmentPeriod)
        .where(AssessmentPeriod.company_id == company_id, AssessmentPeriod.period == period)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    row = db.scalar(query)
    if row is None:
        try:
            with db.begin_nested():
                db.add(AssessmentPeriod(company_id=company_id, period=period))
        except IntegrityError:
            pass  # another transaction created it first
        row = db.scalar(query)
    return row


def _guarded(db: Session, attempt: HciAssignment, action) -> None:
    """Run ``action(scope, instrument_id | None)`` in a savepoint; never raise.

    After a failure the month is marked, and the worker recomputes it.
    """
    if attempt.track != "open" or attempt.campaign_id is None or attempt.submitted_at is None:
        return
    company_id, submitted_at = attempt.company_id, utc(attempt.submitted_at)
    # The caller's own changes are written first, outside the savepoints, so a
    # failure below can only undo the snapshot.
    db.flush()
    try:
        with db.begin_nested():
            instrument_id = db.scalar(
                select(HciInstrument.id)
                .join(HciContentVersion, HciContentVersion.instrument_id == HciInstrument.id)
                .join(HciCampaign, HciCampaign.version_id == HciContentVersion.id)
                .where(
                    HciCampaign.id == attempt.campaign_id,
                    HciCampaign.classification != "anonymous",
                    HciInstrument.company_id == company_id,
                    HciInstrument.family.is_not(None),
                )
            )
            timezone = company_timezone(db, company_id)
            period = month_of(submitted_at, timezone)
            action(
                _Scope(
                    company_id,
                    period,
                    *month_bounds(period, timezone),
                    instrument_id,
                    attempt.employee_id,
                )
            )
        return
    except Exception as error:  # noqa: BLE001 - the submission must always be kept
        logger.warning("questionnaire snapshot failed: %s", type(error).__name__)
    try:
        with db.begin_nested():
            period = month_of(submitted_at, company_timezone(db, company_id))
            row = _locked_period(db, company_id, period)
            if row.frozen_at is None:
                row.needs_recompute = True
    except Exception as error:  # noqa: BLE001 - the worker also finds missing rows itself
        logger.warning("questionnaire snapshot mark failed: %s", type(error).__name__)


def record_submission(db: Session, attempt: HciAssignment) -> None:
    """Snapshot one submitted attempt. Flushes only; the caller commits."""

    def write(scope: _Scope) -> None:
        if scope.instrument_id is None:
            return
        row = _locked_period(db, scope.company_id, scope.period)
        if row.frozen_at is None:
            _compute(db, scope, at_submission=True)
            row.computed_at = now()

    _guarded(db, attempt, write)


def forget_attempt(db: Session, attempt: HciAssignment) -> None:
    """A withdrawn or deleted attempt: its own row goes; an open month is recomputed.

    Call after the attempt's new status is set. A frozen month keeps its figures.
    """
    identity = attempt.id

    def write(scope: _Scope) -> None:
        row = _locked_period(db, scope.company_id, scope.period)
        db.execute(
            delete(AssessmentPeriodScore)
            .where(
                AssessmentPeriodScore.company_id == scope.company_id,
                AssessmentPeriodScore.attempt_id == identity,
            )
            .execution_options(synchronize_session="fetch")
        )
        if scope.instrument_id is not None and row.frozen_at is None:
            _compute(db, scope)
            row.computed_at = now()

    _guarded(db, attempt, write)


# ---- the worker (and the backfill) --------------------------------------------------------------


def due_months(db: Session, company_id: UUID, current: datetime) -> list[date]:
    """Months that are not final yet, oldest first, up to the current one."""
    timezone = company_timezone(db, company_id)
    this_month = month_of(current, timezone)
    first = db.scalar(
        _attempts(company_id, func.min(HciAssignment.submitted_at)).where(
            HciAssignment.status == "submitted"
        )
    )
    known = dict(
        db.execute(
            select(AssessmentPeriod.period, AssessmentPeriod.frozen_at).where(
                AssessmentPeriod.company_id == company_id
            )
        ).all()
    )
    months = {this_month, *known}
    month = month_of(utc(first), timezone) if first else this_month
    while month < this_month:
        months.add(month)
        month = rules.add_months(month, 1)
    return sorted(month for month in months if month <= this_month and known.get(month) is None)


def _run_month(db: Session, company_id: UUID, period: date, current: datetime) -> str | None:
    """Bring one month up to date and freeze it when it has ended. Commits."""
    start, end = month_bounds(period, company_timezone(db, company_id))
    scope = _Scope(company_id, period, start, end)
    ending = current >= end + FREEZE_GRACE
    row = db.scalar(
        select(AssessmentPeriod).where(
            AssessmentPeriod.company_id == company_id, AssessmentPeriod.period == period
        )
    )
    if not ending:
        if row is None and not _assigned(db, scope):
            return None  # nothing asked and nothing answered yet
        if (
            row is not None
            and not row.needs_recompute
            and row.computed_at is not None
            and current - utc(row.computed_at) < REFRESH_AFTER
        ):
            return None
    row = _locked_period(db, company_id, period)
    if row.frozen_at is not None:
        db.rollback()
        return None
    _compute(db, scope, full=ending or row.needs_recompute or row.computed_at is None)
    row.computed_at, row.needs_recompute = current, False
    if ending:
        row.frozen_at = current
        db.flush()
        from app.services import assessment_period_reading

        try:
            with db.begin_nested():
                assessment_period_reading.queue_month(db, company_id, period, current)
        except Exception as error:  # noqa: BLE001 - a month is final with or without a reading
            logger.warning("questionnaire readings not queued: %s", type(error).__name__)
    db.commit()
    return "frozen" if ending else "updated"


def run_due(
    db: Session, company_id: UUID, current: datetime | None = None, limit: int = PERIODS_PER_RUN
) -> dict:
    """Worker step: backfill, recompute and freeze. At most ``limit`` months a run.

    Safe to stop, pause (``QUESTIONNAIRE_MONTHS_ENABLED=false``) or repeat: a
    month is one transaction, and a finished one has nothing left to do.
    """
    if not (settings.assessments_enabled and settings.questionnaire_months_enabled):
        return {"enabled": False}
    current = current or now()
    # Rows of answers already withdrawn or deleted, should their own hook have failed.
    db.execute(
        delete(AssessmentPeriodScore)
        .where(
            AssessmentPeriodScore.company_id == company_id,
            AssessmentPeriodScore.attempt_id.in_(
                select(HciAssignment.id).where(
                    HciAssignment.company_id == company_id,
                    HciAssignment.status.in_(["withdrawn", "purged"]),
                )
            ),
        )
        .execution_options(synchronize_session=False)
    )
    db.commit()
    months = due_months(db, company_id, current)
    outcomes = {"updated": 0, "frozen": 0, "failed": 0}
    for period in months[:limit]:
        try:
            outcome = _run_month(db, company_id, period, current)
        except Exception as error:  # noqa: BLE001 - one bad month never stops the worker
            db.rollback()
            logger.warning("questionnaire month failed: %s", type(error).__name__)
            outcome = "failed"
        if outcome:
            outcomes[outcome] += 1
    return {"enabled": True, **outcomes, "more_work_likely": len(months) > limit}


def _open_months(db: Session, company_id: UUID) -> list[AssessmentPeriod]:
    return list(
        db.scalars(
            select(AssessmentPeriod)
            .where(AssessmentPeriod.company_id == company_id, AssessmentPeriod.frozen_at.is_(None))
            .order_by(AssessmentPeriod.period)
            .with_for_update()
        )
    )


def mark_open_months(db: Session, company_id: UUID) -> None:
    """Ask the worker for a full recompute of every month that is not final."""
    for month in _open_months(db, company_id):
        month.needs_recompute = True


def correct_team(db: Session, company_id: UUID, employee_id: UUID, team_id: UUID) -> None:
    """HR chose the primary team of a person who had none.

    Open months used the first team by name as a stand-in; answers given while
    the person was already in the chosen team move to it.
    """
    teams = memberships(db, company_id, [employee_id])[employee_id]
    chosen = next((row for row in teams if row[0] == team_id), None)
    if chosen is None:
        return
    months = {month.period: month for month in _open_months(db, company_id)}
    for row in db.scalars(
        select(AssessmentPeriodScore).where(
            AssessmentPeriodScore.company_id == company_id,
            AssessmentPeriodScore.employee_id == employee_id,
            AssessmentPeriodScore.period.in_(list(months)),
        )
    ):
        if row.team_id != team_id and (chosen[2] is None or chosen[2] <= utc(row.submitted_at)):
            row.team_id, row.team_name = chosen[0], chosen[1]
            months[row.period].needs_recompute = True
    db.flush()
