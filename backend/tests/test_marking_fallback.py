# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024 phase 7: the marking model falls back to the plan model, the AI status
block, and marking by the real worker with no person involved. No OpenAI call."""

from uuid import UUID

import pytest
from pydantic import SecretStr

from app.core.config import settings
from app.jobs import hci as worker
from app.models.hci_delivery import HciAssignment
from app.services import assessment_openai
from test_assessment_ai_marking import (
    ANSWER,
    ai_paper,
    configure,
    mark_row,
    queue_entry,
    submit,
)
from test_assessment_exam import exam  # noqa: F401
from test_assessment_station import my_results
from test_hci_foundation import data, hci_api  # noqa: F401

SECRET = "sk-synthetic-never-shown-4471"
MODELS = ("plan", "survey", "report", "marking", "personal")


@pytest.fixture()
def models(monkeypatch):
    def set_models(key=SECRET, **values):
        monkeypatch.setattr(settings, "openai_api_key", SecretStr(key))
        for name in MODELS:
            monkeypatch.setattr(settings, f"openai_{name}_model", values.get(name, ""))

    set_models()
    return set_models


def test_marking_model_falls_back_to_the_plan_model(models):
    models(plan="plan-model")
    assert assessment_openai.marking_model() == "plan-model"
    models(plan="plan-model", marking=" marking-model ")
    assert assessment_openai.marking_model() == "marking-model"
    models(plan="plan-model", marking="  ")
    assert assessment_openai.marking_model() == "plan-model"
    models()
    assert assessment_openai.marking_model() == ""


def test_ai_status_names_the_missing_settings_and_never_a_secret(exam, models):
    h = exam

    def status(actor="hr"):
        response = h.api("GET", "/assessments/settings/ai-status", actor)
        assert response.status_code == 200, response.text
        assert SECRET not in response.text and SECRET[-4:] not in response.text
        assert "-model" not in response.text
        return {row.pop("key"): row for row in response.json()["data"]["features"]}

    ready = {"ready": True, "missing": [], "uses_fallback": False}
    fallback = {**ready, "uses_fallback": True}
    models(plan="plan-model", survey="survey-model")
    assert status() == {
        "plans": ready,
        "survey_reading": ready,
        "report_summary": fallback,
        "written_marking": fallback,
        "personal_analysis": fallback,
    }
    models(marking="marking-model")
    shown = status("owner")
    assert shown["written_marking"] == ready
    assert shown["plans"]["missing"] == ["OPENAI_PLAN_MODEL"]
    assert shown["personal_analysis"]["missing"] == ["OPENAI_PERSONAL_MODEL"]
    assert shown["personal_analysis"]["ready"] is False
    models(key="", plan="plan-model")
    assert {tuple(row["missing"]) for row in status().values()} == {("OPENAI_API_KEY",)}
    assert h.api("GET", "/assessments/settings/ai-status", "lead").status_code == 403


def run_the_worker(h, monkeypatch):
    """The same entry point the server's timer calls, on the test database."""
    monkeypatch.setattr(worker, "get_sessionmaker", lambda: h.factory)
    return worker.run(h.company_id, h.admins["owner"].id)


def test_the_worker_marks_after_submission_with_the_plan_model_and_no_person(
    exam, models, monkeypatch
):
    h = exam
    instrument = ai_paper(h, "PY-FB1")
    sent = configure(monkeypatch, [{"mark": 3, "reason": "Two trade-offs, no example."}])
    models(plan="plan-model")  # OPENAI_MARKING_MODEL is empty, as on production
    _, attempt_id = submit(h, instrument, ANSWER)
    assert sent == [] and mark_row(h, attempt_id).state == "pending"
    run_the_worker(h, monkeypatch)
    assert [call["model"] for call in sent] == ["plan-model", "plan-model"]
    row = mark_row(h, attempt_id)
    assert (row.state, row.source, row.model) == ("ai", "ai", "plan-model")
    result = my_results(h)["results"][0]
    # Four of five choices right, and 3 of 4 on the written one: 4.75 / 6 x 10 = 7.92.
    assert (result["state"], result["score_total"]) == ("released", 7.9)
    with h.factory() as db:
        assert db.get(HciAssignment, UUID(attempt_id)).marked_by_admin_user_id is None


def test_a_failed_ai_call_leaves_the_answer_waiting_for_a_person(exam, models, monkeypatch):
    h = exam
    instrument = ai_paper(h, "PY-FB2")
    sent = configure(monkeypatch, [assessment_openai.OpenAIUnavailable("http_error")])
    models(plan="plan-model")
    _, attempt_id = submit(h, instrument, ANSWER)
    run_the_worker(h, monkeypatch)
    assert len(sent) == 3
    row = mark_row(h, attempt_id)
    assert (row.state, row.issue, row.mark) == ("needs_person", "failed", None)
    assert my_results(h)["results"][0]["state"] == "awaiting_marking"
    assert queue_entry(h, attempt_id)["items"][0]["ai_issue"] == "failed"
    # A second run does not try again by itself, and stores nothing.
    run_the_worker(h, monkeypatch)
    assert len(sent) == 3 and mark_row(h, attempt_id).state == "needs_person"


def test_the_marking_page_says_set_up_with_only_a_plan_model(exam, models):
    h = exam
    instrument = ai_paper(h, "PY-FB3")
    models(plan="plan-model")
    _, attempt_id = submit(h, instrument, ANSWER)
    assert queue_entry(h, attempt_id)["ai_set_up"] is True
    models()
    assert queue_entry(h, attempt_id)["ai_set_up"] is False
