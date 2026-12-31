"""Sums for bulk and split tasks: totals, who gets how many, and when a choice needs a reason.

``frontend/admin-dashboard/src/features/auction-houses/model/lots.ts`` does the same sums, so a
manager sees before pressing the button what the server will do. The two share the cases in
``tests/data/auction_lots.json``; change both together.
"""

from collections.abc import Collection, Hashable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import TypeVar

SINGLE, BULK, SPLIT = "single", "bulk", "split"
UNIT_STEP = Decimal("0.01")  # A price for one unit always has two decimals, so totals are exact.
MAX_TOTAL = Decimal(1_000_000)  # The largest number of points one piece of work may carry.

Id = TypeVar("Id", bound=Hashable)


@dataclass(frozen=True)
class Offer:
    units: int
    price: Decimal
    take_fewer: bool


def worth(units: int, price: Decimal) -> Decimal:
    return units * price


def takes_fewer(offer: Offer, rule: str) -> bool:
    """``rule`` is ``bulk.award_fewer``: asked, always or never."""
    return rule == "always" or (rule == "asked" and offer.take_fewer)


def measure(
    units: int, offers: Mapping[Id, Offer], order: Sequence[Id], rule: str
) -> dict[Id, int]:
    """How many units each accepted bid gets, in the order they were accepted. 0: it does not fit."""
    left, given = units, {}
    for who in order:
        offer = offers[who]
        got = min(offer.units, left)
        if got < offer.units and not takes_fewer(offer, rule):
            got = 0
        given[who] = got
        left -= got
    return given


def passed_over(prices: Mapping[Id, Decimal], chosen: Collection[Id]) -> set[Id]:
    """Bids cheaper for one unit than the dearest accepted one, and not accepted."""
    dearest = max((prices[who] for who in chosen), default=Decimal(0))
    return {who for who, price in prices.items() if who not in chosen and price < dearest}


def lowest_by_part(lines: Iterable[tuple[Id, Decimal]]) -> dict[Id, Decimal]:
    """``lines`` are (part, points) of every bid that stands."""
    lowest: dict[Id, Decimal] = {}
    for part, points in lines:
        lowest[part] = min(points, lowest.get(part, points))
    return lowest


def cheapest_parts(parts: Collection[Id], lowest: Mapping[Id, Decimal]) -> Decimal | None:
    """The lowest bid on every part together. None while a part has no bid: that is no full price."""
    if any(part not in lowest for part in parts):
        return None
    return sum((lowest[part] for part in parts), Decimal(0))


def whole_needs_reason(
    points: Decimal, wholes: Collection[Decimal], cheapest: Decimal | None
) -> bool:
    """A lower bid for the whole task was sent, or the parts together cost less."""
    return points > min(wholes) or (cheapest is not None and cheapest < points)


def parts_need_reason(
    chosen: Mapping[Id, Decimal],
    parts: Collection[Id],
    lowest: Mapping[Id, Decimal],
    wholes: Collection[Decimal],
) -> bool:
    """A part goes to a dearer bid, or the full set costs more than a bid for the whole task."""
    if any(points > lowest[part] for part, points in chosen.items()):
        return True
    full = all(part in chosen for part in parts)
    return full and bool(wholes) and sum(chosen.values(), Decimal(0)) > min(wholes)


def cut(units: int, size: int) -> list[int]:
    """Equal lots; the last takes what is over."""
    return [min(size, units - start) for start in range(0, units, size)]
