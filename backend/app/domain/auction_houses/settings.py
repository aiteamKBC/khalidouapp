"""Validate and resolve auction-house rules: task value, else house, else company, else default."""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from app.domain.auction_houses.catalogue import (
    BY_KEY,
    COMPANY,
    FIELD_OPTIONS,
    HOUSE,
    MEANINGS,
    SETTINGS,
    TASK,
    Setting,
)

LEVEL_ORDER = (TASK, HOUSE, COMPANY)
MAX_COLUMNS = 20
MAX_METRICS = 20
MAX_PEOPLE = 20
MAX_NAME = 60
_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
_PERSON = re.compile(r"^(employee|admin):(.+)$")


class InvalidSetting(ValueError):
    """A rule value the catalogue does not allow. ``key`` says which one."""

    def __init__(self, key: str, message: str):
        super().__init__(message)
        self.key = key


@dataclass(frozen=True)
class Resolved:
    value: Any
    # The level the value came from; "default" when nobody has set it.
    source: str


def clean_name(value: Any) -> dict[str, str] | None:
    """An English and an Arabic version; one is enough. None when both are empty or malformed."""
    if not isinstance(value, Mapping) or set(value) - {"en", "ar"}:
        return None
    parts = {}
    for language in ("en", "ar"):
        text = value.get(language) or ""
        if not isinstance(text, str) or len(text.strip()) > MAX_NAME:
            return None
        parts[language] = text.strip()
    return parts if any(parts.values()) else None


def _rows(item: Setting, value: Any, limit: int, extra: str) -> list[dict]:
    if not isinstance(value, list) or len(value) > limit:
        raise InvalidSetting(item.key, f"Send a list of at most {limit}.")
    rows, seen = [], set()
    for row in value:
        if not isinstance(row, Mapping) or set(row) != {"id", "name", extra}:
            raise InvalidSetting(item.key, f"Each entry needs an id, a name and {extra}.")
        identity, name = row["id"], clean_name(row["name"])
        if not isinstance(identity, str) or not _ID.match(identity) or identity in seen:
            raise InvalidSetting(item.key, "Each entry needs its own id.")
        if name is None:
            raise InvalidSetting(item.key, f"Give each entry a name of up to {MAX_NAME} letters.")
        seen.add(identity)
        rows.append({"id": identity, "name": name, extra: row[extra]})
    return rows


def validate(key: str, value: Any, level: str) -> Any:
    """Return the cleaned value, or raise ``InvalidSetting``."""
    item = BY_KEY.get(key)
    if item is None:
        raise InvalidSetting(key, "This rule does not exist.")
    if level not in item.levels:
        raise InvalidSetting(key, f"This rule cannot be set for a {level}.")
    if item.kind == "switch":
        if not isinstance(value, bool):
            raise InvalidSetting(key, "Choose on or off.")
        return value
    if item.kind in {"field", "choice"}:
        options = FIELD_OPTIONS if item.kind == "field" else item.options
        if value not in [option.value for option in options]:
            raise InvalidSetting(key, "Choose one of the listed options.")
        return value
    if item.kind == "number":
        if value is None and item.none is not None:
            return None
        if isinstance(value, bool) or not isinstance(value, int):
            raise InvalidSetting(key, "Enter a whole number.")
        low, high = item.minimum or 0, item.maximum or 0
        if not low <= value <= high:
            raise InvalidSetting(key, f"Enter a number from {low} to {high}.")
        return value
    if item.kind == "name":
        name = clean_name(value)
        if name is None:
            raise InvalidSetting(key, f"Enter a name of up to {MAX_NAME} letters.")
        return name
    if item.kind == "event":
        allowed = [option.value for option in item.options]
        if not isinstance(value, list) or any(role not in allowed for role in value):
            raise InvalidSetting(key, "Choose people from the list.")
        return [role for role in allowed if role in value]
    if item.kind == "people":
        if not isinstance(value, list) or len(value) > MAX_PEOPLE:
            raise InvalidSetting(key, f"Choose at most {MAX_PEOPLE} people.")
        people = []
        for person in value:
            match = _PERSON.match(person) if isinstance(person, str) else None
            try:
                clean = f"{match.group(1)}:{UUID(match.group(2))}" if match else None
            except ValueError:
                clean = None
            if clean is None or clean in people:
                raise InvalidSetting(key, "Choose each person once, from the list.")
            people.append(clean)
        return people
    if item.kind == "metrics":
        rows = _rows(item, value, MAX_METRICS, "active")
        if any(not isinstance(row["active"], bool) for row in rows):
            raise InvalidSetting(key, "Each metric is either in use or not.")
        return rows
    if item.kind == "columns":
        rows = _rows(item, value, MAX_COLUMNS, "meaning")
        if any(row["meaning"] not in MEANINGS for row in rows):
            raise InvalidSetting(key, "Choose what each column means.")
        if set(MEANINGS) - {row["meaning"] for row in rows}:
            raise InvalidSetting(key, "Every meaning needs at least one column.")
        return rows
    raise InvalidSetting(key, "This rule cannot be changed.")


def resolve(key: str, layers: Mapping[str, Mapping[str, Any]]) -> Resolved:
    """``layers`` maps a level to the values saved there. A missing key means "inherit"."""
    item = BY_KEY[key]
    for level in LEVEL_ORDER:
        # A level that may no longer set this rule is ignored, not obeyed.
        if level in item.levels and key in layers.get(level, {}):
            return Resolved(layers[level][key], level)
    return Resolved(item.default, "default")


def resolve_all(layers: Mapping[str, Mapping[str, Any]]) -> dict[str, Resolved]:
    return {item.key: resolve(item.key, layers) for item in SETTINGS}


# The rules ``check_together`` compares.
TOGETHER = frozenset(
    {
        "statistics.below",
        "statistics.above",
        "statistics.far_above",
        "bulk.min_quantity",
        "bulk.max_quantity",
    }
)


def check_together(values: Mapping[str, Any]) -> None:
    """Rules that only make sense side by side. ``values`` are the resolved values after a change."""
    if not values["statistics.below"] <= values["statistics.above"] < values["statistics.far_above"]:
        raise InvalidSetting(
            "statistics.above", "Below, above and far above must go up in that order."
        )
    largest = values["bulk.max_quantity"]
    if largest is not None and largest < values["bulk.min_quantity"]:
        raise InvalidSetting(
            "bulk.max_quantity", "The largest quantity cannot be under the smallest."
        )
