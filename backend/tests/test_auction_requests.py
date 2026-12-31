"""Spec 023: an employee asks to do a task without an auction, and a manager of the house answers
(contract-requests.md). "visible" asks, "lead" manages the house alone, "hr" is a company admin.
Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest

from auction_points_world import row_of, statistics
from auction_request_world import (
    TEXT,
    answered,
    asked,
    chooses,
    declined,
    managers_list,
    own_list,
    request_of,
    request_row,
    says_no,
    says_yes,
    takes_back,
    wish,
)
from auction_strike_world import ban, second_house
from auction_world import (
    accept,
    add_person,
    change_rule,
    entry,
    give,
    hand_in,
    ledger,
    link_account,
    on_board,
    person_id,
    refused,
    said,
    task_of,
    task_row,
    told,
)
from test_assessment_survey import device_headers
from test_auction_evidence import shot, tracked
from test_auction_tasks import dash, h, portal, rows, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import (
    HouseTaskRequest,
    Screenshot,
    TaskAuction,
    TaskAward,
    WorkSession,
)

WHY = "Invented reason"


# ---- sending ---------------------------------------------------------------------------


def test_a_request_waits_and_is_no_task_yet(h):
    task_id = wish(h, title="Fix the door sign", deadline="2031-01-10", description="By the lift")
    shown = request_of(h, task_id, "visible")
    assert (shown["state"], shown["version"], shown["points"]) == ("waiting", 1, 40)
    assert (shown["terms"]["title"], shown["terms"]["deadline"]) == ("Fix the door sign", "2031-01-10")
    assert shown["can"] == {"withdraw": True, "answer": False, "track": True}
    task = task_row(h, task_id)
    assert (task.status, task.assignee_employee_id) == ("requested", None)
    # Not on the board, not in their work, and nothing was agreed or paid.
    assert task_id not in on_board(h)
    assert task_id not in portal(h, "GET", "/work").text
    assert rows(h, TaskAward) == [] and ledger(h, task_id) == {}
    refused(dash(h, "GET", f"/tasks/{task_id}"), "TASK_NOT_FOUND", 404)


def test_both_sides_list_it(h):
    task_id = wish(h)
    mine = own_list(h)
    assert [(one["task_id"], one["state"]) for one in mine["open"]] == [(task_id, "waiting")]
    assert (mine["closed"], mine["can_ask"]) == ([], True)
    listed = managers_list(h)
    assert [one["task_id"] for one in listed["items"]] == [task_id]
    assert listed["counts"] == {"waiting": 1, "offered": 0}
    assert data(dash(h, "GET", "/status"))["request_count"] == 1
    assert told(h, "house_requested") == ["admin lead"]


def test_only_the_title_is_needed(h):
    shown = data(asked(h, points=None), 201)
    assert (shown["asked_points"], shown["points"]) == (None, None)
    assert asked(h, title="").status_code == 422


def test_the_houses_form_rules_hold(h):
    rule(h, "task_form.deadline", "required")
    rule(h, "task_form.labels", "off")
    refused(asked(h), "FIELD_REQUIRED")
    refused(asked(h, deadline="2031-01-10", labels=["x"]), "FIELD_HIDDEN")
    (one,) = data(portal(h, "GET", "/requests/form"))["houses"]
    assert one["house"]["id"] == str(h.house)
    assert one["settings"]["task_form.deadline"] == "required"
    # Nothing about how the house runs its auctions or its strikes is sent with the form.
    assert not [key for key in one["settings"] if key.startswith(("auction.", "strikes.", "notifications."))]


def test_only_a_house_they_are_in(h):
    add_person(h, "loner", team=None)
    refused(asked(h, "loner"), "HOUSE_NOT_FOUND", 404)
    assert own_list(h, "loner")["can_ask"] is False


def test_nobody_else_reads_it(h):
    add_person(h, "ana")
    task_id = wish(h)
    for method, path in (("GET", ""), ("POST", "/withdraw")):
        refused(portal(h, method, f"/requests/{task_id}{path}", key="ana"), "REQUEST_NOT_FOUND", 404)
    second_house(h)  # run by "empty"
    refused(dash(h, "GET", f"/requests/{task_id}", "empty"), "REQUEST_NOT_FOUND", 404)
    refused(declined(h, task_id, "empty"), "REQUEST_NOT_FOUND", 404)
    assert managers_list(h, "empty")["items"] == []


def test_its_files_open_for_both_sides(h):
    task_id = wish(h, files=[("photo.txt", b"invented", TEXT)])
    (file,) = request_of(h, task_id)["files"]
    path = f"/requests/{task_id}/files/{file['id']}"
    assert portal(h, "GET", path).content == b"invented"
    assert dash(h, "GET", path).content == b"invented"
    data(answered(h, task_id))
    # From then on it is the task's own file.
    refused(portal(h, "GET", path), "ATTACHMENT_NOT_FOUND", 404)
    assert [one["file_name"] for one in task_of(h, task_id, "visible")["attachments"]] == ["photo.txt"]


def test_a_ban_is_from_bidding_only(h):
    ban(h, "visible")
    task_id = wish(h)
    assert request_of(h, task_id)["asker"]["banned"] is True
    assert data(answered(h, task_id))["state"] == "agreed"


def form_of(h, key="visible"):
    (house,) = data(portal(h, "GET", "/requests/form", key=key))["houses"]
    return house


def test_a_house_can_refuse_requests_during_a_ban(h):
    before = wish(h, title="Sent before the ban")
    rule(h, "requests.banned_may_request", False)
    assert form_of(h)["blocked"] is None
    ban(h, "visible")
    assert form_of(h)["blocked"] == {"reason": "banned"}
    refused(asked(h), "BANNED_FROM_ASKING")
    # The one already sent can still be answered, and a colleague can still ask.
    assert data(answered(h, before))["state"] == "agreed"
    add_person(h, "ana")
    wish(h, "ana")


def test_only_so_many_may_wait(h):
    rule(h, "requests.max_waiting", 1)
    first = wish(h)
    assert form_of(h)["blocked"] == {"reason": "limit", "waiting": 1, "limit": 1}
    refused(asked(h), "REQUEST_LIMIT")
    # Somebody else has a count of their own.
    add_person(h, "ana")
    wish(h, "ana")
    # An answer frees the place, also one that goes back to the employee.
    data(answered(h, first, points=30))
    assert form_of(h)["blocked"] is None
    second = wish(h)
    refused(asked(h), "REQUEST_LIMIT")
    data(takes_back(h, second))
    wish(h)


def test_the_number_is_counted_in_each_house(h):
    rule(h, "requests.max_waiting", 1)
    wish(h)
    other = second_house(h)
    data(asked(h, house=other), 201)


# ---- taking it back --------------------------------------------------------------------


def test_it_can_be_taken_back_only_while_it_waits(h):
    task_id = wish(h)
    assert data(takes_back(h, task_id))["state"] == "withdrawn"
    refused(takes_back(h, task_id), "REQUEST_CLOSED", 409)
    refused(answered(h, task_id), "REQUEST_CLOSED", 409)
    assert told(h, "house_request_withdrawn") == ["admin lead"]
    offered = wish(h)
    data(answered(h, offered, points=30))
    refused(takes_back(h, offered), "REQUEST_CHANGED", 409)


# ---- the manager's answer --------------------------------------------------------------


def test_agreed_as_asked_starts_at_once(h):
    task_id = wish(h, deadline="2031-01-10", checklist=["One", "Two"])
    assert data(answered(h, task_id))["state"] == "agreed"
    card = on_board(h)[task_id]
    assert (card["holder"]["id"], card["points"], card["deadline"]) == (
        person_id(h, "visible"), 40, "2031-01-10",
    )  # fmt: skip
    assert (card["requested"], card["meaning"], card["auction"]) == (True, "held", None)
    assert rows(h, TaskAuction) == []
    assert ledger(h, task_id) == {}  # agreed is not paid
    assert told(h, "house_request_agreed") == ["visible"]
    assert entry(h, task_id, "request_agreed") is not None
    assert (own_list(h)["open"], own_list(h)["closed"][0]["state"]) == ([], "agreed")


@pytest.mark.parametrize(
    ("change", "named"),
    [
        ({"points": 30}, "points"),
        ({"deadline": "2031-02-01"}, "deadline"),
        ({"description": "Something else"}, "description"),
        ({"title": "Another title"}, "title"),
        ({"checklist": ["A step"]}, "checklist"),
    ],
)
def test_any_change_goes_back_first(h, change, named):
    task_id = wish(h)
    shown = data(answered(h, task_id, **change))
    assert (shown["state"], shown["changes"]) == ("offered", [named])
    assert task_id not in on_board(h) and rows(h, TaskAward) == []
    mine = request_of(h, task_id, "visible")
    assert mine["terms"][named] != mine["asked"][named]
    assert mine["can"]["answer"] is True
    assert data(portal(h, "GET", "/status"))["request_count"] == 1
    assert data(says_yes(h, task_id))["state"] == "agreed"
    assert on_board(h)[task_id]["holder"]["id"] == person_id(h, "visible")
    assert told(h, "house_request_accepted") == ["admin lead"]


def test_a_changed_rule_goes_back_and_is_named(h):
    task_id = wish(h)
    shown = data(answered(h, task_id, task_settings={"helpers.allowed": False}))
    assert (shown["state"], shown["changes"]) == ("offered", [])
    (change,) = request_of(h, task_id, "visible")["rule_changes"]
    assert (change["key"], change["before"]["en"], change["after"]["en"]) == ("helpers.allowed", "On", "Off")


def test_a_rule_set_to_what_the_house_has_changes_nothing(h):
    task_id = wish(h)
    assert data(answered(h, task_id, task_settings={"helpers.allowed": True}))["state"] == "agreed"


def test_points_the_manager_sets_go_back(h):
    task_id = wish(h, points=None)
    assert data(answered(h, task_id, points=25))["changes"] == ["points"]
    data(says_yes(h, task_id))
    assert on_board(h)[task_id]["points"] == 25


def test_the_house_can_ask_for_a_yes_every_time(h):
    rule(h, "requests.employee_accepts", "always")
    task_id = wish(h)
    shown = data(answered(h, task_id))
    assert (shown["state"], shown["changes"]) == ("offered", [])
    assert data(says_yes(h, task_id))["state"] == "agreed"


def test_a_no_ends_it(h):
    task_id = wish(h)
    data(answered(h, task_id, points=10))
    shown = data(says_no(h, task_id, reason="Too few"))
    assert (shown["state"], shown["reply"]) == ("refused", "Too few")
    assert request_of(h, task_id)["reply"] == "Too few"
    assert task_id not in on_board(h)
    assert told(h, "house_request_refused") == ["admin lead"]


def test_nobody_decides_about_terms_they_have_not_seen(h):
    task_id = wish(h)
    data(answered(h, task_id, points=30))
    data(answered(h, task_id, points=20))  # the manager changes the answer
    refused(says_yes(h, task_id, version=2), "REQUEST_CHANGED", 409)
    refused(declined(h, task_id, version=1), "REQUEST_CHANGED", 409)
    assert rows(h, TaskAward) == []
    data(says_yes(h, task_id, version=3))
    assert on_board(h)[task_id]["points"] == 20
    refused(says_yes(h, task_id), "REQUEST_CLOSED", 409)
    refused(declined(h, task_id), "REQUEST_CLOSED", 409)
    assert len(rows(h, TaskAward)) == 1


def test_a_decline_needs_a_reason_and_the_employee_reads_it(h):
    task_id = wish(h)
    assert declined(h, task_id, reason="").status_code == 422
    data(declined(h, task_id, reason=WHY))
    shown = request_of(h, task_id, "visible")
    assert (shown["state"], shown["note"]) == ("declined", WHY)
    assert told(h, "house_request_declined") == ["visible"]


def test_no_notice_names_the_points(h):
    """A manager may bid on the same work later."""
    task_id = wish(h, points=43217)
    data(answered(h, task_id, points=43218))
    for kind, who in (("house_requested", "admin lead"), ("house_request_offered", "visible")):
        assert said(h, kind, who) and not [one for one in said(h, kind, who) if "4321" in one]


def test_a_limit_warns_or_blocks_here_too(h):
    rule(h, "work.max_open_tasks", 1)
    give(h)
    task_id = wish(h)
    assert request_of(h, task_id)["asker"] == {"open_tasks": 1, "at_limit": True, "banned": False}
    refused(answered(h, task_id), "LIMIT_REASON_REQUIRED")
    # A reason for the limit is no change of the terms.
    assert data(answered(h, task_id, over_limit_reason=WHY))["state"] == "agreed"
    assert WHY not in portal(h, "GET", f"/requests/{task_id}").text


def test_accepting_changes_keeps_to_a_block(h):
    """Two answers sent back while there was room for one: the second waits until one is finished."""
    rule(h, "work.max_open_tasks", 1)
    rule(h, "work.limit_action", "block")
    first, second = wish(h), wish(h, title="Second invented wish")
    for task_id in (first, second):
        data(answered(h, task_id, points=30))
    data(says_yes(h, first))
    refused(says_yes(h, second), "OWN_TASK_LIMIT")
    assert request_row(h, second).state == "offered"
    change_rule(h, "work.max_open_tasks", 2)
    assert data(says_yes(h, second))["state"] == "agreed"


def test_accepting_changes_passes_a_warning(h):
    rule(h, "work.max_open_tasks", 1)
    task_id = wish(h)
    data(answered(h, task_id, points=30))
    give(h)
    assert data(says_yes(h, task_id))["state"] == "agreed"


# ---- a manager's own request, and who accepts --------------------------------------------


def test_nobody_decides_about_their_own_request(h):
    link_account(h, "lead", "visible")
    task_id = wish(h)
    # The only manager of the house asked, so the admins hear it.
    assert told(h, "house_requested") == ["admin hr", "admin owner"]
    shown = request_of(h, task_id)
    assert (shown["own"], shown["can"]) == (True, {"decide": False, "decline": False})
    assert data(dash(h, "GET", "/status"))["request_count"] == 0
    refused(answered(h, task_id), "OWN_REQUEST", 403)
    refused(declined(h, task_id), "OWN_REQUEST", 403)
    assert request_row(h, task_id).state == "waiting"
    assert data(answered(h, task_id, "hr"))["state"] == "agreed"


def test_the_asker_never_accepts_their_own_work(h):
    task_id = wish(h)
    own = {"acceptance.steps": [f"employee:{person_id(h, 'visible')}"]}
    refused(answered(h, task_id, task_settings=own), "SELF_ACCEPTOR", 422)
    link_account(h, "hr", "visible")
    other = {"acceptance.steps": [f"admin:{h.admins['hr'].id}"]}
    refused(
        dash(h, "POST", f"/requests/{task_id}/answer", json={
            "version": 1, "title": "Invented wish", "points": 40, "task_settings": other,
        }),
        "SELF_ACCEPTOR", 422,
    )  # fmt: skip
    assert request_row(h, task_id).state == "waiting"


def test_points_come_only_when_the_whole_chain_accepted(h):
    add_person(h, "tester")
    task_id = wish(h)
    chain = {"acceptance.steps": [f"employee:{person_id(h, 'tester')}"]}
    assert data(answered(h, task_id, task_settings=chain))["state"] == "offered"
    data(says_yes(h, task_id))
    data(hand_in(h, task_id))
    data(accept(h, task_id, "tester"))
    assert ledger(h, task_id) == {}
    data(accept(h, task_id))
    assert ledger(h, task_id) == {"visible": 40}


def test_statistics_tell_requested_work_apart(h):
    for task_id in (give(h), wish(h)):
        if request := rows(h, HouseTaskRequest, HouseTaskRequest.task_id == UUID(task_id)):
            assert request[0].state == "waiting"
            data(answered(h, task_id))
        data(hand_in(h, task_id))
        data(accept(h, task_id))
    measures = row_of(h, statistics(h, period=None), "visible")["measures"]
    assert (measures["done"], measures["requested"], measures["won"]) == (2, 1, 0)


# ---- urgent work -----------------------------------------------------------------------


def time_on(h, task_id):
    """A session with its time and a screenshot, linked to the request."""
    tracked(h, "visible", task_id, timedelta(hours=2), 600, deducted=60)
    shot(h, "visible", task_id, timedelta(hours=1))
    with h.factory() as db:
        for model in (WorkSession, Screenshot):
            for row in db.query(model).filter(model.task_id == UUID(task_id)):
                if hasattr(row, "updated_at"):
                    row.updated_at = datetime(2026, 1, 2, tzinfo=UTC)
        db.commit()


def test_it_can_be_worked_on_while_it_waits(h):
    task_id = wish(h)
    assert own_list(h)["open"][0]["track"] is True
    assert data(chooses(h, task_id))["pending"]["task_id"] == task_id
    started = h.client.post(
        "/api/v1/agent/sessions/start", headers=device_headers(h, "visible"), json={"task_id": task_id}
    )
    assert started.status_code < 300, started.text
    assert [str(row.task_id) for row in rows(h, WorkSession)] == [task_id]
    data(answered(h, task_id))
    # They were on it already, so the card is where the work is.
    assert on_board(h)[task_id]["meaning"] == "working"
    assert ledger(h, task_id) == {}


def test_a_house_can_turn_that_off(h):
    rule(h, "requests.track_while_waiting", False)
    task_id = wish(h)
    assert own_list(h)["open"][0]["track"] is False
    assert request_of(h, task_id, "visible")["can"]["track"] is False
    refused(chooses(h, task_id), "TASK_NOT_FOUND", 404)


def test_nobody_else_can_work_on_it(h):
    add_person(h, "ana")
    refused(chooses(h, wish(h), "ana"), "TASK_NOT_FOUND", 404)


@pytest.mark.parametrize("ending", ["declined", "refused", "withdrawn"])
def test_the_time_stays_when_there_is_no_agreement(h, ending):
    task_id = wish(h)
    time_on(h, task_id)
    (session,) = rows(h, WorkSession)
    (picture,) = rows(h, Screenshot)
    if ending == "declined":
        data(declined(h, task_id))
    elif ending == "withdrawn":
        data(takes_back(h, task_id))
    else:
        data(answered(h, task_id, points=1))
        data(says_no(h, task_id))
    assert request_row(h, task_id).state == ending
    for before, model in ((session, WorkSession), (picture, Screenshot)):
        (after,) = rows(h, model)
        changed = {
            column.key
            for column in model.__table__.columns
            if getattr(before, column.key) != getattr(after, column.key)
        }
        assert changed == {"task_id"} and after.task_id is None
    refused(chooses(h, task_id), "TASK_NOT_FOUND", 404)


def test_the_time_goes_with_the_task_when_it_is_agreed(h):
    task_id = wish(h)
    time_on(h, task_id)
    assert request_of(h, task_id)["tracked_seconds"] == 540
    data(answered(h, task_id))
    assert task_of(h, task_id)["tracked_seconds"] == 540
    assert [str(row.task_id) for row in rows(h, Screenshot)] == [task_id]


# ---- turned off ------------------------------------------------------------------------


def test_a_house_that_takes_no_requests(h):
    before = wish(h, title="Sent before")
    rule(h, "requests.allowed", False)
    refused(asked(h), "REQUESTS_OFF", 409)
    assert own_list(h)["can_ask"] is False
    # What was sent before can still be answered.
    assert data(portal(h, "GET", "/status"))["requests"] is True
    assert data(answered(h, before))["state"] == "agreed"
