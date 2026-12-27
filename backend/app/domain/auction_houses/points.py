"""Exact points: what is shown before acceptance is what is posted after it.

``frontend/admin-dashboard/src/features/auction-houses/model/points.ts`` does the same sums. The two
share the cases in ``tests/data/auction_points.json``; change both together.
"""

from collections.abc import Hashable, Mapping
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal
from typing import TypeVar

CENT = Decimal("0.01")
Who = TypeVar("Who", bound=Hashable)


def with_bonus(agreed: Decimal, bonus_percent: int = 0) -> Decimal:
    return (agreed * (100 + bonus_percent) / 100).quantize(CENT, rounding=ROUND_HALF_UP)


def share_of(total: Decimal, percent: int) -> Decimal:
    return (total * percent / 100).quantize(CENT, rounding=ROUND_DOWN)


def kept_percent(helpers: Mapping[Who, int]) -> int:
    return 100 - sum(helpers.values())


def split(total: Decimal, owner: Who, helpers: Mapping[Who, int]) -> dict[Who, Decimal]:
    """Each helper's part, cut to the cent. Every leftover cent stays with the person who won."""
    if owner in helpers or kept_percent(helpers) < 1:
        raise ValueError("The person who holds the work always keeps a part of it.")
    parts = {helper: share_of(total, percent) for helper, percent in helpers.items()}
    return {owner: total - sum(parts.values(), Decimal(0)), **parts}
