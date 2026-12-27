"""Spec 023 M3: helpers and their shares (contract-m3.md, "Exact points" and "Shares").

"visible" holds work of 55 points; "ana" and "ben" are members of the house who may help.
Expected answers are written by hand from the contract. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from uuid import UUID

import pytest

from auction_world import (
    accept,
    add_person,
    answer_share,
    award_row,
    change_rule,
    everything,
    fix,
    give,
    hand_in,
    in_force,
    ledger,
    link_account,
    nobody,
    offer,
    offer_on,
    on_ticket,
    open_ticket,
    person_id,
    queue,
    refused,
    review,
    said,
    set_shares,
    set_status,
    share,
    take_back,
    task_of,
    told,
    tracker,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    new,
    payload,
    portal,
    rows,
    rule,
    send_task,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AuditLog, TaskActivity, TaskAwardShare

NOTE = {"file": ("note.txt", b"invented", "text/plain")}


@pytest.fixture()
def work(h):
    """The id of the work, with two people who may help."""
    add_person(h, "ana", name="Zephyrina Quillfeather")
    add_person(h, "ben", name="Barnaby Oxtail")
    return give(h, checklist=["Step"])


def board(h, task_id):
    return data(portal(h, "GET", f"/shares/{task_id}"))


def line(h, shares, key):
    return next(one for one in shares["helpers"] if one["person"]["id"] == person_id(h, key))


def card(h, who):
    (found,) = data(portal(h, "GET", "/work", key=who))["cards"]
    return found


def assign(h, task_id, key, points):
    body = {"employee_id": person_id(h, key), "points": points}
    return dash(h, "POST", f"/tasks/{task_id}/assign", json=body)


def seen_offer(h, task_id, key):
    """What the helper has on the screen, to send later."""
    shown = offer_on(h, task_id, key)["share"]
    return {"share_id": shown["id"], "points": shown["points"]}


def send_answer(h, task_id, key, body, action="accept"):
    return portal(h, "POST", f"/offers/{task_id}/{action}", key=key, json=body)


# ---- offering --------------------------------------------------------------------------


def test_an_offer_waits_for_the_helper_and_counts_only_when_accepted(h, work):
    shown = data(offer(h, work, "ana", 30, job="Invented part"))
    assert set(shown) == {"task", "house", "shares", "rules", "people", "can_change"}
    assert shown["task"] == {"id": work, "title": "Invented task", "deadline": None}
    assert shown["rules"] == {
        "max_people": None, "keep_percent": 10, "must_accept": True, "manager_approves": False,
    }  # fmt: skip
    asked = line(h, shown["shares"], "ana")
    assert asked["now"] is None
    assert set(asked["offer"]) == {"id", "percent", "points", "job", "state", "reason"}
    assert (asked["offer"]["percent"], asked["offer"]["points"]) == (30, 16.5)
    assert (asked["offer"]["job"], asked["offer"]["state"]) == ("Invented part", "waiting")
    assert in_force(h, work) == {}
    refused(portal(h, "GET", f"/tasks/{work}", key="ana"), "TASK_NOT_FOUND", 404)

    offers = data(answer_share(h, work, "ana"))
    assert (offers["waiting"], offers["items"][0]["share"]["state"]) == (0, "accepted")
    assert in_force(h, work) == {"ana": 30}
    settled = line(h, board(h, work)["shares"], "ana")
    assert (settled["now"]["points"], settled["offer"]) == (16.5, None)


def test_the_people_who_can_be_asked_are_the_other_members(h, work):
    names = {person["name"] for person in board(h, work)["people"]}
    assert names == {"Zephyrina Quillfeather", "Barnaby Oxtail"}


def test_the_offer_shows_who_asks_and_every_exact_figure(h, work):
    share(h, work, "ben", 10)
    data(offer(h, work, "ana", 30))
    offers = data(portal(h, "GET", "/offers", key="ana"))
    assert set(offers) == {"waiting", "items"} and offers["waiting"] == 1
    (item,) = offers["items"]
    assert set(item) == {"task", "house", "from", "share", "now", "shares", "sent_at"}
    assert item["from"]["id"] == person_id(h, "visible")
    assert (item["share"]["percent"], item["share"]["points"], item["now"]) == (30, 16.5, None)
    assert (item["shares"]["total"], item["shares"]["hidden"]) == (55, False)
    assert line(h, item["shares"], "ben")["now"]["points"] == 5.5


def test_only_the_holder_shares(h, work):
    share(h, work, "ana", 30)
    for key in ("ana", "ben", "hidden"):
        assert portal(h, "GET", f"/shares/{work}", key=key).status_code == 404, key
        assert offer(h, work, "ben", 10, by=key).status_code == 404, key
        assert take_back(h, work, "ana", by=key).status_code == 404, key
    assert in_force(h, work) == {"ana": 30}


def test_a_helper_is_an_active_member_and_never_the_holder(h, work):
    set_status(h, "ben")
    for key in ("visible", "hidden", "foreign", "ben"):
        refused(offer(h, work, key, 10), "NOT_IN_HOUSE", 422)
        refused(set_shares(h, work, {key: 10}), "NOT_IN_HOUSE", 422)
    body = {"offers": [{"employee_id": nobody(), "percent": 10}]}
    refused(portal(h, "POST", f"/shares/{work}/offers", json=body), "NOT_IN_HOUSE", 422)
    assert rows(h, TaskAwardShare) == []


def test_a_house_may_not_allow_helpers(h, work):
    rule(h, "helpers.allowed", False)
    assert board(h, work)["can_change"] is False
    assert task_of(h, work, "visible")["can"]["share"] is False
    assert 400 <= offer(h, work, "ana", 30).status_code < 500  # the contract names no code
    assert rows(h, TaskAwardShare) == []


# ---- room ------------------------------------------------------------------------------


def test_the_winner_keeps_the_least_the_house_asks_for(h, work):
    assert refused(offer(h, work, "ana", 91), "SHARES_TOO_LARGE", 422)["most"] == 90
    data(offer(h, work, "ana", 90))
    change = {"employee_id": person_id(h, "ben"), "percent": 1}
    refused(
        portal(h, "POST", f"/shares/{work}/offers", json={"offers": [change]}),
        "SHARES_TOO_LARGE", 422,
    )  # fmt: skip


def test_too_much_in_one_request_saves_none_of_it(h, work):
    offers = [{"employee_id": person_id(h, key), "percent": 50} for key in ("ana", "ben")]
    refused(
        portal(h, "POST", f"/shares/{work}/offers", json={"offers": offers}),
        "SHARES_TOO_LARGE", 422,
    )  # fmt: skip
    assert rows(h, TaskAwardShare) == []


def test_the_larger_of_the_present_share_and_the_offer_takes_the_room(h, work):
    share(h, work, "ana", 50)
    data(offer(h, work, "ana", 20))  # not accepted, so 50 may still stand
    refused(offer(h, work, "ben", 41), "SHARES_TOO_LARGE", 422)
    data(offer(h, work, "ben", 40))
    data(take_back(h, work, "ben"))
    data(offer(h, work, "ana", 60))
    refused(offer(h, work, "ben", 31), "SHARES_TOO_LARGE", 422)
    data(offer(h, work, "ben", 30))


def test_a_declined_offer_takes_no_room(h, work):
    data(offer(h, work, "ana", 80))
    data(answer_share(h, work, "ana", "decline"))
    data(offer(h, work, "ben", 90))


def test_the_number_of_helpers_counts_like_the_room(h, work):
    rule(h, "helpers.max_people", 1)
    data(offer(h, work, "ana", 10))
    assert refused(offer(h, work, "ben", 10), "TOO_MANY_HELPERS", 422)["limit"] == 1
    data(answer_share(h, work, "ana", "decline"))
    data(offer(h, work, "ben", 10))
    data(answer_share(h, work, "ben"))
    data(offer(h, work, "ben", 0))  # still a helper until they agree to leave
    refused(offer(h, work, "ana", 10), "TOO_MANY_HELPERS", 422)
    data(answer_share(h, work, "ben"))
    data(offer(h, work, "ana", 10))


# ---- answering -------------------------------------------------------------------------


def test_other_figures_than_the_present_ones_are_never_accepted(h, work):
    data(offer(h, work, "ana", 30))
    first = seen_offer(h, work, "ana")
    refused(answer_share(h, work, "ana", points=16), "OFFER_CHANGED", 409)
    refused(answer_share(h, work, "ana", share_id=nobody()), "OFFER_CHANGED", 409)
    data(offer(h, work, "ana", 20))
    refused(send_answer(h, work, "ana", first), "OFFER_CHANGED", 409)
    refused(
        send_answer(h, work, "ana", {"share_id": first["share_id"]}, "decline"),
        "OFFER_CHANGED", 409,
    )  # fmt: skip
    assert in_force(h, work) == {}
    data(answer_share(h, work, "ana"))
    # Answered once: the row waits no longer.
    refused(answer_share(h, work, "ana"), "OFFER_CHANGED", 409)
    refused(answer_share(h, work, "ana", "decline"), "OFFER_CHANGED", 409)
    assert in_force(h, work) == {"ana": 20}


def test_nobody_answers_for_someone_else(h, work):
    data(offer(h, work, "ana", 30))
    data(offer(h, work, "ben", 10))
    anas = seen_offer(h, work, "ana")
    refused(send_answer(h, work, "ben", anas), "OFFER_CHANGED", 409)
    for key in ("hidden", "visible"):
        assert send_answer(h, work, key, anas).status_code in {404, 409}, key
    assert in_force(h, work) == {}


def test_a_declined_offer_keeps_its_reason_until_the_winner_settles_it(h, work):
    data(offer(h, work, "ana", 30))
    data(answer_share(h, work, "ana", "decline", reason="Invented reason"))
    declined = line(h, board(h, work)["shares"], "ana")["offer"]
    assert (declined["state"], declined["reason"]) == ("declined", "Invented reason")
    refused(hand_in(h, work), "SHARES_NOT_SETTLED", 409)
    assert board(h, work)["shares"]["helpers"] != []
    assert data(take_back(h, work, "ana"))["shares"]["helpers"] == []
    data(hand_in(h, work))


def test_taking_back_ends_the_offer_and_never_the_present_share(h, work):
    data(offer(h, work, "ana", 30))
    seen = seen_offer(h, work, "ana")
    data(take_back(h, work, "ana"))
    refused(send_answer(h, work, "ana", seen), "OFFER_CHANGED", 409)
    refused(take_back(h, work, "ana"), "SHARE_NOT_FOUND", 404)
    share(h, work, "ana", 30)
    refused(take_back(h, work, "ana"), "SHARE_NOT_FOUND", 404)
    data(offer(h, work, "ana", 20))
    data(take_back(h, work, "ana"))
    assert in_force(h, work) == {"ana": 30}


# ---- changing a share ------------------------------------------------------------------


def test_the_old_share_stays_until_the_new_one_is_accepted(h, work):
    share(h, work, "ana", 30)
    data(offer(h, work, "ana", 20))
    both = line(h, board(h, work)["shares"], "ana")
    assert (both["now"]["percent"], both["offer"]["percent"]) == (30, 20)
    item = offer_on(h, work, "ana")
    assert (item["now"]["points"], item["share"]["points"]) == (16.5, 11)
    assert card(h, "ana")["mine"] == {"role": "helper", "percent": 30, "points": 16.5}
    assert card(h, "visible")["mine"]["points"] == 38.5

    data(answer_share(h, work, "ana"))
    assert in_force(h, work) == {"ana": 20}
    assert card(h, "ana")["mine"]["points"] == 11
    assert sorted(row.state for row in rows(h, TaskAwardShare)) == ["accepted", "ended"]


def test_declining_a_change_keeps_the_old_share(h, work):
    share(h, work, "ana", 30)
    data(offer(h, work, "ana", 20))
    data(answer_share(h, work, "ana", "decline"))
    assert in_force(h, work) == {"ana": 30}
    refused(hand_in(h, work), "SHARES_NOT_SETTLED", 409)
    data(take_back(h, work, "ana"))
    data(hand_in(h, work))


def test_the_same_share_again_is_refused_but_another_job_is_a_change(h, work):
    data(offer(h, work, "ana", 30, job="One"))
    data(answer_share(h, work, "ana"))
    refused(offer(h, work, "ana", 30, job="One"), "SHARE_SAME", 422)
    data(offer(h, work, "ana", 30, job="Two"))
    data(answer_share(h, work, "ana"))
    assert line(h, board(h, work)["shares"], "ana")["now"]["job"] == "Two"


def test_nought_percent_asks_a_helper_to_leave(h, work):
    refused(offer(h, work, "ana", 0), "SHARE_PERCENT", 422)
    data(offer(h, work, "ana", 30))
    refused(offer(h, work, "ana", 0), "SHARE_PERCENT", 422)  # offered is not in force
    data(answer_share(h, work, "ana"))
    data(offer(h, work, "ana", 0))
    assert in_force(h, work) == {"ana": 30}
    assert offer_on(h, work, "ana")["share"]["points"] == 0
    data(answer_share(h, work, "ana"))
    assert in_force(h, work) == {}
    assert {row.state for row in rows(h, TaskAwardShare)} == {"ended"}
    assert board(h, work)["shares"]["helpers"] == []
    refused(portal(h, "GET", f"/tasks/{work}", key="ana"), "TASK_NOT_FOUND", 404)
    data(hand_in(h, work))


# ---- the two rules about who must agree ------------------------------------------------


def test_without_must_accept_only_a_smaller_share_is_asked_for(h, work):
    rule(h, "helpers.must_accept", False)
    data(offer(h, work, "ana", 30))
    assert in_force(h, work) == {"ana": 30}
    data(offer(h, work, "ana", 40))
    assert in_force(h, work) == {"ana": 40}
    for smaller in (20, 0):
        data(offer(h, work, "ana", smaller))
        assert in_force(h, work) == {"ana": 40}
        assert line(h, board(h, work)["shares"], "ana")["offer"]["state"] == "waiting"


def test_a_manager_approves_what_the_helper_accepted(h, work):
    rule(h, "helpers.manager_approves", True)
    data(offer(h, work, "ana", 30))
    data(answer_share(h, work, "ana"))
    waiting = line(h, task_of(h, work)["shares"], "ana")["offer"]
    assert (waiting["state"], in_force(h, work)) == ("approval", {})
    refused(hand_in(h, work), "SHARES_NOT_SETTLED", 409)
    path = f"/tasks/{work}/shares/{waiting['id']}/decide"
    refused(dash(h, "POST", path, "empty", json={"approve": True}), "TASK_NOT_FOUND", 404)
    shown = data(dash(h, "POST", path, json={"approve": True}))
    assert line(h, shown["shares"], "ana")["now"]["points"] == 16.5
    assert in_force(h, work) == {"ana": 30}
    # Decided once.
    assert 400 <= dash(h, "POST", path, json={"approve": False}).status_code < 500
    assert in_force(h, work) == {"ana": 30}


def test_a_manager_may_refuse_and_say_why(h, work):
    rule(h, "helpers.manager_approves", True)
    rule(h, "helpers.must_accept", False)
    data(offer(h, work, "ana", 30))  # straight to the manager
    waiting = line(h, board(h, work)["shares"], "ana")["offer"]
    assert waiting["state"] == "approval"
    path = f"/tasks/{work}/shares/{waiting['id']}/decide"
    data(dash(h, "POST", path, json={"approve": False, "reason": "Invented reason"}))
    after = line(h, board(h, work)["shares"], "ana")["offer"]
    # Ambiguous: the contract names no state for a refusal; "declined" is the only one that fits.
    assert (after["state"], after["reason"]) == ("declined", "Invented reason")
    assert in_force(h, work) == {}


@pytest.mark.parametrize("key", ["visible", "ana"])
def test_nobody_approves_their_own_share(h, work, key):
    # Ambiguous: OWN_WORK is written only for setting shares; approving one's own is the same thing.
    rule(h, "helpers.manager_approves", True)
    link_account(h, "lead", key)
    data(offer(h, work, "ana", 30))
    data(answer_share(h, work, "ana"))
    waiting = line(h, board(h, work)["shares"], "ana")["offer"]["id"]
    path = f"/tasks/{work}/shares/{waiting}/decide"
    refused(dash(h, "POST", path, json={"approve": True}), "OWN_WORK", 403)
    data(dash(h, "POST", path, "hr", json={"approve": True}))
    assert in_force(h, work) == {"ana": 30}


# ---- the lock at hand-in ---------------------------------------------------------------


def locked(h, task_id):
    assert board(h, task_id)["can_change"] is False
    assert task_of(h, task_id, "visible")["can"]["share"] is False
    assert 400 <= offer(h, task_id, "ben", 10).status_code < 500  # the contract names no code
    assert in_force(h, task_id) == {"ana": 30}


def test_shares_lock_at_hand_in_and_stay_locked_while_tickets_are_fixed(h, work):
    assert board(h, work)["can_change"] is True
    share(h, work, "ana", 30)
    data(hand_in(h, work))
    locked(h, work)
    data(open_ticket(h, work))
    assert task_of(h, work, "visible")["meaning"] == "working"
    locked(h, work)
    data(fix(h, work))
    locked(h, work)


# ---- a manager's change ----------------------------------------------------------------


def test_a_manager_sets_the_whole_list_at_once_with_a_reason(h, work):
    share(h, work, "ana", 30)
    data(offer(h, work, "ana", 20))
    data(offer(h, work, "ben", 10))
    assert task_of(h, work)["can"]["edit_shares"] is True
    assert task_of(h, work, "visible")["can"]["edit_shares"] is False
    assert set_shares(h, work, {"ben": 20}, reason="").status_code == 422
    shown = data(set_shares(h, work, {"ben": 20}))
    assert in_force(h, work) == {"ben": 20}
    assert [one["person"]["id"] for one in shown["shares"]["helpers"]] == [person_id(h, "ben")]
    assert shown["shares"]["owner"]["points"] == 44
    states = [row.state for row in rows(h, TaskAwardShare)]
    assert states.count("accepted") == 1 and set(states) == {"accepted", "ended"}
    data(hand_in(h, work))  # nothing is left unsettled

    assert told(h, "house_share_changed") == ["ana", "ben", "visible"]
    assert "44" in said(h, "house_share_changed", "visible")[0]
    assert "11" in said(h, "house_share_changed", "ben")[0]
    actions = [row.action for row in rows(h, TaskActivity)]
    assert "shares_changed" in actions
    assert rows(h, AuditLog, AuditLog.action == "shares_changed")
    seen = task_of(h, work, "visible")
    entry = next(row for row in seen["activity"] if row["action"] == "shares_changed")
    assert entry["details"] == {}


def test_a_managers_change_needs_nobodys_approval(h, work):
    rule(h, "helpers.manager_approves", True)
    data(set_shares(h, work, {"ana": 30}, "hr"))
    assert in_force(h, work) == {"ana": 30}


def test_a_managers_change_obeys_the_same_room(h, work):
    assert refused(set_shares(h, work, {"ana": 91}), "SHARES_TOO_LARGE", 422)["most"] == 90
    rule(h, "helpers.max_people", 1)
    details = refused(set_shares(h, work, {"ana": 10, "ben": 10}), "TOO_MANY_HELPERS", 422)
    assert details["limit"] == 1
    assert set_shares(h, work, {"ana": 0}).status_code == 422
    assert in_force(h, work) == {}


@pytest.mark.parametrize("key", ["visible", "ana"])
def test_a_manager_never_changes_shares_of_their_own_work(h, work, key):
    share(h, work, "ana", 30)
    link_account(h, "lead", key)
    refused(set_shares(h, work, {"ana": 50}), "OWN_WORK", 403)
    assert in_force(h, work) == {"ana": 30}
    data(set_shares(h, work, {"ana": 50}, "hr"))
    assert in_force(h, work) == {"ana": 50}


def test_a_manager_changes_shares_until_the_points_are_posted(h, work):
    data(hand_in(h, work))
    data(set_shares(h, work, {"ana": 30}))
    data(accept(h, work))
    assert ledger(h, work) == {"visible": 38.5, "ana": 16.5}
    assert task_of(h, work)["can"]["edit_shares"] is False
    refused(set_shares(h, work, {"ana": 10}), "POINTS_POSTED", 409)
    assert in_force(h, work) == {"ana": 30}


# ---- other points, another person ------------------------------------------------------


def test_other_points_carry_every_share_to_the_new_award(h, work):
    share(h, work, "ana", 30)
    data(offer(h, work, "ben", 10))
    old, seen = award_row(h, work).id, seen_offer(h, work, "ben")
    assert seen["points"] == 5.5
    data(assign(h, work, "visible", 101))
    present = award_row(h, work).id
    assert present != old
    live = [row for row in rows(h, TaskAwardShare) if row.state != "ended"]
    assert {row.award_id for row in live} == {present}
    assert card(h, "ana")["mine"]["points"] == 30.3
    assert "30.3" in said(h, "house_share_changed", "ana")[0]
    refused(send_answer(h, work, "ben", seen), "OFFER_CHANGED", 409)
    assert offer_on(h, work, "ben")["share"]["points"] == 10.1
    data(answer_share(h, work, "ben"))
    assert in_force(h, work) == {"ana": 30, "ben": 10}


def test_work_given_to_someone_else_starts_without_helpers(h, work):
    share(h, work, "ana", 30)
    add_person(h, "eve")
    data(offer(h, work, "eve", 10))
    seen = seen_offer(h, work, "eve")
    data(assign(h, work, "ben", 40))
    assert in_force(h, work) == {}
    assert {row.state for row in rows(h, TaskAwardShare)} == {"ended"}
    assert "ana" in told(h, "house_share_changed")
    refused(portal(h, "GET", f"/tasks/{work}", key="ana"), "TASK_NOT_FOUND", 404)
    refused(send_answer(h, work, "eve", seen), "OFFER_CHANGED", 409)
    theirs = task_of(h, work, "ben")
    assert theirs["shares"]["helpers"] == [] and theirs["helpers"] == 0
    assert card(h, "ben")["points"] == 40


# ---- exact figures ---------------------------------------------------------------------


def test_thirty_percent_of_fifty_five_is_the_same_number_everywhere(h, work):
    data(offer(h, work, "ana", 30))
    assert "16.5" in said(h, "house_share_offered", "ana")[0]
    assert offer_on(h, work, "ana")["share"]["points"] == 16.5
    data(answer_share(h, work, "ana"))

    helper, holder = card(h, "ana"), card(h, "visible")
    assert (helper["points"], holder["points"]) == (55, 55)
    assert helper["mine"] == {"role": "helper", "percent": 30, "points": 16.5}
    assert holder["mine"] == {"role": "holder", "percent": 70, "points": 38.5}
    assert holder["helpers"] == 1
    for who in ("visible", "ana", "admin lead"):
        shares = task_of(h, work, who)["shares"]
        assert (shares["total"], shares["hidden"]) == (55, False), who
        assert (shares["owner"]["percent"], shares["owner"]["points"]) == (70, 38.5), who
        assert line(h, shares, "ana")["now"]["points"] == 16.5, who
    manager = task_of(h, work)
    assert (manager["mine"], manager["helpers"]) == (None, 1)

    data(hand_in(h, work))
    assert line(h, review(h, work)["shares"], "ana")["now"]["points"] == 16.5
    assert queue(h)["items"][0]["points"] == 55
    assert data(portal(h, "GET", "/points", key="ana"))["pending"] == 16.5
    posted = data(accept(h, work))["posted"]
    paid = {one["person"]["id"]: (one["percent"], one["points"]) for one in posted["payouts"]}
    assert paid == {person_id(h, "visible"): (70, 38.5), person_id(h, "ana"): (30, 16.5)}
    assert ledger(h, work) == {"visible": 38.5, "ana": 16.5}
    assert "16.5" in said(h, "house_work_accepted", "ana")[0]
    assert "38.5" in said(h, "house_work_accepted", "visible")[0]


def test_leftover_cents_stay_with_the_winner(h):
    for key in ("ana", "ben"):
        add_person(h, key)
    task_id = give(h, points=10)
    for key in ("ana", "ben"):
        share(h, task_id, key, 33)
    assert card(h, "visible")["mine"]["points"] == 3.4
    data(hand_in(h, task_id))
    data(accept(h, task_id))
    assert ledger(h, task_id) == {"visible": 3.4, "ana": 3.3, "ben": 3.3}


# ---- what a helper may do --------------------------------------------------------------


def test_a_helper_works_on_the_task_but_does_not_run_it(h, work):
    share(h, work, "ana", 30)
    path = f"/tasks/{work}"
    seen = task_of(h, work, "ana")
    can = seen["can"]
    assert (can["tick_checklist"], can["comment"], can["attach"], can["track"]) == (True,) * 4
    for denied in ("move", "block", "share", "hand_in", "edit_shares", "skip_step", "edit", "assign"):
        assert can[denied] is False, denied
    assert seen["holder"]["id"] == person_id(h, "visible")
    assert seen["can_move"] is False

    item = seen["checklist_items"][0]["id"]
    ticked = portal(h, "PATCH", f"{path}/checklist/{item}", key="ana", json={"completed": True})
    assert data(ticked)["checklist"]["done"] == 1
    data(portal(h, "POST", f"{path}/comments", key="ana", json={"body": "Invented"}))
    data(portal(h, "POST", f"{path}/attachments", key="ana", files=NOTE))
    for response in (
        portal(h, "POST", f"{path}/move", key="ana", json={"column_id": "c3"}),
        portal(h, "POST", f"{path}/block", key="ana", json={"reason": "Invented"}),
        hand_in(h, work, "ana"),
        offer(h, work, "ben", 10, by="ana"),
    ):
        assert response.status_code in {403, 404, 409}, response.text
    after = task_of(h, work)
    assert (after["meaning"], after["blocked"], after["helpers"]) == ("held", False, 1)


def test_helping_never_counts_against_the_limit_of_open_tasks(h, work):
    rule(h, "work.max_open_tasks", 1)
    share(h, work, "ana", 30)
    data(send_task(h, payload(h, "Own work", "ana")), 201)
    refused(send_task(h, payload(h, "Too much", "ana")), "LIMIT_REASON_REQUIRED", 409)
    other = data(send_task(h, payload(h, "Another", "ben")), 201)["id"]
    data(offer(h, other, "ana", 10, by="ben"))
    data(answer_share(h, other, "ana"))


def test_an_offer_opens_first_and_the_task_once_accepted(h, work):
    def place():
        return data(portal(h, "GET", f"/place/{work}", key="ana"))["view"]

    def counts():
        status = data(portal(h, "GET", "/status", key="ana"))
        return status["offer_count"], data(portal(h, "GET", "/work", key="ana"))["offer_count"]

    assert (place(), counts()) == (None, (0, 0))
    data(offer(h, work, "ana", 30))
    assert (place(), counts()) == ("offer", (1, 1))
    data(answer_share(h, work, "ana"))
    assert (place(), counts()) == ("work", (0, 0))
    data(offer(h, work, "ana", 20))
    assert (place(), counts()) == ("offer", (1, 1))


def test_the_tracker_reads_the_same_offers_and_shares(h, work):
    data(offer(h, work, "ana", 30))
    for path, key in (("/offers", "ana"), (f"/shares/{work}", "visible")):
        same = data(portal(h, "GET", path, key=key))
        assert data(tracker(h, "GET", path, key)) == same
    body = seen_offer(h, work, "ana")
    data(tracker(h, "POST", f"/offers/{work}/accept", "ana", json=body))
    assert in_force(h, work) == {"ana": 30}


def test_offers_and_answers_are_told_and_logged_for_managers_only(h, work):
    data(offer(h, work, "ana", 30))
    assert told(h, "house_share_offered") == ["admin lead", "ana"]
    data(answer_share(h, work, "ana"))
    data(offer(h, work, "ben", 10))
    data(answer_share(h, work, "ben", "decline", reason="SECRET-REASON"))
    assert told(h, "house_share_answered") == ["admin lead"] * 2 + ["visible"] * 2
    before = {"created", "assigned"}
    assert {row["action"] for row in task_of(h, work)["activity"]} > before
    for key in ("visible", "ana"):
        assert {row["action"] for row in task_of(h, work, key)["activity"]} <= before


def test_who_hears_of_offers_is_a_rule(h, work):
    rule(h, "notifications.share_offered", [])
    rule(h, "notifications.share_answered", ["managers"])
    data(offer(h, work, "ana", 30))
    data(answer_share(h, work, "ana"))
    assert told(h, "house_share_offered") == []
    assert told(h, "house_share_answered") == ["admin lead"]


# ---- a house that hides the other shares -----------------------------------------------


def everything_ana_reads(h, task_id):
    """Every employee answer that could hold a share, on both sides, notices included."""
    paths = ["/offers", "/work", f"/work?house_id={h.house}", "/status", "/points", "/reviews",
             "/auctions", f"/tasks/{task_id}", f"/place/{task_id}"]  # fmt: skip
    answers = {path: portal(h, "GET", path, key="ana").json() for path in paths}
    for path in (*paths, "/notices", "/notices/list"):
        answers[f"tracker {path}"] = tracker(h, "GET", path, "ana").json()
    return answers


def assert_hidden(h, task_id):
    for path, answer in everything_ana_reads(h, task_id).items():
        text = everything(answer)
        assert person_id(h, "ben") not in text, path
        assert "Barnaby Oxtail" not in text, path


def assert_only_own(h, shares):
    assert (shares["hidden"], shares["owner"]) == (True, None)
    assert [one["person"]["id"] for one in shares["helpers"]] == [person_id(h, "ana")]


def test_a_hidden_share_of_another_helper_is_never_sent(h, work):
    rule(h, "helpers.see_all_shares", False)
    data(offer(h, work, "ben", 20))
    data(offer(h, work, "ana", 30))
    assert_only_own(h, offer_on(h, work, "ana")["shares"])
    assert_hidden(h, work)  # both offered
    data(answer_share(h, work, "ben"))
    answered = data(answer_share(h, work, "ana"))
    assert person_id(h, "ben") not in everything(answered)
    assert_only_own(h, task_of(h, work, "ana")["shares"])
    assert_hidden(h, work)  # both in force
    data(set_shares(h, work, {"ana": 25, "ben": 21}))
    assert_hidden(h, work)  # changed by a manager
    data(hand_in(h, work))
    assert_hidden(h, work)  # in review
    data(open_ticket(h, work))
    assert_hidden(h, work)  # returned
    data(fix(h, work))
    data(hand_in(h, work))
    data(on_ticket(h, work, "close"))
    data(accept(h, work))
    # Ambiguous: ``Posted.payouts`` is not named by the rule, but it holds the same shares.
    assert_hidden(h, work)
    assert_only_own(h, task_of(h, work, "ana")["shares"])


def test_the_holder_and_the_managers_always_see_every_share(h, work):
    rule(h, "helpers.see_all_shares", False)
    for key, percent in (("ana", 30), ("ben", 20)):
        share(h, work, key, percent)
    data(hand_in(h, work))
    for shares in (
        board(h, work)["shares"], task_of(h, work, "visible")["shares"],
        task_of(h, work)["shares"], review(h, work)["shares"],
    ):  # fmt: skip
        assert (shares["hidden"], shares["owner"]["percent"]) == (False, 50)
        assert {one["person"]["id"] for one in shares["helpers"]} == {
            person_id(h, "ana"), person_id(h, "ben"),
        }  # fmt: skip


def test_the_rule_follows_the_house_at_the_moment_of_reading(h, work):
    rule(h, "helpers.see_all_shares", False)
    for key in ("ana", "ben"):
        share(h, work, key, 10)
    assert_only_own(h, task_of(h, work, "ana")["shares"])
    change_rule(h, "helpers.see_all_shares", True)
    shares = task_of(h, work, "ana")["shares"]
    assert (shares["hidden"], len(shares["helpers"])) == (False, 2)


def test_a_share_belongs_to_one_award(h, work):
    """Two tasks with the same helper never mix."""
    other = new(h, "Other", points=20)["id"]
    share(h, work, "ana", 30)
    share(h, other, "ana", 50)
    data(set_shares(h, other, {}))
    assert (in_force(h, work), in_force(h, other)) == ({"ana": 30}, {})
    held = [row for row in rows(h, TaskAwardShare) if row.task_id == UUID(work)]
    assert [row.state for row in held] == ["accepted"]
