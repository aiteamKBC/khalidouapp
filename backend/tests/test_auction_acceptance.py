"""Spec 023, section 15: the acceptance scenarios 1 to 9, from the first request to the last, as the
people they are about. Scenarios 10 to 17 are in ``test_auction_acceptance_work.py``.

Every step goes over HTTP, as the dashboard ("owner" and "hr" are admins, "lead" and "empty" managers) or
as the portal and the tracker (employees). The texts in quotation marks are the spec's own. Expected
figures were worked out by hand. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import pytest

from auction_routine_world import again, bid_and_win, bulk_range, do_work, next_form, routine, start
from auction_world import (
    add_person,
    add_team,
    answer_share,
    auction,
    auctions,
    award,
    award_parts,
    award_units,
    bid_parts_of,
    bid_units,
    bulk,
    close,
    comparison,
    cut_from,
    employee_of,
    everything,
    hand_in,
    held_by,
    in_force,
    ledger,
    lot_of,
    offer,
    piece_of,
    publish_new,
    refused,
    rest,
    said,
    send_bid,
    split,
    task_of,
    terms,
    titles,
    told,
    tracker,
    withdraw,
)
from test_auction_tasks import dash, h, portal  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401


def new_house(h, name, teams, managers):
    """An admin creates it."""
    body = {
        "name": {"en": name, "ar": ""},
        "team_ids": [str(team) for team in teams],
        "manager_ids": [employee_of(h, key) for key in managers],
    }
    return data(dash(h, "POST", "", "owner", json=body), 201)["id"]


@pytest.fixture()
def three(h):
    """AI, Design, and AI + Design. "aila" is in the AI team and "dina" is a designer."""
    ai, design = add_team(h, "AI"), add_team(h, "Design")
    add_person(h, "aila", team=ai)
    add_person(h, "dina", team=design)
    h.design = str(design)
    h.three = {
        "AI house": new_house(h, "AI house", [ai], ["lead"]),
        "Design house": new_house(h, "Design house", [design], ["empty"]),
        "Shared house": new_house(h, "Shared house", [ai, design], ["lead", "empty"]),
    }
    return h.three


def houses_of(h, who):
    """The names of the houses on this person's screen."""
    account = who.removeprefix("admin ")
    if account != who:
        shown = data(dash(h, "GET", "", account))["houses"]
    else:
        shown = data(portal(h, "GET", "/work", key=who))["houses"]
        assert data(tracker(h, "GET", "/work", key=who))["houses"] == shown
    return {house["name"]["en"] for house in shown}


def test_1_who_sees_which_house(h, three):
    """1. "Three houses: AI, Design, AI + Design. A member of the AI team sees AI and AI + Design; a
    designer sees Design and AI + Design; an admin sees all."""
    assert houses_of(h, "aila") == {"AI house", "Shared house"}
    assert houses_of(h, "dina") == {"Design house", "Shared house"}
    for admin in ("admin owner", "admin hr"):
        assert houses_of(h, admin) >= set(three), admin
    # Managers see their own, someone of no house none of them, another company nothing.
    assert houses_of(h, "admin empty") == {"Design house", "Shared house"}
    assert houses_of(h, "hidden") == set()
    assert houses_of(h, "admin foreign") == set()

    # And the auctions in them.
    for name, house in three.items():
        body = {"title": f"Lot of {name}", "auction": terms()}
        sent = [("task", (None, everything(body)))]
        data(dash(h, "POST", f"/{house}/tasks", "owner", files=sent), 201)
    assert set(titles(auctions(h, "aila")["open"])) == {"Lot of AI house", "Lot of Shared house"}
    assert set(titles(auctions(h, "dina")["open"])) == {"Lot of Design house", "Lot of Shared house"}
    assert auctions(h, "hidden")["open"] == []


def test_2_a_task_narrowed_to_one_team(h, three):
    """2. "A task narrowed to the Design team in the shared house is invisible to AI members."""
    task_id = publish_new(
        h, "Only for designers", house=three["Shared house"],
        auction=terms(audience="teams", team_ids=[h.design]),
    )["id"]  # fmt: skip
    assert titles(auctions(h, "dina")["open"]) == ["Only for designers"]
    data(send_bid(h, task_id, "dina"))

    assert (auctions(h, "aila")["open"], auctions(h, "aila")["past"]) == ([], [])
    for side in (portal, tracker):
        assert side(h, "GET", f"/auctions/{task_id}", key="aila").status_code == 404
        assert side(h, "GET", f"/tasks/{task_id}", key="aila").status_code == 404
    refused(send_bid(h, task_id, "aila"), "AUCTION_NOT_FOUND", 404)
    # Told to designers only.
    assert "aila" not in told(h, "house_auction_opened")
    assert "dina" in told(h, "house_auction_opened")


