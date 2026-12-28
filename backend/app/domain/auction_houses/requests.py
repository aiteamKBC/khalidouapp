"""What a manager changed in a request, and a rule's value in words. Pure."""

from collections.abc import Mapping, Sequence
from typing import Any

from app.domain.auction_houses.catalogue import FIELD_OPTIONS, Setting

# In the order the screens show them.
FIELDS = (
    "title", "points", "deadline", "start_date", "description", "estimated_minutes", "priority",
    "labels", "metrics", "checklist",
)
Say = dict[str, str]


def _same(before: Any, after: Any) -> bool:
    return (before or None) == (after or None)


def changed_fields(asked: Mapping[str, Any], now: Mapping[str, Any]) -> list[str]:
    """Which terms differ. Empty is one thing, however it is written."""
    return [name for name in FIELDS if not _same(asked.get(name), now.get(name))]


def changed_rules(own: Mapping[str, Any], house: Mapping[str, Any]) -> list[str]:
    """Rules of this task that differ from its house's. One set to the same value changes nothing."""
    return [key for key, value in own.items() if key not in house or house[key] != value]


def in_words(setting: Setting, value: Any, names: Mapping[str, str]) -> Say | None:
    """A value as a person reads it. ``names``: "employee:<id>" or "admin:<id>" to a name.
    None for a kind that has no short form."""
    if setting.kind == "switch":
        return {"en": "On", "ar": "مفعّل"} if value else {"en": "Off", "ar": "متوقف"}
    if setting.kind in ("field", "choice"):
        options = setting.options or FIELD_OPTIONS
        found = next((one.label for one in options if one.value == value), None)
        return {"en": found.en, "ar": found.ar} if found else None
    if setting.kind == "number":
        if value is None:
            return {"en": setting.none.en, "ar": setting.none.ar} if setting.none else None
        if setting.unit is None:
            return {"en": str(value), "ar": str(value)}
        return {"en": f"{value} {setting.unit.en}", "ar": f"{value} {setting.unit.ar}"}
    if setting.kind == "people":
        return _people(value, names)
    return None


def _people(value: Sequence[str], names: Mapping[str, str]) -> Say:
    """The house's manager is always the last step, so the list ends with them."""
    listed = [names[one] for one in value if one in names]
    return {
        "en": ", then ".join([*listed, "a manager of the house"]),
        "ar": "، ثم ".join([*listed, "أحد مديري الدار"]),
    }
