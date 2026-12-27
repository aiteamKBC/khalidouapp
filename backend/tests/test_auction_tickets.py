"""Spec 023 M3: tickets from opening to closing, and who may do what (contract-m3.md, "Tickets").

"visible" does the work with "ana" as a helper. House manager "lead" reviews it unless a test names
another acceptor. Expected answers are written by hand from the contract. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import json
from uuid import UUID

import pytest
from sqlalchemy import delete

from auction_world import (
    accept,
    acceptors,
    add_manager,
    add_person,
    ask,
    everything,
    fix,
    give,
    hand_in,
    latest_id,
    link_account,
    nobody,
    on_ticket,
    open_ticket,
    person_id,
    refused,
    review,
    set_admin_status,
    set_shares,
    share,
    submissions,
    task_of,
    ticket_row,
    told,
    tracker,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    portal,
    rows,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import (
    AuctionHouseManager,
    AuditLog,
    TaskActivity,
    TaskNotification,
    TaskTicketMessage,
)

NOTHING = {"reply": False, "mark_fixed": False, "close": False, "reopen": False}


@pytest.fixture()
def work(h):
    """Handed in and waiting for a manager."""
    for key in ("ana", "ben"):
        add_person(h, key)
    task_id = give(h)
    share(h, task_id, "ana", 30)
    data(hand_in(h, task_id))
    return task_id


def tickets(h, task_id, who="visible"):
    return task_of(h, task_id, who)["delivery"]["tickets"]


def stand(h, task_id):
    """Where the ticket, the last delivery and the card stand."""
    return (
        ticket_row(h, task_id).state, submissions(h, task_id)[-1].state,
        task_of(h, task_id)["meaning"],
    )  # fmt: skip


# ---- the whole way ---------------------------------------------------------------------


def test_the_first_ticket_returns_the_work(h, work):
    shown = data(open_ticket(h, work, title="Invented ticket", body="Invented problem"))
    assert (shown["state"], shown["open_tickets"]) == ("returned", 1)
    (ticket,) = shown["tickets"]
    assert set(ticket) == {
        "id", "number", "title", "state", "opened_by", "opened_at", "messages", "can",
    }  # fmt: skip
    assert (ticket["number"], ticket["title"], ticket["state"]) == (1, "Invented ticket", "open")
    assert ticket["opened_by"]["id"] == person_id(h, "admin lead")
    (message,) = ticket["messages"]
    assert set(message) == {"id", "author", "mine", "body", "created_at"}
    assert (message["body"], message["mine"]) == ("Invented problem", True)
    assert stand(h, work) == ("open", "returned", "working")
    holder = task_of(h, work, "visible")
    assert (holder["column_id"], holder["open_tickets"]) == ("c3", 1)
    assert (holder["delivery"]["state"], holder["can"]["hand_in"]) == ("returned", True)
    assert holder["delivery"]["tickets"][0]["messages"][0]["mine"] is False


def test_fixed_handed_in_closed_accepted(h, work):
    data(open_ticket(h, work))
    refused(hand_in(h, work), "TICKETS_OPEN", 409)
    data(fix(h, work, body="Invented answer"))
    assert stand(h, work) == ("fixed", "returned", "working")
    assert tickets(h, work)[0]["messages"][-1]["body"] == "Invented answer"
    data(hand_in(h, work))
    assert stand(h, work) == ("fixed", "review", "submitted")
    refused(accept(h, work), "TICKETS_OPEN", 409)
    assert data(on_ticket(h, work, "close"))["open_tickets"] == 0
    assert stand(h, work) == ("closed", "review", "submitted")
    data(accept(h, work))


def test_opened_again_after_a_new_hand_in_the_work_returns_again(h, work):
    data(open_ticket(h, work))
    data(fix(h, work))
    data(hand_in(h, work))
    shown = data(on_ticket(h, work, "reopen", body="Not yet"))
    assert (shown["state"], shown["tickets"][0]["state"]) == ("returned", "open")
    assert stand(h, work) == ("open", "returned", "working")
    assert [row.state for row in submissions(h, work)] == ["returned", "returned"]
    refused(hand_in(h, work), "TICKETS_OPEN", 409)
    data(fix(h, work))
    data(hand_in(h, work))
    assert [row.revision for row in submissions(h, work)] == [1, 2, 3]


def test_opened_again_before_a_new_hand_in_nothing_else_changes(h, work):
    data(open_ticket(h, work))
    data(fix(h, work))
    data(on_ticket(h, work, "reopen"))
    assert stand(h, work) == ("open", "returned", "working")
    assert len(submissions(h, work)) == 1


def test_closing_the_last_ticket_never_hands_the_work_in(h, work):
    data(open_ticket(h, work))
    data(on_ticket(h, work, "close"))  # the opener may close one that is still open
    assert stand(h, work) == ("closed", "returned", "working")
    assert task_of(h, work, "visible")["delivery"]["waiting_for"] == []
    data(hand_in(h, work))
    assert stand(h, work) == ("closed", "review", "submitted")


def test_more_tickets_may_follow_while_the_work_is_returned(h, work):
    for title in ("One", "Two", "Three"):
        data(open_ticket(h, work, title=title))
    assert sorted(ticket["number"] for ticket in tickets(h, work)) == [1, 2, 3]
    assert len(submissions(h, work)) == 1
    data(on_ticket(h, work, "close", number=2))
    assert task_of(h, work)["open_tickets"] == 2
    (card,) = data(portal(h, "GET", "/work"))["cards"]
    assert card["open_tickets"] == 2
    data(open_ticket(h, work, title="Four"))
    assert ticket_row(h, work, 4).title == "Four"  # a number is never used again


def test_a_closed_ticket_is_finished_for_everyone(h, work):
    data(open_ticket(h, work))
    data(on_ticket(h, work, "close"))
    for response in (
        on_ticket(h, work, "reopen"),
        on_ticket(h, work, "close"),
        on_ticket(h, work, body="Late"),
        fix(h, work),
        fix(h, work, action=None, body="Late"),
    ):
        refused(response, "TICKET_CLOSED", 409)
    assert [ticket["can"] for ticket in tickets(h, work)] == [NOTHING]
    assert [ticket["can"] for ticket in review(h, work)["tickets"]] == [NOTHING]


# ---- who may do what -------------------------------------------------------------------


def test_each_side_is_offered_only_its_own_buttons(h, work):
    data(open_ticket(h, work))
    holder, opener = {**NOTHING, "reply": True}, {**NOTHING, "reply": True, "close": True}
    assert tickets(h, work)[0]["can"] == {**holder, "mark_fixed": True}
    assert review(h, work)["tickets"][0]["can"] == opener
    for who in ("ana", "admin hr"):
        assert tickets(h, work, who)[0]["can"] == NOTHING, who
    data(fix(h, work))
    assert tickets(h, work)[0]["can"] == holder
    assert review(h, work)["tickets"][0]["can"] == {**opener, "reopen": True}


def test_only_the_opener_closes_or_opens_again(h, work):
    add_manager(h, "hr")
    data(open_ticket(h, work))
    data(fix(h, work))
    for action in ("close", "reopen"):
        refused(on_ticket(h, work, action, "admin hr"), "NOT_YOUR_TICKET", 403)
        refused(fix(h, work, action=action), "NOT_YOUR_TICKET", 403)
    # Other acceptors read; they do not write.
    assert on_ticket(h, work, who="admin hr", body="Invented").status_code == 403
    assert ticket_row(h, work).state == "fixed"


def test_the_opener_does_not_mark_their_own_ticket_fixed(h, work):
    data(open_ticket(h, work))
    assert 400 <= on_ticket(h, work, "fixed").status_code < 500  # the contract names no code
    assert ticket_row(h, work).state == "open"


@pytest.mark.parametrize("key", ["ana", "ben", "hidden"])
def test_nobody_else_answers_for_the_holder(h, work, key):
    """A helper reads the tickets, so they may get 403; the others find nothing."""
    data(open_ticket(h, work))
    for action, body in (("fixed", None), (None, "Invented")):
        response = fix(h, work, key, action=action, body=body)
        assert response.status_code in ({403, 404} if key == "ana" else {404}), response.text
    assert ticket_row(h, work).state == "open"
    assert len(rows(h, TaskTicketMessage)) == 1


def test_both_sides_talk_on_a_ticket(h, work):
    data(open_ticket(h, work, body="First"))
    data(fix(h, work, action=None, body="Second"))
    data(on_ticket(h, work, body="Third"))
    data(tracker(h, "POST", f"/tasks/{work}/tickets/{ticket_row(h, work).id}/reply",
                 json={"body": "Fourth", "action": "fixed"}))  # fmt: skip
    for who, mine in (("visible", [False, True, False, True]), ("ana", [False] * 4)):
        (ticket,) = tickets(h, work, who)
        assert [row["body"] for row in ticket["messages"]] == ["First", "Second", "Third", "Fourth"]
        assert [row["mine"] for row in ticket["messages"]] == mine, who
    assert ticket_row(h, work).state == "fixed"
    # Words or an action: one of the two is needed.
    assert fix(h, work, action=None, body="  ").status_code == 422


def opener_left(h, _task_id):
    set_admin_status(h, "lead")


def opener_helps_now(h, task_id):
    """The opener's own account can no longer act, because the person now does the work."""
    link_account(h, "lead", "ben")
    data(set_shares(h, task_id, {"ana": 30, "ben": 10}, "hr"))
    refused(on_ticket(h, task_id, "close"), "OWN_WORK", 403)


