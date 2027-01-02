"""Spec 024 phase 8: everything the monthly report adds to the insights page. HR only.

Built from whatever questionnaires the month holds: any number of tests, topics,
questions and teams. A test takes part when HR gave it a family; what its scores
mean comes from its report settings (``app.domain.assessments.report_figures``).

``build`` answers figures of the company and the teams. With ``named`` it also
answers ``people``, the only place here that holds a name. Averages and counts
are the stored ones, so a final month does not move; medians, questions and
names come from the person rows. Callers check HR access first, pass
``wellbeing`` from the viewer's own grant, and hide small teams where the result
may be passed on. Nothing is logged and nothing here is sent to the AI.
"""

from collections import defaultdict
from datetime import date
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.hci_private import unseal
from app.domain.assessments import period_figures, report_figures as rules
from app.domain.assessments.open_schedule import is_wellbeing
from app.domain.hci.scoring import NOT_APPLICABLE
from app.models import Employee
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign, HciScoringDefinition
from app.models.questionnaires import (
    AssessmentPeriod,
    AssessmentPeriodParticipation,
    AssessmentPeriodScore,
)
from app.services import assessment_company_insights as insights
from app.services import assessment_periods
from app.services.assessment_exams import non_staff_ids

BATCH = 200
GROUPS = ("company", "checkin", "profile")
DONE, PART, NONE, NEVER = "done", "part", "none", "never"


def _group(test: HciInstrument) -> str:
    return "company" if test.family == "company" else test.family_group or "profile"


def _tests(db: Session, company_id: UUID, wellbeing: bool) -> tuple[list[HciInstrument], bool]:
    rows = list(
        db.scalars(
            select(HciInstrument).where(
                HciInstrument.company_id == company_id, HciInstrument.family.is_not(None)
            )
        )
    )
    shown = [row for row in rows if wellbeing or not is_wellbeing(row.code, row.assessment_kind)]
    shown.sort(key=lambda row: (GROUPS.index(_group(row)), row.code, str(row.id)))
    return shown, len(shown) < len(rows)


def _versions(db: Session, company_id: UUID, ids: set[UUID]) -> dict[UUID, dict]:
    """Scale questions of each version, with their topic and whether they are turned round."""
    found = {}
    for version_id, items, sealed in db.execute(
        select(HciContentVersion.id, HciContentVersion.items, HciScoringDefinition.encrypted_rules)
        .outerjoin(HciScoringDefinition, HciScoringDefinition.version_id == HciContentVersion.id)
        .where(HciContentVersion.company_id == company_id, HciContentVersion.id.in_(ids))
    ):
        topics, turned = {}, set()
        if sealed:
            for row in unseal(sealed, company_id, version_id, "scoring").get("dimensions", []):
                topics.update(dict.fromkeys(row["item_ids"], row["name"]))
                turned.update(row.get("reverse_ids", []))
        found[version_id] = {
            item["original_id"]: {
                "prompt": item.get("prompt") or "",
                "prompt_ar": item.get("prompt_ar") or "",
                "topic": topics[item["original_id"]],
                "turned": item["original_id"] in turned,
                "low": item.get("scale_min", 1),
                "high": item.get("scale_max", 10),
            }
            for item in items or []
            if item.get("kind") == "scale" and item.get("original_id") in topics
        }
    return found


