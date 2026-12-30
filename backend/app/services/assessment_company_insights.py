"""Spec 024 phase 3: monthly insights of the named company questionnaires. HR only.

Contract: specs/024-questionnaires/contracts.md section 3.

Averages and counts only: no name, no person id, no individual score and no
list of who answered ever leaves this module. Figures come from the stored
aggregates (``assessment_periods``); person rows are read only for the change
among people who answered both months, and everything else still works when
those rows are gone.

``build`` takes a fixed, small number of queries whatever the number of
months, tests and teams. Its callers check HR access first.
"""

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import period_figures as rules
from app.domain.assessments.open_schedule import is_wellbeing
from app.models import Employee
from app.models.assessments import AssessmentSurveyAction
from app.models.hci_content import HciInstrument
from app.models.questionnaires import (
    AssessmentPeriod,
    AssessmentPeriodFigure,
    AssessmentPeriodParticipation,
    AssessmentPeriodScore,
)
from app.schemas.assessments import SurveyActionUpdate
from app.services import assessment_periods, assessment_survey
from app.services.assessment_access import AssessmentAccess
from app.services.hci_delivery import utc

TREND_MONTHS = 12
MOVERS = 5
SMALL_MOVERS = 3
MAX_ACTIONS = 200


def parse_period(value: str | None) -> date | None:
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m").date()
    except ValueError:
        raise ApiError("ASSESSMENT_PERIOD_INVALID", "Write the month as YYYY-MM.", 422) from None


def company_tests(db: Session, company_id: UUID) -> list[HciInstrument]:
    """Company-family tests. Well-being has its own grant, so it never shows here."""
    return [
        test
        for test in db.scalars(
            select(HciInstrument)
            .where(HciInstrument.company_id == company_id, HciInstrument.family == "company")
            .order_by(HciInstrument.code, HciInstrument.id)
        )
        if not is_wellbeing(test.code, test.assessment_kind)
    ]


def months_with_data(db: Session, company_id: UUID, instrument_ids: list) -> list:
    """The month rows that hold anything about these tests, newest first."""
    return list(
        db.scalars(
            select(AssessmentPeriod)
            .where(
                AssessmentPeriod.company_id == company_id,
                AssessmentPeriod.period.in_(
                    select(AssessmentPeriodParticipation.period).where(
                        AssessmentPeriodParticipation.company_id == company_id,
                        AssessmentPeriodParticipation.instrument_id.in_(instrument_ids),
                    )
                ),
            )
            .order_by(AssessmentPeriod.period.desc())
        )
    )


def choose_period(months: list, period: date | None):
    """The month row asked for, the newest by default; None when there is no data at all."""
    if period is None:
        return months[0] if months else None
    row = next((row for row in months if row.period == period), None)
    if row is None:
        raise ApiError("ASSESSMENT_PERIOD_NOT_FOUND", "There are no results for this month.", 404)
    return row


def _choose_compare(months: list, period: date, compare: date | str | None) -> date | None:
    if compare == "none":
        return None
    known = {row.period for row in months}
    if compare is None:
        previous = rules.add_months(period, -1)
        return previous if previous in known else None
    if compare >= period:
        raise ApiError(
            "ASSESSMENT_COMPARE_INVALID", "Compare with a month before the chosen one.", 422
        )
    if compare not in known:
        raise ApiError("ASSESSMENT_PERIOD_NOT_FOUND", "There are no results for this month.", 404)
    return compare


def period_rows(months: list) -> list[dict]:
    return [
        {"period": rules.label(row.period), "frozen": row.frozen_at is not None} for row in months
    ]


def load_figures(
    db: Session, company_id: UUID, instrument_ids: list, periods: list[date], variant: str
) -> list[AssessmentPeriodFigure]:
    if not instrument_ids or not periods:
        return []
    return list(
        db.scalars(
            select(AssessmentPeriodFigure).where(
                AssessmentPeriodFigure.company_id == company_id,
                AssessmentPeriodFigure.instrument_id.in_(instrument_ids),
                AssessmentPeriodFigure.period.in_(periods),
                AssessmentPeriodFigure.variant == variant,
            )
        )
    )


