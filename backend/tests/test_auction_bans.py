"""Spec 023 M6: what a ban stops, and what it does not (contract-m6.md, "The ban").

``ban`` gives three strikes, the default limit. Prices are the ones of the award tests of M2 and M4, so
that each expected answer can be compared with the same award without a ban. Invented people only.
"""

# ruff: noqa: F811 - fixtures are imported by name
from decimal import Decimal

import pytest

from auction_routine_world import bid_and_win
from auction_strike_world import (
    ban,
    bans,
    company_rule,
    fail,
    give_to,
    lift,
    second_house,
    standing,
)
from auction_world import (
    SOON,
    add_person,
    answer_share,
    auction,
    auctions,
    award,
    award_parts,
    award_units,
    bid_of,
    bid_parts,
    bid_parts_of,
    bid_units,
    bids,
    bulk,
    cancel,
    close,
    closes_in,
    comparison,
    cut_from,
    finish_piece,
    give,
    held_by,
    in_force,
    ledger,
    link_account,
    lot as lot_body,
    minute,
    offer,
    person_id,
    piece_of,
    publish_new,
    refused,
    rest,
    rounds,
    send_bid,
    split,
    stored_files,
    task_of,
    told,
    tracker,
    withdraw,
)
from test_auction_lot_awards import photos  # noqa: F401 - a fixture
from test_auction_part_awards import CHEAPEST, piece_for, site_of
from test_auction_rounds import three_bidders
from test_auction_tasks import dash, h, portal, rule, send_task  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401

PLAN = ("plan.txt", b"invented plan", "text/plain")


def row_of(h, task_id, key):
    """(banned, set aside, lowest) of one bid in the comparison."""
    row = bid_of(h, task_id, key)
    return row["banned"], row["set_aside"], row["lowest"]


def nothing_given(h, task_id):
    assert held_by(h, task_id) is None and cut_from(h, task_id) == []
    assert {row.state for row in bids(h, task_id)} == {"sent"}
    assert rounds(h, task_id)[0].state == "closed"


# ---- bidding ---------------------------------------------------------------------------


def on_one_task(h):
    task_id = publish_new(h)["id"]
    return task_id, lambda **more: send_bid(h, task_id, "visible", 20, **more)


def on_a_quantity(h):
    task_id = publish_new(h, auction=bulk(300, 1))["id"]
    return task_id, lambda **more: bid_units(h, task_id, "visible", 100, 0.4, **more)


def on_parts(h):
    task_id = publish_new(h, auction=split())["id"]
    return task_id, lambda **more: bid_parts_of(h, task_id, "visible", {"Header": 20}, **more)


@pytest.mark.parametrize("kind", [on_one_task, on_a_quantity, on_parts])
def test_a_banned_person_sends_no_bid(h, tmp_path, kind):
    task_id, send = kind(h)
    ban(h, "visible")
    before = stored_files(tmp_path)
    refused(send(files=[PLAN]), "BANNED", 403)
    assert bids(h, task_id) == [] and stored_files(tmp_path) == before
    assert auction(h, task_id)["can_bid"] is False
    data(lift(h, "visible"))
    assert auction(h, task_id)["can_bid"] is True
    data(send())


@pytest.mark.parametrize("kind", [on_one_task, on_a_quantity, on_parts])
def test_nor_changes_the_one_they_sent_but_may_withdraw_it(h, kind):
    task_id, send = kind(h)
    data(send(proposal="Sent before"))
    ban(h, "visible")
    refused(send(proposal="Sent after"), "BANNED", 403)
    (row,) = bids(h, task_id)
    assert (row.state, row.proposal) == ("sent", "Sent before")
    shown = auction(h, task_id)
    assert (shown["can_withdraw"], shown["bid"]["proposal"]) == (True, "Sent before")
    data(withdraw(h, task_id))
    assert bids(h, task_id)[0].state == "withdrawn"
    refused(send(), "BANNED", 403)


def test_in_every_house_and_from_the_tracker_too(h):
    theirs = send_task(h, lot_body("There"), house=second_house(h), actor="empty")
    lots = [publish_new(h)["id"], data(theirs, 201)["id"]]
    ban(h, "visible")
    for task_id in lots:
        refused(send_bid(h, task_id), "BANNED", 403)
        parts = bid_parts(20)
        refused(tracker(h, "POST", f"/auctions/{task_id}/bid", files=parts), "BANNED", 403)


