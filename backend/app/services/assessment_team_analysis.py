"""Spec 024 phase 5: the mix of traits and interests in a team. HR only.

Contract: specs/024-questionnaires/contracts.md section 5.

The mix describes the team as it is today, from each person's latest profile
result up to the chosen month. Check-in trends come from the stored monthly
aggregates. A side with fewer than three profiles is not described, and a
check-in figure on fewer than three answers shows its count without a mean.
Well-being topics are only for a viewer with the well-being grant and, like
every test marked "never sent to the AI", are not part of the AI summary.
"""

from datetime import date
from uuid import UUID

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import period_figures as rules
from app.domain.assessments import period_reading, profile_roles
from app.domain.assessments.open_schedule import is_wellbeing
from app.models import Employee
from app.models.hci_content import HciInstrument
from app.models.questionnaires import AssessmentPeriodScore
from app.services import assessment_company_insights as insights
from app.services import assessment_open, assessment_period_reading, assessment_periods
from app.services.assessment_access import AssessmentAccess


def _person_tests(db: Session, company_id: UUID) -> list[HciInstrument]:
    return list(
        db.scalars(
            select(HciInstrument)
            .where(HciInstrument.company_id == company_id, HciInstrument.family == "person")
            .order_by(HciInstrument.code, HciInstrument.id)
        )
    )


def _teams_now(db: Session, company_id: UUID) -> tuple[dict[UUID, str], list[dict]]:
    """Each active person's team key today, and the teams with their size."""
    ids = list(
        db.scalars(
            select(Employee.id).where(
                Employee.company_id == company_id, Employee.status == "active"
            )
        )
    )
    placed = assessment_periods.effective_teams(db, company_id, ids)
    keys = {person: assessment_periods.scope_key(team) for person, (team, _name) in placed.items()}
    teams: dict[str, dict] = {}
    for person, (_team, name) in placed.items():
        entry = teams.setdefault(keys[person], {"key": keys[person], "name": name, "people": 0})
        entry["people"] += 1
    return keys, sorted(
        teams.values(), key=lambda row: (row["key"] == rules.NO_TEAM, row["name"].casefold())
    )


def _profiles(db: Session, company_id: UUID, tests: list, period: date) -> dict[UUID, dict]:
    """``{person: {test_id: topic scores}}``: the latest result up to ``period``."""
    ids = [test.id for test in tests if test.family_group == "profile"]
    if not ids:
        return {}
    latest = (
        select(
            AssessmentPeriodScore.employee_id,
            AssessmentPeriodScore.instrument_id,
            func.max(AssessmentPeriodScore.period).label("period"),
        )
        .where(
            AssessmentPeriodScore.company_id == company_id,
            AssessmentPeriodScore.instrument_id.in_(ids),
            AssessmentPeriodScore.period <= period,
        )
        .group_by(AssessmentPeriodScore.employee_id, AssessmentPeriodScore.instrument_id)
        .subquery()
    )
    output: dict[UUID, dict] = {}
    for row in db.scalars(
        select(AssessmentPeriodScore)
        .join(
            latest,
            and_(
                latest.c.employee_id == AssessmentPeriodScore.employee_id,
                latest.c.instrument_id == AssessmentPeriodScore.instrument_id,
                latest.c.period == AssessmentPeriodScore.period,
            ),
        )
        .join(Employee, Employee.id == AssessmentPeriodScore.employee_id)
        .where(AssessmentPeriodScore.company_id == company_id, Employee.status == "active")
    ):
        output.setdefault(row.employee_id, {})[row.instrument_id] = assessment_periods.open_scores(
            row
        )
    return output


def _side(key: str, name: str, people: int, profiles: list[dict], tests: list) -> dict:
    side = {
        "key": key,
        "name": name,
        "people": people,
        "profiled": len(profiles),
        "too_small": len(profiles) < rules.SMALL_GROUP_BELOW,
        "mix": [],
    }
    if side["too_small"]:
        return side
    for test in tests:
        results = [person[test.id] for person in profiles if test.id in person]
        figures = rules.summarise(results)
        for topic, row in figures.items():
            role = profile_roles.role_of(
                test.family_group, topic, list(figures), title=test.title, code=test.code
            )
            if role is None or row["answer_count"] < rules.SMALL_GROUP_BELOW:
                continue
            scores = [person[topic]["score"] for person in results if topic in person]
            side["mix"].append(
                {
                    "key": f"{test.id}:{topic}",
                    "group": role,
                    "name": topic,
                    "scale_min": float(row["scale_min"]),
                    "scale_max": float(row["scale_max"]),
                    "mean": rules.round1(row["mean"]),
                    "count": row["answer_count"],
                    "min": rules.round1(min(scores)),
                    "max": rules.round1(max(scores)),
                    "low": row["low_count"],
                    "middle": row["middle_count"],
                    "high": row["high_count"],
                }
            )
    side["mix"].sort(key=lambda row: profile_roles.ROLES.index(row["group"]))
    return side