class _Matched:
    """The change among people who answered both months, from the sealed rows."""

    def __init__(self, months: tuple, rows: list, variant: str):
        self.period, self.compare = months
        self.order: dict[UUID, list[str]] = {}
        self.present: set[tuple] = set()
        self.people: dict[tuple, tuple] = {}
        for row in rows:
            scores = assessment_periods.open_scores(row)
            names = self.order.setdefault(row.instrument_id, [])
            names.extend(name for name in scores if name not in names)
            self.present.add((row.instrument_id, row.period))
            if variant == "all" or not row.quality_flags:
                self.people[(row.instrument_id, row.period, row.employee_id)] = (
                    assessment_periods.scope_key(row.team_id),
                    scores,
                )
        self.pairs: dict[tuple, list[tuple]] = {}
        for (instrument, period, employee), (team, scores) in self.people.items():
            earlier = self.people.get((instrument, self.compare, employee))
            if period != self.period or earlier is None:
                continue
            for name, entry in scores.items():
                if name not in earlier[1]:
                    continue
                pair = (entry["score"], earlier[1][name]["score"])
                self.pairs.setdefault((instrument, name, rules.COMPANY), []).append(pair)
                if team == earlier[0]:  # in this team in both months
                    self.pairs.setdefault((instrument, name, team), []).append(pair)

    def cell(self, instrument: UUID, name: str, scope: str) -> dict:
        available = (
            self.compare is not None
            and (instrument, self.period) in self.present
            and (instrument, self.compare) in self.present
        )
        pairs = self.pairs.get((instrument, name, scope), []) if available else []
        return {
            "matched_count": len(pairs),
            "matched_change": rules.matched_change(pairs),
            "matched_available": available,
        }


def _matched(db: Session, company_id: UUID, ids: list, period, compare, variant) -> _Matched:
    periods = [value for value in (period.period, compare) if value is not None]
    rows = db.scalars(
        select(AssessmentPeriodScore)
        .join(Employee, Employee.id == AssessmentPeriodScore.employee_id)
        .where(
            AssessmentPeriodScore.company_id == company_id,
            AssessmentPeriodScore.instrument_id.in_(ids),
            AssessmentPeriodScore.period.in_(periods),
            # As in the open month's own figures: people who left are not counted.
            or_(Employee.status == "active", period.frozen_at is not None),
        )
    ).all()
    return _Matched((period.period, compare), rows, variant)


def _movers(company: dict, by_team: dict) -> dict:
    """The largest changes. Figures on enough answers come first; one or two people can
    move an average a lot, so the small ones follow and are labelled where shown."""
    moves = [
        {
            "team_key": team,
            "key": key,
            "change": cell["change"],
            "mean": cell["mean"],
            "count": cell["count"],
        }
        for team, cells in [(rules.COMPANY, company), *by_team.items()]
        for key, cell in cells.items()
        if cell["change"]
    ]
    moves.sort(key=lambda row: (-abs(row["change"]), -row["count"], row["team_key"], row["key"]))

    def side(rows: list[dict]) -> list[dict]:
        enough = [row for row in rows if row["count"] >= rules.SMALL_GROUP_BELOW]
        small = [row for row in rows if row["count"] < rules.SMALL_GROUP_BELOW]
        return enough[:MOVERS] + small[:SMALL_MOVERS]

    return {
        "rises": side([row for row in moves if row["change"] > 0]),
        "falls": side([row for row in moves if row["change"] < 0]),
    }


def _team_names(rows: list) -> dict[str, str]:
    """Every team in these rows with its newest name; "no_team" last, unnamed."""
    names: dict[str, str] = {}
    for row in sorted(rows, key=lambda row: row.period):
        if row.scope_key != rules.COMPANY:
            names[row.scope_key] = row.team_name
    return dict(
        sorted(names.items(), key=lambda item: (item[0] == rules.NO_TEAM, item[1].casefold()))
    )


def _participation(rows: list, teams: dict[str, str]) -> list[dict]:
    totals: dict[date, dict[str, list[int]]] = {}
    for row in rows:
        entry = totals.setdefault(row.period, {}).setdefault(row.scope_key, [0, 0])
        entry[0] += row.assigned_count
        entry[1] += row.submitted_count
    return [
        {
            "period": rules.label(period),
            "rows": [
                {
                    "team_key": key,
                    "name": teams.get(key, ""),
                    "assigned": scopes[key][0],
                    "submitted": scopes[key][1],
                }
                for key in (rules.COMPANY, *teams)
                if key in scopes
            ],
        }
        for period, scopes in sorted(totals.items())
    ]


