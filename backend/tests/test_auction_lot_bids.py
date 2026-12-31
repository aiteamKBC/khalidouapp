"""Spec 023 M4: bidding on a quantity, on parts or on the whole (contract-m4.md, "Bidding").

Expected answers are written by hand from the contract. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import date, timedelta
from decimal import Decimal

import pytest

from auction_world import (
    UNIT,
    add_person,
    auction,
    auctions,
    bid_parts_of,
    bid_units,
    bids,
    bulk,
    close,
    nobody,
    part,
    part_ids,
    publish_new,
    refused,
    send_bid,
    split,
    tracker,
    withdraw,
)
from test_auction_bids import DETAIL_KEYS, LOT_KEYS, OWN_BID_KEYS
from test_auction_tasks import h, portal, rows, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import HouseBid, HouseBidPart

DEADLINE = "2031-01-10"
LONG_GONE = (date.today() - timedelta(days=2)).isoformat()


@pytest.fixture()
def photos(h):
    """1,000 photos, 50 to 300 for each person, 0.30 to 0.50 points a photo."""
    return publish_new(h, "Photos", deadline=DEADLINE, auction=bulk(1000, 50, 300))["id"]


@pytest.fixture()
def site(h):
    """Header, Footer and Pages, each 10 to 100 points. Pages is due sooner than the task."""
    parts = [part("Header"), part("Footer"), part("Pages", deadline="2031-01-05")]
    return publish_new(h, "Site", deadline=DEADLINE, auction=split(*parts))["id"]


# ---- what a bidder reads ---------------------------------------------------------------


def test_the_page_of_a_bulk_task(h, photos):
    shown = auction(h, photos)
    assert set(shown) == DETAIL_KEYS
    assert (shown["kind"], shown["units"], shown["unit"]) == ("bulk", 1000, UNIT)
    assert (shown["least_units"], shown["most_units"], shown["part_count"]) == (50, 300, None)
    assert (shown["min_points"], shown["max_points"], shown["parts"]) == (0.3, 0.5, [])
    form = shown["form"]
    assert (form["points_step"], form["ask_fewer"], form["whole_bids"]) == (0.01, True, False)
    (listed,) = auctions(h)["open"]
    assert set(listed) == LOT_KEYS
    assert listed == {key: shown[key] for key in LOT_KEYS}


def test_the_page_of_a_split_task(h, site):
    shown = auction(h, site)
    assert set(shown) == DETAIL_KEYS
    assert (shown["kind"], shown["part_count"]) == ("split", 3)
    assert (shown["units"], shown["unit"], shown["least_units"], shown["most_units"]) == (
        None, None, None, None,
    )  # fmt: skip
    # The sums of the three parts.
    assert (shown["min_points"], shown["max_points"]) == (30, 300)
    assert set(shown["parts"][0]) == {
        "id", "n", "title", "description", "deadline", "min_points", "max_points",
    }  # fmt: skip
    # A part without its own deadline has the task's.
    assert [(one["n"], one["title"], one["deadline"]) for one in shown["parts"]] == [
        (1, "Header", DEADLINE), (2, "Footer", DEADLINE), (3, "Pages", "2031-01-05"),
    ]  # fmt: skip
    form = shown["form"]
    assert (form["points_step"], form["ask_fewer"], form["whole_bids"]) == (1, False, True)
    (listed,) = auctions(h)["open"]
    assert (listed["kind"], listed["part_count"], listed["max_points"]) == ("split", 3, 300)


def test_parts_without_a_limit_have_no_sum(h):
    rule(h, "points.use_maximum", False)
    parts = [{"title": title, "min_points": 10} for title in ("Header", "Footer")]
    task_id = publish_new(h, auction=split(*parts))["id"]
    shown = auction(h, task_id)
    assert (shown["min_points"], shown["max_points"]) == (20, None)
    refused(send_bid(h, task_id, points=19), "BID_TOO_LOW", 422)
    data(send_bid(h, task_id, points=5000))


def test_the_tracker_reads_the_same_as_the_portal(h, photos, site):
    data(bid_units(h, photos, "visible", 100, 0.3))
    data(bid_parts_of(h, site, "visible", {"Header": 20}))
    for path in ("/auctions", f"/auctions/{photos}", f"/auctions/{site}"):
        mine, theirs = data(portal(h, "GET", path)), data(tracker(h, "GET", path))
        for answer in (mine, theirs):
            answer.pop("server_time")
        assert mine == theirs, path


# ---- the kind of bid -------------------------------------------------------------------


def test_each_round_takes_its_own_kind_of_bid(h, photos, site):
    single = publish_new(h)["id"]
    in_parts = publish_new(h, auction=split(whole_bids=False))["id"]
    header = part_ids(h, site)["Header"]
    quantity = {"units": 100, "unit_points": 0.3, "take_fewer": False}
    parts = {"parts": [{"part_id": header, "points": 20}]}
    for task_id, points, more in (
        (photos, 20, {}),
        (photos, None, parts),
        (site, None, quantity),
        (single, None, quantity),
        (single, None, parts),
        (in_parts, 60, {}),  # the whole, where the round does not take it
    ):
        refused(send_bid(h, task_id, points=points, **more), "BID_KIND", 422)
    assert rows(h, HouseBid) == [] and rows(h, HouseBidPart) == []
    # A refusal does not use up the one bid.
    data(send_bid(h, single))


def test_a_bid_holds_exactly_one_price(h, photos, site):
    header = {"part_id": part_ids(h, site)["Header"], "points": 20}
    for task_id, points, more in (
        (photos, None, {}),
        (photos, 20, {"units": 100, "unit_points": 0.3}),
        (photos, None, {"units": 100}),
        (photos, None, {"unit_points": 0.3}),
        (photos, None, {"units": 0, "unit_points": 0.3}),
        (photos, None, {"units": 100, "unit_points": 0.305}),
        (site, 20, {"take_fewer": True}),
        (site, 20, {"parts": [header]}),
        (site, None, {"parts": []}),
        (site, None, {"parts": [header, {**header, "points": 30}]}),
        (site, None, {"parts": [header], "proposed_deadline": "2031-01-20"}),
    ):
        assert send_bid(h, task_id, points=points, **more).status_code == 422, (points, more)
    assert rows(h, HouseBid) == []


# ---- a quantity ------------------------------------------------------------------------


def test_a_bid_on_a_quantity_is_kept_as_it_was_sent(h, photos):
    shown = data(bid_units(h, photos, "visible", 300, 0.35, take_fewer=True, proposal="Invented"))
    mine = shown["bid"]
    assert set(mine) == OWN_BID_KEYS
    assert (mine["units"], mine["unit_points"], mine["take_fewer"]) == (300, 0.35, True)
    assert (mine["points"], shown["my_bid"]["points"]) == (105, 105)
    assert (mine["won_units"], mine["won_points"], mine["parts"]) == (None, None, None)
    assert (shown["can_bid"], shown["bidder_count"]) == (False, 1)
    (row,) = bids(h, photos)
    assert (row.units, row.unit_points, row.points, row.take_fewer) == (
        300, Decimal("0.35"), Decimal(105), True,
    )  # fmt: skip


def test_the_total_is_exact_to_the_cent(h):
    task_id = publish_new(h, auction=bulk(100, 1, max_points=2))["id"]
    assert data(bid_units(h, task_id, "visible", 7, 1.15))["bid"]["points"] == 8.05


def test_the_quantity_stays_between_the_least_and_the_most(h, photos):
    assert refused(bid_units(h, photos, "visible", 49, 0.3), "UNITS_TOO_FEW", 422)["limit"] == 50
    assert refused(bid_units(h, photos, "visible", 301, 0.3), "UNITS_TOO_MANY", 422)["limit"] == 300
    assert bids(h, photos) == []
    data(bid_units(h, photos, "visible", 50, 0.3))
    add_person(h, "ana")
    data(bid_units(h, photos, "ana", 300, 0.3))


def test_without_a_most_one_person_may_ask_for_all(h):
    task_id = publish_new(h, auction=bulk(1000, 50))["id"]
    assert auction(h, task_id)["most_units"] is None
    details = refused(bid_units(h, task_id, "visible", 1001, 0.3), "UNITS_TOO_MANY", 422)
    assert details["limit"] == 1000
    data(bid_units(h, task_id, "visible", 1000, 0.3))


def test_the_price_of_one_unit_stays_inside_its_range(h, photos):
    for price, code, limit in ((0.29, "BID_TOO_LOW", 0.3), (0.51, "BID_TOO_HIGH", 0.5)):
        details = refused(bid_units(h, photos, "visible", 100, price), code, 422)
        assert (details["field"], details["limit"]) == ("unit_points", limit)
    data(bid_units(h, photos, "visible", 100, 0.3))
    add_person(h, "ana")
    data(bid_units(h, photos, "ana", 100, 0.5))


def test_a_total_over_a_million_is_refused(h):
    """Only possible where the house sets no maximum."""
    rule(h, "points.use_maximum", False)
    without = {key: value for key, value in bulk(1000, 1).items() if key != "max_points"}
    task_id = publish_new(h, auction=without)["id"]
    details = refused(bid_units(h, task_id, "visible", 1000, 1000.01), "POINTS_TOO_LARGE", 422)
    assert details["field"] == "unit_points"
    assert data(bid_units(h, task_id, "visible", 1000, 1000))["bid"]["points"] == 1_000_000


@pytest.mark.parametrize("fewer", ["asked", "always", "never"])
def test_taking_fewer_is_asked_only_where_the_house_wants_an_answer(h, photos, fewer):
    rule(h, "bulk.award_fewer", fewer)
    asked = fewer == "asked"
    assert auction(h, photos)["form"]["ask_fewer"] is asked
    if asked:
        refused(bid_units(h, photos, "visible", 100, 0.3, take_fewer=None), "FIELD_REQUIRED", 422)
        shown = data(bid_units(h, photos, "visible", 100, 0.3, take_fewer=False))
        assert shown["bid"]["take_fewer"] is False
        return
    for answer in (True, False):
        response = bid_units(h, photos, "visible", 100, 0.3, take_fewer=answer)
        refused(response, "FIELD_HIDDEN", 422)
    shown = data(bid_units(h, photos, "visible", 100, 0.3, take_fewer=None))
    assert shown["bid"]["take_fewer"] is None


# ---- parts and the whole ---------------------------------------------------------------


def test_a_bid_on_parts_is_kept_as_it_was_sent(h, site):
    ids = part_ids(h, site)
    shown = data(
        bid_parts_of(
            h, site, "visible", {"Header": 20, "Pages": 45},
            dates={"Pages": "2031-01-20"}, deadline_reason="Invented reason",
        )
    )  # fmt: skip
    mine = shown["bid"]
    assert set(mine) == OWN_BID_KEYS
    assert (mine["points"], mine["units"], mine["unit_points"]) == (65, None, None)
    assert (mine["proposed_deadline"], mine["deadline_reason"]) == (None, "Invented reason")
    assert mine["parts"] == [
        {"part_id": ids["Header"], "points": 20, "proposed_deadline": None, "won": False},
        {"part_id": ids["Pages"], "points": 45, "proposed_deadline": "2031-01-20", "won": False},
    ]
    assert len(rows(h, HouseBidPart)) == 2


def test_a_bid_on_the_whole_has_no_parts(h, site):
    mine = data(send_bid(h, site, points=150))["bid"]
    assert (mine["points"], mine["parts"]) == (150, None)
    assert rows(h, HouseBidPart) == []


def test_the_whole_stays_inside_the_sums_of_the_parts(h, site):
    assert refused(send_bid(h, site, points=29), "BID_TOO_LOW", 422)["limit"] == 30
    assert refused(send_bid(h, site, points=301), "BID_TOO_HIGH", 422)["limit"] == 300
    data(send_bid(h, site, points=30))


def test_each_part_stays_inside_its_own_range(h, site):
    ids = part_ids(h, site)
    for points, code, limit in ((9, "BID_TOO_LOW", 10), (101, "BID_TOO_HIGH", 100)):
        response = bid_parts_of(h, site, "visible", {"Header": 20, "Footer": points})
        details = refused(response, code, 422)
        assert (details["field"], details["part_id"], details["limit"]) == (
            "parts", ids["Footer"], limit,
        )  # fmt: skip
    refused(bid_parts_of(h, site, "visible", {"Header": 20.5}), "POINTS_PRECISION", 422)
    assert rows(h, HouseBid) == [] and rows(h, HouseBidPart) == []


def test_only_parts_of_this_round_can_be_priced(h, site):
    other = publish_new(h, "Other site", auction=split())["id"]
    for stranger in (part_ids(h, other)["Header"], nobody()):
        lines = [{"part_id": stranger, "points": 20}]
        details = refused(send_bid(h, site, points=None, parts=lines), "UNKNOWN_PART", 422)
        assert (details["field"], details["part_id"]) == ("parts", stranger)
    assert rows(h, HouseBid) == []


# ---- dates -----------------------------------------------------------------------------


@pytest.mark.parametrize("kind", ["a quantity", "the whole"])
def test_one_date_for_a_quantity_or_the_whole(h, photos, site, kind):
    def send(**bid):
        if kind == "a quantity":
            return bid_units(h, photos, "visible", 100, 0.3, **bid)
        return send_bid(h, site, points=60, **bid)

    refused(send(proposed_deadline="2031-01-20"), "DEADLINE_REASON_REQUIRED", 422)
    refused(send(proposed_deadline=LONG_GONE, deadline_reason="Invented"), "DEADLINE_PAST", 422)
    shown = data(send(proposed_deadline="2031-01-20", deadline_reason="Invented"))
    assert shown["bid"]["proposed_deadline"] == "2031-01-20"


def test_each_part_has_a_date_and_the_bid_one_reason(h, site):
    prices = {"Header": 20, "Pages": 30}

    def send(**dates):
        return bid_parts_of(h, site, "visible", prices, dates=dates)

    # Moved from the task's deadline, and from the part's own.
    refused(send(Header="2031-01-05"), "DEADLINE_REASON_REQUIRED", 422)
    refused(send(Pages=DEADLINE), "DEADLINE_REASON_REQUIRED", 422)
    refused(send(Header=LONG_GONE), "DEADLINE_PAST", 422)
    # The same dates as published are no change, so they need no reason.
    data(send(Header=DEADLINE, Pages="2031-01-05"))


def test_a_fixed_deadline_takes_no_date_for_a_part_either(h):
    task_id = publish_new(h, deadline=DEADLINE, auction=split(negotiable=False))["id"]
    response = bid_parts_of(
        h, task_id, "visible", {"Header": 20}, dates={"Header": "2031-01-20"},
        deadline_reason="Invented",
    )  # fmt: skip
    refused(response, "DEADLINE_NOT_NEGOTIABLE", 422)
    data(bid_parts_of(h, task_id, "visible", {"Header": 20}))


# ---- one bid, and all of it ------------------------------------------------------------


def test_one_bid_for_each_person_whatever_it_is_for(h, site):
    data(bid_parts_of(h, site, "visible", {"Header": 20}))
    refused(bid_parts_of(h, site, "visible", {"Footer": 20}), "ALREADY_BID", 409)
    refused(send_bid(h, site, points=60), "ALREADY_BID", 409)
    assert len(bids(h, site)) == 1 and len(rows(h, HouseBidPart)) == 1


def test_withdrawing_withdraws_every_part_for_good(h, site, photos):
    data(bid_parts_of(h, site, "visible", {"Header": 20, "Footer": 30}))
    shown = data(withdraw(h, site))
    assert (shown["bid"]["state"], shown["bidder_count"], shown["can_bid"]) == (
        "withdrawn", 0, False,
    )  # fmt: skip
    refused(bid_parts_of(h, site, "visible", {"Pages": 20}), "BID_WITHDRAWN", 409)
    data(bid_units(h, photos, "visible", 100, 0.3))
    data(withdraw(h, photos))
    refused(bid_units(h, photos, "visible", 200, 0.3), "BID_WITHDRAWN", 409)


def test_after_closing_no_kind_of_bid_is_taken(h, site, photos):
    close(h, site)
    close(h, photos)
    refused(bid_parts_of(h, site, "visible", {"Header": 20}), "AUCTION_CLOSED", 409)
    refused(bid_units(h, photos, "visible", 100, 0.3), "AUCTION_CLOSED", 409)
