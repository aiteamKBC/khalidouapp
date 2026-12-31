"""Spec 023 M4: awarding a split task part by part, or whole (contract-m4.md, "Awarding").

The site has three parts. "ana" and "ben" price parts, "cara" bids 150 on the whole. The first test is
the owner's scenario (spec section 15.7). Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import date
from uuid import UUID

import pytest

from auction_world import (
    accept,
    add_person,
    auction,
    award,
    award_parts,
    award_row,
    bid_of,
    bid_parts_of,
    bids,
    close,
    comparison,
    cut_from,
    entry,
    hand_in,
    held_by,
    ledger,
    lot_of,
    lot_row,
    nobody,
    on_board,
    part,
    part_ids,
    person_id,
    piece_of,
    publish_new,
    refused,
    rounds,
    run,
    said,
    send_bid,
    split,
    task_of,
    task_row,
    told,
)
from test_auction_tasks import h, new, portal, rows, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import HouseBidPart, TaskAward, TaskLot

DEADLINE = "2031-01-10"
PRICES = {
    "ana": {"Header": 35, "Footer": 30, "Pages": 90},
    "ben": {"Header": 40, "Footer": 20},
}


def site_of(h, prices=PRICES, whole=150, **changes):
    """A closed round on Header, Footer and Pages. Pages is due sooner than the task."""
    parts = [part("Header"), part("Footer"), part("Pages", deadline="2031-01-05")]
    task_id = publish_new(h, "Site", deadline=DEADLINE, auction=split(*parts, **changes))["id"]
    for key in ("ana", "ben", "cara"):
        if key not in h.employees:
            add_person(h, key)
    for key, lines in prices.items():
        data(bid_parts_of(h, task_id, key, lines))
    if whole:
        data(send_bid(h, task_id, "cara", whole))
    close(h, task_id)
    return task_id


@pytest.fixture()
def site(h):
    return site_of(h)


CHEAPEST = {"Header": "ana", "Footer": "ben", "Pages": "ana"}  # 35 + 20 + 90 = 145


def piece_for(h, task_id, title):
    """The id of the piece made of one part."""
    (row,) = rows(h, TaskLot, TaskLot.part_id == UUID(part_ids(h, task_id)[title]))
    return str(row.task_id)


def nothing_given(h, task_id):
    assert cut_from(h, task_id) == [] and rows(h, TaskAward, TaskAward.source == "bid") == []
    assert {row.state for row in bids(h, task_id)} == {"sent"}
    assert not any(row.won for row in rows(h, HouseBidPart))
    assert rounds(h, task_id)[0].state == "closed"


# ---- part by part ----------------------------------------------------------------------


def test_each_part_goes_to_the_bid_chosen_for_it(h, site):
    shown = data(award_parts(h, site, CHEAPEST))
    lot = shown["lot"]
    ids = part_ids(h, site)
    assert (lot["left"], shown["auction"]["state"], shown["can"]["rest"]) == (0, "awarded", False)
    assert [one["decided"] for one in lot["parts"]] == ["given"] * 3
    found = {piece["part_id"]: piece for piece in lot["pieces"]}
    assert {
        title: (found[ids[title]]["person"]["id"], found[ids[title]]["points"]) for title in ids
    } == {
        "Header": (person_id(h, "ana"), 35),
        "Footer": (person_id(h, "ben"), 20),
        "Pages": (person_id(h, "ana"), 90),
    }
    assert {piece["units"] for piece in lot["pieces"]} == {None}
    states = {row.employee_id: row.state for row in bids(h, site)}
    assert states == {
        h.employees["ana"].id: "won", h.employees["ben"].id: "won", h.employees["cara"].id: "lost",
    }  # fmt: skip
    # Settled: the pieces carry the work.
    assert lot_row(h, site).settled_at is not None
    assert set(on_board(h)) == set(cut_from(h, site))


def test_a_part_is_a_task_with_its_own_title_place_and_points(h, site):
    data(award_parts(h, site, CHEAPEST))
    pages = piece_for(h, site, "Pages")
    task = task_of(h, pages)
    assert (task["title"], task["points"], task["meaning"], task["parts"]) == (
        "Pages", 90, "held", [],
    )  # fmt: skip
    assert task["lot"] == {
        "kind": "single", "units": None, "unit": None, "left": None, "parts": None,
        "from": {"task_id": site, "title": "Site", "n": 3, "of": 3, "units": None},
    }  # fmt: skip
    theirs = task_of(h, pages, "ana")["lot"]["from"]
    assert theirs == {"task_id": None, "title": "Site", "n": 3, "of": 3, "units": None}
    cards = data(portal(h, "GET", "/work", key="ana"))["cards"]
    assert {card["title"] for card in cards} == {"Header", "Pages"}


def test_a_bidder_on_several_parts_may_win_only_some(h, site):
    data(award_parts(h, site, CHEAPEST))
    mine = auction(h, site, "ana")["bid"]
    ids = part_ids(h, site)
    assert {line["part_id"]: line["won"] for line in mine["parts"]} == {
        ids["Header"]: True, ids["Footer"]: False, ids["Pages"]: True,
    }  # fmt: skip
    assert (mine["state"], mine["points"], mine["won_points"], mine["won_units"]) == (
        "won", 155, 125, None,
    )  # fmt: skip
    assert bid_of(h, site, "ana")["won_points"] == 125


def test_parts_not_given_are_left(h):
    site = site_of(h, {"ben": {"Header": 40, "Footer": 20}}, whole=None)
    shown = data(award_parts(h, site, {"Footer": "ben"}))
    assert (shown["lot"]["left"], shown["can"]["rest"]) == (2, True)
    assert [one["decided"] for one in shown["lot"]["parts"]] == [None, "given", None]
    assert lot_row(h, site).settled_at is None
    assert (on_board(h)[site]["lot"]["left"], on_board(h)[site]["lot"]["parts"]) == (2, 3)


def test_the_deadline_is_the_bidders_then_the_parts_then_the_tasks(h):
    site = publish_new(
        h, deadline=DEADLINE,
        auction=split(part("Header"), part("Footer"), part("Pages", deadline="2031-01-05")),
    )["id"]  # fmt: skip
    data(
        bid_parts_of(
            h, site, "visible", {"Header": 20, "Footer": 20, "Pages": 20},
            dates={"Header": "2031-02-01"}, deadline_reason="Invented",
        )
    )  # fmt: skip
    close(h, site)
    data(award_parts(h, site, dict.fromkeys(("Header", "Footer", "Pages"), "visible")))
    assert {title: task_row(h, piece_for(h, site, title)).deadline for title in part_ids(h, site)} == {
        "Header": date(2031, 2, 1), "Footer": date(2031, 1, 10), "Pages": date(2031, 1, 5),
    }  # fmt: skip


def test_one_notice_for_each_winner_with_all_they_won(h, site):
    data(award_parts(h, site, CHEAPEST))
    assert (told(h, "house_bid_won"), told(h, "house_bid_lost")) == (["ana", "ben"], ["cara"])
    (message,) = said(h, "house_bid_won", "ana")
    assert "125" in message
    (message,) = said(h, "house_bid_lost", "cara")
    assert not any(word in message for word in ("145", "Fixture ana", "Header"))


# ---- reasons ---------------------------------------------------------------------------


def test_a_part_given_to_a_dearer_bid_needs_a_reason(h, site):
    dearer = {**CHEAPEST, "Header": "ben"}
    refused(award_parts(h, site, dearer), "CHOICE_REASON_REQUIRED", 409)
    nothing_given(h, site)
    data(award_parts(h, site, dearer, choice_reason="Invented choice"))
    assert award_row(h, piece_for(h, site, "Header")).choice_reason == "Invented choice"


def test_all_the_parts_for_more_than_a_bid_on_the_whole_need_a_reason(h):
    site = site_of(h, whole=144)
    refused(award_parts(h, site, CHEAPEST), "CHOICE_REASON_REQUIRED", 409)
    nothing_given(h, site)
    # Two parts are no comparison with the whole.
    data(award_parts(h, site, {"Header": "ana", "Footer": "ben"}))


def test_the_whole_for_more_than_the_cheapest_parts_needs_a_reason(h, site):
    refused(award(h, site, "cara"), "CHOICE_REASON_REQUIRED", 409)  # 150 against 145
    nothing_given(h, site)
    data(award(h, site, "cara", choice_reason="Invented choice"))
    assert award_row(h, site).choice_reason == "Invented choice"


def test_the_whole_needs_no_reason_while_a_part_has_no_bid(h):
    """Then the parts make no full price to compare with."""
    site = site_of(h, {"ben": {"Header": 40, "Footer": 20}})
    data(award(h, site, "cara"))


def test_a_lower_bid_on_the_whole_asks_for_a_reason(h):
    site = publish_new(h, auction=split())["id"]
    for key, points in (("ana", 140), ("ben", 150)):
        add_person(h, key)
        data(send_bid(h, site, key, points))
    close(h, site)
    refused(award(h, site, "ben"), "CHOICE_REASON_REQUIRED", 409)
    data(award(h, site, "ana"))


# ---- won whole -------------------------------------------------------------------------


def test_won_whole_it_is_held_as_one_task(h):
    site = site_of(h, whole=140)
    task = data(award(h, site, "cara"))
    assert (task["id"], task["meaning"], task["points"]) == (site, "held", 140)
    assert task["holder"]["id"] == person_id(h, "cara")
    assert (task["lot"]["kind"], [one["title"] for one in task["parts"]]) == (
        "split", ["Header", "Footer", "Pages"],
    )  # fmt: skip
    assert task["can"]["rest"] is False
    assert cut_from(h, site) == [] and lot_row(h, site).settled_at is None
    shown = comparison(h, site)
    assert (shown["lot"]["pieces"], shown["can"]["rest"]) == ([], False)
    assert {row.employee_id: row.state for row in bids(h, site)} == {
        h.employees["ana"].id: "lost", h.employees["ben"].id: "lost", h.employees["cara"].id: "won",
    }  # fmt: skip
    # The winner sees the parts as a list, delivers once and is paid once.
    assert [one["n"] for one in task_of(h, site, "cara")["parts"]] == [1, 2, 3]
    assert set(on_board(h)) == {site}
    data(hand_in(h, site, "cara"))
    data(accept(h, site))
    assert ledger(h, site) == {"cara": 140}


def test_work_won_whole_can_be_given_to_someone_else(h):
    site = site_of(h, whole=140)
    data(award(h, site, "cara"))
    body = {"employee_id": person_id(h, "ben"), "points": 100}
    data(run(h, site, "assign", **body))
    assert held_by(h, site) == "ben"


# ---- the open-task limit ---------------------------------------------------------------


def limited(h, action):
    """Three open tasks are allowed. "ana" holds one, and is the only bidder on each part."""
    site = site_of(h, {"ana": {"Header": 20, "Footer": 20, "Pages": 20}}, whole=None)
    rule(h, "work.max_open_tasks", 3)
    rule(h, "work.limit_action", action)
    new(h, "Already mine", employee="ana")
    return site


ALL_TO_ANA = {"Header": "ana", "Footer": "ana", "Pages": "ana"}


def test_the_parts_of_one_award_count_towards_the_limit(h):
    site = limited(h, "warn")
    assert bid_of(h, site, "ana")["room"] == 2
    details = refused(award_parts(h, site, ALL_TO_ANA), "LIMIT_REASON_REQUIRED", 409)
    assert details["people"] == [person_id(h, "ana")]
    nothing_given(h, site)
    data(award_parts(h, site, ALL_TO_ANA, over_limit_reason="Invented limit"))
    # Kept where the limit was passed: on the third piece.
    kept = {title: award_row(h, piece_for(h, site, title)).over_limit_reason for title in ALL_TO_ANA}
    assert kept == {"Header": None, "Footer": None, "Pages": "Invented limit"}


def test_the_parts_that_still_fit_need_no_reason(h):
    site = limited(h, "warn")
    data(award_parts(h, site, {"Header": "ana", "Footer": "ana"}))


def test_a_house_that_blocks_gives_only_what_fits(h):
    site = limited(h, "block")
    response = award_parts(h, site, ALL_TO_ANA, over_limit_reason="Invented limit")
    refused(response, "OPEN_TASK_LIMIT", 409)
    nothing_given(h, site)
    data(award_parts(h, site, {"Header": "ana", "Footer": "ana"}))
    assert lot_of(h, site)["left"] == 1


# ---- refusals --------------------------------------------------------------------------


def test_a_bid_wins_only_a_part_it_priced(h, site):
    refused(award_parts(h, site, {"Pages": "ben"}), "BID_KIND", 409)
    bens, header = bid_of(h, site, "ben")["id"], part_ids(h, site)["Header"]
    for part_id, bid_id, code, status in (
        (nobody(), bens, "UNKNOWN_PART", 422),
        (header, nobody(), "BID_NOT_AVAILABLE", 409),
    ):
        picks = [{"part_id": part_id, "bid_id": bid_id}]
        refused(run(h, site, "award-parts", picks=picks), code, status)
    nothing_given(h, site)


def test_a_bid_on_the_whole_wins_no_single_part_and_the_reverse(h, site):
    refused(award_parts(h, site, {"Header": "cara"}), "BID_KIND", 409)
    refused(award(h, site, "ana"), "BID_KIND", 409)
    units = [{"bid_id": bid_of(h, site, "cara")["id"], "units": 1}]
    refused(run(h, site, "award-units", picks=units), "BID_KIND", 409)
    nothing_given(h, site)


def test_one_part_has_one_winner(h, site):
    header = part_ids(h, site)["Header"]
    picks = [{"part_id": header, "bid_id": bid_of(h, site, key)["id"]} for key in ("ana", "ben")]
    assert run(h, site, "award-parts", picks=picks).status_code == 422
    nothing_given(h, site)


def test_a_repeated_award_gives_no_part_out_twice(h, site):
    data(award_parts(h, site, {"Header": "ana"}))
    before = cut_from(h, site)
    refused(award_parts(h, site, {"Header": "ana"}), "AUCTION_ENDED", 409)
    refused(award_parts(h, site, {"Footer": "ben"}, actor="hr"), "AUCTION_ENDED", 409)
    refused(award(h, site, "cara", choice_reason="Invented"), "AUCTION_ENDED", 409)
    assert cut_from(h, site) == before and len(before) == 1
    assert piece_of(h, site, "ana") == before[0]


def test_while_bidding_is_open_no_part_is_given(h):
    site = publish_new(h, auction=split())["id"]
    data(bid_parts_of(h, site, "visible", {"Header": 20}))
    refused(award_parts(h, site, {"Header": "visible"}), "AUCTION_STILL_OPEN", 409)


def test_the_record_holds_parts_and_people_and_no_price(h, site):
    data(award_parts(h, site, CHEAPEST))
    text = entry(h, site, "parts_awarded")
    for price in ("35", "90", "145", "155"):
        assert price not in text
