"""Spec 013 — the only OpenAI client. Backend-only key; never logs prompts or replies.

Owner: agent E. Contract: specs/013-employee-assessments/contracts.md section 5.

``complete_json`` sends one chat completion that must answer with a JSON
object. The key comes from ``OPENAI_API_KEY`` (a SecretStr); model,
temperature, timeout and base URL are settings. Nothing here logs the prompt,
the reply or the key; failures carry only a short code, and the log gets the
HTTP status with OpenAI's error code and parameter name. A model that refuses
a non-default temperature (GPT-5, o-series) is asked again without one.
"""

import json
import logging

import httpx

from app.core.config import settings


logger = logging.getLogger(__name__)

# Models that refused a non-default temperature in this process (GPT-5 and the
# o-series accept only the default). Later calls to them leave it out.
_NO_TEMPERATURE: set[str] = set()


def _error_fields(response) -> tuple[str, str]:
    """OpenAI's error code and parameter; never the prompt or the reply."""
    try:
        error = response.json().get("error") or {}
    except ValueError:
        return "", ""
    if not isinstance(error, dict):
        return "", ""
    return str(error.get("code") or error.get("type") or ""), str(error.get("param") or "")


class OpenAIUnavailable(Exception):
    """A failed call. ``code`` is safe to store and show; nothing else is kept."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _model(model: str | None) -> str:
    """The model to use: the given one, else the plan model (plans pass none)."""
    return (settings.openai_plan_model if model is None else model).strip()


def marking_model() -> str:
    """Written marking: ``OPENAI_MARKING_MODEL``, else the plan model (spec 024)."""
    return (settings.openai_marking_model.strip() or settings.openai_plan_model).strip()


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
        "response_format": response_format,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
    }
    if model not in _NO_TEMPERATURE:
        body["temperature"] = settings.openai_plan_temperature
    timeout = timeout_seconds or settings.openai_plan_timeout_seconds
    url = settings.openai_base_url.rstrip("/") + "/chat/completions"
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    try:
        with httpx.Client(timeout=timeout) as client:
            response = client.post(url, headers=headers, json=body)
            if response.status_code == 400 and "temperature" in body:
                code, param = _error_fields(response)
                if param == "temperature":
                    # This model takes only its default temperature: ask again without it.
                    _NO_TEMPERATURE.add(model)
                    del body["temperature"]
                    response = client.post(url, headers=headers, json=body)
    except httpx.TimeoutException:
        logger.warning("openai call timed out after %ss (model %s)", timeout, model)
        raise OpenAIUnavailable("timeout") from None
    except httpx.HTTPError as error:
        logger.warning("openai call failed: %s (model %s)", type(error).__name__, model)
        raise OpenAIUnavailable("http_error") from None
    if response.status_code != 200:
        code, param = _error_fields(response)
        logger.warning(
            "openai returned %s code=%s param=%s (model %s)",
            response.status_code,
            code or "-",
            param or "-",
            model,
        )
        raise OpenAIUnavailable("http_error")
    try:
        content = response.json()["choices"][0]["message"]["content"]
        parsed = json.loads(content)
    except (ValueError, KeyError, IndexError, TypeError):
        logger.warning("openai reply was not a JSON object (model %s)", model)
        raise OpenAIUnavailable("invalid_json") from None
    if not isinstance(parsed, dict):
        logger.warning("openai reply was not a JSON object (model %s)", model)
        raise OpenAIUnavailable("invalid_json")
    return parsed
