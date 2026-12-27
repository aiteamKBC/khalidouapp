"""Spec 023 M4: publishing a bulk or a split task (contract-m4.md, "Publishing").

Expected answers are written by hand from the contract. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import date
from decimal import Decimal

import pytest

from auction_world import (
    UNIT,
    award,
    award_units,
    bid_units,
    bulk,
    cancel,
    close,
    comparison,
    cut_from,
    lot,
    lot_row,
    on_board,
    part,
    part_ids,
    publish_new,
    refused,
    rest,
    rounds,
    run,
    said,
    send_bid,
    split,
    task_of,
    terms,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    CARD_KEYS,
    DETAIL_KEYS,
    dash,
    h,
    new,
    rows,
    rule,
    send_task,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AuctionPart, Task, TaskAuction, TaskLot

KINDS = {"bulk": bulk, "split": split}


def create(h, auction, **task):
    return send_task(h, lot(auction=auction, **task))


def publish_as(h, task_id, auction):
    return run(h, task_id, "publish", **auction)


def nothing_saved(h):
    return all(rows(h, model) == [] for model in (Task, TaskAuction, TaskLot, AuctionPart))


# ---- a bulk task -----------------------------------------------------------------------


def test_a_bulk_task_offers_units_at_a_price_for_one(h):
    task = publish_new(h, auction=bulk(1000, 50, 300))
    assert set(task) == DETAIL_KEYS
    assert (task["meaning"], task["holder"], task["points"]) == ("auction", None, None)
    assert task["lot"] == {
        "kind": "bulk", "units": 1000, "unit": UNIT, "left": 1000, "parts": None, "from": None,
    }  # fmt: skip
    assert task["parts"] == []
    can = task["can"]
    assert (can["run_auction"], can["publish"], can["rest"]) == (True, False, False)

    (row,) = rounds(h)
    assert (row.kind, row.units, row.least_units, row.most_units) == ("bulk", 1000, 50, 300)
    # Two decimals, though points in this house are whole numbers.
    assert (row.min_points, row.max_points) == (Decimal("0.30"), Decimal("0.50"))
    saved = lot_row(h, task["id"])
    assert (saved.kind, saved.units, saved.unit_en, saved.unit_ar) == (
        "bulk", 1000, UNIT["en"], UNIT["ar"],
    )  # fmt: skip
    assert (saved.dropped_units, saved.from_task_id, saved.part_id, saved.settled_at) == (
        0, None, None, None,
    )  # fmt: skip
    card = on_board(h)[task["id"]]
    assert set(card) == CARD_KEYS and card["lot"] == task["lot"]


def test_the_comparison_of_a_bulk_task_before_any_award(h):
    task_id = publish_new(h, auction=bulk(1000, 50, 300))["id"]
    shown = comparison(h, task_id)
    assert (shown["auction"]["min_points"], shown["auction"]["max_points"]) == (0.3, 0.5)
    assert shown["can"]["rest"] is False
    assert shown["lot"] == {
        "kind": "bulk", "units": 1000, "unit": UNIT, "least_units": 50, "most_units": 300,
        "left": 1000, "dropped_units": 0, "parts": [], "pieces": [], "whole_bids": False,
        "min_points": 0.3, "max_points": 0.5,
        "rules": {"award_fewer": "asked", "relist_lot": None, "points_step": 1, "assign": True},
    }  # fmt: skip


def test_the_notice_says_how_many_units_or_parts(h):
    publish_new(h, "Photos lot", auction=bulk(1000))
    publish_new(h, "Site lot", auction=split())
    told = said(h, "house_auction_opened", "visible")
    assert len(told) == 2
    photos = next(message for message in told if "Photos lot" in message)
    site = next(message for message in told if "Site lot" in message)
    assert "1000" in photos.replace(",", "") and "3" in site


def test_a_single_task_has_no_lot(h):
    task = publish_new(h)
    assert (task["lot"], task["parts"], task["can"]["rest"]) == (None, [], False)
    assert comparison(h, task["id"])["lot"] is None
    assert rounds(h)[0].kind == "single"
    assert new(h)["lot"] is None
    assert rows(h, TaskLot) == [] and rows(h, AuctionPart) == []


# ---- a split task ----------------------------------------------------------------------


def test_a_split_task_keeps_its_parts_in_order(h):
    pages = part("Pages", min_points=20, max_points=90, deadline="2031-01-05", description="Ten")
    task = publish_new(
        h, deadline="2031-01-10", auction=split(part("Header"), part("Footer"), pages)
    )
    assert task["lot"] == {
        "kind": "split", "units": None, "unit": None, "left": 3, "parts": 3, "from": None,
    }  # fmt: skip
    assert [(one["n"], one["title"]) for one in task["parts"]] == [
        (1, "Header"), (2, "Footer"), (3, "Pages"),
    ]  # fmt: skip
    assert set(task["parts"][0]) == {"id", "n", "title", "description", "deadline"}
    assert (task["parts"][2]["description"], task["parts"][2]["deadline"]) == ("Ten", "2031-01-05")

    (row,) = rounds(h)
    assert (row.kind, row.min_points, row.max_points, row.units) == ("split", None, None, None)
    saved = sorted(rows(h, AuctionPart), key=lambda one: one.position)
    assert [(one.position, one.title, one.min_points, one.max_points) for one in saved] == [
        (1, "Header", 10, 100), (2, "Footer", 10, 100), (3, "Pages", 20, 90),
    ]  # fmt: skip
    # An empty deadline stays empty: it is the task's own.
    assert [one.deadline for one in saved] == [None, None, date(2031, 1, 5)]
    assert {one.auction_id for one in saved} == {row.id}

    shown = comparison(h, task["id"])["lot"]
    assert (shown["kind"], shown["left"], shown["dropped_units"], shown["pieces"]) == (
        "split", 3, 0, [],
    )  # fmt: skip
    assert set(shown["parts"][0]) == {
        "id", "n", "title", "description", "deadline", "min_points", "max_points", "decided",
    }  # fmt: skip
    assert [
        (one["min_points"], one["max_points"], one["decided"]) for one in shown["parts"]
    ] == [(10, 100, None), (10, 100, None), (20, 90, None)]


def test_bids_on_the_whole_follow_the_rule_unless_the_manager_chose(h):
    def allowed(**changes):
        return comparison(h, publish_new(h, auction=split(**changes))["id"])["lot"]["whole_bids"]

    assert (allowed(), allowed(whole_bids=False)) == (True, False)
    rule(h, "split.whole_bids", False)
    assert (allowed(), allowed(whole_bids=True)) == (False, True)


# ---- the rules of the house ------------------------------------------------------------


@pytest.mark.parametrize("kind", KINDS)
def test_a_house_may_not_use_a_kind(h, kind):
    task_id = publish_new(h)["id"]
    cancel(h, task_id)
    rule(h, f"{kind}.allowed", False)
    refused(create(h, KINDS[kind]()), "KIND_OFF", 409)
    refused(publish_as(h, task_id, KINDS[kind]()), "KIND_OFF", 409)
    assert len(rows(h, Task)) == 1 and rows(h, TaskLot) == []
    other = next(one for name, one in KINDS.items() if name != kind)
    data(publish_as(h, task_id, other()))


@pytest.mark.parametrize("side", ["min", "max"])
def test_the_limits_for_one_unit_are_required_or_hidden(h, side):
    field = f"{side}_points"
    without = {key: value for key, value in bulk().items() if key != field}
    assert refused(create(h, without), "FIELD_REQUIRED", 422)["field"] == field
    rule(h, f"points.use_{side}imum", False)
    assert refused(create(h, bulk()), "FIELD_HIDDEN", 422)["field"] == field
    assert nothing_saved(h)
    data(create(h, without), 201)


@pytest.mark.parametrize("side", ["min", "max"])
def test_the_limits_of_each_part_are_required_or_hidden(h, side):
    field = f"{side}_points"
    empty = {key: value for key, value in part("Footer").items() if key != field}
    # The answer names the part, counted from 1.
    response = create(h, split(part("Header"), empty))
    assert refused(response, "FIELD_REQUIRED", 422)["part"] == 2
    rule(h, f"points.use_{side}imum", False)
    response = create(h, split(empty, part("Header")))
    assert refused(response, "FIELD_HIDDEN", 422)["part"] == 2
    assert nothing_saved(h)
    data(create(h, split(empty, empty)), 201)


def test_parts_follow_the_points_precision_and_units_do_not(h):
    halves = split(part("Header"), part("Footer", min_points=10.5))
    assert refused(create(h, halves), "POINTS_PRECISION", 422)["part"] == 2
    data(create(h, bulk(min_points=0.07, max_points=1.13)), 201)
    rule(h, "points.precision", "half")
    data(create(h, halves), 201)
    # Never more than two decimals.
    assert create(h, bulk(min_points=0.305)).status_code == 422


@pytest.mark.parametrize(
    ("units", "most", "price", "fits"),
    [
        (100_000, None, 10, True),  # exactly 1,000,000
        (100_000, None, 10.01, False),
        (100_000, 5_000, 200, True),
        (100_000, 5_001, 200, False),
    ],
)
def test_one_persons_total_has_a_ceiling(h, units, most, price, fits):
    response = create(h, bulk(units, 1, most, max_points=price))
    if fits:
        data(response, 201)
    else:
        refused(response, "POINTS_TOO_LARGE", 422)
        assert nothing_saved(h)


def test_a_part_is_not_due_before_the_task_starts(h):
    early = split(part("Header"), part("Footer", deadline="2031-01-04"))
    response = create(h, early, start_date="2031-01-05", deadline="2031-01-10")
    assert refused(response, "DEADLINE_BEFORE_START", 422)["part"] == 2
    assert nothing_saved(h)


def test_a_date_is_negotiable_when_the_task_or_any_part_has_one(h):
    def negotiable(auction, **task):
        return comparison(h, publish_new(h, auction=auction, **task)["id"])["auction"]["negotiable"]

    assert negotiable(split()) is False
    assert negotiable(split(part("Header"), part("Footer", deadline="2031-01-05"))) is True
    assert negotiable(split(), deadline="2031-01-10") is True
    assert negotiable(bulk()) is False
    assert negotiable(bulk(), deadline="2031-01-10") is True
    assert negotiable(split(negotiable=False), deadline="2031-01-10") is False


WRONG = {
    "both kinds at once": {**bulk(), "parts": [part("Header"), part("Footer")]},
    "one unit": bulk(1, 1),
    "too many units": bulk(100_001),
    "the least is more than there is": bulk(100, 101),
    "the most is under the least": bulk(100, 50, 49),
    "nothing for the least": bulk(100, 0),
    "a unit without a name": bulk(unit={"en": " ", "ar": ""}),
    "a unit with a long name": bulk(unit={"en": "x" * 61}),
    "one part": split(part("Header")),
    "51 parts": split(*(part(f"Part {number}") for number in range(51))),
    "a part without a title": split(part("Header"), part(" ")),
    "a range on the split task itself": {**split(), "min_points": 10},
    "a part with its range the wrong way": split(part("Header"), part("Footer", max_points=9)),
    "whole bids without parts": {**bulk(), "whole_bids": True},
}


@pytest.mark.parametrize("auction", list(WRONG.values()), ids=list(WRONG))
def test_terms_that_make_no_sense_are_refused(h, auction):
    assert create(h, auction).status_code == 422
    assert nothing_saved(h)


# ---- publishing again ------------------------------------------------------------------


def test_new_terms_replace_those_of_a_cancelled_round(h):
    task_id = publish_new(h, auction=bulk(1000, 50, 300))["id"]
    cancel(h, task_id)
    task = data(publish_as(h, task_id, bulk(600, 10, unit={"en": "pages", "ar": ""})))
    assert (task["lot"]["units"], task["lot"]["left"]) == (600, 600)
    assert task["lot"]["unit"] == {"en": "pages", "ar": ""}
    assert len(rows(h, TaskLot)) == 1

    cancel(h, task_id)
    task = data(publish_as(h, task_id, split(part("One"), part("Two"))))
    assert (task["lot"]["kind"], task["lot"]["units"], task["lot"]["left"]) == ("split", None, 2)
    cancel(h, task_id)
    task = data(publish_as(h, task_id, split(part("Three"), part("Four"), part("Five"))))
    # The parts of the round before are its record, and no longer the task's.
    assert [one["title"] for one in task["parts"]] == ["Three", "Four", "Five"]
    assert (task["lot"]["left"], task["lot"]["parts"]) == (3, 3)
    assert [row.kind for row in rows(h, TaskLot)] == ["split"]


@pytest.mark.parametrize("kind", KINDS)
def test_published_as_one_piece_of_work_it_is_an_ordinary_task_again(h, kind):
    task_id = publish_new(h, auction=KINDS[kind]())["id"]
    cancel(h, task_id)
    assert task_of(h, task_id)["can"]["publish"] is True
    task = data(publish_as(h, task_id, terms()))
    assert (task["lot"], task["parts"], lot_row(h, task_id)) == (None, [], None)
    data(send_bid(h, task_id))
    close(h, task_id)
    assert data(award(h, task_id, "visible"))["meaning"] == "held"


@pytest.mark.parametrize("auction", [bulk(400), split(), terms()], ids=["bulk", "split", "single"])
def test_once_something_was_given_out_only_the_rest_can_be_decided(h, auction):
    task_id = publish_new(h, auction=bulk())["id"]
    data(bid_units(h, task_id, "visible", 100, 0.3))
    close(h, task_id)
    data(award_units(h, task_id, ("visible", 100)))
    can = task_of(h, task_id)["can"]
    assert (can["publish"], can["assign"], can["rest"]) == (False, False, True)
    refused(publish_as(h, task_id, auction), "ALREADY_CUT", 409)
    assert (len(rounds(h, task_id)), lot_row(h, task_id).units) == (1, 1000)


@pytest.mark.parametrize("kind", KINDS)
def test_a_task_in_units_or_parts_is_not_given_whole_to_one_person(h, kind):
    task_id = publish_new(h, auction=KINDS[kind]())["id"]
    body = {"employee_id": str(h.employees["visible"].id), "points": 50}
    refused(run(h, task_id, "assign", **body), "AUCTION_LIVE", 409)
    cancel(h, task_id)
    refused(run(h, task_id, "assign", **body), "USE_REST", 409)
    assert task_of(h, task_id)["can"]["assign"] is False


def test_a_lot_cut_from_a_bulk_task_keeps_its_quantity(h):
    """The task it was cut from counts these units as decided."""
    task_id = publish_new(h, auction=bulk(400))["id"]
    cancel(h, task_id)
    data(rest(h, task_id, "relist", left=400, lot_size=200, min_points=0.3, max_points=0.5))
    piece = cut_from(h, task_id)[0]
    cancel(h, piece)
    for units in (199, 201, 400):
        details = refused(publish_as(h, piece, bulk(units)), "UNITS_FIXED", 422)
        assert (details["field"], details["limit"]) == ("units", 200)
    assert (len(rounds(h, piece)), lot_row(h, piece).units) == (1, 200)
    data(publish_as(h, piece, bulk(200, 10, 100, max_points=0.8)))
    assert (len(rounds(h, piece)), lot_row(h, piece).units) == (2, 200)
    # As one piece of work for one person, still of 200.
    cancel(h, piece)
    task = data(publish_as(h, piece, terms()))
    assert (task["lot"]["kind"], task["lot"]["units"]) == ("single", 200)
    assert task["lot"]["from"]["task_id"] == task_id


def test_a_part_back_in_auction_may_be_split_and_later_published_as_one(h):
    """It is a piece, so its row stays and says so."""
    task_id = publish_new(h, auction=split())["id"]
    pages = part_ids(h, task_id)["Pages"]
    cancel(h, task_id)
    data(rest(h, task_id, "relist", part_id=pages, min_points=10, max_points=50))
    (piece,) = cut_from(h, task_id)
    for auction, kind in ((split(), "split"), (terms(), "single")):
        cancel(h, piece)
        data(publish_as(h, piece, auction))
        row = lot_row(h, piece)
        assert (row.kind, str(row.from_task_id), str(row.part_id)) == (kind, task_id, pages)


def test_a_manager_changes_the_task_and_not_the_terms(h):
    task_id = publish_new(h, auction=bulk())["id"]
    changed = data(dash(h, "PATCH", f"/tasks/{task_id}", json={"title": "Renamed"}))
    assert (changed["title"], changed["lot"]["units"]) == ("Renamed", 1000)
    for field in ({"bulk": {}}, {"parts": []}, {"units": 5}):
        assert dash(h, "PATCH", f"/tasks/{task_id}", json=field).status_code == 422
