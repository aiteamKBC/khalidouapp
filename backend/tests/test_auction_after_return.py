"""Spec 023: work that came back, before somebody has it again (contract-managers.md, "Returned work,
and comments"). Who may bid on it next does not see what it cost, and what managers write meanwhile is
not for whoever gets it, unless they say so.

"boss" is an employee and, with the account "lead", a manager of a house that lets managers bid. "admin
hr" has no part in the house and decides. The prices are unlike any other number here. Invented people
only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import time
from uuid import UUID

import pytest

from auction_manager_world import from_portal, house_only
from auction_routine_world import wide
from auction_strike_world import fail, give_to
from auction_world import (
    add_person,
    answer_share,
    ask,
    award,
    cancel,
    change_rule,
    close,
    everything,
    give,
    link_account,
    offer,
    on_board,
    person_id,
    publish,
    publish_new,
    refused,
    run,
    send_bid,
    task_of,
    tracker,
)
from test_auction_lot_sealed import numbers_in
from test_auction_tasks import dash, h, portal, rows, rule  # noqa: F401 - ``h`` is a fixture
from test_auction_veil import managers_bid, win_single  # noqa: F401 - fixtures
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import TaskActivity, TaskBidReader, TaskComment

WON, LOST = 4327, 5119
PRICES = [WON, LOST]
BIDS = "auction.managers_may_bid"


# ---- looking ---------------------------------------------------------------------------


def answers(h, actor, task_id):
    """Everything the dashboard routes of auction houses say to this account about the work."""
    found = {}
    for path in (
        "", f"/{h.house}/board", f"/{h.house}/form", f"/{h.house}/form?task_id={task_id}",
        f"/{h.house}/routines", f"/tasks/{task_id}", f"/tasks/{task_id}/bids", "/reviews",
        f"/reviews/{task_id}", "/notices", "/strikes", "/leaderboard", "/statistics",
        f"/statistics/{person_id(h, 'ana')}",
    ):  # fmt: skip
        response = dash(h, "GET", path, actor)
        assert response.status_code in {200, 404}, (path, response.text)
        found[path] = response.json()
    return found


def prices_seen(h, actor, task_id):
    seen = {path: numbers_in(answer, PRICES) for path, answer in answers(h, actor, task_id).items()}
    return {path: found for path, found in seen.items() if found}


def as_employee(h, key, task_id):
    """The same person in the portal and in the tracker."""
    seen = {}
    for side in (portal, tracker):
        for path in (
            "/status", "/work", "/auctions", f"/auctions/{task_id}", f"/tasks/{task_id}", "/points",
            "/leaderboard", "/statistics", f"/place/{task_id}",
        ):  # fmt: skip
            response = side(h, "GET", path, key=key)
            assert response.status_code in {200, 403, 404}, (path, response.text)
            if found := numbers_in(response.json(), PRICES):
                seen[side.__name__, path] = found
    return seen


def readers(h, task_id):
    names = {person.id: key for key, person in h.employees.items()}
    found = rows(h, TaskBidReader, TaskBidReader.task_id == UUID(task_id))
    return {names[row.employee_id] for row in found}


def auctioned(h):
    """ana won it with 4327 over ben's 5119, and it came back."""
    task_id = publish_new(h, auction=wide())["id"]
    win_single(h, task_id, ana=WON, ben=LOST)
    data(fail(h, task_id, "hr"))
    return task_id


def given(h):
    """Never in an auction: given to ana for 4327 points, and it came back."""
    task_id = give(h, employee="ana", points=WON, actor="hr")
    data(fail(h, task_id, "hr"))
    return task_id


WAYS = pytest.mark.parametrize("back", [auctioned, given])


# ---- sealed ----------------------------------------------------------------------------


@WAYS
def test_a_manager_who_may_bid_again_sees_the_old_price_nowhere(h, managers_bid, back):
    task_id = back(h)
    assert prices_seen(h, "lead", task_id) == {}
    assert as_employee(h, "boss", task_id) == {}
    task = task_of(h, task_id)
    assert (task["came_back"], task["points_hidden"], task["points"]) == (True, True, None)
    assert (task["returned"]["sealed"], task["returned"]["earlier"]) == (True, [])
    assert on_board(h)[task_id]["points_hidden"] is True
    # Who had it and why it came back is what a manager needs to know, and is no price.
    assert task["returned"]["person"]["id"] == person_id(h, "ana") and task["returned"]["reason"]
    assert readers(h, task_id) == set()  # looking at it sealed costs nothing

    # Somebody without a part in the house reads it all, so the walk looks in the right places.
    seen = prices_seen(h, "hr", task_id)
    assert set().union(*seen.values()) == (set(PRICES) if back is auctioned else {WON})
    assert f"/tasks/{task_id}" in seen
    theirs = task_of(h, task_id, "admin hr")
    assert (theirs["points_hidden"], theirs["returned"]["sealed"]) == (False, False)