def opener_runs_the_house_no_more(h, _task_id):
    with h.factory() as db:
        db.execute(
            delete(AuctionHouseManager).where(
                AuctionHouseManager.admin_user_id == h.admins["lead"].id
            )
        )
        db.commit()


@pytest.mark.parametrize("change", [opener_left, opener_helps_now, opener_runs_the_house_no_more])
def test_a_manager_takes_over_a_ticket_whose_opener_cannot_act(h, work, change):
    add_manager(h, "hr")
    data(open_ticket(h, work))
    data(fix(h, work))
    data(hand_in(h, work))
    refused(on_ticket(h, work, "close", "admin hr"), "NOT_YOUR_TICKET", 403)
    change(h, work)
    data(on_ticket(h, work, "close", "admin hr"))
    data(accept(h, work, "admin hr"))


def test_a_ticket_is_about_the_delivery_on_the_screen(h, work):
    first = latest_id(h, work)
    refused(open_ticket(h, work, submission_id=nobody()), "DELIVERY_CHANGED", 409)
    path = f"/reviews/{work}/tickets"
    assert dash(h, "POST", path, json={"title": "One", "body": "Words"}).status_code == 422
    data(open_ticket(h, work, submission_id=first))
    data(fix(h, work))
    data(hand_in(h, work))
    refused(open_ticket(h, work, submission_id=first), "DELIVERY_CHANGED", 409)
    assert stand(h, work) == ("fixed", "review", "submitted")
    assert len(tickets(h, work)) == 1