@pytest.fixture()
def pair(h):
    add_person(h, "ana")
    add_person(h, "ben")


def test_3_sealed_and_final(h, pair):
    """3. "Sealed bid: two bidders each see "2 competing" and neither sees the other's bid. A second bid,
    and a bid after withdrawal, are refused."""
    task_id = publish_new(h, auction=terms(max_points=90000))["id"]
    data(send_bid(h, task_id, "ana", 43217, proposal="ANA-PROPOSAL"))
    data(send_bid(h, task_id, "ben", 38653, proposal="BEN-PROPOSAL"))
    for key, own, other in (("ana", "ANA", "BEN"), ("ben", "BEN", "ANA")):
        page = auction(h, task_id, key)
        assert page["bidder_count"] == 2
        assert data(tracker(h, "GET", f"/auctions/{task_id}", key=key))["bidder_count"] == 2
        text = everything([page, auctions(h, key)])
        assert f"{own}-PROPOSAL" in text and f"{other}-PROPOSAL" not in text
        assert ("38653" if key == "ana" else "43217") not in text
        assert h.employees["ben" if key == "ana" else "ana"].name not in text
        # The comparison is for managers.
        path = f"/api/v1/auction-houses/tasks/{task_id}/bids"
        headers = {"Authorization": "Bearer invented"}
        assert h.client.get(path, headers=headers).status_code == 401

    refused(send_bid(h, task_id, "ana", 20), "ALREADY_BID", 409)
    data(withdraw(h, task_id, "ana"))
    refused(send_bid(h, task_id, "ana", 20), "BID_WITHDRAWN", 409)
    assert auction(h, task_id, "ben")["bidder_count"] == 1


def test_4_the_minimum_and_the_maximum(h, pair):
    """4. "A bid below the minimum or above the maximum is refused."""
    task_id = publish_new(h, auction=terms(min_points=10, max_points=50))["id"]
    assert refused(send_bid(h, task_id, "ana", 9), "BID_TOO_LOW", 422)["limit"] == 10
    assert refused(send_bid(h, task_id, "ana", 51), "BID_TOO_HIGH", 422)["limit"] == 50
    assert auction(h, task_id, "ana")["bid"] is None  # refused is not sent: they may still bid
    data(send_bid(h, task_id, "ana", 10))
    data(send_bid(h, task_id, "ben", 50))


def test_5_a_bid_that_is_not_the_lowest(h, pair):
    """5. "Manager awards a non-lowest bid: refused without a reason, accepted with one. Both bidders are
    notified of the result."""
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "ana", 20))
    data(send_bid(h, task_id, "ben", 30))
    close(h, task_id)
    refused(award(h, task_id, "ben"), "CHOICE_REASON_REQUIRED", 409)
    assert held_by(h, task_id) is None and told(h, "house_bid_won") == []

    data(award(h, task_id, "ben", choice_reason="QUILL: a better plan"))
    assert held_by(h, task_id) == "ben"
    assert "ben" in told(h, "house_bid_won")
    assert told(h, "house_bid_lost") == ["ana"]
    # Who lost learns neither who won, nor for how much, nor why.
    (message,) = said(h, "house_bid_lost", "ana")
    text = everything([message, auction(h, task_id, "ana")])
    assert "QUILL" not in text and h.employees["ben"].name not in text and "30" not in message


