"""Spec 023 M3: exact points. The screens' own sums are checked with the same cases in
``frontend/admin-dashboard/src/features/auction-houses/model/points.test.ts``.
"""

import json
from decimal import Decimal
from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

from app.domain.auction_houses.points import CENT, kept_percent, share_of, split, with_bonus

CASES = json.loads(
    (Path(__file__).parent / "data" / "auction_points.json").read_text(encoding="utf-8")
)


def exact(value):
    return Decimal(str(value))


def name(case):
    return f"{case['agreed']}+{case['bonus']}% {case['helpers']}"


@pytest.mark.parametrize("case", CASES, ids=name)
def test_the_shared_cases(case):
    total = with_bonus(exact(case["agreed"]), case["bonus"])
    assert total == exact(case["total"])
    helpers = dict(enumerate(case["helpers"]))
    parts = split(total, "winner", helpers)
    assert parts.pop("winner") == exact(case["kept"])
    assert [parts[index] for index in helpers] == [exact(part) for part in case["parts"]]
    assert [share_of(total, percent) for percent in case["helpers"]] == list(parts.values())


def test_thirty_percent_of_fifty_five_is_sixteen_and_a_half():
    assert split(Decimal(55), "winner", {"helper": 30}) == {
        "winner": Decimal("38.50"), "helper": Decimal("16.50"),
    }  # fmt: skip


def test_a_bonus_is_rounded_half_up_to_the_cent():
    assert with_bonus(Decimal("0.50"), 1) == Decimal("0.51")  # 0.505
    assert with_bonus(Decimal("12.50"), 7) == Decimal("13.38")  # 13.375
    assert with_bonus(Decimal("0.01"), 49) == Decimal("0.01")  # 0.0149
    assert with_bonus(Decimal(55)) == Decimal(55)


@st.composite
def shared_work(draw):
    """Any agreed points and bonus, and helpers who together leave the winner at least 1%."""
    agreed = Decimal(draw(st.integers(1, 100_000_000))) / 100
    percents, left = [], 99
    for wanted in draw(st.lists(st.integers(1, 99), max_size=50)):
        if wanted <= left:
            percents.append(wanted)
            left -= wanted
    return agreed, draw(st.integers(0, 100)), percents


@given(shared_work())
def test_the_parts_always_add_up_and_nobody_gets_more_than_their_percent(work):
    agreed, bonus, percents = work
    total = with_bonus(agreed, bonus)
    helpers = dict(enumerate(percents))
    parts = split(total, "winner", helpers)
    assert sum(parts.values(), Decimal(0)) == total
    assert all(part >= 0 and part == part.quantize(CENT) for part in parts.values())
    for index, percent in helpers.items():
        lost = total * percent / 100 - parts[index]
        assert 0 <= lost < CENT
    # Every leftover cent stays with the winner, so they never get less than their own percent.
    assert parts["winner"] >= total * kept_percent(helpers) / 100


@pytest.mark.parametrize(
    "helpers", [{"winner": 10}, {"a": 100}, {"a": 50, "b": 50}, {"a": 60, "b": 60}]
)
def test_the_winner_always_keeps_a_part(helpers):
    with pytest.raises(ValueError):
        split(Decimal(10), "winner", helpers)