def test_open_auctions_stay_readable(h):
    add_person(h, "ana")
    task_id = publish_new(h, description="Invented text")["id"]

    def waiting(key):
        return data(portal(h, "GET", "/status", key=key))["auction_count"]

    assert (waiting("visible"), waiting("ana")) == (1, 1)
    ban(h, "visible")
    for page in (auction(h, task_id), data(tracker(h, "GET", f"/auctions/{task_id}"))):
        assert (page["description"], page["state"], page["can_bid"]) == ("Invented text", "open", False)
    (listed,) = auctions(h)["open"]
    assert (listed["task_id"], listed["can_bid"]) == (task_id, False)
    assert (waiting("visible"), waiting("ana")) == (0, 1)
    assert auction(h, task_id, "ana")["can_bid"] is True
    # The page that says why.
    assert standing(h)["banned_since"] and standing(h, "ana") is None


def test_notices_of_auctions_leave_them_out(h):
    add_person(h, "ana")
    before = publish_new(h, "Before the ban")["id"]
    ban(h, "visible")
    after = publish_new(h, "After the ban")["id"]
    assert told(h, "house_auction_opened") == ["ana", "ana", "visible"]
    for task_id in (before, after):
        closes_in(h, task_id, SOON)
    minute(h, times=2)
    assert told(h, "house_auction_closing") == ["admin lead"] * 2 + ["ana"] * 2


# ---- bids sent before: one task --------------------------------------------------------


@pytest.fixture()
def lot(h):
    """Closed, with "low" at 15, "mid" at 20 and "high" at 30. Then "low" is banned."""
    task_id = three_bidders(h)
    ban(h, "low")
    return task_id


def test_a_bid_sent_before_the_ban_is_set_aside(h, lot):
    assert len(comparison(h, lot)["bids"]) == 3
    assert row_of(h, lot, "low") == (True, True, False)
    assert row_of(h, lot, "mid") == (False, False, True)  # the lowest of those that count
    assert row_of(h, lot, "high") == (False, False, False)
    assert bid_of(h, lot, "low")["points"] == 15  # still there to read
    response = award(h, lot, "low", choice_reason="Invented", over_limit_reason="Invented")
    refused(response, "BIDDER_BANNED", 409)
    nothing_given(h, lot)
    data(award(h, lot, "mid"))  # nothing cheaper was passed over
    assert held_by(h, lot) == "mid"


def test_it_counts_again_when_the_ban_is_lifted_before_the_award(h, lot):
    data(lift(h, "low"))
    assert row_of(h, lot, "low") == (False, False, True)
    assert row_of(h, lot, "mid") == (False, False, False)
    refused(award(h, lot, "mid"), "CHOICE_REASON_REQUIRED", 409)
    data(award(h, lot, "low"))
    assert held_by(h, lot) == "low"


def test_a_company_may_let_such_bids_count(h, lot):
    company_rule(h, "strikes.open_bids", "count")
    assert row_of(h, lot, "low") == (True, False, True)
    refused(award(h, lot, "mid"), "CHOICE_REASON_REQUIRED", 409)
    data(award(h, lot, "low"))
    assert held_by(h, lot) == "low"


def test_with_strikes_off_no_bid_is_set_aside(h, lot):
    company_rule(h, "strikes.enabled", False)
    assert row_of(h, lot, "low") == (False, False, True)
    data(award(h, lot, "low"))


def test_the_ban_is_asked_at_the_award_and_not_only_when_the_page_opened(h):
    task_id = three_bidders(h)
    seen = bid_of(h, task_id, "low")["id"]
    ban(h, "low")
    response = dash(h, "POST", f"/tasks/{task_id}/award", json={"bid_id": seen})
    refused(response, "BIDDER_BANNED", 409)
    nothing_given(h, task_id)


# ---- a quantity ------------------------------------------------------------------------