def test_6_a_bulk_task(h, pair):
    """6. "Bulk: 1,000 units, three accepted bids of 100, 300 and 200; 400 remain and are re-auctioned as a
    smaller lot."""
    add_person(h, "cara")
    task_id = publish_new(h, "Photos", auction=bulk(1000))["id"]
    data(bid_units(h, task_id, "ana", 100, 0.4))
    data(bid_units(h, task_id, "ben", 300, 0.3))
    data(bid_units(h, task_id, "cara", 200, 0.35))
    close(h, task_id)
    data(award_units(h, task_id, ("ben", 300), ("cara", 200), ("ana", 100)))
    for key, units, points in (("ana", 100, 40), ("ben", 300, 90), ("cara", 200, 70)):
        piece = task_of(h, piece_of(h, task_id, key), key)
        assert (piece["lot"]["units"], piece["points"]) == (units, points), key

    assert lot_of(h, task_id)["left"] == 400
    before = set(cut_from(h, task_id))
    data(rest(h, task_id, "relist", left=400, **bulk_range()))
    (smaller,) = set(cut_from(h, task_id)) - before
    page = auction(h, smaller, "visible")
    assert (page["state"], page["units"]) == ("open", 400)
    assert lot_of(h, task_id)["left"] == 0
    # It is an auction like any other, also for someone who has a piece.
    data(bid_units(h, smaller, "ana", 400, 0.3))
    close(h, smaller)
    data(award_units(h, smaller, ("ana", 400)))
    (piece,) = cut_from(h, smaller)
    assert (held_by(h, piece), task_of(h, piece, "ana")["points"]) == ("ana", 120)


def test_7_a_split_task(h, pair):
    """7. "Split: one whole-task bid and separate bids per part; the manager awards part by part."""
    add_person(h, "cara")
    task_id = publish_new(h, "Website", auction=split())["id"]
    data(send_bid(h, task_id, "ana", 120))
    data(bid_parts_of(h, task_id, "ben", {"Header": 30, "Footer": 20}))
    data(bid_parts_of(h, task_id, "cara", {"Pages": 60}))
    close(h, task_id)
    assert len(comparison(h, task_id)["bids"]) == 3  # side by side
    # 30 + 20 + 60 = 110, less than the 120 for the whole.
    data(award_parts(h, task_id, {"Header": "ben", "Footer": "ben", "Pages": "cara"}))
    won = sorted((held_by(h, one), task_of(h, one)["points"]) for one in cut_from(h, task_id))
    assert won == [("ben", 20), ("ben", 30), ("cara", 60)]
    assert told(h, "house_bid_lost") == ["ana"]
    assert {"ben", "cara"} <= set(told(h, "house_bid_won"))


def test_8_a_routine_task(h):
    """8. "Routine: three versions; statistics show each version and the total."""
    first, routine_id = start(h, description="Same as ever")
    bid_and_win(h, first, "visible", visible=20)
    do_work(h, first, "visible")
    form = data(next_form(h, routine_id))
    assert (form["routine"]["number"], form["description"]) == (2, "Same as ever")
    second = again(h, routine_id, 2)
    bid_and_win(h, second, "ana", ana=30, visible=40)
    do_work(h, second, "ana")
    third = again(h, routine_id, 3)
    bid_and_win(h, third, "visible", visible=25)
    do_work(h, third, "visible")

    shown = routine(h, routine_id)
    assert [
        (one["number"], one["points"], one["bids"], [who["id"] for who in one["people"]])
        for one in sorted(shown["versions"], key=lambda one: one["number"])
    ] == [
        (1, 20, 1, [str(h.employees["visible"].id)]),
        (2, 30, 2, [str(h.employees["ana"].id)]),
        (3, 25, 1, [str(h.employees["visible"].id)]),
    ]
    totals = shown["totals"]
    # 20 + 30 + 25 = 75, over three.
    assert (totals["finished"], totals["points"], totals["average_points"]) == (3, 75, 25)


def test_9_a_helper_declines(h, pair):
    """9. "Helper declines his share; the winner's shares must be set again."""
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "visible", 40))
    close(h, task_id)
    data(award(h, task_id, "visible"))
    data(offer(h, task_id, "ana", 30))
    data(answer_share(h, task_id, "ana", "decline", reason="No time"))
    assert "visible" in told(h, "house_share_answered")
    assert in_force(h, task_id) == {}
    # The winner has to settle it before the work can be handed in.
    refused(hand_in(h, task_id), "SHARES_NOT_SETTLED", 409)

    data(portal(h, "DELETE", f"/shares/{task_id}/offers/{h.employees['ana'].id}"))
    data(offer(h, task_id, "ben", 25))
    data(answer_share(h, task_id, "ben"))
    data(hand_in(h, task_id))
    review = data(dash(h, "GET", f"/reviews/{task_id}"))
    seen = {"submission_id": review["submissions"][-1]["id"], "step_id": review["chain"][-1]["id"]}
    data(dash(h, "POST", f"/reviews/{task_id}/accept", json=seen))
    assert ledger(h, task_id) == {"visible": 30, "ben": 10}  # 75% and 25% of 40
