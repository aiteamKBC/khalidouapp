# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024 phase 5: the mix of a team, check-in trends, comparisons and the AI summary.

Synthetic data only; expected numbers are worked out by hand in the comments.
"""

import json

import pytest
from sqlalchemy import event

from app.models import AdminUser
from app.services import assessment_team_analysis
from app.services.assessment_access import access_for
from questionnaire_seed import World
from test_assessment_exam import exam  # noqa: F401
from test_company_insights import model, work  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

URL = "/assessments/team-analysis"
TRAITS = ("Openness", "Conscientiousness", "Extraversion")


@pytest.fixture()
def world(exam):
    """Red: Ana, Ben, Cem. Blue: Dia, Eli, Fay. Solo: Gil. Red's Openness is split."""
    world = World(exam)
    world.traits = world.test("BFT", family="person", group="profile", title="Big Five")
    world.red, world.blue, world.solo = (world.team(name) for name in ("Red", "Blue", "Solo"))
    scores = {
        # Openness, Conscientiousness, Extraversion
        "Ana": (world.red, 2, 6, 5),
        "Ben": (world.red, 9, 6, 5),
        "Cem": (world.red, 10, 6, 5),
        "Dia": (world.blue, 5, 8, 5),
        "Eli": (world.blue, 6, 8, 5),
        "Fay": (world.blue, 7, 8, 5),
        "Gil": (world.solo, 3, 1, 5),
    }
    world.people = {}
    for name, (team, *values) in scores.items():
        world.people[name] = world.person(f"Zzperson {name}", team)
        world.answer(
            world.traits,
            world.people[name],
            "2026-10-10T10:00",
            dict(zip(TRAITS, values, strict=True)),
        )
    world.run("2026-11-02T12:00")
    yield world
    world.close()


def get(world, query="", actor="hr", **teams):
    query += "".join(f"&{name}={value}" for name, value in teams.items())
    return data(world.h.api("GET", f"{URL}?{query.lstrip('&')}", actor))


def topic(side, name):
    return next(row for row in side["mix"] if row["name"] == name)


def test_mix_shows_the_spread_and_compares(world):
    answer = get(world, team_id=world.red, other_team_id=world.blue)
    assert answer["period"] == "2026-10"
    red, blue, company = answer["team"], answer["other"], answer["company"]
    assert (red["name"], red["people"], red["profiled"], red["too_small"]) == ("Red", 3, 3, False)
    # 2, 9, 10: mean 7.0, one low and two high. Blue 5, 6, 7: 6.0, all in the middle.
    openness = topic(red, "Openness")
    assert openness == {
        "key": f"{world.traits[0]}:Openness",
        "group": "personality",
        "name": "Openness",
        "scale_min": 1.0,
        "scale_max": 10.0,
        "mean": 7.0,
        "count": 3,
        "min": 2.0,
        "max": 10.0,
        "low": 1,
        "middle": 0,
        "high": 2,
    }
    assert (topic(blue, "Openness")["mean"], topic(blue, "Openness")["middle"]) == (6.0, 3)
    # (2 + 9 + 10 + 5 + 6 + 7 + 3) / 7 = 6.0
    assert (topic(company, "Openness")["mean"], topic(company, "Openness")["count"]) == (6.0, 7)
    assert [row["name"] for row in red["mix"]] == list(TRAITS)
    assert "Zzperson" not in json.dumps(answer)


def test_a_team_of_one_is_not_described(world):
    solo = get(world, team_id=world.solo)["team"]
    assert (solo["people"], solo["too_small"], solo["mix"]) == (1, True, [])


def test_default_team_unknown_team_and_a_mover(world):
    answer = get(world)
    # By name: Blue comes first; people without answers still have their team listed.
    assert answer["team"]["name"] == "Blue"
    assert [row["name"] for row in answer["teams"]][:2] == ["Blue", "Fixture team"]
    response = world.h.api("GET", f"{URL}?team_id=nothing")
    assert response.status_code == 404
    # The latest result up to the month counts, whatever month it is from.
    world.answer(world.traits, world.people["Ana"], "2026-11-10T10:00", dict.fromkeys(TRAITS, 8))
    world.run("2026-11-20T12:00")
    assert topic(get(world, team_id=world.red)["team"], "Openness")["mean"] == 9.0
    october = get(world, "period=2026-10", team_id=world.red)["team"]
    assert topic(october, "Openness")["mean"] == 7.0