def _questions(db: Session, company_id: UUID, rows: list) -> dict[UUID, dict]:
    """Per test: its questions with the sum and number of answers, and "does not apply".

    The same question in two versions of a test counts as one while its wording is
    the same. A reverse-worded question is turned round, as the topic score does.
    """
    by_attempt = {row.attempt_id: row.instrument_id for row in rows}
    attempts = list(by_attempt)
    answers, versions = [], set()
    for start in range(0, len(attempts), BATCH):
        for identity, version_id, sealed in db.execute(
            select(HciAssignment.id, HciCampaign.version_id, HciAssignment.encrypted_answers)
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .where(
                HciAssignment.company_id == company_id,
                HciAssignment.id.in_(attempts[start : start + BATCH]),
            )
        ):
            if sealed:
                versions.add(version_id)
                answers.append(
                    (
                        by_attempt[identity],
                        version_id,
                        unseal(sealed, company_id, identity, "answers"),
                    )
                )
    known = _versions(db, company_id, versions) if versions else {}
    found: dict[UUID, dict] = defaultdict(dict)
    for test, version_id, given in answers:
        for key, item in known.get(version_id, {}).items():
            value = given.get(key)
            if value is None:
                continue
            entry = found[test].setdefault(
                (key, item["prompt"]), {**item, "total": 0, "count": 0, "na": 0}
            )
            if value == NOT_APPLICABLE:
                entry["na"] += 1
            elif type(value) is int:
                entry["total"] += item["low"] + item["high"] - value if item["turned"] else value
                entry["count"] += 1
    return found


def _cells(figures: list) -> dict[tuple, dict]:
    """(test, topic) -> scope -> stored mean and count."""
    cells: dict[tuple, dict] = defaultdict(dict)
    for row in figures:
        cells[(row.instrument_id, row.dimension)][row.scope_key] = {
            "mean": period_figures.round1(row.mean),
            "count": row.answer_count,
            "small": row.answer_count < period_figures.SMALL_GROUP_BELOW,
            "scale_min": float(row.scale_min),
            "scale_max": float(row.scale_max),
        }
    return cells


def _test_rows(tests: list, rows: list, scores: dict, cells: dict, clean: dict, asked: dict):
    output = []
    for test in tests:
        settings = rules.report_settings(test.report_settings, test.family_group)
        mine = [row for row in rows if row.instrument_id == test.id]
        names = list(dict.fromkeys(name for row in mine for name in scores[row.id]))
        names += sorted(name for one, name in cells if one == test.id and name not in names)
        topics = []
        for name in names:
            stored = cells.get((test.id, name), {})
            company = stored.get(period_figures.COMPANY)
            if company is None:
                continue
            entries = [scores[row.id][name] for row in mine if name in scores[row.id]]
            topics.append(
                {
                    **company,
                    "key": f"{test.id}:{name}",
                    "name": name,
                    "direction": rules.direction_for(settings, name),
                    "stats": rules.describe(entries),
                    "clean_mean": clean.get((test.id, name), {})
                    .get(period_figures.COMPANY, {})
                    .get("mean"),
                    "teams": {
                        key: cell for key, cell in stored.items() if key != period_figures.COMPANY
                    },
                }
            )
        if not topics:
            continue
        questions = [
            {
                **{key: item[key] for key in ("prompt", "prompt_ar", "topic", "turned")},
                "mean": period_figures.round1(item["total"] / item["count"]),
                "exact": item["total"] / item["count"],
                "count": item["count"],
                "na": item["na"],
            }
            for item in asked.get(test.id, {}).values()
            if item["count"]
        ]
        output.append(
            {
                "instrument_id": str(test.id),
                "code": test.code,
                "title": test.title,
                "group": _group(test),
                **{key: settings[key] for key in ("direction", "line", "chosen")},
                "topics": topics,
                "questions": sorted(questions, key=lambda row: -row["exact"]),
                "na": sum(item["na"] for item in asked.get(test.id, {}).values()),
                "flagged": sum(bool(row.quality_flags) for row in mine),
                "answered": len(mine),
            }
        )
    return output


