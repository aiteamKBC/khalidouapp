"""Structured job description content: validation and normalisation (pure).

Contract (specs/022-tracker-profile-jd/contracts.md section 5)::

    {
      "details": {"programme"?, "line_manager"?, "job_level"?,
                  "job_title_translated"?, "department_stated"?},
      "note": str|null,
      "role_purpose": str|null,
      "sections": [{"heading", "list_label", "items": [str]} | {"heading", "text"}],
      "outputs_and_performance_indicators": str|null,
      "skills": str|null,
      "effective_date_text": str|null,
      "acknowledgement_text": str
    }

Errors carry the field path only (``sections[2].items[4]``), never the text.
"""

from __future__ import annotations

import re
from datetime import date, datetime

TITLE_MAX = 200
ITEM_MAX = 1000
TEXT_MAX = 5000
SECTIONS_MAX = 30
ITEMS_MAX = 60
LANGUAGES = ("en", "ar")
DETAIL_KEYS = (
    "programme",
    "line_manager",
    "job_level",
    "job_title_translated",
    "department_stated",
)
_ARABIC = re.compile(r"[؀-ۿ]")
_SPACES = re.compile(r"[ \t]+")
_DATE_FORMATS = ("%d %B %Y", "%d %b %Y", "%B %d, %Y", "%B %d %Y", "%Y-%m-%d", "%d/%m/%Y")


class ContentError(ValueError):
    """Invalid content; ``field`` is a path, never the offending text."""

    def __init__(self, field: str, problem: str) -> None:
        self.field = field
        self.problem = problem
        super().__init__(f"{field}: {problem}")


def _clean(value, field: str, limit: int, *, required: bool = False) -> str | None:
    if value is None:
        if required:
            raise ContentError(field, "required")
        return None
    if not isinstance(value, str):
        raise ContentError(field, "must be text")
    lines = [_SPACES.sub(" ", line).strip() for line in value.replace("\r\n", "\n").split("\n")]
    text = "\n".join(lines).strip()
    while "\n\n\n" in text:
        text = text.replace("\n\n\n", "\n\n")
    if not text:
        if required:
            raise ContentError(field, "required")
        return None
    if len(text) > limit:
        raise ContentError(field, f"longer than {limit} characters")
    return text


def clean_title(value, field: str = "job_title") -> str:
    return _clean(value, field, TITLE_MAX, required=True)  # type: ignore[return-value]


def clean_language(value) -> str:
    language = (value or "en").strip().lower() if isinstance(value, str) else "en"
    if language not in LANGUAGES:
        raise ContentError("language", "must be en or ar")
    return language


def guess_language(*texts: str | None) -> str:
    return "ar" if any(text and _ARABIC.search(text) for text in texts) else "en"


def _section(raw, index: int) -> dict:
    field = f"sections[{index}]"
    if not isinstance(raw, dict):
        raise ContentError(field, "must be an object")
    heading = _clean(raw.get("heading"), f"{field}.heading", TITLE_MAX, required=True)
    items = raw.get("items")
    text = raw.get("text")
    if items is not None and text is not None:
        raise ContentError(field, "has both items and text")
    if items is None:
        return {"heading": heading, "text": _clean(text, f"{field}.text", TEXT_MAX, required=True)}
    if not isinstance(items, list):
        raise ContentError(f"{field}.items", "must be a list")
    cleaned = []
    for position, item in enumerate(items):
        value = _clean(item, f"{field}.items[{position}]", ITEM_MAX)
        if value is not None:
            cleaned.append(value)
    if not cleaned:
        raise ContentError(f"{field}.items", "required")
    if len(cleaned) > ITEMS_MAX:
        raise ContentError(f"{field}.items", f"more than {ITEMS_MAX} items")
    return {
        "heading": heading,
        "list_label": _clean(raw.get("list_label"), f"{field}.list_label", TITLE_MAX),
        "items": cleaned,
    }


def normalise_content(raw) -> dict:
    """The stored content dict, or ``ContentError``. Idempotent."""
    if not isinstance(raw, dict):
        raise ContentError("content", "must be an object")
    details_raw = raw.get("details") or {}
    if not isinstance(details_raw, dict):
        raise ContentError("details", "must be an object")
    details = {}
    for key in DETAIL_KEYS:
        value = _clean(details_raw.get(key), f"details.{key}", TITLE_MAX)
        if value is not None:
            details[key] = value
    sections_raw = raw.get("sections") or []
    if not isinstance(sections_raw, list):
        raise ContentError("sections", "must be a list")
    if len(sections_raw) > SECTIONS_MAX:
        raise ContentError("sections", f"more than {SECTIONS_MAX} sections")
    return {
        "details": details,
        "note": _clean(raw.get("note"), "note", TEXT_MAX),
        "role_purpose": _clean(raw.get("role_purpose"), "role_purpose", TEXT_MAX),
        "sections": [_section(section, index) for index, section in enumerate(sections_raw)],
        "outputs_and_performance_indicators": _clean(
            raw.get("outputs_and_performance_indicators"),
            "outputs_and_performance_indicators",
            TEXT_MAX,
        ),
        "skills": _clean(raw.get("skills"), "skills", TEXT_MAX),
        "effective_date_text": _clean(raw.get("effective_date_text"), "effective_date_text", TITLE_MAX),
        "acknowledgement_text": _clean(
            raw.get("acknowledgement_text"), "acknowledgement_text", TEXT_MAX, required=True
        ),
    }


def hash_material(
    content: dict, job_title: str, department: str, language: str, effective_date: date | None
) -> dict:
    """What ``content_hash`` covers (the service serialises and hashes it)."""
    return {
        "content": content,
        "job_title": job_title,
        "department": department,
        "language": language,
        "effective_date": effective_date.isoformat() if effective_date else None,
    }


def parse_effective_date(text: str | None) -> date | None:
    """``"1 September 2025"`` and a few other plain forms; anything else is None."""
    if not text or not isinstance(text, str):
        return None
    value = _SPACES.sub(" ", text.strip().replace(",", ", ")).replace(" ,", ",")
    value = _SPACES.sub(" ", value)
    value = re.sub(r"^(\d{1,2})(st|nd|rd|th)\b", r"\1", value, flags=re.IGNORECASE)
    for pattern in _DATE_FORMATS:
        try:
            return datetime.strptime(value, pattern).date()
        except ValueError:
            continue
    return None


def section_headings(content: dict) -> list[str]:
    return [section["heading"] for section in content.get("sections") or []]


def name_key(name: str | None) -> str:
    """Exact-name matching key: trimmed and casefolded, nothing else."""
    return (name or "").strip().casefold()