def test_units_go_past_a_banned_bidder(h, photos):
    """Without the ban "ana", at 0.30 the cheapest, could not be passed over without a reason."""
    ban(h, "ana")
    assert row_of(h, photos, "ana") == (True, True, False)
    assert row_of(h, photos, "ben") == (False, False, True)
    picks = (("ana", 100), ("ben", 300))
    refused(award_units(h, photos, *picks, choice_reason="Invented"), "BIDDER_BANNED", 409)
    nothing_given(h, photos)
    data(award_units(h, photos, ("ben", 300)))
    piece = piece_of(h, photos, "ben")
    assert float(task_of(h, piece)["points"]) == 105  # 300 x 0.35


@pytest.mark.parametrize("why", ["lifted", "counts"])
def test_units_of_a_bidder_who_counts_again(h, photos, why):
    ban(h, "ana")
    if why == "lifted":
        data(lift(h, "ana"))
    else:
        company_rule(h, "strikes.open_bids", "count")
    assert row_of(h, photos, "ana") == (why == "counts", False, True)
    refused(award_units(h, photos, ("ben", 300)), "CHOICE_REASON_REQUIRED", 409)
    data(award_units(h, photos, ("ana", 100), ("ben", 300)))
    assert held_by(h, piece_of(h, photos, "ana")) == "ana"


# ---- a split task ----------------------------------------------------------------------


def test_parts_go_to_the_cheapest_who_counts(h):
    """Header: ana 35, ben 40. With "ana" banned, ben's is the cheapest."""
    site = site_of(h)
    ban(h, "ana")
    chosen = {"Header": "ana", "Footer": "ben"}
    refused(award_parts(h, site, chosen, choice_reason="Invented"), "BIDDER_BANNED", 409)
    nothing_given(h, site)
    data(award_parts(h, site, {"Header": "ben", "Footer": "ben"}))
    assert held_by(h, piece_for(h, site, "Header")) == "ben"


def test_the_whole_is_not_compared_with_parts_that_do_not_count(h):
    """150 for the whole against 35 + 20 + 90 = 145 needs a reason. Without ana nobody does Pages, so
    the parts make no full price."""
    site = site_of(h)
    refused(award(h, site, "cara"), "CHOICE_REASON_REQUIRED", 409)
    ban(h, "ana")
    data(award(h, site, "cara"))
    assert held_by(h, site) == "cara"


def test_the_parts_are_not_compared_with_a_whole_that_does_not_count(h):
    """144 for the whole is less than 145 for the parts."""
    site = site_of(h, whole=144)
    refused(award_parts(h, site, CHEAPEST), "CHOICE_REASON_REQUIRED", 409)
    ban(h, "cara")
    assert row_of(h, site, "cara") == (True, True, False)
    refused(award(h, site, "cara", choice_reason="Invented"), "BIDDER_BANNED", 409)
    nothing_given(h, site)
    data(award_parts(h, site, CHEAPEST))


@pytest.mark.parametrize("why", ["lifted", "counts"])
def test_a_part_of_a_bidder_who_counts_again(h, why):
    site = site_of(h)
    ban(h, "ana")
    if why == "lifted":
        data(lift(h, "ana"))
    else:
        company_rule(h, "strikes.open_bids", "count")
    dearer = {**CHEAPEST, "Header": "ben"}
    refused(award_parts(h, site, dearer), "CHOICE_REASON_REQUIRED", 409)
    data(award_parts(h, site, CHEAPEST))
    assert held_by(h, piece_for(h, site, "Header")) == "ana"


# ---- what stays possible ---------------------------------------------------------------


def test_work_already_held_goes_on_to_its_points(h):
    won, given = publish_new(h)["id"], give(h)
    bid_and_win(h, won, "visible", visible=20)
    ban(h, "visible")
    for task_id in (won, given):
        assert held_by(h, task_id) == "visible"
        finish_piece(h, task_id, "visible")
    assert (ledger(h, won), ledger(h, given)) == ({"visible": 20}, {"visible": 55})
    assert data(portal(h, "GET", "/points"))["balance"] == 75


def test_a_manager_may_still_give_them_work(h):
    add_person(h, "ana")
    ban(h, "visible")
    members = data(dash(h, "GET", f"/{h.house}/form"))["members"]
    assert {one["id"]: one["banned"] for one in members} == {
        person_id(h, "visible"): True, person_id(h, "ana"): False,
    }  # fmt: skip
    assert held_by(h, give(h)) == "visible"
    task_id = give(h, employee="ana")
    data(give_to(h, task_id, "visible"))
    assert held_by(h, task_id) == "visible"

    top = publish_new(h, auction=bulk(100, 1))["id"]
    cancel(h, top)
    body = {"employee_id": person_id(h, "visible"), "units": 100, "unit_points": 0.3}
    data(rest(h, top, "assign", left=100, **body))
    assert held_by(h, piece_of(h, top, "visible")) == "visible"