def _participation(stored: list, people: dict, names: dict) -> dict:
    """Questionnaires from the stored counts; people by how far they got, active ones only."""
    scopes: dict[str, dict] = {}

    def entry(key: str) -> dict:
        return scopes.setdefault(
            key, {"assigned": 0, "submitted": 0, DONE: 0, PART: 0, NONE: 0, NEVER: 0}
        )

    entry(period_figures.COMPANY)
    for row in stored:
        entry(row.scope_key)["assigned"] += row.assigned_count
        entry(row.scope_key)["submitted"] += row.submitted_count
    for person in people.values():
        for key in (period_figures.COMPANY, person["team_key"]):
            entry(key)[person["state"]] += 1
    order = sorted(
        scopes,
        key=lambda key: (
            key != period_figures.COMPANY,
            key == period_figures.NO_TEAM,
            names.get(key, "").casefold(),
        ),
    )
    return {"rows": [{"team_key": key, **scopes[key]} for key in order]}


def _people(db: Session, company_id: UUID, tests: list, pairs: set, done: set) -> dict[UUID, dict]:
    """Every active member of staff and how far they got with this month's questionnaires."""
    rows = db.execute(
        select(Employee.id, Employee.name, Employee.job_title)
        .where(
            Employee.company_id == company_id,
            Employee.status == "active",
            Employee.id.not_in(non_staff_ids(company_id)),
        )
        .order_by(Employee.name, Employee.id)
    ).all()
    teams = assessment_periods.effective_teams(db, company_id, [row.id for row in rows])
    given: dict[UUID, set] = defaultdict(set)
    for test, person in pairs:
        given[person].add(test)
    people = {}
    for row in rows:
        mine = given.get(row.id, set())
        answered = {test for test in mine if (test, row.id) in done}
        team_id, team_name = teams[row.id]
        people[row.id] = {
            "name": row.name,
            "job_title": row.job_title or "",
            "team_key": assessment_periods.scope_key(team_id),
            "team_name": team_name,
            "given": len(mine),
            "answered": len(answered),
            "left": [str(test.id) for test in tests if test.id in mine - answered],
            "state": NEVER
            if not mine
            else DONE
            if answered == mine
            else PART
            if answered
            else NONE,
        }
    return people


def _named(db: Session, company_id: UUID, tests: list, rows: list, scores: dict, people: dict):
    """Who may need attention and why, whose answers need checking, and who is at each line."""
    signals: dict[UUID, list[dict]] = defaultdict(list)
    levels: dict[UUID, dict[str, str]] = defaultdict(dict)
    flagged: dict[UUID, list[dict]] = defaultdict(list)
    settings = {
        test.id: rules.report_settings(test.report_settings, test.family_group) for test in tests
    }
    for row in rows:
        if row.employee_id not in people:
            continue
        test, chosen = str(row.instrument_id), settings[row.instrument_id]
        if row.quality_flags:
            flagged[row.employee_id].append({"instrument_id": test, "flags": row.quality_flags})
        for name, entry in scores[row.id].items():
            direction = rules.direction_for(chosen, name)
            scale = (entry["score"], entry["scale_min"], entry["scale_max"])
            level = rules.signal(*scale, direction, chosen["line"])
            if level is None:
                continue
            signals[row.employee_id].append(
                {
                    "key": f"{test}:{name}",
                    "score": period_figures.round1(entry["score"]),
                    "level": level,
                    "good": float(rules.standing(*scale, direction)),
                }
            )
            if levels[row.employee_id].get(test) != rules.STRONG:
                levels[row.employee_id][test] = level
    started = {
        (test, person)
        for test, person in db.execute(
            select(HciContentVersion.instrument_id, HciAssignment.employee_id)
            .join(HciCampaign, HciCampaign.version_id == HciContentVersion.id)
            .join(HciAssignment, HciAssignment.campaign_id == HciCampaign.id)
            .where(
                HciAssignment.company_id == company_id,
                HciAssignment.track == "open",
                HciAssignment.started_at.is_not(None),
                HciAssignment.submitted_at.is_(None),
                HciAssignment.status.not_in(["withdrawn", "purged"]),
                HciContentVersion.instrument_id.in_([test.id for test in tests]),
            )
        )
    }
    attention = [
        {
            "person": str(identity),
            "priority": rules.priority(levels[identity]),
            "tests": len(levels[identity]),
            "signals": sorted(found, key=lambda row: (row["good"], row["key"])),
            "check_first": identity in flagged,
        }
        for identity, found in signals.items()
    ]
    order = (rules.FIRST, rules.SECOND, rules.LIGHT)
    attention.sort(
        key=lambda row: (
            order.index(row["priority"]),
            -sum(one["level"] == rules.STRONG for one in row["signals"]),
            -row["tests"],
            row["signals"][0]["good"],
            row["person"],
        )
    )
    return {
        "people": {
            str(identity): {
                **person,
                "opened": [
                    str(test)
                    for test, who in started
                    if who == identity and str(test) in person["left"]
                ],
            }
            for identity, person in people.items()
        },
        "attention": attention,
        "flagged": [
            {"person": str(identity), "tests": tests_}
            for identity, tests_ in sorted(
                flagged.items(), key=lambda item: people[item[0]]["name"].casefold()
            )
        ],
    }


