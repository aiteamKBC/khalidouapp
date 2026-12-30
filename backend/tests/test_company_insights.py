# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024 phase 3: company insights, findings with actions, and the AI reading.

Synthetic data only; every expected number is worked out by hand in the comments.
"""

import json
from uuid import uuid4

import pytest
from sqlalchemy import delete, event, select

from app.core.config import settings
from app.domain.assessments import period_reading
from app.models import Employee
from app.models.questionnaires import AssessmentPeriodReading, AssessmentPeriodScore
from app.services import (
    assessment_company_insights,
    assessment_openai,
    assessment_period_reading,
)
from questionnaire_seed import World
from test_assessment_exam import exam  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

URL = "/assessments/company-insights"


@pytest.fixture()
def world(exam):
    """Fixture team: Ana, Ben, Cem. Solo: Dia. Test JS (Pay, Growth) in two months.

    October   Ana 4, Ben 6, Cem 8 -> team mean 6.0; Dia 10 -> company 28 / 4 = 7.0
    November  Ana 6, Ben 6, Eli 9 -> team mean 7.0; Dia 5  -> company 26 / 4 = 6.5
    """
    world = World(exam)
    world.js = world.test("JS", title="Job satisfaction")
    world.solo = world.team("Solo")
    team = exam.team_id
    world.people = {
        name: world.person(f"Zzperson {name}", world.solo if name == "Dia" else team)
        for name in ("Ana", "Ben", "Cem", "Dia", "Eli")
    }
    for name, pay in {"Ana": 4, "Ben": 6, "Cem": 8, "Dia": 10}.items():
        world.answer(world.js, world.people[name], "2026-10-10T10:00", {"Pay": pay, "Growth": 5})
    for name, pay in {"Ana": 6, "Ben": 6, "Eli": 9, "Dia": 5}.items():
        world.answer(world.js, world.people[name], "2026-11-10T10:00", {"Pay": pay, "Growth": 5})
    world.run("2026-12-02T12:00")
    yield world
    world.close()


def key(world, topic="Pay", test=None):
    return f"{(test or world.js)[0]}:{topic}"


def get(world, query="?period=2026-11", actor="hr"):
    return data(world.h.api("GET", URL + query, actor))


def test_figures_change_and_same_people_change(world):
    answer = get(world)
    assert [row["period"] for row in answer["periods"]] == ["2026-11", "2026-10"]
    assert (answer["period"], answer["compare"], answer["frozen"]) == ("2026-11", "2026-10", True)
    # The test's own order, not the alphabet.
    assert [row["name"] for row in answer["dimensions"]] == ["Pay", "Growth"]
    team = str(world.h.team_id)
    assert answer["teams"] == [
        {"key": team, "name": "Fixture team"},
        {"key": str(world.solo), "name": "Solo"},
    ]
    assert answer["company"][key(world)] == {
        "mean": 6.5,
        "count": 4,
        "low": 0,
        "middle": 3,
        "high": 1,
        "small": False,
        "previous_mean": 7.0,
        "change": -0.5,
        # Ana +2, Ben 0, Dia -5: -3 / 3 = -1.0
        "matched_count": 3,
        "matched_change": -1.0,
        "matched_available": True,
    }
    cell = answer["by_team"][team][key(world)]
    assert (cell["mean"], cell["change"], cell["small"]) == (7.0, 1.0, False)
    # Ana +2 and Ben 0 answered both months: +1.0.
    assert (cell["matched_count"], cell["matched_change"]) == (2, 1.0)
    # A team of one is shown and labelled, not hidden.
    solo = answer["by_team"][str(world.solo)][key(world)]
    assert (solo["mean"], solo["count"], solo["small"], solo["change"]) == (5.0, 1, True, -5.0)
    assert [row["period"] for row in answer["trend"]] == ["2026-10", "2026-11"]
    assert answer["trend"][0]["company"][key(world)] == {"mean": 7.0, "count": 4}
    assert answer["trend"][1]["teams"][team][key(world)] == {"mean": 7.0, "count": 3}
    assert [(row["team_key"], row["change"]) for row in answer["movers"]["rises"]] == [(team, 1.0)]
    assert [(row["team_key"], row["change"]) for row in answer["movers"]["falls"]] == [
        # Three or more answers first, then the small teams.
        ("company", -0.5),
        (str(world.solo), -5.0),
    ]
    november = answer["participation"][-1]
    assert november["period"] == "2026-11"
    assert {row["team_key"]: (row["assigned"], row["submitted"]) for row in november["rows"]} == {
        "company": (4, 4),
        team: (3, 3),
        str(world.solo): (1, 1),
    }


def test_no_person_is_ever_in_the_answer(world):
    text = json.dumps(get(world))
    assert "Zzperson" not in text
    for person in world.people.values():
        assert str(person) not in text


def test_compare_choices(world):
    none = get(world, "?period=2026-11&compare=none")
    assert none["compare"] is None and none["movers"] == {"rises": [], "falls": []}
    cell = none["company"][key(world)]
    assert (cell["change"], cell["matched_available"], cell["matched_change"]) == (
        None,
        False,
        None,
    )
    # October has no earlier month.
    assert get(world, "?period=2026-10")["compare"] is None
    h = world.h
    later = h.api("GET", URL + "?period=2026-10&compare=2026-11")
    assert (later.status_code, later.json()["error"]["code"]) == (422, "ASSESSMENT_COMPARE_INVALID")
    assert h.api("GET", URL + "?period=2025-01").status_code == 404
    assert h.api("GET", URL + "?period=2026-13").status_code == 422


def test_without_flagged_answers(world):
    same = {f"Q{i}": 9 for i in range(8)}
    late = world.test("SS")
    world.answer(late, world.people["Ana"], "2026-12-05T10:00", {"Trust": 9}, answers=same)
    world.answer(late, world.people["Ben"], "2026-12-05T10:00", {"Trust": 4})
    world.run("2026-12-10T12:00")
    everyone = get(world, "")
    assert everyone["period"] == "2026-12" and everyone["frozen"] is False
    assert everyone["flagged_count"] == 1
    assert everyone["company"][key(world, "Trust", late)]["mean"] == 6.5
    clean = get(world, "?variant=clean")
    assert clean["company"][key(world, "Trust", late)]["mean"] == 4.0
    assert clean["flagged_count"] == 1


def test_a_mover_counts_as_the_same_person_for_the_company_only(world):
    h = world.h
    with h.factory() as db:
        db.get(Employee, world.people["Ana"]).primary_team_id = world.solo
        db.commit()
    world.join(world.people["Ana"], world.solo)
    world.answer(world.js, world.people["Ana"], "2026-12-05T10:00", {"Pay": 7})
    world.run("2026-12-10T12:00")
    answer = get(world, "?period=2026-12")
    # November 6 -> December 7.
    assert answer["company"][key(world)]["matched_change"] == 1.0
    solo = answer["by_team"][str(world.solo)][key(world)]
    assert (solo["count"], solo["matched_count"], solo["matched_change"]) == (1, 0, None)
    assert solo["matched_available"] is True


def test_history_survives_when_the_person_rows_are_gone(world):
    before = get(world)
    with world.h.factory() as db:
        db.execute(
            delete(AssessmentPeriodScore).where(
                AssessmentPeriodScore.company_id == world.company_id
            )
        )
        db.commit()
    world.run("2026-12-03T12:00")
    after = get(world)
    assert after["trend"] == before["trend"] and after["participation"] == before["participation"]
    cell, old = after["company"][key(world)], before["company"][key(world)]
    for field in ("mean", "count", "low", "middle", "high", "previous_mean", "change"):
        assert cell[field] == old[field]
    assert (cell["matched_available"], cell["matched_count"], cell["matched_change"]) == (
        False,
        0,
        None,
    )


def test_personal_tests_and_wellbeing_never_show_here(world):
    person = world.test("PSY", family="person", group="checkin")
    care = world.test("MWB", family="company", assessment_kind="wellbeing", ai_excluded=True)
    for test in (person, care):
        world.answer(test, world.people["Ana"], "2026-12-05T10:00", {"Stress": 5})
    world.answer(world.js, world.people["Ana"], "2026-12-05T10:00", {"Pay": 5})
    world.run("2026-12-10T12:00")
    text = json.dumps(get(world, ""))
    assert "Stress" not in text and "Pay" in text


def test_empty_company(exam):
    answer = data(exam.api("GET", URL))
    assert answer["period"] is None and answer["periods"] == [] and answer["trend"] == []


def test_query_count_is_fixed_for_a_year_fifteen_tests_and_fifteen_teams(world):
    h = world.h

    def queries(period):
        statements = []

        def record(_connection, _cursor, statement, *_rest):
            statements.append(statement)

        with h.factory() as db:
            event.listen(h.engine, "before_cursor_execute", record)
            try:
                result = assessment_company_insights.build(db, h.company_id, period)
            finally:
                event.remove(h.engine, "before_cursor_execute", record)
        return len(statements), result

    small, _result = queries(None)
    teams = [world.team(f"Team {i:02}") for i in range(15)]
    people = [world.person(f"Worker {i}", team) for i, team in enumerate(teams)]
    tests = [world.test(f"T{i:02}") for i in range(15)]
    for month in range(1, 13):
        for test in tests:
            asked = world.campaign(test, f"2025-{month:02}-01T09:00", f"2025-{month:02}-28T09:00")
            for person in people:
                world.attempt(asked, person, f"2025-{month:02}-10T10:00", {"A": 5, "B": 6})
    world.run("2026-12-03T12:00", limit=40)
    large, result = queries(assessment_company_insights.parse_period("2025-12"))
    assert len(result["trend"]) == 12 and len(result["teams"]) == 15
    assert len(result["dimensions"]) == 30
    # Tests, months, figures, participation, person rows.
    assert large == small == 5


# ---- findings and actions ---------------------------------------------------------------


def finding(world, **changes):
    return {
        "period": "2026-10",
        "instrument_id": str(world.js[0]),
        "dimension": "Pay",
        "team_id": str(world.h.team_id),
        "title": "Talk about pay",
        "description": "",
        "owner_admin_user_id": str(world.h.admins["hr"].id),
        "owner_name": "Fixture hr",
        "due_date": "2026-11-30",
        **changes,
    }


def test_action_shows_whether_the_figure_moved(world):
    h = world.h
    created = data(h.api("POST", URL + "/actions", json=finding(world)), 201)
    # The team's Pay: 6.0 in October, 7.0 in November.
    assert created["progress"] == {
        "then": 6.0,
        "now": 7.0,
        "now_period": "2026-11",
        "change": 1.0,
    }
    assert created["dimension"] == "Pay" and created["period"] == "2026-10"
    company = data(
        h.api("POST", URL + "/actions", json=finding(world, team_id=None, period="2026-11")), 201
    )
    assert company["progress"] is None
    # Looking at October: only October's finding, and nothing later yet.
    october = data(h.api("GET", URL + "/actions?period=2026-10"))
    assert [row["id"] for row in october] == [created["id"]]
    assert october[0]["progress"] is None
    assert len(data(h.api("GET", URL + "/actions?period=2026-11"))) == 2
    done = data(
        h.api(
            "PATCH",
            f"{URL}/actions/{created['id']}",
            json={"expected_revision": 1, "status": "done"},
        )
    )
    assert (done["status"], done["revision"], done["progress"]["now"]) == ("done", 2, 7.0)
    # The anonymous survey's own list does not mix them in.
    assert data(h.api("GET", "/assessments/survey/actions")) == []


def test_action_refusals(world):
    h = world.h
    for changes, status in (
        ({"dimension": "Nothing"}, 404),
        ({"instrument_id": str(uuid4())}, 404),
        ({"team_id": str(uuid4())}, 404),
        ({"owner_admin_user_id": str(h.admins["foreign"].id)}, 404),
        ({"title": ""}, 422),
        ({"period": "October"}, 422),
    ):
        response = h.api("POST", URL + "/actions", json=finding(world, **changes))
        assert response.status_code == status, (changes, response.text)
    created = data(h.api("POST", URL + "/actions", json=finding(world)), 201)
    foreign = h.api(
        "PATCH",
        f"{URL}/actions/{created['id']}",
        "foreign",
        json={"expected_revision": 1, "status": "done"},
    )
    assert foreign.status_code == 404


@pytest.mark.parametrize("actor", ["lead", "empty"])
def test_leaders_are_refused_on_every_route(world, actor):
    h = world.h
    team = str(h.team_id)
    for method, path, body in (
        ("GET", URL, None),
        ("GET", URL + "/actions", None),
        ("POST", URL + "/actions", finding(world)),
        ("PATCH", f"{URL}/actions/{uuid4()}", {"expected_revision": 1, "status": "done"}),
        ("GET", f"{URL}/reading?period=2026-11&team_id={team}", None),
        ("POST", URL + "/reading", {"period": "2026-11", "team_id": team, "language": "en"}),
        ("GET", f"/assessments/team-analysis?team_id={team}", None),
        ("GET", f"/assessments/team-analysis/reading?team_id={team}", None),
        ("POST", "/assessments/team-analysis/reading", {"team_id": team, "language": "en"}),
    ):
        response = h.api(method, path, actor, json=body)
        assert response.status_code == 403, (path, response.status_code, response.text)


# ---- the AI reading -------------------------------------------------------------------------


@pytest.fixture()
def model(monkeypatch):
    """A scripted model. ``model.replies`` are returned in turn; prompts are kept."""

    class Model:
        def __init__(self):
            self.replies, self.calls = [], []

        def __call__(self, system, user, **options):
            self.calls.append((system, user, options))
            reply = self.replies.pop(0)
            if isinstance(reply, Exception):
                raise reply
            return reply

    scripted = Model()
    monkeypatch.setattr(assessment_openai, "complete_json", scripted)
    monkeypatch.setattr(settings, "openai_survey_model", "synthetic-model")
    monkeypatch.setattr(settings, "openai_api_key", type(settings.openai_api_key)("synthetic"))
    return scripted


GOOD = {
    "summary": "Pay fell from 7.0 to 6.5.",
    "changes": [
        {
            "about": "the company",
            "topic": "Pay",
            "direction": "fell",
            "text": "Pay moved by 0.5 points.",
        }
    ],
    "stands_out": [],
    "watch": ["Ask again next month."],
}


def ask(world, status=202, **changes):
    body = {"period": "2026-11", "language": "en", **changes}
    return data(world.h.api("POST", URL + "/reading", json=body), status)


def work(world):
    with world.h.factory() as db:
        return assessment_period_reading.run_due(db, world.company_id)["processed"]


def test_company_reading_is_queued_then_made_from_aggregates_only(world, model):
    h = world.h
    secret = world.test("TI", title="Turnover intention", ai_excluded=True)
    for person in world.people.values():
        world.answer(secret, person, "2026-12-05T10:00", {"Leaving": 9})
        world.answer(world.js, person, "2026-12-05T10:00", {"Pay": 6})
    world.run("2026-12-10T12:00")
    assert ask(world, period="2026-12")["state"] == "queued"
    # A second press returns the one that waits.
    assert ask(world, period="2026-12")["state"] == "queued"
    model.replies = [{"summary": "Pay is 6.", "changes": [], "stands_out": [], "watch": []}]
    assert work(world) == {"ready": 1}
    reading = data(h.api("GET", URL + "/reading?period=2026-12"))
    assert reading["state"] == "ready" and reading["stale"] is False
    assert reading["result"]["summary"] == "Pay is 6."
    ((system, user, options),) = model.calls
    assert options["model"] == "synthetic-model"
    sent = system + user
    for private in ("Leaving", "Turnover", "Zzperson", "Solo", "@", str(world.js[0])):
        assert private not in user, private
    for person in world.people.values():
        assert str(person) not in sent
    assert "Fixture team" in user and '"average": 6.0' in user


def test_an_invented_number_is_refused_then_the_retry_is_kept(world, model):
    model.replies = [{**GOOD, "summary": "Pay fell to 6.4."}, GOOD]
    ask(world)
    assert work(world) == {"ready": 1}
    reading = data(world.h.api("GET", URL + "/reading?period=2026-11"))
    assert reading["result"] == {
        "summary": GOOD["summary"],
        "changes": [{"text": "Pay moved by 0.5 points."}],
        "stands_out": [],
        "watch": [{"text": "Ask again next month."}],
    }
    assert len(model.calls) == 2


@pytest.mark.parametrize(
    "wrong",
    [
        # The real model wrote "moved down from 6.5 to 7.3".
        {"changes": [{**GOOD["changes"][0], "text": "Pay moved down from 6.5 to 7.0."}]},
        {"changes": [{**GOOD["changes"][0], "direction": "rose", "text": "Pay rose."}]},
        {"changes": [{**GOOD["changes"][0], "text": "Pay improved."}]},
        {"changes": [{**GOOD["changes"][0], "text": "Pay: ارتفع."}]},
        {"changes": [{**GOOD["changes"][0], "about": "Nobody"}]},
        {"summary": "Growth is steady while pay increased."},
        {"stands_out": ["Pay went up this month."]},
    ],
)
def test_a_change_told_the_wrong_way_round_is_refused(world, model, wrong):
    model.replies = [{**GOOD, **wrong}, GOOD]
    ask(world)
    assert work(world) == {"ready": 1}
    assert len(model.calls) == 2
    assert "other way" in model.calls[1][1]
    assert (
        data(world.h.api("GET", URL + "/reading?period=2026-11"))["result"]["summary"]
        == (GOOD["summary"])
    )


def test_arabic_text_does_not_use_the_english_levels(world, model):
    arabic = {"summary": "الإجابات في Pay متباينة.", "changes": [], "stands_out": [], "watch": []}
    model.replies = [{**arabic, "stands_out": ["في Pay إجابة low."]}, arabic]
    ask(world, language="ar")
    assert work(world) == {"ready": 1}
    assert "English words" in model.calls[1][1]


@pytest.mark.parametrize("text", ["One person is low.", "يوجد فرد واحد منخفض."])
def test_a_reading_never_singles_out_a_person(world, model, text):
    model.replies = [{**GOOD, "stands_out": [text]}, GOOD]
    ask(world)
    assert work(world) == {"ready": 1}
    assert "singled out" in model.calls[1][1]


def test_a_change_must_name_its_topic(world, model):
    unnamed = {**GOOD["changes"][0], "text": "انخفض متوسط هذا الموضوع."}
    model.replies = [{**GOOD, "changes": [unnamed]}, GOOD]
    ask(world)
    assert work(world) == {"ready": 1}
    assert "did not name its topic" in model.calls[1][1]


def test_a_team_that_moved_the_other_way_may_be_told(world, model):
    # The company fell from 7.0 to 6.5 while Fixture team rose from 6.0 to 7.0.
    model.replies = [{**GOOD, "stands_out": ["In Fixture team, pay rose from 6.0 to 7.0."]}]
    ask(world)
    assert work(world) == {"ready": 1}
    assert len(model.calls) == 1


def test_two_refusals_are_an_error_and_hr_can_ask_again(world, model):
    model.replies = [
        {**GOOD, "summary": "Pay fell by 7%."},
        {"summary": "No lists."},
    ]
    ask(world)
    assert work(world) == {"error": 1}
    reading = data(world.h.api("GET", URL + "/reading?period=2026-11"))
    assert (reading["state"], reading["error_code"], reading["result"]) == (
        "error",
        "invalid_reply",
        None,
    )
    model.replies = [assessment_openai.OpenAIUnavailable("timeout"), GOOD]
    assert ask(world)["state"] == "queued"
    assert work(world) == {"ready": 1}


def test_arabic_reading_checks_arabic_digits(world, model):
    arabic = {
        "summary": "انخفض الرضا عن الأجر إلى ٦٫٥.",
        "changes": [],
        "stands_out": [],
        "watch": [],
    }
    model.replies = [{**arabic, "summary": "انخفض إلى ٦٫٤."}, arabic]
    ask(world, language="ar")
    assert work(world) == {"ready": 1}
    assert "Arabic" in model.calls[0][0]
    assert (
        data(world.h.api("GET", URL + "/reading?period=2026-11&language=ar"))["result"]["summary"]
        == arabic["summary"]
    )
    # The English one was never asked for.
    assert data(world.h.api("GET", URL + "/reading?period=2026-11"))["state"] == "none"


def test_team_reading_and_a_team_too_small(world, model):
    team, solo = str(world.h.team_id), str(world.solo)
    assert ask(world, team_id=solo)["state"] == "too_small"
    assert work(world) == {}
    assert ask(world, team_id=team)["state"] == "queued"
    model.replies = [
        {"summary": "Pay rose by 1 to 7.", "changes": [], "stands_out": [], "watch": []}
    ]
    assert work(world) == {"ready": 1}
    payload = json.loads(model.calls[0][1])
    assert payload["team"] == "Fixture team" and "teams" not in payload
    assert payload["topics"][0]["company_average"] == 6.5
    # Two people answered both months: too few to send.
    assert "same_people_change" not in payload["topics"][0]


def test_not_configured_queues_nothing(world):
    answer = ask(world)
    assert (answer["state"], answer["result"]) == ("not_configured", None)
    with world.h.factory() as db:
        assert db.scalar(select(AssessmentPeriodReading.id)) is None


def test_a_reading_goes_stale_when_the_figures_change(world, model):
    world.answer(world.js, world.people["Ana"], "2026-12-05T10:00", {"Pay": 6})
    world.answer(world.js, world.people["Ben"], "2026-12-05T10:00", {"Pay": 6})
    world.answer(world.js, world.people["Cem"], "2026-12-05T10:00", {"Pay": 6})
    world.run("2026-12-10T12:00")
    model.replies = [{"summary": "Pay is 6.", "changes": [], "stands_out": [], "watch": []}]
    ask(world, period="2026-12")
    work(world)
    world.answer(world.js, world.people["Eli"], "2026-12-06T10:00", {"Pay": 1})
    world.run("2026-12-10T12:30")
    reading = data(world.h.api("GET", URL + "/reading?period=2026-12"))
    assert reading["state"] == "ready" and reading["stale"] is True


def test_freezing_last_month_queues_readings_but_a_backfill_does_not(world, model):
    # The fixture froze October and November before the model was set up.
    for person in world.people.values():
        world.answer(world.js, person, "2026-12-05T10:00", {"Pay": 6})
    world.run("2027-01-02T12:00")
    with world.h.factory() as db:
        queued = db.execute(
            select(AssessmentPeriodReading.kind, AssessmentPeriodReading.scope_key).order_by(
                AssessmentPeriodReading.kind
            )
        ).all()
    # Solo has one answer, so no reading of it.
    assert [tuple(row) for row in queued] == [
        ("company_month", "company"),
        ("team_month", str(world.h.team_id)),
    ]
    world.answer(world.js, world.people["Ana"], "2027-01-05T10:00", {"Pay": 6})
    world.run("2027-03-05T12:00")
    with world.h.factory() as db:
        periods = set(db.scalars(select(AssessmentPeriodReading.period)))
    assert {value.isoformat() for value in periods} == {"2026-12-01"}


def test_prompt_rules_and_schema():
    text = period_reading.system_prompt("company_month", "ar")
    assert "Arabic" in text and "{language}" not in text
    mix = period_reading.system_prompt("team_mix", "en", "Look at {balance}.")
    assert "Look at {balance}." in mix and "{criteria}" not in mix
    assert period_reading.reply_schema("team_mix")["required"] == [
        "summary",
        "strengths",
        "gaps",
        "watch",
    ]