def test_checkin_trends_and_the_wellbeing_grant(world):
    stress = world.test("PSY", family="person", group="checkin", title="Pressure")
    care = world.test(
        "MWB", family="person", group="checkin", assessment_kind="wellbeing", ai_excluded=True
    )
    for month, values in {"2026-10": (4, 5, 6), "2026-11": (7, 7, 7)}.items():
        for name, value in zip(("Ana", "Ben", "Cem"), values, strict=True):
            world.answer(stress, world.people[name], f"{month}-20T10:00", {"Load": value})
            world.answer(care, world.people[name], f"{month}-20T10:00", {"Mood": value})
        world.answer(stress, world.people["Gil"], f"{month}-20T10:00", {"Load": 1})
    with world.h.factory() as db:
        for row in db.query(assessment_team_analysis.insights.AssessmentPeriod):
            row.frozen_at, row.needs_recompute = None, True
        db.commit()
    world.run("2026-11-25T12:00")

    answer = get(world, "period=2026-11", team_id=world.red, other_team_id=world.solo)
    # HR has no well-being grant: not even the title.
    assert answer["hidden"] == ["wellbeing"]
    (load,) = answer["checkins"]
    assert (load["title"], load["name"]) == ("Pressure", "Load")
    assert [row["period"] for row in load["months"]] == ["2026-10", "2026-11"]
    first, second = load["months"]
    assert first["team"] == {"mean": 5.0, "count": 3}
    assert second["team"] == {"mean": 7.0, "count": 3}
    # (7 * 3 + 1) / 4 = 5.5
    assert second["company"] == {"mean": 5.5, "count": 4}
    # One answer: the count is shown, the mean is not.
    assert second["other"] == {"mean": None, "count": 1}
    # The Super Admin has the grant.
    owner = get(world, "period=2026-11", "owner", team_id=world.red)
    assert owner["hidden"] == []
    assert {row["name"] for row in owner["checkins"]} == {"Load", "Mood"}


def test_ai_summary_uses_the_criteria_and_aggregates_only(world, model):
    h = world.h
    hidden = world.test("PCO2", family="person", group="profile", ai_excluded=True)
    for name in ("Ana", "Ben", "Cem"):
        world.answer(hidden, world.people[name], "2026-11-10T10:00", {"Career orientation": 5})
    world.run("2026-11-20T12:00")
    body = {"team_id": str(world.red), "language": "en"}
    assert data(h.api("POST", URL + "/reading", json=body), 202)["state"] == "queued"
    good = {
        "summary": "Openness is split between low and high.",
        "strengths": ["Steady planning."],
        "gaps": [],
        "watch": [],
    }
    model.replies = [{**good, "gaps": ["Openness is 7, with 2 people low."]}, good]
    assert work(world) == {"ready": 1}
    reading = data(h.api("GET", f"{URL}/reading?team_id={world.red}"))
    assert (reading["state"], reading["stale"], reading["result"]) == ("ready", False, good)
    system, user, _options = model.calls[0]
    assert "<criteria>" in system
    assert "Career orientation" not in user and "Zzperson" not in user
    for person in world.people.values():
        assert str(person) not in system + user
    sent = json.loads(user)
    assert sent["team"] == "Red" and "min" not in sent["topics"][0]
    # Ana 2, Ben 9, Cem 10: most are high although the average is 7.
    assert {row["topic"]: row["mostly"] for row in sent["topics"]}["Openness"] == "high"


def test_too_small_never_calls_the_ai(world, model):
    body = {"team_id": str(world.solo), "language": "ar"}
    answer = data(world.h.api("POST", URL + "/reading", json=body), 202)
    assert (answer["state"], answer["result"]) == ("too_small", None)
    assert work(world) == {} and model.calls == []


def test_empty_company_still_answers(exam):
    answer = data(exam.api("GET", URL))
    assert answer["period"] is None and answer["team"]["too_small"] is True
    assert answer["checkins"] == []


def test_query_count_does_not_grow(world):
    h = world.h

    def queries():
        statements = []

        def record(_connection, _cursor, statement, *_rest):
            statements.append(statement)

        with h.factory() as db:
            access = access_for(db, db.get(AdminUser, h.admins["owner"].id))
            event.listen(h.engine, "before_cursor_execute", record)
            try:
                assessment_team_analysis.view(db, access, None, None, None)
            finally:
                event.remove(h.engine, "before_cursor_execute", record)
        return len(statements)

    before = queries()
    for index in range(10):
        person = world.person(f"More {index}", world.team(f"Team {index}"))
        world.answer(world.traits, person, "2026-11-10T10:00", dict.fromkeys(TRAITS, 5))
    world.run("2026-11-20T12:00")
    assert queries() == before <= 8
