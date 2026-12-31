"""Spec 023 M4: the sums for bulk and split tasks. The screens' own sums are checked with the same
cases in ``frontend/admin-dashboard/src/features/auction-houses/lots.test.ts``.
"""

import json
from decimal import Decimal
from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

from app.domain.auction_houses.lots import (
    Offer,
    cheapest_parts,
    cut,
    lowest_by_part,
    measure,
    parts_need_reason,
    passed_over,
    whole_needs_reason,
    worth,
)

CASES = json.loads(
    (Path(__file__).parent / "data" / "auction_lots.json").read_text(encoding="utf-8"),
    parse_float=Decimal,
)


def exact(value):
    """Points as the server holds them, also inside a list or by id."""
    if isinstance(value, dict):
        return {key: exact(inner) for key, inner in value.items()}
    if isinstance(value, list):
        return [exact(inner) for inner in value]
    return None if value is None else Decimal(value)


def cases(section):
    return pytest.mark.parametrize(
        "case", CASES[section], ids=lambda case: case.get("name") or json.dumps(case, default=str)
    )


@cases("worth")
def test_a_quantity_is_worth_its_units_times_their_price(case):
    assert worth(case["units"], exact(case["price"])) == exact(case["total"])


@cases("measure")
def test_who_gets_how_many(case):
    offers = {
        who: Offer(offer["units"], exact(offer["price"]), offer["take_fewer"])
        for who, offer in case["offers"].items()
    }
    assert measure(case["units"], offers, case["order"], case["rule"]) == case["given"]


@cases("passed_over")
def test_cheaper_bids_passed_over(case):
    assert passed_over(exact(case["prices"]), case["chosen"]) == set(case["over"])


@cases("parts")
def test_the_lowest_bid_on_each_part_and_all_of_them_together(case):
    lowest = lowest_by_part((line["part_id"], exact(line["points"])) for line in case["lines"])
    assert lowest == exact(case["lowest"])
    assert cheapest_parts(case["parts"], lowest) == exact(case["cheapest"])


@cases("whole_needs_reason")
def test_when_the_whole_needs_a_reason(case):
    found = whole_needs_reason(
        exact(case["points"]), exact(case["wholes"]), exact(case["cheapest"])
    )
    assert found is case["needs"]


@cases("parts_need_reason")
def test_when_separate_parts_need_a_reason(case):
    found = parts_need_reason(
        exact(case["chosen"]), case["parts"], exact(case["lowest"]), exact(case["wholes"])
    )
    assert found is case["needs"]


@cases("cut")
def test_the_rest_is_cut_into_equal_lots(case):
    assert cut(case["units"], case["size"]) == case["lots"]


OFFERS = st.lists(st.tuples(st.integers(1, 500), st.booleans()), max_size=20)


@given(st.integers(1, 1000), OFFERS, st.sampled_from(["asked", "always", "never"]))
def test_nobody_gets_more_than_they_asked_for_and_never_more_than_there_is(units, sent, rule):
    offers = {
        index: Offer(asked, Decimal(1), take_fewer)
        for index, (asked, take_fewer) in enumerate(sent)
    }
    given_out = measure(units, offers, list(offers), rule)
    assert sum(given_out.values()) <= units
    for index, got in given_out.items():
        assert 0 <= got <= offers[index].units
        if 0 < got < offers[index].units:
            assert rule == "always" or (rule == "asked" and offers[index].take_fewer)


@given(st.integers(1, 5000), st.integers(1, 5000))
def test_the_lots_hold_exactly_what_is_left(units, size):
    lots = cut(units, size)
    assert sum(lots) == units
    assert all(lot == size for lot in lots[:-1]) and 0 < lots[-1] <= size
