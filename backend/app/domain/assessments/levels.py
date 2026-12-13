"""Subject levels, prerequisites and pass logic (spec 013 section 2).

An employee must pass level N before requesting level N+1. When the bank has a
gap (no level N), the highest existing level below the requested one is the
prerequisite. Level 1, or the lowest level in a subject, is always available.
"""

from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable, Literal

from app.domain.hci.scoring import numeric_value, valid_numeric

DEFAULT_PASS_MARK = Decimal("8.0")
MIN_LEVEL, MAX_LEVEL = 1, 6
LevelState = Literal["passed", "available", "locked"]


def round_score(value) -> Decimal:
    """0-10 scores are shown and compared with one decimal, half up."""
    return Decimal(str(value)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)


def is_pass(score_total, pass_mark=DEFAULT_PASS_MARK) -> bool:
    if score_total is None:
        return False
    return round_score(score_total) >= Decimal(str(pass_mark))


def prerequisite_level(level: int | None, existing_levels: Iterable[int]) -> int | None:
    """The level that must be passed first, or None when nothing is required."""
    if level is None:
        return None
    lower = [value for value in set(existing_levels) if value < level]
    return max(lower) if lower else None


def level_state(
    level: int | None, passed_levels: Iterable[int], existing_levels: Iterable[int]
) -> LevelState:
    passed = set(passed_levels)
    if level is not None and level in passed:
        return "passed"
    required = prerequisite_level(level, existing_levels)
    return "available" if required is None or required in passed else "locked"


def can_request(
    level: int | None, passed_levels: Iterable[int], existing_levels: Iterable[int]
) -> bool:
    """A passed level is not requested again; a locked one cannot be requested."""
    return level_state(level, passed_levels, existing_levels) == "available"


def exam_total(correct: int, scored: int) -> Decimal:
    """Total out of 10 for an auto-scored exam: 10 x correct / scored items."""
    if scored <= 0:
        raise ValueError("An exam needs at least one scored item.")
    if not 0 <= correct <= scored:
        raise ValueError("Correct answers must be between 0 and the scored item count.")
    return round_score(Decimal(10) * Decimal(correct) / Decimal(scored))


def is_objective_correct(item: dict, answer, key) -> bool:
    """True when an auto-scored item's saved answer matches its key.

    Mirrors ``domain.hci.scoring.score_dimensions`` for single choice and exact
    numeric entry. A blank or malformed answer is wrong, never an error.
    """
    if answer is None or key is None:
        return False
    if item.get("kind") == "single_choice":
        return answer == key
    if item.get("kind") == "numeric_entry":
        try:
            return valid_numeric(answer, item.get("numeric_format", "exact")) == numeric_value(key)
        except ValueError:
            return False
    raise ValueError("Only single choice and numeric entry items are auto-scored.")


def mark_fraction(mark, mark_min, mark_max) -> Decimal:
    """A human mark as a 0-1 share of its rubric range."""
    low, high, value = Decimal(str(mark_min)), Decimal(str(mark_max)), Decimal(str(mark))
    if high <= low or not low <= value <= high:
        raise ValueError("A mark must lie inside its rubric range.")
    return (value - low) / (high - low)


def weighted_total(fractions: Iterable, weights: Iterable | None = None) -> Decimal:
    """0-10 total: 10 x (sum of weight x share) / (sum of weights).

    Without ``weights`` every scored item weighs 1, and with only auto-scored
    items this equals ``exam_total(correct, scored)``. Weights are positive
    whole numbers set per question (default 1).
    """
    values = [Decimal(str(value)) for value in fractions]
    if not values:
        raise ValueError("An exam needs at least one scored item.")
    if any(not Decimal(0) <= value <= Decimal(1) for value in values):
        raise ValueError("Item shares must be between 0 and 1.")
    counts = [Decimal(1)] * len(values) if weights is None else [Decimal(str(w)) for w in weights]
    if len(counts) != len(values) or any(count <= 0 for count in counts):
        raise ValueError("Every scored item needs a positive weight.")
    earned = sum(value * count for value, count in zip(values, counts, strict=True))
    return round_score(Decimal(10) * earned / sum(counts))
