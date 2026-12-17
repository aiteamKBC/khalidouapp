"""Spec 018: the export scope (request body shared by preview and export).

Pure validation of ``specs/018-results-export/contracts.md`` "Scope". Every
error is a ``ValueError`` with a short message that is safe to show; the
service maps it to 400 ``EXPORT_SCOPE_INVALID`` (``ScopeTooLarge`` to
``EXPORT_TOO_LARGE`` and ``TooManySummaries`` to ``EXPORT_SUMMARIES_TOO_MANY``).

``source = candidates`` forces ``person_type = candidate``; spec 020
``source = employees`` forces ``person_type = employee`` and takes the
Employees list's ``status`` filter. The parsed values
read as attributes (``scope.filters.team_id``) or as keys
(``scope["filters"]["team_id"]``); ``to_json`` gives the stored form.
"""

from dataclasses import dataclass, fields
from datetime import date
from uuid import UUID

MAX_PEOPLE = 2000
MAX_SUMMARY_PEOPLE = 50
SOURCES = ("results", "candidates", "employees")
FORMATS = ("xlsx", "csv", "pdf", "zip")
LANGUAGES = ("en", "ar")
PERSON_TYPES = ("employee", "candidate")
OUTCOMES = ("pass", "not_yet")
# Spec 020: the Employees list's status filter (source = employees only).
EMPLOYEE_STATUSES = ("waiting", "all_done", "never")
_TOP_KEYS = {"source", "people", "filters", "format", "language"}
_FILTER_KEYS = {
    "team_id",
    "instrument_id",
    "date_from",
    "date_to",
    "person_type",
    "outcome",
    "search",
    "status",
    "exam_device",
}
# Spec 019: the Results page's name search (same rule as the list).
SEARCH_MAX = 120


class ScopeTooLarge(ValueError):
    """More than ``MAX_PEOPLE`` people in one export."""


class TooManySummaries(ValueError):
    """More than ``MAX_SUMMARY_PEOPLE`` people in one summaries job."""


class _Readable:
    """Lets a frozen dataclass be read like the contract's JSON object too."""

    def __getitem__(self, key: str):
        if key not in {item.name for item in fields(self)}:
            raise KeyError(key)
        return getattr(self, key)

    def get(self, key: str, default=None):
        try:
            return self[key]
        except KeyError:
            return default


@dataclass(frozen=True)
class ExportFilters(_Readable):
    team_id: UUID | None = None
    instrument_id: UUID | None = None
    date_from: date | None = None
    date_to: date | None = None
    person_type: str | None = None
    outcome: str | None = None
    search: str | None = None
    status: str | None = None
    # Spec 022: "unchosen" = several devices, none chosen (Employees list only).
    exam_device: str | None = None

    def to_json(self) -> dict:
        return {
            "team_id": str(self.team_id) if self.team_id else None,
            "instrument_id": str(self.instrument_id) if self.instrument_id else None,
            "date_from": self.date_from.isoformat() if self.date_from else None,
            "date_to": self.date_to.isoformat() if self.date_to else None,
            "person_type": self.person_type,
            "outcome": self.outcome,
            "search": self.search,
            "status": self.status,
            "exam_device": self.exam_device,
        }


@dataclass(frozen=True)
class ExportScope(_Readable):
    source: str
    people: tuple[UUID, ...] | None
    filters: ExportFilters
    format: str | None
    language: str

    def to_json(self) -> dict:
        return {
            "source": self.source,
            "people": [str(value) for value in self.people] if self.people is not None else None,
            "filters": self.filters.to_json(),
            "format": self.format,
            "language": self.language,
        }


@dataclass(frozen=True)
class SummariesRequest(_Readable):
    people: tuple[UUID, ...]
    language: str


def _object(value, what: str) -> dict:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError(f"{what} must be an object.")
    return value


def _unknown(body: dict, allowed: set[str], what: str) -> None:
    extra = set(body) - allowed
    if extra:
        raise ValueError(f"Unknown {what} field: {sorted(extra)[0]}.")


def _uuid(value, what: str) -> UUID | None:
    if value is None or value == "":
        return None
    if isinstance(value, UUID):
        return value
    if not isinstance(value, str):
        raise ValueError(f"{what} is not a valid id.")
    try:
        return UUID(value)
    except ValueError:
        raise ValueError(f"{what} is not a valid id.") from None