def test_and_colleagues_may_still_ask_them_to_help(h):
    add_person(h, "ana")
    ban(h, "visible")
    task_id = give(h, employee="ana")
    data(offer(h, task_id, "visible", 30, by="ana"))
    data(answer_share(h, task_id, "visible"))
    assert in_force(h, task_id) == {"visible": 30}
    finish_piece(h, task_id, "ana")
    # 30% of 55 is 16.5.
    assert ledger(h, task_id) == {"ana": 38.5, "visible": 16.5}


def test_work_that_came_back_says_who_of_the_bidders_is_banned(h, lot):
    data(award(h, lot, "mid"))
    ban(h, "mid")
    data(fail(h, lot))
    shown = task_of(h, lot)["returned"]
    assert (shown["strikes"], shown["banned"]) == (3, True)
    assert [row["banned"] for row in shown["earlier"]] == [True, True, False]
    data(give_to(h, lot, "low"))  # a manager's own decision


# ---- a manager with a ban as employee --------------------------------------------------


@pytest.fixture()
def boss(h):
    """"boss" runs the house with the account "lead", in a house that lets managers bid."""
    add_person(h, "ana")
    add_person(h, "boss")
    link_account(h, "lead", "boss")
    rule(h, "auction.managers_may_bid", True)


def test_a_manager_who_is_banned_bids_no_more_than_anyone(h, boss):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "boss", 20))
    second = publish_new(h, "Second")["id"]
    ban(h, "boss")
    refused(send_bid(h, second, "boss"), "BANNED", 403)
    refused(send_bid(h, task_id, "boss", 15), "BANNED", 403)
    assert auction(h, second, "boss")["can_bid"] is False
    data(send_bid(h, task_id, "ana", 30))
    data(dash(h, "POST", f"/tasks/{task_id}/auction/close", "hr"))
    theirs = data(dash(h, "GET", f"/tasks/{task_id}/bids", "hr"))["bids"]
    assert {row["points"]: (row["set_aside"], row["lowest"]) for row in theirs} == {
        20: (True, False), 30: (False, True),
    }  # fmt: skip


def test_a_ban_opens_no_bids_to_them(h, boss):
    """It may be lifted, so they still are someone who may bid, until they choose to read."""
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "ana", 20))
    ban(h, "boss")

    def compared():
        shown = comparison(h, task_id)
        return shown["viewer"], [row["points"] for row in shown["bids"]]

    assert compared() == ("may_bid", [])
    data(dash(h, "POST", f"/tasks/{task_id}/bids/read"))
    assert compared() == ("reader", [20])
    data(lift(h, "boss"))
    refused(send_bid(h, task_id, "boss", 15), "BIDS_READ", 409)


def test_a_bid_of_their_own_that_is_set_aside_still_makes_them_a_bidder(h, boss):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "boss", 20))
    data(send_bid(h, task_id, "ana", 30))
    ban(h, "boss")
    shown = comparison(h, task_id)
    assert (shown["viewer"], [row["points"] for row in shown["bids"]]) == ("bidder", [20])
    refused(dash(h, "POST", f"/tasks/{task_id}/auction/close"), "OWN_BID", 409)


def test_but_still_runs_the_house(h, boss):
    ban(h, "boss")
    task_id = give(h, employee="ana")
    data(give_to(h, task_id, "ana", 60, reason="Invented"))
    finish_piece(h, task_id, "ana")
    assert ledger(h, task_id) == {"ana": 60}


def test_the_ban_belongs_to_the_person_and_nobody_else(h):
    add_person(h, "ana")
    task_id = publish_new(h)["id"]
    ban(h, "visible")
    data(send_bid(h, task_id, "ana", 20))
    close(h, task_id)
    data(award(h, task_id, "ana"))
    assert [row.strikes for row in bans(h)] == [3]
    assert bids(h, task_id)[0].points == Decimal(20)
