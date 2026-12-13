# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Owner request of 13 Dec 2026, part B: the AI reading of the staff survey.

Written by agent A from the contract (specs/014-candidate-assessments/
assignments-contract.md section 3); not run in this change. OpenAI is never
called: ``assessment_openai.complete_json`` is replaced by a fake that records
what would have been sent. Synthetic data only.

Hand-worked figures:
- company scores 6 and 7 on "JS:Orientation" -> mean 6.5 (2 responses);
- team Sales: one response of 6 -> 6.0;
- earlier window 2030-02: 5 and 5 -> 5.0; change 6.5 - 5.0 = 1.5.
"""

import json
from datetime import timedelta
from uuid import uuid4

import pytest
from pydantic import SecretStr
from sqlalchemy import select

from app.core.config import settings
from app.domain.assessments import survey_reading as rules
from app.models.assessments import AssessmentSurveyReading
from app.services import assessment_openai, assessment_survey_reading
from test_assessment_survey import (  # noqa: F401
    FIRST,
    SECOND,
    T,
    admin,
    answer,
    enabled,
    fixture_team,
    h,
    open_survey,
    window,
)
from test_hci_foundation import data, hci_api  # noqa: F401

MODEL = "synthetic-survey-model"


def figures():
    return rules.build_figures(
        period="2030-03",
        company=[{"JS:Orientation": 6, "PU:Usefulness": None}, {"JS:Orientation": 7}],
        teams=[("team-sales", "Sales", [{"JS:Orientation": 6}])],
        earlier=[("2030-02", [{"JS:Orientation": 5}, {"JS:Orientation": 5}])],
    )


def point(**overrides):
    value = {
        "title": "Orientation rose",
        "detail": "The company mean is 6.5, up 1.5 from 5.0 in 2030-02.",
        "dimensions": ["JS:Orientation"],
        "teams": [],
    }
    value.update(overrides)
    return value


def reply(**overrides):
    value = {
        "summary": "Orientation is 6.5 out of 10 across 2 responses.",
        "strengths": [point()],
        "concerns": [],
        "team_differences": [
            point(title="Sales is lower", detail="Sales is at 6.0.", teams=["Sales"])
        ],
        "changes": [],
        "actions": [
            {**point(title="Talk to Sales", detail="Ask what would help."), "priority": "medium"}
        ],
    }
    value.update(overrides)
    return value


# ---- pure figures -----------------------------------------------------------------


def test_figures_are_computed_in_code_and_rounded_to_one_decimal():
    result = figures()
    assert result["response_count"] == 2
    assert result["company"] == [{"key": "JS:Orientation", "mean": 6.5, "responses": 2}]
    # A dimension nobody scored is left out, never shown as zero.
    assert [row["key"] for row in result["dimensions"]] == ["JS:Orientation"]
    assert result["teams"] == [
        {
            "team_id": "team-sales",
            "name": "Sales",
            "response_count": 1,
            "dimensions": [{"key": "JS:Orientation", "mean": 6.0, "responses": 1}],
        }
    ]
    assert result["earlier_windows"] == [
        {
            "period": "2030-02",
            "response_count": 2,
            "dimensions": [{"key": "JS:Orientation", "mean": 5.0}],
        }
    ]
    assert result["change_from_previous"] == [
        {
            "key": "JS:Orientation",
            "previous_period": "2030-02",
            "previous_mean": 5.0,
            "mean": 6.5,
            "change": 1.5,
        }
    ]
    assert rules.round1(7.25) == 7.3 and rules.round1(-0.25) == -0.3


def test_at_most_six_earlier_windows_and_unique_team_names():
    earlier = [(f"2029-{month:02d}", [{"A:x": month}]) for month in range(12, 4, -1)]
    result = rules.build_figures(
        period="2030-01",
        company=[{"A:x": 5}],
        teams=[("t1", "Ops", [{"A:x": 5}]), ("t2", "Ops", [{"A:x": 4}])],
        earlier=earlier,
    )
    assert [row["period"] for row in result["earlier_windows"]] == [
        "2029-12",
        "2029-11",
        "2029-10",
        "2029-09",
        "2029-08",
        "2029-07",
    ]
    assert sorted(team["name"] for team in result["teams"]) == ["Ops", "Ops (2)"]


def test_payload_sent_to_openai_carries_no_ids():
    payload = rules.ai_payload(figures())
    text = json.dumps(payload)
    assert "team-sales" not in text and "team_id" not in text
    assert payload["teams"][0]["name"] == "Sales"
    assert payload["dimensions"] == [{"key": "JS:Orientation", "label": "JS Orientation"}]


def test_numbers_are_normalised_and_scale_words_allowed():
    assert rules.normalise_number("7.30") == "7.3"
    assert rules.normalise_number("08") == "8"
    assert rules.normalise_number("6.0") == "6"
    allowed = rules.allowed_numbers(figures())
    assert {"6.5", "2", "6", "1", "5", "1.5", "2030"} <= allowed
    assert rules.unsupported_numbers("6.5 out of 10, on a 1-10 scale, 6.5/10", allowed) == []
    assert rules.unsupported_numbers("About 75% are happy", allowed) == ["75"]
    assert rules.unsupported_numbers("Mean 6.45", allowed) == ["6.45"]


# ---- pure validation ---------------------------------------------------------------


def test_valid_reply_keeps_points_with_their_response_counts():
    result = rules.validate(reply(), figures())
    assert result["dropped"] == 0
    assert result["summary"].startswith("Orientation is 6.5")
    assert result["strengths"][0]["evidence"] == {
        "dimensions": [{"key": "JS:Orientation", "responses": 2}],
        "teams": [],
    }
    assert result["team_differences"][0]["evidence"]["teams"] == [
        {"name": "Sales", "team_id": "team-sales", "responses": 1}
    ]
    assert result["actions"][0]["priority"] == "medium"


@pytest.mark.parametrize(
    "bad",
    [
        {**reply(), "extra": []},
        {key: value for key, value in reply().items() if key != "changes"},
        reply(summary=5),
        reply(summary="x" * 601),
        reply(strengths="not a list"),
        reply(strengths=[point()] * 7),
        reply(actions=[{**point(), "priority": "urgent"}]),
        reply(actions=[point()]),  # no priority
        reply(concerns=[{**point(), "evidence": []}]),
        reply(concerns=[point(title="x" * 81)]),
        reply(concerns=[point(dimensions="JS:Orientation")]),
        "not an object",
    ],
)
def test_wrong_shape_refuses_the_whole_reading(bad):
    with pytest.raises(rules.InvalidReply):
        rules.validate(bad, figures())


def test_points_citing_unknown_things_or_invented_numbers_are_dropped():
    result = rules.validate(
        reply(
            summary="Nearly 80% feel good.",
            strengths=[
                point(),
                point(dimensions=[]),
                point(dimensions=["XX:Unknown"]),
                point(teams=["Marketing"]),
                point(detail="Up by 2.5 points."),
            ],
        ),
        figures(),
    )
    assert len(result["strengths"]) == 1
    assert result["summary"] == ""
    assert result["dropped"] == 5  # four points and the summary


# ---- the worker and the endpoints --------------------------------------------------


@pytest.fixture()
def openai(monkeypatch):
    monkeypatch.setattr(settings, "openai_survey_model", MODEL)
    monkeypatch.setattr(settings, "openai_plan_model", "")
    monkeypatch.setattr(settings, "openai_api_key", SecretStr("sk-synthetic"))
    calls = []

    def fake(system, user, *, schema=None, model=None, schema_name="development_plan"):
        calls.append({"system": system, "user": user, "model": model})
        sent = json.loads(user)
        key = sent["dimensions"][0]["key"]
        return {
            "summary": "A first look at the figures.",
            "strengths": [
                {"title": "Steady", "detail": "Looks steady.", "dimensions": [key], "teams": []}
            ],
            "concerns": [],
            "team_differences": [],
            "changes": [],
            "actions": [],
        }

    monkeypatch.setattr(assessment_openai, "complete_json", fake)
    return calls


def run(h):
    with h.factory() as db:
        return assessment_survey_reading.run_due(db, h.company_id)


def readings(h):
    with h.factory() as db:
        return [
            (row.trigger, row.state)
            for row in db.scalars(
                select(AssessmentSurveyReading).order_by(AssessmentSurveyReading.created_at)
            )
        ]


def test_worker_reads_the_open_window_hourly_and_sends_only_figures(h, monkeypatch, openai):
    clock = open_survey(h, monkeypatch)
    answer(h, FIRST, team_id=fixture_team(h))
    answer(h, SECOND, key="hidden")
    current = window(h)
    result = run(h)
    assert result["queued"] == 1 and result["processed"] == {"ready": 1}
    assert len(openai) == 1 and openai[0]["model"] == MODEL
    sent = openai[0]["user"]
    for employee in h.employees.values():
        assert str(employee.id) not in sent and employee.name not in sent
        assert employee.email not in sent
    assert str(current.id) not in sent and str(fixture_team(h)) not in sent
    assert "Fixture team" in sent  # team names are sent, ids are not
    view = data(admin(h, "GET", f"/assessments/survey/windows/{current.id}/reading"))
    assert view["state"] == "ready" and view["trigger"] == "auto"
    assert view["response_count"] == 2 and view["low_data"] is True
    assert view["configured"] is True and view["model"] == MODEL
    assert view["responses_since"] == 0 and view["pending"] is None
    assert view["result"]["strengths"][0]["evidence"]["dimensions"][0]["responses"] == 2
    # Within the hour, or with no new response, nothing new is read.
    assert run(h)["queued"] == 0
    clock.value = T + timedelta(hours=2)
    assert run(h)["queued"] == 0  # same response count
    assert len(openai) == 1


def test_analyse_again_is_hr_only_once_a_minute_and_queued_for_the_worker(h, monkeypatch, openai):
    clock = open_survey(h, monkeypatch)
    answer(h, FIRST)
    current = window(h)
    path = f"/assessments/survey/windows/{current.id}/reading"
    assert admin(h, "POST", path, "lead").status_code == 403
    queued = data(admin(h, "POST", path, "hr"), 202)
    assert queued["pending"]["trigger"] == "manual" and len(openai) == 0
    too_soon = admin(h, "POST", path, "hr")
    assert too_soon.status_code == 429
    assert too_soon.json()["error"]["code"] == "SURVEY_READING_TOO_SOON"
    run(h)
    assert len(openai) == 1
    clock.value = T + timedelta(minutes=2)
    data(admin(h, "POST", path, "hr"), 202)
    # Asked for by HR: read again even though the figures have not changed.
    run(h)
    assert len(openai) == 2
    assert readings(h) == [("manual", "ready"), ("manual", "ready")]


def test_closing_reading_is_skipped_when_figures_match_the_last_ready_one(h, monkeypatch, openai):
    open_survey(h, monkeypatch)
    answer(h, FIRST)
    current = window(h)
    run(h)
    assert len(openai) == 1
    data(
        admin(h, "POST", f"/assessments/survey/windows/{current.id}/close", json={"confirm": True})
    )
    run(h)
    assert len(openai) == 1
    assert readings(h) == [("auto", "ready")]  # the skipped closing row is removed


def test_not_configured_and_failures_are_states_not_crashes(h, monkeypatch, openai):
    open_survey(h, monkeypatch)
    answer(h, FIRST)
    current = window(h)
    path = f"/assessments/survey/windows/{current.id}/reading"
    monkeypatch.setattr(settings, "openai_survey_model", "")
    assert assessment_openai.configured(settings.openai_survey_model) is False
    none = data(admin(h, "GET", path))
    assert none["state"] == "none" and none["configured"] is False and none["result"] is None
    data(admin(h, "POST", path, "hr"), 202)
    run(h)
    assert len(openai) == 0
    assert data(admin(h, "GET", path))["state"] == "not_configured"
    monkeypatch.setattr(settings, "openai_survey_model", MODEL)

    def failing(*args, **kwargs):
        raise assessment_openai.OpenAIUnavailable("timeout")

    monkeypatch.setattr(assessment_openai, "complete_json", failing)
    with h.factory() as db:
        # A minute later, so it is clearly the newest reading.
        later = T + timedelta(minutes=1)
        assessment_survey_reading.queue(db, h.company_id, current.id, "close", later)
        db.commit()
    run(h)
    failed = data(admin(h, "GET", path))
    assert failed["state"] == "error" and failed["error_code"] == "timeout"


def test_plans_keep_their_own_model(monkeypatch):
    monkeypatch.setattr(settings, "openai_plan_model", "plan-model")
    monkeypatch.setattr(settings, "openai_survey_model", "")
    monkeypatch.setattr(settings, "openai_api_key", SecretStr("sk-synthetic"))
    assert assessment_openai.configured() is True
    assert assessment_openai.configured(settings.openai_survey_model) is False
    with pytest.raises(assessment_openai.OpenAIUnavailable) as error:
        assessment_openai.complete_json("s", "u", model="")
    assert error.value.code == "not_configured"


def test_a_window_being_read_is_never_claimed_twice(h, monkeypatch, openai):
    open_survey(h, monkeypatch)
    answer(h, FIRST)
    current = window(h)
    with h.factory() as db:
        db.add(
            AssessmentSurveyReading(
                company_id=h.company_id,
                window_id=current.id,
                state="running",
                trigger="auto",
                generated_at=T,
                created_at=T,
                updated_at=T,
            )
        )
        assessment_survey_reading.queue(db, h.company_id, current.id, "manual", T)
        db.commit()
        assert assessment_survey_reading._claim(db, h.company_id, T) is None
        # Once the running one is stale (interrupted), it is claimed again.
        later = T + assessment_survey_reading.CLAIM_STALE + timedelta(seconds=1)
        assert assessment_survey_reading._claim(db, h.company_id, later) is not None


def test_reading_of_another_company_window_is_not_found(h, monkeypatch, openai):
    open_survey(h, monkeypatch)
    current = window(h)
    path = f"/assessments/survey/windows/{current.id}/reading"
    assert admin(h, "GET", path, "foreign").status_code == 404
    assert admin(h, "GET", f"/assessments/survey/windows/{uuid4()}/reading").status_code == 404
