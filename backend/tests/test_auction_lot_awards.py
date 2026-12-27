"""Spec 023 M4: awarding a quantity to several people (contract-m4.md, "Awarding").

The first test is the owner's own scenario (spec sections 5 and 15.6). Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import date
from decimal import Decimal
from uuid import UUID

import pytest

from auction_world import (
    PAST,
    UNIT,
    add_person,
    auction,
    award,
    award_row,
    award_units,
    bid_of,
    bid_units,
    bids,
    bulk,
    close,
    closes_in,
    comparison,
    cut_from,
    entry,
    lot_of,
    lot_row,
    on_board,
    person_id,
    piece_of,
    publish_new,
    refused,
    rounds,
    run,
    said,
    send_bid,
    set_status,
    split,
    task_of,
    task_row,
    told,
    withdraw,
)
from test_auction_rounds import MANAGED_BID_KEYS
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    new,
    portal,
    rows,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AuctionHouse, TaskAward, TaskLot, TaskNotification

DEADLINE = "2031-01-10"
RUN_ACTIONS = ("close", "extend", "cancel", "award")


def offers(h, task_id, sent):
    """``sent``: by person, (units, price of one) or (units, price, would take fewer)."""
    for key, (units, price, *fewer) in sent.items():
        if key not in h.employees:
            add_person(h, key)
        data(bid_units(h, task_id, key, units, price, take_fewer=bool(fewer and fewer[0])))


@pytest.fixture()
def photos(h):
    """1,000 photos, closed, with four bids: 100, 300, 200 and 100 of them."""
    task_id = publish_new(h, "Photos", deadline=DEADLINE, auction=bulk())["id"]
    sent = {"ana": (100, 0.3), "ben": (300, 0.35), "cara": (200, 0.4), "dan": (100, 0.45)}
    offers(h, task_id, sent)
    close(h, task_id)
    return task_id


def spec_award(h, photos):
    return data(award_units(h, photos, ("ana", 100), ("ben", 300), ("cara", 200)))


def nothing_given(h, task_id):
    assert cut_from(h, task_id) == [] and rows(h, TaskAward, TaskAward.source == "bid") == []
    assert {row.state for row in bids(h, task_id)} <= {"sent", "withdrawn"}
    assert rounds(h, task_id)[0].state != "awarded"
    assert told(h, "house_bid_won") == told(h, "house_bid_lost") == []


# ---- the owner's scenario --------------------------------------------------------------


def test_a_thousand_units_go_to_three_people_and_four_hundred_are_left(h, photos):
    shown = spec_award(h, photos)
    lot = shown["lot"]
    assert (lot["left"], lot["dropped_units"], shown["auction"]["state"]) == (400, 0, "awarded")
    assert shown["can"] == {**dict.fromkeys(RUN_ACTIONS, False), "rest": True}
    assert {
        piece["person"]["id"]: (piece["units"], piece["points"], piece["state"], piece["part_id"])
        for piece in lot["pieces"]
    } == {
        person_id(h, "ana"): (100, 30, "held", None),
        person_id(h, "ben"): (300, 105, "held", None),
        person_id(h, "cara"): (200, 80, "held", None),
    }
    assert comparison(h, photos)["lot"] == lot

    assert {row.employee_id: (row.state, row.won_units) for row in bids(h, photos)} == {
        h.employees["ana"].id: ("won", 100),
        h.employees["ben"].id: ("won", 300),
        h.employees["cara"].id: ("won", 200),
        h.employees["dan"].id: ("lost", None),
    }
    # The task on offer is still nobody's, and waits for a decision about the rest.
    assert task_row(h, photos).assignee_employee_id is None
    assert lot_row(h, photos).settled_at is None
    assert lot_row(h, photos).units == 1000


def test_each_piece_is_an_ordinary_task_of_its_winner(h, photos):
    spec_award(h, photos)
    piece = piece_of(h, photos, "ben")
    task = task_of(h, piece)
    assert (task["title"], task["meaning"], task["points"]) == ("Photos", "held", 105)
    assert (task["holder"]["id"], task["auction"], task["parts"]) == (person_id(h, "ben"), None, [])
    assert task["lot"] == {
        "kind": "single", "units": 300, "unit": UNIT, "left": None, "parts": None,
        "from": {"task_id": photos, "title": "Photos", "n": None, "of": None, "units": 1000},
    }  # fmt: skip
    can = task["can"]
    assert (can["edit"], can["assign"], can["publish"], can["rest"]) == (True, True, False, False)

    row = award_row(h, piece)
    assert (row.source, row.agreed_points, row.choice_reason) == ("bid", Decimal(105), None)
    assert str(row.bid_id) == bid_of(h, photos, "ben")["id"]

    theirs = task_of(h, piece, "ben")
    # They cannot open the task it was cut from, so its id is left out.
    assert theirs["lot"]["from"]["task_id"] is None
    assert (theirs["lot"]["units"], theirs["lot"]["from"]["units"]) == (300, 1000)
    (card,) = data(portal(h, "GET", "/work", key="ben"))["cards"]
    assert (card["id"], card["lot"]) == (piece, theirs["lot"])
    refused(portal(h, "GET", f"/tasks/{photos}", key="ben"), "TASK_NOT_FOUND", 404)
    refused(portal(h, "GET", f"/tasks/{piece}", key="ana"), "TASK_NOT_FOUND", 404)


def test_the_board_shows_the_pieces_and_what_is_left(h, photos):
    spec_award(h, photos)
    board = on_board(h)
    assert len(board) == 4
    card = board[photos]
    assert (card["meaning"], card["auction"], card["lot"]["left"]) == ("auction", None, 400)
    (house,) = data(dash(h, "GET", ""))["houses"]
    assert (house["counts"]["auction"], house["counts"]["held"]) == (1, 3)
    # The rounds are over: what waits now is the rest, and that is not a round.
    assert (house["open_auctions"], house["waiting_decisions"]) == (0, 0)


def test_when_every_unit_is_given_the_task_leaves_the_board_and_the_counts(h):
    task_id = publish_new(h, auction=bulk(300))["id"]
    offers(h, task_id, {"ana": (100, 0.3), "ben": (200, 0.3)})
    close(h, task_id)
    shown = data(award_units(h, task_id, ("ana", 100), ("ben", 200)))
    assert (shown["lot"]["left"], shown["can"]["rest"]) == (0, False)
    assert lot_row(h, task_id).settled_at is not None
    assert set(on_board(h)) == set(cut_from(h, task_id))
    (house,) = data(dash(h, "GET", ""))["houses"]
    assert (house["counts"]["auction"], house["counts"]["held"]) == (0, 2)

    # Readable, and nothing about it can change.
    task = task_of(h, task_id)
    for closed in ("edit", "assign", "publish", "run_auction", "rest"):
        assert task["can"][closed] is False, closed
    renamed = dash(h, "PATCH", f"/tasks/{task_id}", json={"title": "Changed"})
    refused(renamed, "TASK_SETTLED", 409)
    body = {"employee_id": person_id(h, "ana"), "points": 5}
    for response in (
        run(h, task_id, "assign", **body),
        run(h, task_id, "publish", **bulk(300)),
    ):
        assert 400 <= response.status_code < 500, response.text
    assert (task_row(h, task_id).name, len(rounds(h, task_id))) == ("Invented lot", 1)


# ---- comparing -------------------------------------------------------------------------


def test_bids_are_compared_by_the_price_of_one_unit(h):
    """Ben asks for the most points in all and is still the cheapest."""
    task_id = publish_new(h, auction=bulk())["id"]
    offers(h, task_id, {"ana": (100, 0.4), "ben": (300, 0.35, True), "cara": (50, 0.35)})
    shown = comparison(h, task_id)["bids"]
    assert all(set(bid) == MANAGED_BID_KEYS for bid in shown)
    by_person = {bid["person"]["id"]: bid for bid in shown}
    ana, ben = by_person[person_id(h, "ana")], by_person[person_id(h, "ben")]
    assert shown[-1] == ana
    assert (ben["units"], ben["unit_points"], ben["points"], ben["take_fewer"]) == (
        300, 0.35, 105, True,
    )  # fmt: skip
    assert (ben["won_units"], ben["won_points"], ben["parts"]) == (None, None, None)
    assert {key: bid["lowest"] for key, bid in by_person.items()} == {
        person_id(h, "ana"): False, person_id(h, "ben"): True, person_id(h, "cara"): True,
    }  # fmt: skip


def test_the_room_under_the_open_task_limit(h, photos):
    assert bid_of(h, photos, "ana")["room"] is None
    rule(h, "work.max_open_tasks", 2)
    new(h, "Already mine", employee="ana")
    assert (bid_of(h, photos, "ana")["room"], bid_of(h, photos, "ben")["room"]) == (1, 2)


# ---- how many each gets ----------------------------------------------------------------


# 500 photos and three bids of 200. By rule: what the third person gets, by their own answer.
FEWER = [
    ("asked", True, 100), ("asked", False, 0),
    ("always", None, 100),
    ("never", None, 0),
]  # fmt: skip


@pytest.mark.parametrize(("setting", "agreed", "third"), FEWER)
def test_the_last_person_gets_the_rest_only_as_the_house_decided(h, setting, agreed, third):
    rule(h, "bulk.award_fewer", setting)
    task_id = publish_new(h, auction=bulk(500))["id"]
    for key in ("ana", "ben", "cara"):
        add_person(h, key)
        answer = agreed if key == "cara" else None if setting != "asked" else False
        data(bid_units(h, task_id, key, 200, 0.3, take_fewer=answer))
    close(h, task_id)
    assert lot_of(h, task_id)["rules"]["award_fewer"] == setting
    first = (("ana", 200), ("ben", 200))
    # Never more than there is.
    refused(award_units(h, task_id, *first, ("cara", 200)), "AWARD_CHANGED", 409)
    if third:
        refused(award_units(h, task_id, *first, ("cara", 99)), "AWARD_CHANGED", 409)
        data(award_units(h, task_id, *first, ("cara", third)))
        assert award_row(h, piece_of(h, task_id, "cara")).agreed_points == Decimal(30)
        assert lot_of(h, task_id)["left"] == 0
    else:
        refused(award_units(h, task_id, *first, ("cara", 100)), "AWARD_CHANGED", 409)
        nothing_given(h, task_id)
        data(award_units(h, task_id, *first))
        assert lot_of(h, task_id)["left"] == 100
    assert sum(row.units for row in rows(h, TaskLot, TaskLot.from_task_id == UUID(task_id))) <= 500


def test_the_order_of_accepting_decides_who_gets_fewer(h):
    task_id = publish_new(h, auction=bulk(300))["id"]
    offers(h, task_id, {"ana": (200, 0.3, True), "ben": (200, 0.3, False)})
    close(h, task_id)
    # Ben accepted last would get 100, and did not agree to that.
    refused(award_units(h, task_id, ("ana", 200), ("ben", 100)), "AWARD_CHANGED", 409)
    nothing_given(h, task_id)
    data(award_units(h, task_id, ("ben", 200), ("ana", 100)))
    assert {row.won_units for row in bids(h, task_id)} == {200, 100}
    anas = bid_of(h, task_id, "ana")
    assert (anas["units"], anas["points"], anas["won_units"], anas["won_points"]) == (
        200, 60, 100, 30,
    )  # fmt: skip


def test_nobody_is_given_another_number_than_the_screen_showed(h, photos):
    for units in (99, 101, 300):
        refused(award_units(h, photos, ("ana", units)), "AWARD_CHANGED", 409)
    nothing_given(h, photos)
    anas = bid_of(h, photos, "ana")["id"]
    for picks in ([], [{"bid_id": anas, "units": 0}], [{"bid_id": anas, "units": 100}] * 2):
        assert run(h, photos, "award-units", picks=picks).status_code == 422


# ---- reasons ---------------------------------------------------------------------------


def test_passing_over_a_cheaper_bid_needs_a_reason(h, photos):
    # Ana asked for less per photo than Ben and was not accepted.
    refused(award_units(h, photos, ("ben", 300)), "CHOICE_REASON_REQUIRED", 409)
    nothing_given(h, photos)
    data(award_units(h, photos, ("ben", 300), choice_reason="Invented choice"))
    assert award_row(h, piece_of(h, photos, "ben")).choice_reason == "Invented choice"


def test_the_reason_is_a_rule_of_the_house(h, photos):
    rule(h, "award.reason_for_non_lowest", False)
    data(award_units(h, photos, ("dan", 100)))


@pytest.mark.parametrize("why", ["withdrawn", "left the company", "full"])
def test_a_cheaper_bid_that_could_not_win_needs_no_reason(h, why):
    task_id = publish_new(h, auction=bulk())["id"]
    offers(h, task_id, {"ana": (100, 0.3), "ben": (300, 0.35)})
    if why == "withdrawn":
        data(withdraw(h, task_id, "ana"))
    close(h, task_id)
    if why == "left the company":
        set_status(h, "ana")
    elif why == "full":
        rule(h, "work.max_open_tasks", 1)
        rule(h, "work.limit_action", "block")
        new(h, "Already mine", employee="ana")
    data(award_units(h, task_id, ("ben", 300)))


def test_a_full_bidder_needs_a_reason_kept_on_that_piece_only(h, photos):
    rule(h, "work.max_open_tasks", 1)
    new(h, "Already mine", employee="ben")
    picks = (("ana", 100), ("ben", 300))
    details = refused(award_units(h, photos, *picks), "LIMIT_REASON_REQUIRED", 409)
    assert (details["people"], details["limit"]) == ([person_id(h, "ben")], 1)
    nothing_given(h, photos)
    data(award_units(h, photos, *picks, over_limit_reason="Invented limit"))
    assert award_row(h, piece_of(h, photos, "ben")).over_limit_reason == "Invented limit"
    assert award_row(h, piece_of(h, photos, "ana")).over_limit_reason is None


def test_a_full_bidder_is_refused_where_the_house_blocks(h, photos):
    rule(h, "work.max_open_tasks", 1)
    rule(h, "work.limit_action", "block")
    new(h, "Already mine", employee="ben")
    response = award_units(h, photos, ("ana", 100), ("ben", 300), over_limit_reason="Invented")
    refused(response, "OPEN_TASK_LIMIT", 409)
    nothing_given(h, photos)


# ---- when nothing may be awarded -------------------------------------------------------


def test_the_same_guards_as_for_one_winner(h):
    task_id = publish_new(h, auction=bulk())["id"]
    offers(h, task_id, {"ana": (100, 0.3), "ben": (100, 0.3), "cara": (100, 0.3)})
    refused(award_units(h, task_id, ("ana", 100)), "AUCTION_STILL_OPEN", 409)
    data(withdraw(h, task_id, "ben"))
    closes_in(h, task_id, PAST)
    refused(award_units(h, task_id, ("ana", 100), ("ben", 100)), "BID_NOT_AVAILABLE", 409)
    set_status(h, "cara")
    refused(award_units(h, task_id, ("ana", 100), ("cara", 100)), "NOT_IN_HOUSE", 409)
    # One refusal refuses the whole award.
    nothing_given(h, task_id)
    with h.factory() as db:
        db.get(AuctionHouse, h.house).status = "archived"
        db.commit()
    refused(award_units(h, task_id, ("ana", 100)), "HOUSE_ARCHIVED", 409)
    nothing_given(h, task_id)


def test_a_bid_of_another_task_cannot_win_this_one(h, photos):
    other = publish_new(h, "Other", auction=bulk())["id"]
    data(bid_units(h, other, "ana", 100, 0.3))
    close(h, other)
    stranger = {"bid_id": bid_of(h, other, "ana")["id"], "units": 100}
    refused(run(h, photos, "award-units", picks=[stranger]), "BID_NOT_AVAILABLE", 409)
    nothing_given(h, photos)


def test_each_kind_of_task_has_its_own_award(h, photos):
    bid_id = bid_of(h, photos, "ana")["id"]
    refused(award(h, photos, "ana"), "BID_KIND", 409)
    in_parts = [{"part_id": bid_id, "bid_id": bid_id}]
    refused(run(h, photos, "award-parts", picks=in_parts), "BID_KIND", 409)
    nothing_given(h, photos)
    for terms in (None, split()):
        other = publish_new(h, "Other", auction=terms)["id"]
        data(send_bid(h, other, "visible", 40))
        close(h, other)
        refused(award_units(h, other, ("visible", 1)), "BID_KIND", 409)


def test_a_repeated_award_gives_nothing_out_twice(h, photos):
    chosen = [
        {"bid_id": bid_of(h, photos, key)["id"], "units": units}
        for key, units in (("ana", 100), ("ben", 300))
    ]
    data(run(h, photos, "award-units", picks=chosen))
    before = cut_from(h, photos)
    # The same press again, and another manager's page from before.
    refused(run(h, photos, "award-units", picks=chosen), "AUCTION_ENDED", 409)
    refused(award_units(h, photos, ("cara", 200), actor="hr"), "AUCTION_ENDED", 409)
    assert cut_from(h, photos) == before
    assert (len(rows(h, TaskAward)), lot_of(h, photos)["left"]) == (2, 600)


# ---- dates and news --------------------------------------------------------------------


def test_the_date_a_winner_proposed_is_the_deadline_of_their_piece(h):
    task_id = publish_new(h, deadline=DEADLINE, auction=bulk())["id"]
    add_person(h, "ana")
    late = {"proposed_deadline": "2031-02-01", "deadline_reason": "Invented"}
    data(bid_units(h, task_id, "ana", 100, 0.3, **late))
    offers(h, task_id, {"ben": (100, 0.3)})
    close(h, task_id)
    data(award_units(h, task_id, ("ana", 100), ("ben", 100)))
    assert task_row(h, piece_of(h, task_id, "ana")).deadline == date(2031, 2, 1)
    assert task_row(h, piece_of(h, task_id, "ben")).deadline == date(2031, 1, 10)
    # Nobody else learns the date from the task on offer.
    assert task_row(h, task_id).deadline == date(2031, 1, 10)
    assert auction(h, task_id, "ben")["deadline"] == DEADLINE


def test_each_winner_is_told_once_what_they_won_and_losers_only_that_it_ended(h, photos):
    spec_award(h, photos)
    assert told(h, "house_bid_won") == ["ana", "ben", "cara"]
    assert told(h, "house_bid_lost") == ["dan"]
    (message,) = said(h, "house_bid_won", "ben")
    assert "300" in message and "105" in message
    won = rows(h, TaskNotification, TaskNotification.notification_type == "house_bid_won")
    opens = {row.employee_id: str(row.task_id) for row in won}
    assert opens[h.employees["ben"].id] == piece_of(h, photos, "ben")
    (message,) = said(h, "house_bid_lost", "dan")
    for secret in ("100", "300", "200", "400", "Fixture ben"):
        assert secret not in message


def test_the_record_holds_units_and_people_and_no_price(h, photos):
    spec_award(h, photos)
    text = entry(h, photos, "units_awarded")
    assert "600" in text or all(units in text for units in ("100", "300", "200"))
    for price in ("0.3", "0.35", "0.4", "105"):
        assert price not in text