def _sides(db: Session, company_id: UUID, tests: list, period: date | None):
    """A function giving any team's side (or the company's), and the teams of today."""
    keys, teams = _teams_now(db, company_id)
    profiles = _profiles(db, company_id, tests, period) if period else {}

    def side(key: str) -> dict:
        if key == rules.COMPANY:
            return _side(key, "", len(keys), list(profiles.values()), tests)
        team = next((row for row in teams if row["key"] == key), None)
        if team is None:
            raise ApiError("ASSESSMENTS_NOT_FOUND", "Team was not found.", 404)
        members = [scores for person, scores in profiles.items() if keys.get(person) == key]
        return _side(key, team["name"], team["people"], members, tests)

    return side, teams


def _checkins(
    db: Session, company_id: UUID, tests: list, months: list[date], team: str, other: str | None
) -> list[dict]:
    figures = insights.load_figures(db, company_id, [test.id for test in tests], months, "all")
    places = {(row.instrument_id, row.dimension, row.period, row.scope_key): row for row in figures}

    def point(test_id, topic, month, scope):
        row = places.get((test_id, topic, month, scope))
        count = row.answer_count if row else 0
        shown = count >= rules.SMALL_GROUP_BELOW
        return {"mean": rules.round1(row.mean) if shown else None, "count": count}

    output = []
    for test in tests:
        company = [
            row
            for row in figures
            if row.instrument_id == test.id and row.scope_key == rules.COMPANY
        ]
        for topic in sorted({row.dimension for row in company}):
            newest = max((r for r in company if r.dimension == topic), key=lambda r: r.period)
            output.append(
                {
                    "key": f"{test.id}:{topic}",
                    "title": test.title,
                    "name": topic,
                    "scale_min": float(newest.scale_min),
                    "scale_max": float(newest.scale_max),
                    "months": [
                        {
                            "period": rules.label(month),
                            "team": point(test.id, topic, month, team),
                            "other": point(test.id, topic, month, other) if other else None,
                            "company": point(test.id, topic, month, rules.COMPANY),
                        }
                        for month in months
                    ],
                }
            )
    return output


def view(
    db: Session,
    access: AssessmentAccess,
    team_key: str | None,
    other_key: str | None,
    period: date | None,
) -> dict:
    access.require_hr()
    company_id = access.admin.company_id
    tests = _person_tests(db, company_id)
    months = insights.months_with_data(db, company_id, [test.id for test in tests])
    chosen = insights.choose_period(months, period)
    side, teams = _sides(db, company_id, tests, chosen.period if chosen else None)
    key = team_key or (teams[0]["key"] if teams else None)
    wellbeing = assessment_open.can_view_wellbeing(db, access)
    checkins = [test for test in tests if test.family_group == "checkin"]
    shown = [
        test for test in checkins if wellbeing or not is_wellbeing(test.code, test.assessment_kind)
    ]
    window = [row.period for row in months if chosen and row.period <= chosen.period]
    return {
        "period": rules.label(chosen.period) if chosen else None,
        "periods": insights.period_rows(months),
        "teams": teams,
        "team": side(key) if key else None,
        "other": side(other_key) if other_key else None,
        "company": side(rules.COMPANY),
        "checkins": _checkins(
            db, company_id, shown, window[: insights.TREND_MONTHS][::-1], key, other_key
        )
        if key and chosen
        else [],
        "hidden": ["wellbeing"] if len(shown) < len(checkins) else [],
    }


# ---- the AI summary ------------------------------------------------------------------------


def mix_payload(db: Session, company_id: UUID, team_id: UUID, period: date) -> dict | None:
    """The aggregates sent to the AI, or None when the team is too small to describe."""
    side, _teams = _sides(db, company_id, _person_tests(db, company_id), period)
    return period_reading.mix_payload(
        side(str(team_id)),
        side(rules.COMPANY),
        assessment_period_reading.excluded_tests(db, company_id),
    )


def reading_period(db: Session, company_id: UUID, period: date | None) -> date:
    tests = _person_tests(db, company_id)
    months = insights.months_with_data(db, company_id, [test.id for test in tests])
    chosen = insights.choose_period(months, period)
    if chosen is None:
        raise ApiError("ASSESSMENT_PERIOD_NOT_FOUND", "There are no results for this month.", 404)
    return chosen.period


def try_criteria(
    db: Session, company_id: UUID, team_id: UUID, body: str, language: str = "en"
) -> dict:
    """HR tries team criteria before saving them. The answer is not stored."""
    if not assessment_period_reading.configured():
        raise ApiError(
            "ASSESSMENT_AI_NOT_CONFIGURED", "The AI summary is not set up on the server.", 409
        )
    payload = mix_payload(db, company_id, team_id, reading_period(db, company_id, None))
    if payload is None:
        raise ApiError("TEAM_TOO_SMALL", "This team is too small to describe.", 409)
    db.commit()  # no transaction is open while the model answers
    outcome = assessment_period_reading.ask(payload, period_reading.MIX, language, body)
    if "result" not in outcome:
        raise ApiError(
            "ASSESSMENT_AI_FAILED",
            "The AI did not give a usable answer. Try again.",
            502,
            {"error_code": outcome["code"]},
        )
    return outcome["result"]