def build(
    db: Session,
    company_id: UUID,
    period: date | None = None,
    compare: date | str | None = None,
    variant: str = "all",
) -> dict:
    """The whole answer of ``GET /assessments/company-insights`` (contracts section 3).

    ``compare``: a month, ``"none"``, or None for the previous month if it has data.
    """
    tests = company_tests(db, company_id)
    ids = [test.id for test in tests]
    months = months_with_data(db, company_id, ids)
    chosen = choose_period(months, period)
    answer = {
        "periods": period_rows(months),
        "period": None,
        "compare": None,
        "frozen": False,
        "as_of": None,
        "variant": variant,
        "flagged_count": 0,
        "small_group_below": rules.SMALL_GROUP_BELOW,
        "tests": [],
        "dimensions": [],
        "teams": [],
        "company": {},
        "by_team": {},
        "trend": [],
        "participation": [],
        "movers": {"rises": [], "falls": []},
    }
    if chosen is None:
        return answer
    current = chosen.period
    before = _choose_compare(months, current, compare)
    window = [row.period for row in months if row.period <= current][:TREND_MONTHS]
    wanted = window if before is None or before in window else [*window, before]
    figures = load_figures(db, company_id, ids, wanted, variant)
    counts = list(
        db.scalars(
            select(AssessmentPeriodParticipation).where(
                AssessmentPeriodParticipation.company_id == company_id,
                AssessmentPeriodParticipation.instrument_id.in_(ids),
                AssessmentPeriodParticipation.period.in_(window),
            )
        )
    )
    matched = _matched(db, company_id, ids, chosen, before, variant)
    teams = _team_names([*counts, *(row for row in figures if row.period in window)])

    # Topics in the test's own order, as the sealed rows keep it; by name without them.
    found: dict[tuple, AssessmentPeriodFigure] = {}
    for row in sorted(figures, key=lambda row: row.period):
        found[(row.instrument_id, row.dimension)] = row
    dimensions = []
    for test in tests:
        order = matched.order.get(test.id, [])
        names = [name for instrument, name in found if instrument == test.id]
        for name in sorted(
            names, key=lambda name: (order.index(name) if name in order else len(order), name)
        ):
            row = found[(test.id, name)]
            dimensions.append(
                {
                    "key": f"{test.id}:{name}",
                    "instrument_id": str(test.id),
                    "code": test.code,
                    "name": name,
                    "scale_min": float(row.scale_min),
                    "scale_max": float(row.scale_max),
                }
            )
    rank = {row["key"]: index for index, row in enumerate(dimensions)}

    by_place: dict[tuple, AssessmentPeriodFigure] = {
        (row.period, row.scope_key, f"{row.instrument_id}:{row.dimension}"): row for row in figures
    }

    def cells(scope: str) -> dict:
        output = {}
        for key in rank:
            row = by_place.get((current, scope, key))
            if row is None:
                continue
            earlier = by_place.get((before, scope, key)) if before else None
            previous = earlier.mean if earlier else None
            output[key] = {
                "mean": rules.round1(row.mean),
                "count": row.answer_count,
                "low": row.low_count,
                "middle": row.middle_count,
                "high": row.high_count,
                "small": row.answer_count < rules.SMALL_GROUP_BELOW,
                "previous_mean": rules.round1(previous),
                "change": rules.change(row.mean, previous),
                **matched.cell(row.instrument_id, row.dimension, scope),
            }
        return output

    trend = []
    for month in reversed(window):
        entry = {"period": rules.label(month), "company": {}, "teams": {}}
        for scope in (rules.COMPANY, *teams):
            points = {
                key: {"mean": rules.round1(row.mean), "count": row.answer_count}
                for key in rank
                if (row := by_place.get((month, scope, key))) is not None
            }
            if scope == rules.COMPANY:
                entry["company"] = points
            elif points:
                entry["teams"][scope] = points
        trend.append(entry)

    company = cells(rules.COMPANY)
    by_team = {key: found_cells for key in teams if (found_cells := cells(key))}
    shown = {row["instrument_id"] for row in dimensions} | {
        str(row.instrument_id) for row in counts
    }
    return {
        **answer,
        "period": rules.label(current),
        "compare": rules.label(before) if before else None,
        "frozen": chosen.frozen_at is not None,
        "as_of": utc(chosen.computed_at).isoformat() if chosen.computed_at else None,
        "flagged_count": sum(
            row.flagged_count
            for row in counts
            if row.period == current and row.scope_key == rules.COMPANY
        ),
        "tests": [
            {"instrument_id": str(test.id), "code": test.code, "title": test.title}
            for test in tests
            if str(test.id) in shown
        ],
        "dimensions": dimensions,
        "teams": [{"key": key, "name": name} for key, name in teams.items()],
        "company": company,
        "by_team": by_team,
        "trend": trend,
        "participation": _participation(counts, teams),
        "movers": _movers(company, by_team),
    }


# ---- actions on a finding --------------------------------------------------------------


