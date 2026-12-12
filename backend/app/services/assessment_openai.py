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


def configured() -> bool:
    return bool(settings.openai_plan_model.strip() and settings.openai_api_key.get_secret_value())


def complete_json(system: str, user: str, *, schema: dict | None = None) -> dict:
    """One JSON-object completion. Raises OpenAIUnavailable with a code:
    not_configured, timeout, http_error, invalid_json."""
    key = settings.openai_api_key.get_secret_value()
    model = settings.openai_plan_model.strip()
    if not key or not model:
        raise OpenAIUnavailable("not_configured")
    response_format: dict = {"type": "json_object"}
    if schema is not None:
        response_format = {
            "type": "json_schema",
            "json_schema": {"name": "development_plan", "schema": schema, "strict": False},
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
        with httpx.Client(timeout=settings.openai_plan_timeout_seconds) as client:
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
