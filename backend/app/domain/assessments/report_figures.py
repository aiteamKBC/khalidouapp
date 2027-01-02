"""Rules of the detailed monthly report (spec 024, phase 8). Pure, stdlib only.

Nothing here knows a test by its code. What a score means comes from the test's
own report settings, which HR can change:

- ``direction``: a high score is good (``higher``), bad (``lower``) or neither
  (``neutral``: traits and interests are never a concern);
- ``line``: the score, on a 1 to 10 footing where 10 is good, at or under which
  a result needs attention. ``STRONG_GAP`` further down it is a strong signal;
- ``topics``: a direction of its own for a topic that differs from its test.
"""

import statistics
from decimal import Decimal

from app.domain.assessments.period_figures import SMALL_GROUP_BELOW, number, on_ten, round1

HIGHER, LOWER, NEUTRAL = "higher", "lower", "neutral"
DIRECTIONS = (HIGHER, LOWER, NEUTRAL)
DEFAULT_LINE = 5.5
LINE_MIN, LINE_MAX = 2.0, 9.0
STRONG_GAP = Decimal(2)
CONCERN, STRONG = "concern", "strong"
FIRST, SECOND, LIGHT = "first", "second", "light"
# "Low" and "high" answers in the statistics, on the 1 to 10 footing.
LOW_AT, HIGH_AT = 5, 8
RELATED_PEOPLE = 10
RELATED_AT = 0.5
RELATED_MAX = 10


def report_settings(stored: dict | None, family_group: str | None) -> dict:
    """The settings in use; ``chosen`` is False while HR has never picked a direction."""
    stored = stored or {}
    direction = stored.get("direction")
    chosen = direction in DIRECTIONS
    return {
        "direction": direction if chosen else NEUTRAL if family_group == "profile" else HIGHER,
        "line": float(stored.get("line") or DEFAULT_LINE),
        "topics": {
            name: value
            for name, value in (stored.get("topics") or {}).items()
            if value in DIRECTIONS
        },
        "chosen": chosen,
    }


def direction_for(settings: dict, topic: str) -> str:
    return settings["topics"].get(topic, settings["direction"])


def standing(score, scale_min, scale_max, direction: str) -> Decimal | None:
    """The score on a 1 to 10 footing where 10 is good; None for a neutral topic."""
    if direction == NEUTRAL:
        return None
    value = on_ten(score, scale_min, scale_max)
    return 11 - value if direction == LOWER else value


def signal(score, scale_min, scale_max, direction: str, line) -> str | None:
    good = standing(score, scale_min, scale_max, direction)
    if good is None or good > number(line):
        return None
    return STRONG if good <= number(line) - STRONG_GAP else CONCERN


def priority(levels: dict[str, str]) -> str | None:
    """``levels``: the worst signal per test, so a test with many topics counts once."""
    strong = sum(value == STRONG for value in levels.values())
    if strong >= 2 or (strong and len(levels) >= 3):
        return FIRST
    if strong or len(levels) >= 2:
        return SECOND
    return LIGHT if levels else None


def describe(entries: list[dict]) -> dict:
    """Median, ends and the number of low and high scores of one topic."""
    values = [number(entry["score"]) for entry in entries]
    footing = [on_ten(e["score"], e["scale_min"], e["scale_max"]) for e in entries]
    return {
        "count": len(values),
        "median": round1(statistics.median(values)) if values else None,
        "lowest": round1(min(values)) if values else None,
        "highest": round1(max(values)) if values else None,
        "low": sum(value <= LOW_AT for value in footing),
        "high": sum(value >= HIGH_AT for value in footing),
    }


def _ranks(values: list[float]) -> list[float]:
    """Ranks from 1; equal values share their average rank."""
    order = sorted(range(len(values)), key=values.__getitem__)
    ranks = [0.0] * len(values)
    start = 0
    while start < len(order):
        end = start
        while end + 1 < len(order) and values[order[end + 1]] == values[order[start]]:
            end += 1
        for index in order[start : end + 1]:
            ranks[index] = (start + end) / 2 + 1
        start = end + 1
    return ranks


def correlation(pairs: list[tuple]) -> float | None:
    """Spearman's rank correlation; None when one side never varies."""
    if len(pairs) < 3:
        return None
    left = _ranks([float(pair[0]) for pair in pairs])
    right = _ranks([float(pair[1]) for pair in pairs])
    if len(set(left)) == 1 or len(set(right)) == 1:
        return None
    return statistics.correlation(left, right)


def related(series: dict[tuple[str, str], dict]) -> list[dict]:
    """Topics of two different tests that move together, strongest first.

    ``series``: {(test, topic): {person: score}}. At least ``RELATED_PEOPLE``
    people must have both, so a pair never describes a handful of people.
    """
    keys = sorted(series)
    found = []
    for index, one in enumerate(keys):
        for other in keys[index + 1 :]:
            if one[0] == other[0]:
                continue
            both = series[one].keys() & series[other].keys()
            if len(both) < RELATED_PEOPLE:
                continue
            value = correlation([(series[one][who], series[other][who]) for who in both])
            if value is not None and abs(value) >= RELATED_AT:
                found.append({"one": one, "other": other, "value": value, "people": len(both)})
    found.sort(key=lambda row: (-abs(row["value"]), row["one"], row["other"]))
    return found[:RELATED_MAX]


def hidden_groups(counts: dict[str, int]) -> set[str]:
    """The teams whose figure a report without names must not show.

    Small ones, and when the hidden answers together are still fewer than the
    limit, also the smallest shown team: otherwise the company's average minus
    the other teams would give the hidden one away.
    """
    small = {key for key, count in counts.items() if count < SMALL_GROUP_BELOW}
    if small and sum(counts[key] for key in small) < SMALL_GROUP_BELOW:
        rest = [key for key in counts if key not in small]
        if rest:
            small.add(min(rest, key=lambda key: (counts[key], key)))
    return small