def test_a_ticket_is_opened_only_in_ones_own_turn(h):
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = give(h)
    refused(open_ticket(h, task_id, "tester"), "REVIEW_NOT_FOUND", 404)  # not handed in
    data(hand_in(h, task_id))
    refused(open_ticket(h, task_id), "REVIEW_NOT_FOUND", 404)  # the tester comes first
    data(accept(h, task_id, "tester"))
    refused(open_ticket(h, task_id, "tester"), "REVIEW_NOT_FOUND", 404)
    data(open_ticket(h, task_id))
    data(on_ticket(h, task_id, "close"))
    data(hand_in(h, task_id))
    data(accept(h, task_id))
    refused(open_ticket(h, task_id), "REVIEW_NOT_FOUND", 404)


def test_an_employee_acceptors_tickets_work_the_same(h):
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = give(h)
    data(hand_in(h, task_id))
    data(open_ticket(h, task_id, "tester"))
    refused(on_ticket(h, task_id, "close"), "REVIEW_NOT_FOUND", 404)  # not the managers' turn
    # The managers read it in the task.
    assert tickets(h, task_id, "admin lead")[0]["can"] == NOTHING
    data(fix(h, task_id))
    data(hand_in(h, task_id))
    data(on_ticket(h, task_id, "close", "tester"))
    data(accept(h, task_id, "tester"))
    data(accept(h, task_id))


