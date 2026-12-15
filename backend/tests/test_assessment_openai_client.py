"""The shared OpenAI client: a model that refuses a custom temperature is asked
again without one, and failures are logged by status and error code only."""

import json
import logging

import httpx
import pytest

from app.core.config import settings
from app.services import assessment_openai


class FakeClient:
    """httpx.Client stand-in: replies from a script and records every body."""

    script: list = []
    bodies: list = []

    def __init__(self, timeout=None):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def post(self, url, headers=None, json=None):
        FakeClient.bodies.append(dict(json))
        status, payload = FakeClient.script.pop(0)
        return httpx.Response(status, json=payload)


def ok(content: dict):
    return 200, {"choices": [{"message": {"content": json.dumps(content)}}]}


TEMPERATURE_REFUSED = (
    400,
    {
        "error": {
            "message": "Unsupported value: 'temperature' does not support 0.2 with this model.",
            "type": "invalid_request_error",
            "param": "temperature",
            "code": "unsupported_value",
        }
    },
)


@pytest.fixture
def fake(monkeypatch):
    monkeypatch.setattr(settings, "openai_api_key", type(settings.openai_api_key)("sk-test"))
    monkeypatch.setattr(assessment_openai.httpx, "Client", FakeClient)
    monkeypatch.setattr(assessment_openai, "_NO_TEMPERATURE", set())
    FakeClient.script, FakeClient.bodies = [], []
    return FakeClient


def test_a_model_that_refuses_temperature_is_asked_again_without_it(fake):
    fake.script = [TEMPERATURE_REFUSED, ok({"a": 1})]
    assert assessment_openai.complete_json("s", "u", model="gpt-5-mini") == {"a": 1}
    assert "temperature" in fake.bodies[0] and "temperature" not in fake.bodies[1]
    # The next call to the same model leaves it out from the start: one request.
    fake.script = [ok({"b": 2})]
    assert assessment_openai.complete_json("s", "u", model="gpt-5-mini") == {"b": 2}
    assert len(fake.bodies) == 3 and "temperature" not in fake.bodies[2]


def test_other_models_keep_their_temperature(fake):
    fake.script = [ok({"a": 1})]
    assessment_openai.complete_json("s", "u", model="gpt-4.1-mini")
    assert fake.bodies[0]["temperature"] == settings.openai_plan_temperature


def test_other_errors_fail_once_and_are_logged_without_content(fake, caplog):
    fake.script = [(400, {"error": {"code": "model_not_found", "param": "model", "message": "x"}})]
    with caplog.at_level(logging.WARNING), pytest.raises(assessment_openai.OpenAIUnavailable) as e:
        assessment_openai.complete_json("SYSTEM-SECRET", "USER-ANSWER", model="nope")
    assert e.value.code == "http_error" and len(fake.bodies) == 1
    assert "400 code=model_not_found param=model (model nope)" in caplog.text
    assert "SYSTEM-SECRET" not in caplog.text and "USER-ANSWER" not in caplog.text