@WAYS
def test_nor_does_one_who_signs_in_to_the_portal(h, managers_bid, back):
    house_only(h, "mia", team=True)
    task_id = back(h)
    assert prices_seen(h, "mia", task_id) == {}
    assert as_employee(h, "mia", task_id) == {}
    shown = data(from_portal(h, "GET", f"/tasks/{task_id}"))
    assert (shown["points_hidden"], shown["returned"]["sealed"]) == (True, True)

    data(run(h, task_id, "returned/open", "mia"))
    assert readers(h, task_id) == {"mia"}
    data(publish(h, task_id, "hr"))
    refused(send_bid(h, task_id, "mia"), "BIDS_READ", 409)
    # Each decides for themselves.
    data(send_bid(h, task_id, "boss"))


@WAYS
def test_opening_it_shows_the_price_and_ends_the_right_to_bid(h, managers_bid, back):
    task_id = back(h)
    opened = data(run(h, task_id, "returned/open"))
    assert (opened["id"], opened["points_hidden"], opened["returned"]["sealed"]) == (
        task_id, False, False,
    )  # fmt: skip
    known = set(PRICES) if back is auctioned else {WON}
    assert numbers_in(opened, PRICES) == known
    assert numbers_in(task_of(h, task_id), PRICES) == known
    if back is auctioned:
        assert [row["points"] for row in opened["returned"]["earlier"]] == PRICES
    assert readers(h, task_id) == {"boss"}
    (entry,) = rows(
        h, TaskActivity, TaskActivity.task_id == UUID(task_id), TaskActivity.action == "bids_read"
    )
    assert entry.admin_user_id == h.admins["lead"].id
    # Again is nothing new.
    assert run(h, task_id, "returned/open").status_code < 500
    assert readers(h, task_id) == {"boss"}

    data(publish(h, task_id, "hr"))
    refused(send_bid(h, task_id, "boss"), "BIDS_READ", 409)


@WAYS
def test_who_leaves_it_sealed_bids_when_it_is_published_again(h, managers_bid, back):
    task_id = back(h)
    task_of(h, task_id)
    data(publish(h, task_id, "hr"))
    assert prices_seen(h, "lead", task_id) == {}
    assert as_employee(h, "boss", task_id) == {}
    data(send_bid(h, task_id, "boss"))


def test_the_old_price_stays_sealed_while_the_bids_of_the_next_round_come_in(h, managers_bid):
    """Reading the new bids is the same choice, and opens the old ones with them."""
    task_id = auctioned(h)
    data(publish(h, task_id, "hr"))
    data(send_bid(h, task_id, "ben", 31))
    assert prices_seen(h, "lead", task_id) == {}
    data(run(h, task_id, "bids/read"))
    assert readers(h, task_id) == {"boss"}
    assert numbers_in(task_of(h, task_id), PRICES) == set(PRICES)
    refused(send_bid(h, task_id, "boss"), "BIDS_READ", 409)


def test_whoever_bid_on_it_cannot_open_it(h, managers_bid):
    task_id = publish_new(h, auction=wide())["id"]
    win_single(h, task_id, ana=WON, boss=LOST)
    data(fail(h, task_id, "hr"))
    assert task_of(h, task_id)["returned"]["sealed"] is False
    refused(run(h, task_id, "returned/open"), "OWN_BID", 409)
    assert WON not in numbers_in(task_of(h, task_id), PRICES)
    assert readers(h, task_id) == set()
    data(publish(h, task_id, "hr"))
    data(send_bid(h, task_id, "boss"))


@WAYS
def test_nothing_is_sealed_where_managers_do_not_bid(h, managers_bid, back):
    change_rule(h, BIDS, False)
    task_id = back(h)
    task = task_of(h, task_id)
    assert (task["points_hidden"], task["returned"]["sealed"]) == (False, False)
    assert WON in numbers_in(task, PRICES)


@WAYS
def test_nor_for_a_manager_who_takes_no_part_in_the_house(h, back):
    """The account "lead" belongs to somebody of no team here."""
    for key in ("ana", "ben"):
        add_person(h, key)
    link_account(h, "lead", "hidden")
    rule(h, BIDS, True)
    task_id = back(h)
    task = task_of(h, task_id)
    assert (task["points_hidden"], task["returned"]["sealed"]) == (False, False)
    assert WON in numbers_in(task, PRICES)


def test_it_ends_when_somebody_has_the_work_again(h, managers_bid):
    task_id = given(h)
    assert task_of(h, task_id)["points_hidden"] is True
    data(give_to(h, task_id, "ben", 40, "hr"))
    task = task_of(h, task_id)
    assert (task["points_hidden"], task["points"], task["returned"]) == (False, 40, None)


# ---- comments --------------------------------------------------------------------------


def say(h, task_id, body, who="admin lead", **more):
    """The clock of Windows can stand still for 15 ms, and what counts here is what came first."""
    time.sleep(0.02)
    sent = ask(h, who, "POST", f"/tasks/{task_id}/comments", json={"body": body, **more})
    time.sleep(0.02)
    return data(sent)


