"""Spec 013 — the only OpenAI client. Backend-only key; never logs prompts or replies.

Owner: agent E. Contract: specs/013-employee-assessments/contracts.md section 5.

``complete_json`` sends one chat completion that must answer with a JSON
object. The key comes from ``OPENAI_API_KEY`` (a SecretStr); model,
temperature, timeout and base URL are settings. Nothing here logs the prompt,
the reply or the key; failures carry only a short code.
"""

import json

import httpx

from app.core.config import settings


class OpenAIUnavailable(Exception):
    """A failed call. ``code`` is safe to store and show; nothing else is kept."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _model(model: str | None) -> str:
    """The model to use: the given one, else the plan model (plans pass none)."""
    return (settings.openai_plan_model if model is None else model).strip()


def configured(model: str | None = None) -> bool:
    """A key and a model are set. Plans check ``OPENAI_PLAN_MODEL``; the survey
    reading passes ``settings.openai_survey_model``."""
    return bool(_model(model) and settings.openai_api_key.get_secret_value())


def complete_json(
    system: str,
    user: str,
    *,
    schema: dict | None = None,
    model: str | None = None,
    schema_name: str = "development_plan",
    timeout_seconds: float | None = None,
) -> dict:
    """One JSON-object completion. Raises OpenAIUnavailable with a code:
    not_configured, timeout, http_error, invalid_json.

    ``model`` defaults to ``OPENAI_PLAN_MODEL`` so plans keep their model; the
    survey reading passes ``OPENAI_SURVEY_MODEL``. An empty model is "not
    configured"."""
    key = settings.openai_api_key.get_secret_value()
    model = _model(model)
    if not key or not model:
        raise OpenAIUnavailable("not_configured")
    response_format: dict = {"type": "json_object"}
    if schema is not None:
        response_format = {
            "type": "json_schema",
            "json_schema": {"name": schema_name, "schema": schema, "strict": False},
        }
    body = {
        "model": model,
        "temperature": settings.openai_plan_temperature,
        "response_format": response_format,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
    }
    try:
        timeout = timeout_seconds or settings.openai_plan_timeout_seconds
        with httpx.Client(timeout=timeout) as client:
            response = client.post(
                settings.openai_base_url.rstrip("/") + "/chat/completions",
                headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                json=body,
            )
    except httpx.TimeoutException:
        raise OpenAIUnavailable("timeout") from None
    except httpx.HTTPError:
        raise OpenAIUnavailable("http_error") from None
    if response.status_code != 200:
        raise OpenAIUnavailable("http_error")
    try:
        content = response.json()["choices"][0]["message"]["content"]
        parsed = json.loads(content)
    except (ValueError, KeyError, IndexError, TypeError):
        raise OpenAIUnavailable("invalid_json") from None
    if not isinstance(parsed, dict):
        raise OpenAIUnavailable("invalid_json")
    return parsed