def test_tickets_may_be_off(h, work):
    rule(h, "tickets.enabled", False)
    assert review(h, work)["can"] == {"accept": True, "open_ticket": False}
    refused(open_ticket(h, work), "TICKETS_OFF", 409)
    assert stand_without_ticket(h, work) == ("review", "submitted")


def stand_without_ticket(h, task_id):
    return submissions(h, task_id)[-1].state, task_of(h, task_id)["meaning"]


def test_a_ticket_belongs_to_its_task(h, work):
    data(open_ticket(h, work))
    other = give(h, title="Other")
    data(hand_in(h, other))
    mine = ticket_row(h, work).id
    body = {"action": "close"}
    for ticket_id in (mine, nobody()):
        path = f"/reviews/{other}/tickets/{ticket_id}/reply"
        assert dash(h, "POST", path, json=body).status_code == 404
        path = f"/tasks/{other}/tickets/{ticket_id}/reply"
        assert portal(h, "POST", path, json={"action": "fixed"}).status_code == 404
    assert ticket_row(h, work).state == "open"


# ---- notices and history ---------------------------------------------------------------


def test_who_hears_about_a_ticket(h):
    add_person(h, "tester")
    add_person(h, "ana")
    acceptors(h, "tester")
    rule(h, "notifications.ticket", ["holder", "helpers"])
    task_id = give(h)
    share(h, task_id, "ana", 30)
    data(hand_in(h, task_id))
    data(open_ticket(h, task_id, "tester"))
    assert told(h, "house_ticket") == ["ana", "visible"]
    data(fix(h, task_id))
    data(on_ticket(h, task_id, "reopen", "tester"))
    data(on_ticket(h, task_id, "close", "tester"))
    assert told(h, "house_ticket") == ["ana"] * 3 + ["visible"] * 3


def test_the_title_is_kept_and_the_words_are_not(h, work):
    data(open_ticket(h, work, title="Invented title", body="SECRET-PROBLEM"))
    data(fix(h, work, body="SECRET-ANSWER"))
    data(on_ticket(h, work, "reopen", body="SECRET-AGAIN"))
    data(on_ticket(h, work, "close", body="SECRET-END"))
    kept = [
        *(json.dumps(row.details, default=str) for row in rows(h, TaskActivity)),
        *(json.dumps(row.details, default=str) for row in rows(h, AuditLog)),
        *(
            f"{row.title} {row.message} {row.title_ar} {row.message_ar}"
            for row in rows(h, TaskNotification)
        ),
    ]
    assert not [text for text in kept if "SECRET" in text]
    history = task_of(h, work, "visible")["activity"]
    shown = {row["action"]: row["details"] for row in history if "ticket" in row["action"]}
    assert set(shown) == {"ticket_opened", "ticket_fixed", "ticket_reopened", "ticket_closed"}
    assert all(found == {"number": 1, "title": "Invented title"} for found in shown.values())
    assert "SECRET" not in everything(data(ask(h, "ana", "GET", "/work")))
    assert {row.task_id for row in rows(h, TaskActivity) if row.action == "ticket_opened"} == {
        UUID(work)
    }