def _action_view(row: AssessmentSurveyAction, series: dict[date, float | None], until) -> dict:
    then = series.get(row.period)
    later = [
        period for period in series if period > row.period and (until is None or period <= until)
    ]
    progress = None
    if then is not None and later:
        latest = max(later)
        progress = {
            "then": then,
            "now": series[latest],
            "now_period": rules.label(latest),
            "change": rules.change(series[latest], then),
        }
    return {
        **assessment_survey.action_data(row),
        "period": rules.label(row.period),
        "instrument_id": str(row.instrument_id) if row.instrument_id else None,
        "dimension": row.finding_dimension,
        "progress": progress,
    }


def _views(db: Session, company_id: UUID, rows: list, until: date | None) -> list[dict]:
    """Each action with how its figure moved since. One query for all of them."""
    series: dict[tuple, dict[date, float | None]] = {}
    if rows:
        for figure in db.scalars(
            select(AssessmentPeriodFigure).where(
                AssessmentPeriodFigure.company_id == company_id,
                AssessmentPeriodFigure.variant == "all",
                AssessmentPeriodFigure.instrument_id.in_({row.instrument_id for row in rows}),
                AssessmentPeriodFigure.dimension.in_({row.finding_dimension for row in rows}),
                AssessmentPeriodFigure.scope_key.in_(
                    {str(row.team_id) if row.team_id else rules.COMPANY for row in rows}
                ),
                AssessmentPeriodFigure.period >= min(row.period for row in rows),
            )
        ):
            place = (figure.instrument_id, figure.dimension, figure.scope_key)
            series.setdefault(place, {})[figure.period] = rules.round1(figure.mean)
    return [
        _action_view(
            row,
            series.get(
                (
                    row.instrument_id,
                    row.finding_dimension,
                    str(row.team_id) if row.team_id else rules.COMPANY,
                ),
                {},
            ),
            until,
        )
        for row in rows
    ]


def actions(db: Session, company_id: UUID, period: date | None = None) -> list[dict]:
    """Findings of ``period`` and earlier, with their movement up to that month."""
    query = select(AssessmentSurveyAction).where(
        AssessmentSurveyAction.company_id == company_id,
        AssessmentSurveyAction.period.is_not(None),
    )
    if period is not None:
        query = query.where(AssessmentSurveyAction.period <= period)
    rows = db.scalars(
        query.order_by(
            AssessmentSurveyAction.period.desc(),
            AssessmentSurveyAction.due_date.is_(None),
            AssessmentSurveyAction.due_date,
            AssessmentSurveyAction.created_at,
            AssessmentSurveyAction.id,
        ).limit(MAX_ACTIONS)
    ).all()
    return _views(db, company_id, rows, period)


def create_action(db: Session, access: AssessmentAccess, payload) -> dict:
    access.require_hr()
    company_id = access.admin.company_id
    period = parse_period(payload.period)
    known = db.scalar(
        select(AssessmentPeriodFigure.id)
        .join(HciInstrument, HciInstrument.id == AssessmentPeriodFigure.instrument_id)
        .where(
            AssessmentPeriodFigure.company_id == company_id,
            AssessmentPeriodFigure.period == period,
            AssessmentPeriodFigure.instrument_id == payload.instrument_id,
            AssessmentPeriodFigure.dimension == payload.dimension,
            AssessmentPeriodFigure.variant == "all",
            AssessmentPeriodFigure.scope_key
            == (str(payload.team_id) if payload.team_id else rules.COMPANY),
            HciInstrument.family == "company",
        )
    )
    if known is None:
        raise ApiError(
            "ASSESSMENT_FINDING_NOT_FOUND", "There is no such result in this month.", 404
        )
    assessment_survey._check_refs(
        db, company_id, None, payload.team_id, payload.owner_admin_user_id
    )
    row = AssessmentSurveyAction(
        company_id=company_id,
        period=period,
        instrument_id=payload.instrument_id,
        finding_dimension=payload.dimension,
        team_id=payload.team_id,
        title=payload.title,
        description=payload.description,
        owner_admin_user_id=payload.owner_admin_user_id,
        owner_name=payload.owner_name,
        due_date=payload.due_date,
        created_by_admin_user_id=access.admin.id,
    )
    db.add(row)
    db.commit()
    return _views(db, company_id, [row], None)[0]


def update_action(
    db: Session, access: AssessmentAccess, action_id: UUID, payload: SurveyActionUpdate
) -> dict:
    access.require_hr()
    company_id = access.admin.company_id
    query = select(AssessmentSurveyAction).where(
        AssessmentSurveyAction.id == action_id,
        AssessmentSurveyAction.company_id == company_id,
        AssessmentSurveyAction.period.is_not(None),
    )
    if db.scalar(query) is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Action was not found.", 404)
    assessment_survey.update_action(db, access, action_id, payload)
    return _views(db, company_id, [db.scalar(query)], None)[0]