def read(h, task_id, who):
    """{comment: kept from the people on the work}, in the order shown."""
    return {one["body"]: one["private"] for one in task_of(h, task_id, who)["comments"]}


def test_what_managers_write_about_returned_work_is_not_for_the_next_person(h):
    for key in ("ana", "ben"):
        add_person(h, key)
    task_id = give(h)
    assert say(h, task_id, "BEFORE")["comment_private"] is False
    data(fail(h, task_id))
    shown = say(h, task_id, "SECRET-WALNUT")
    assert shown["comment_private"] is True
    say(h, task_id, "START-WITH-THIS", for_worker=True)
    say(h, task_id, "ALSO-SECRET", "admin hr")

    data(give_to(h, task_id, "ben"))
    assert say(h, task_id, "AFTER")["comment_private"] is False
    data(offer(h, task_id, "ana", 30, by="ben"))
    data(answer_share(h, task_id, "ana"))
    for who in ("ben", "ana"):
        assert read(h, task_id, who) == {
            "BEFORE": False, "START-WITH-THIS": False, "AFTER": False,
        }, who  # fmt: skip
        assert task_of(h, task_id, who)["comment_private"] is False
        for side in (portal, tracker):
            text = everything(data(side(h, "GET", f"/tasks/{task_id}", key=who)))
            assert "SECRET" not in text, (who, side.__name__)
    # The managers read them all, and which ones they kept.
    for who in ("admin lead", "admin hr"):
        assert read(h, task_id, who) == {
            "BEFORE": False, "SECRET-WALNUT": True, "START-WITH-THIS": False, "ALSO-SECRET": True,
            "AFTER": False,
        }, who  # fmt: skip


def test_nor_for_the_one_after_them(h):
    for key in ("ana", "ben"):
        add_person(h, key)
    task_id = give(h)
    data(fail(h, task_id))
    say(h, task_id, "FIRST-SECRET")
    data(give_to(h, task_id, "ben"))
    say(h, task_id, "TO-BEN")
    say(h, task_id, "FROM-BEN", "ben")
    data(fail(h, task_id))
    say(h, task_id, "SECOND-SECRET")
    data(give_to(h, task_id, "ana"))
    assert read(h, task_id, "ana") == {"TO-BEN": False, "FROM-BEN": False}
    assert [body for body, private in read(h, task_id, "admin lead").items() if private] == [
        "FIRST-SECRET", "SECOND-SECRET",
    ]  # fmt: skip


def test_during_an_auction_a_comment_reaches_the_winner_only_when_it_is_for_them(h):
    task_id = publish_new(h)["id"]
    assert say(h, task_id, "ABOUT-THE-BIDS")["comment_private"] is True
    say(h, task_id, "SIZES-ARE-IN-THE-FILE", for_worker=True)
    data(send_bid(h, task_id))
    close(h, task_id)
    say(h, task_id, "STILL-DECIDING")
    data(award(h, task_id, "visible"))
    assert say(h, task_id, "WELCOME")["comment_private"] is False
    assert read(h, task_id, "visible") == {"SIZES-ARE-IN-THE-FILE": False, "WELCOME": False}
    assert read(h, task_id, "admin lead") == {
        "ABOUT-THE-BIDS": True, "SIZES-ARE-IN-THE-FILE": False, "STILL-DECIDING": True,
        "WELCOME": False,
    }  # fmt: skip


def test_before_anybody_ever_had_it_a_comment_is_for_whoever_gets_it(h):
    """Nobody has it and no auction runs, and it has not come back either."""
    task_id = publish_new(h)["id"]
    cancel(h, task_id)
    assert say(h, task_id, "READ-THE-BRIEF")["comment_private"] is False
    data(give_to(h, task_id, "visible"))
    assert read(h, task_id, "visible") == {"READ-THE-BRIEF": False}


def test_an_employee_does_not_choose_who_reads(h):
    task_id = give(h)
    say(h, task_id, "MINE", "visible", for_worker=True)
    (row,) = rows(h, TaskComment, TaskComment.task_id == UUID(task_id))
    assert (row.employee_id, row.for_worker) == (h.employees["visible"].id, False)
    assert read(h, task_id, "visible") == {"MINE": False}


def test_a_sealed_manager_does_not_read_what_others_wrote_about_the_bids(h, managers_bid):
    """Being for the winner makes a comment no less about a live auction for somebody who may bid."""
    task_id = publish_new(h)["id"]
    say(h, task_id, "ABOUT-THE-BIDS", "admin hr")
    say(h, task_id, "OWN-WORDS")
    assert set(read(h, task_id, "admin lead")) == {"OWN-WORDS"}
    assert set(read(h, task_id, "admin hr")) == {"ABOUT-THE-BIDS", "OWN-WORDS"}