def _day(value, what: str) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, date):
        return value
    if not isinstance(value, str):
        raise ValueError(f"{what} must be a date (YYYY-MM-DD).")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValueError(f"{what} must be a date (YYYY-MM-DD).") from None


def _choice(value, allowed: tuple[str, ...], what: str, default=None):
    if value is None or value == "":
        return default
    if value not in allowed:
        raise ValueError(f"{what} must be one of: {', '.join(allowed)}.")
    return value


def _search(value) -> str | None:
    """Name contains (case-insensitive); blank is no search."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("search must be text.")
    text = value.strip()
    if len(text) > SEARCH_MAX:
        raise ValueError(f"search can be at most {SEARCH_MAX} characters.")
    return text or None


def _people(value, limit: int, too_many: type[ValueError]) -> tuple[UUID, ...]:
    if not isinstance(value, list):
        raise ValueError("people must be a list of ids.")
    if not value:
        raise ValueError("Choose at least one person.")
    seen: dict[UUID, None] = {}
    for item in value:
        if item is None:
            raise ValueError("people contains an invalid id.")
        seen[_uuid(item, "A person")] = None
        if len(seen) > limit:
            raise too_many(f"Choose at most {limit} people.")
    return tuple(seen)


def parse_scope(body, *, require_format: bool) -> ExportScope:
    """Validate the scope body; ``require_format`` is True for an export."""
    body = _object(body, "The request")
    _unknown(body, _TOP_KEYS, "scope")
    source = _choice(body.get("source"), SOURCES, "source", "results")
    raw_people = body.get("people")
    people = None if raw_people is None else _people(raw_people, MAX_PEOPLE, ScopeTooLarge)
    raw_filters = _object(body.get("filters"), "filters")
    _unknown(raw_filters, _FILTER_KEYS, "filter")
    person_type = _choice(raw_filters.get("person_type"), PERSON_TYPES, "person_type")
    if source == "candidates":
        person_type = "candidate"
    elif source == "employees":
        person_type = "employee"
    status = _choice(raw_filters.get("status"), EMPLOYEE_STATUSES, "status")
    if status is not None and source != "employees":
        raise ValueError("status is a filter of the Employees list only.")
    exam_device = _choice(raw_filters.get("exam_device"), ("unchosen",), "exam_device")
    if exam_device is not None and source != "employees":
        raise ValueError("exam_device is a filter of the Employees list only.")
    filters = ExportFilters(
        team_id=_uuid(raw_filters.get("team_id"), "team_id"),
        instrument_id=_uuid(raw_filters.get("instrument_id"), "instrument_id"),
        date_from=_day(raw_filters.get("date_from"), "date_from"),
        date_to=_day(raw_filters.get("date_to"), "date_to"),
        person_type=person_type,
        outcome=_choice(raw_filters.get("outcome"), OUTCOMES, "outcome"),
        search=_search(raw_filters.get("search")),
        status=status,
        exam_device=exam_device,
    )
    if filters.date_from and filters.date_to and filters.date_from > filters.date_to:
        raise ValueError("date_from must not be after date_to.")
    file_format = _choice(body.get("format"), FORMATS, "format")
    if require_format and file_format is None:
        raise ValueError("Choose a format: xlsx, csv, pdf or zip.")
    language = _choice(body.get("language"), LANGUAGES, "language", "en")
    return ExportScope(source, people, filters, file_format, language)


def parse_summaries(body) -> SummariesRequest:
    """``{people: [uuid] (1..50), language}`` for "generate missing summaries"."""
    body = _object(body, "The request")
    _unknown(body, {"people", "language"}, "request")
    people = _people(body.get("people"), MAX_SUMMARY_PEOPLE, TooManySummaries)
    language = _choice(body.get("language"), LANGUAGES, "language", "en")
    return SummariesRequest(people, language)


def export_file_name(file_format: str, day: date) -> str:
    """Contract file names: results (xlsx/csv), comparison (pdf), reports (zip)."""
    stem = {
        "xlsx": "Assessment results",
        "csv": "Assessment results",
        "pdf": "Assessment comparison",
        "zip": "Assessment reports",
    }[file_format]
    return f"{stem} - {day.isoformat()}.{file_format}"