def build(
    db: Session, company_id: UUID, period: date, *, wellbeing: bool, named: bool = False
) -> dict:
    """The detail of one month that ``assessment_company_insights`` already found."""
    tests, withheld = _tests(db, company_id, wellbeing)
    ids = [test.id for test in tests]
    frozen = db.scalar(
        select(AssessmentPeriod.frozen_at).where(
            AssessmentPeriod.company_id == company_id, AssessmentPeriod.period == period
        )
    )
    rows = list(
        db.scalars(
            select(AssessmentPeriodScore)
            .join(Employee, Employee.id == AssessmentPeriodScore.employee_id)
            .where(
                AssessmentPeriodScore.company_id == company_id,
                AssessmentPeriodScore.period == period,
                AssessmentPeriodScore.instrument_id.in_(ids),
                # As in the month's own figures: an open month leaves out who left.
                or_(Employee.status == "active", frozen is not None),
            )
            .order_by(AssessmentPeriodScore.submitted_at, AssessmentPeriodScore.id)
        )
    )
    scores = {row.id: assessment_periods.open_scores(row) for row in rows}
    figures = insights.load_figures(db, company_id, ids, [period], "all")
    clean = insights.load_figures(db, company_id, ids, [period], "clean")
    stored = list(
        db.scalars(
            select(AssessmentPeriodParticipation).where(
                AssessmentPeriodParticipation.company_id == company_id,
                AssessmentPeriodParticipation.period == period,
                AssessmentPeriodParticipation.instrument_id.in_(ids),
            )
        )
    )
    done = {(row.instrument_id, row.employee_id) for row in rows}
    shown = set(ids)
    pairs = {
        pair
        for pair in assessment_periods.assigned_people(db, company_id, period) | done
        if pair[0] in shown
    }
    people = _people(db, company_id, tests, pairs, done)
    names = {row.scope_key: row.team_name for row in [*figures, *stored] if row.team_id}
    for person in people.values():
        names.setdefault(person["team_key"], person["team_name"])
    series: dict[tuple, dict] = defaultdict(dict)
    for row in rows:
        for name, entry in scores[row.id].items():
            series[(str(row.instrument_id), name)][row.employee_id] = entry["score"]
    asked = _questions(db, company_id, rows)
    return {
        "tests": _test_rows(tests, rows, scores, _cells(figures), _cells(clean), asked),
        "teams": {key: name for key, name in names.items() if key != period_figures.COMPANY},
        "participation": _participation(stored, people, names),
        "related": rules.related(series),
        "quality": {
            "answered": len(rows),
            "flagged": sum(bool(row.quality_flags) for row in rows),
            "people": len({row.employee_id for row in rows if row.quality_flags}),
            **{
                flag: sum(flag in row.quality_flags for row in rows)
                for flag in (period_figures.TOO_FAST, period_figures.SAME_ANSWER)
            },
            "na": sum(item["na"] for found in asked.values() for item in found.values()),
        },
        "wellbeing_withheld": withheld,
        "named": _named(db, company_id, tests, rows, scores, people) if named else None,
    }
