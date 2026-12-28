"""Spec 023 M5: a routine is an umbrella over numbered versions (contract-m5.md, "The model", "Routes").

Making one, numbering, stopping and starting, the last version unfinished, pieces, and who may reach
it. What a new version takes with it is in ``test_auction_routine_next``. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from uuid import UUID

import pytest

from auction_routine_world import (
    NAME,
    TERMS,
    again,
    archive,
    back_in_auction,
    bid_and_win,
    change,
    do_work,
    follows,
    given,
    make_routine,
    next_form,
    routine,
    routines,
    share_out,
    start,
    version,
    wide,
)
from auction_world import (
    add_person,
    award_parts,
    bid_parts_of,
    bulk,
    cancel,
    close,
    cut_from,
    give,
    held_by,
    lot,
    nobody,
    on_board,
    publish_new,
    refused,
    split,
    task_of,
    tracker,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    make_house,
    payload,
    portal,
    rows,
    rule,
    send_task,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import RoutineTask, RoutineVersion, Task

ROUTINE_KEYS = {
    "id", "house", "name", "active", "next_number", "versions", "totals", "unfinished", "overlap",
    "can",
}  # fmt: skip
VERSION_KEYS = {
    "task_id", "number", "title", "kind", "state", "published_at", "people", "points",
    "unit_points", "points_hidden", "bids", "days", "late_days", "tracked_seconds", "returns",
    "tickets", "accepted_at", "changes",
}  # fmt: skip
TOTAL_KEYS = {
    "finished", "points", "average_points", "average_unit_points", "average_days", "average_bids",
    "on_time", "with_deadline", "tracked_seconds", "returns", "tickets",
}  # fmt: skip


def publish_version(h, routine_id, number, *, actor="lead", house=None, **task):
    """The bare answer, for a version that may be refused."""
    body = lot(next_version=follows(routine_id, number), **task)
    return send_task(h, body, actor=actor, house=house)


def numbers(h, routine_id):
    return [row["number"] for row in routine(h, routine_id)["versions"]]


# ---- making one ------------------------------------------------------------------------


def test_a_new_task_becomes_version_one(h):
    task_id, routine_id = start(h, "Photos of January")
    task = task_of(h, task_id)
    assert task["routine"] == {"id": routine_id, "name": NAME, "number": 1}
    assert on_board(h)[task_id]["routine"] == task["routine"]
    assert task["can"]["make_routine"] is False

    shown = routine(h, routine_id)
    assert set(shown) == ROUTINE_KEYS | {"people"}
    assert (shown["id"], shown["name"], shown["active"], shown["next_number"]) == (
        routine_id, NAME, True, 2,
    )  # fmt: skip
    assert shown["house"]["id"] == str(h.house)
    assert (shown["overlap"], shown["can"]) == ("warn", {"publish": True, "edit": True})
    assert shown["unfinished"] == {"task_id": task_id, "number": 1, "state": "auction"}
    assert set(shown["totals"]) == TOTAL_KEYS
    (first,) = shown["versions"]
    assert set(first) == VERSION_KEYS
    assert (first["task_id"], first["number"], first["title"], first["kind"], first["state"]) == (
        task_id, 1, "Photos of January", "single", "auction",
    )  # fmt: skip
    assert (first["changes"], first["people"], first["points"]) == ([], [], None)

    listed = routines(h)
    assert set(listed) == {"house", "items", "next"}
    assert (listed["house"]["id"], listed["next"]) == (str(h.house), None)
    assert listed["items"] == [{key: shown[key] for key in ROUTINE_KEYS}]


def test_work_given_straight_to_a_person_can_be_a_version_too(h):
    task = given(h, new_routine={"en": "", "ar": "صور الأسبوع"})
    assert task["routine"]["name"] == {"en": "", "ar": "صور الأسبوع"}
    first = version(h, task["routine"]["id"], 1)
    assert (first["state"], [one["id"] for one in first["people"]]) == (
        "held", [str(h.employees["visible"].id)],
    )  # fmt: skip


def test_an_ordinary_task_belongs_to_no_routine(h):
    task = task_of(h, give(h))
    assert (task["routine"], task["can"]["make_routine"]) == (None, True)
    assert task_of(h, task["id"], "visible")["can"]["make_routine"] is False


def test_an_existing_task_becomes_version_one(h):
    """In auction, held, or finished."""
    waiting, held, done = publish_new(h)["id"], give(h, title="Held"), give(h, title="Done")
    do_work(h, done, "visible")
    for task_id in (waiting, held, done):
        shown = data(make_routine(h, task_id))
        assert set(shown) == ROUTINE_KEYS | {"people"}
        assert [(row["task_id"], row["number"]) for row in shown["versions"]] == [(task_id, 1)]
        refused(make_routine(h, task_id), "ALREADY_ROUTINE", 409)
    assert len(rows(h, RoutineTask)) == len(rows(h, RoutineVersion)) == 3


def test_an_archived_task_makes_no_routine(h):
    task_id = give(h)
    archive(h, task_id)
    assert task_of(h, task_id)["can"]["make_routine"] is False
    assert make_routine(h, task_id).status_code == 404
    assert rows(h, RoutineTask) == []


def test_a_routine_needs_a_name(h):
    task_id = give(h)
    before = len(rows(h, Task))
    for name in ({"en": "", "ar": ""}, {"en": "  "}, {"en": "x" * 121}):
        assert make_routine(h, task_id, name=name).status_code == 422, name
        assert send_task(h, lot(new_routine=name)).status_code == 422, name
    assert rows(h, RoutineTask) == [] and len(rows(h, Task)) == before


def test_a_task_belongs_to_one_routine(h):
    _task_id, routine_id = start(h)
    body = lot(new_routine=NAME, next_version=follows(routine_id, 2))
    assert send_task(h, body).status_code == 422
    assert numbers(h, routine_id) == [1]


def test_what_was_published_is_kept_with_the_version(h):
    start(h)
    (saved,) = rows(h, RoutineVersion)
    assert set(saved.terms) == set(TERMS)


# ---- numbers ---------------------------------------------------------------------------


def test_versions_are_numbered_one_after_the_other(h):
    first, routine_id = start(h)
    second = again(h, routine_id, 2)
    third = again(h, routine_id, 3)
    shown = routine(h, routine_id)
    assert [(row["number"], row["task_id"]) for row in shown["versions"]] == [
        (1, first), (2, second), (3, third),
    ]  # fmt: skip
    assert shown["next_number"] == 4
    assert task_of(h, third)["routine"] == {"id": routine_id, "name": NAME, "number": 3}


def test_two_managers_never_publish_the_same_version(h):
    """Both opened the form while version 2 was the next one."""
    _task_id, routine_id = start(h)
    data(publish_version(h, routine_id, 2), 201)
    before = len(rows(h, Task))
    refused(publish_version(h, routine_id, 2, actor="hr"), "VERSION_EXISTS", 409)
    for number in (4, 100):  # nor may a number be skipped
        refused(publish_version(h, routine_id, number), "VERSION_EXISTS", 409)
    for number in (0, 1):
        assert publish_version(h, routine_id, number).status_code == 422
    # A refused version leaves no task behind.
    assert len(rows(h, Task)) == before
    assert numbers(h, routine_id) == [1, 2]


def test_a_number_is_never_used_again(h):
    _task_id, routine_id = start(h)
    archive(h, again(h, routine_id, 2))
    assert routine(h, routine_id)["next_number"] == 3
    refused(publish_version(h, routine_id, 2), "VERSION_EXISTS", 409)
    again(h, routine_id, 3)
    assert numbers(h, routine_id) == [1, 2, 3]


def test_a_version_belongs_to_a_routine_of_this_house(h):
    other = make_house(h, "Second house")
    _task_id, routine_id = start(h)
    refused(publish_version(h, routine_id, 2, house=other), "ROUTINE_NOT_FOUND", 404)
    refused(publish_version(h, nobody(), 2), "ROUTINE_NOT_FOUND", 404)
    assert numbers(h, routine_id) == [1]


# ---- the switch of the house -----------------------------------------------------------


def test_a_house_without_routines_makes_none_and_still_reads_them(h):
    _task_id, routine_id = start(h)
    plain = give(h)
    before = len(rows(h, Task))
    rule(h, "routine.allowed", False)
    for response in (
        make_routine(h, plain),
        publish_version(h, routine_id, 2),
        send_task(h, lot(new_routine=NAME)),
        send_task(h, payload(h, new_routine=NAME)),
    ):
        refused(response, "KIND_OFF", 409)
    assert len(rows(h, Task)) == before
    assert task_of(h, plain)["can"]["make_routine"] is False
    assert numbers(h, routine_id) == [1]
    assert routine(h, routine_id)["can"]["publish"] is False
    assert [item["id"] for item in routines(h)["items"]] == [routine_id]


# ---- stopping, starting, renaming ------------------------------------------------------


def test_a_stopped_routine_publishes_nothing_until_it_is_started(h):
    task_id, routine_id = start(h)
    stopped = data(change(h, routine_id, active=False))
    assert set(stopped) == ROUTINE_KEYS | {"people"}
    assert (stopped["active"], stopped["can"]["publish"]) == (False, False)
    refused(next_form(h, routine_id), "ROUTINE_STOPPED", 409)
    refused(publish_version(h, routine_id, 2), "ROUTINE_STOPPED", 409)
    # The work that is out goes on, and nothing is deleted.
    bid_and_win(h, task_id, "visible", visible=20)
    assert version(h, routine_id, 1)["state"] == "held"
    data(change(h, routine_id, active=False))  # a second click changes nothing

    started = data(change(h, routine_id, active=True))
    assert (started["active"], started["can"]["publish"], started["next_number"]) == (True, True, 2)
    data(publish_version(h, routine_id, 2), 201)


def test_a_new_name_is_shown_on_every_version(h):
    task_id, routine_id = start(h)
    renamed = {"en": "Monthly photos", "ar": ""}
    shown = data(change(h, routine_id, name=renamed))
    assert (shown["name"], shown["active"]) == (renamed, True)
    assert task_of(h, task_id)["routine"]["name"] == renamed
    assert task_of(h, task_id)["title"] == "Photos"
    assert change(h, routine_id, name={"en": ""}).status_code == 422
    assert change(h, routine_id, number=7).status_code == 422
    assert routine(h, routine_id)["name"] == renamed


# ---- the last version is not finished --------------------------------------------------


def test_the_form_warns_and_the_server_allows_it(h):
    task_id, routine_id = start(h)
    form = data(next_form(h, routine_id))
    unfinished = {"task_id": task_id, "number": 1, "state": "auction"}
    assert (form["overlap"], form["unfinished"]) == ("warn", unfinished)
    second = again(h, routine_id, 2)
    # Only the newest is named.
    assert routine(h, routine_id)["unfinished"] == {
        "task_id": second, "number": 2, "state": "auction",
    }  # fmt: skip


def test_a_house_may_refuse_a_version_before_the_last_is_finished(h):
    rule(h, "routine.overlap", "block")
    task_id, routine_id = start(h)
    before = len(rows(h, Task))
    refused(publish_version(h, routine_id, 2), "VERSION_UNFINISHED", 409)
    bid_and_win(h, task_id, "visible", visible=20)
    refused(publish_version(h, routine_id, 2), "VERSION_UNFINISHED", 409)
    assert len(rows(h, Task)) == before
    assert data(next_form(h, routine_id))["overlap"] == "block"

    do_work(h, task_id, "visible")
    assert routine(h, routine_id)["unfinished"] is None
    second = again(h, routine_id, 2)
    refused(publish_version(h, routine_id, 3), "VERSION_UNFINISHED", 409)
    # Ambiguous: an archived version is never "finished", but nothing of it runs any more, and a
    # routine that could never go on would be of no use.
    archive(h, second)
    assert routine(h, routine_id)["unfinished"] is None
    again(h, routine_id, 3)


# ---- bulk and split versions -----------------------------------------------------------


def test_the_pieces_of_a_version_are_that_version(h):
    task_id, routine_id = start(h, auction=bulk(300, 1))
    pieces = share_out(h, task_id, ana=(100, 0.3), ben=(100, 0.3))
    (relisted,) = back_in_auction(h, task_id, 100)
    deeper = share_out(h, relisted, cara=(100, 0.3))
    expected = {"id": routine_id, "name": NAME, "number": 1}
    board = on_board(h)
    for piece in (*pieces.values(), relisted, *deeper.values()):
        task = task_of(h, piece)
        assert (task["routine"], task["can"]["make_routine"]) == (expected, False)
        refused(make_routine(h, piece), "PIECE_OF_TASK", 409)
        if piece in board:
            assert board[piece]["routine"] == expected
    # One version, whatever it was cut into.
    (saved,) = rows(h, RoutineVersion)
    assert str(saved.task_id) == task_id
    assert numbers(h, routine_id) == [1]


def test_a_piece_of_an_ordinary_task_is_no_routine_but_the_whole_is(h):
    task_id = publish_new(h, auction=split())["id"]
    data(bid_parts_of(h, task_id, "visible", {"Header": 20}))
    close(h, task_id)
    data(award_parts(h, task_id, {"Header": "visible"}))
    (piece,) = cut_from(h, task_id)
    assert task_of(h, piece)["routine"] is None
    refused(make_routine(h, piece), "PIECE_OF_TASK", 409)
    shown = data(make_routine(h, task_id))
    assert task_of(h, piece)["routine"] == {"id": shown["id"], "name": NAME, "number": 1}
    assert shown["versions"][0]["kind"] == "split"


def test_every_kind_is_published_again(h):
    for kind, terms, more in (
        ("bulk", bulk(300, 1), bulk(500, 1)), ("split", split(), split()), ("single", wide(), wide()),
    ):  # fmt: skip
        _task_id, routine_id = start(h, kind, auction=terms)
        second = again(h, routine_id, 2, kind, auction=more)
        assert [row["kind"] for row in routine(h, routine_id)["versions"]] == [kind, kind]
        assert task_of(h, second)["can"]["run_auction"] is True


# ---- the list --------------------------------------------------------------------------


def test_active_routines_come_first_and_the_newest_version_first(h):
    ids = {name: start(h, name, {"en": name, "ar": ""})[1] for name in ("A", "B", "C")}

    def order():
        return [item["name"]["en"] for item in routines(h)["items"]]

    assert order() == ["C", "B", "A"]
    again(h, ids["A"], 2)
    assert order() == ["A", "C", "B"]
    data(change(h, ids["A"], active=False))
    assert order() == ["C", "B", "A"]


def test_the_list_comes_twenty_at_a_time(h):
    names = [f"Routine {number}" for number in range(23)]
    for number, name in enumerate(names):
        given(h, new_routine={"en": name, "ar": ""})
        if number < 2:  # two stopped ones, which belong at the end of the second page
            data(change(h, routines(h)["items"][0]["id"], active=False))
    first = routines(h)
    second = routines(h, cursor=first["next"])
    assert (len(first["items"]), len(second["items"]), second["next"]) == (20, 3, None)
    shown = [item["name"]["en"] for item in (*first["items"], *second["items"])]
    assert shown == [*reversed(names[2:]), *reversed(names[:2])]


# ---- who may reach it ------------------------------------------------------------------


@pytest.mark.parametrize("actor", ["empty", "foreign"])
def test_another_house_or_company_reaches_no_routine(h, actor):
    """Account "empty" runs another house of this company; "foreign" is an admin of another one."""
    company = h.other_company_id if actor == "foreign" else None
    theirs = make_house(h, "Another house", everyone=True, manager=actor, company=company)
    task_id, routine_id = start(h)
    plain = give(h)
    refused(dash(h, "GET", f"/{h.house}/routines", actor), "HOUSE_NOT_FOUND", 404)
    refused(dash(h, "GET", f"/routines/{routine_id}", actor), "ROUTINE_NOT_FOUND", 404)
    refused(next_form(h, routine_id, actor), "ROUTINE_NOT_FOUND", 404)
    refused(change(h, routine_id, actor, active=False), "ROUTINE_NOT_FOUND", 404)
    refused(change(h, routine_id, actor, name={"en": "Taken"}), "ROUTINE_NOT_FOUND", 404)
    refused(make_routine(h, plain, actor), "TASK_NOT_FOUND", 404)
    refused(publish_version(h, routine_id, 2, actor=actor), "HOUSE_NOT_FOUND", 404)
    # Nor through a house of their own.
    refused(publish_version(h, routine_id, 2, actor=actor, house=theirs), "ROUTINE_NOT_FOUND", 404)
    assert routines(h, actor, house=theirs)["items"] == []

    shown = routine(h, routine_id)
    assert (shown["name"], shown["active"], shown["next_number"]) == (NAME, True, 2)
    assert task_of(h, plain)["routine"] is None
    assert task_of(h, task_id)["routine"]["number"] == 1


def test_an_admin_of_the_company_reaches_every_house(h):
    task_id, routine_id = start(h)
    assert routine(h, routine_id, "hr")["can"] == {"publish": True, "edit": True}
    data(publish_version(h, routine_id, 2, actor="hr"), 201)
    data(change(h, routine_id, "owner", active=False))
    assert [item["id"] for item in routines(h, "hr")["items"]] == [routine_id]
    assert task_of(h, task_id, "admin hr")["routine"]["id"] == routine_id


def test_a_house_shows_only_its_own_routines(h):
    other = make_house(h, "Second house")
    _task_id, here = start(h)
    there = publish_new(h, house=other, new_routine={"en": "There"})["routine"]["id"]
    assert [item["id"] for item in routines(h)["items"]] == [here]
    assert [item["id"] for item in routines(h, house=other)["items"]] == [there]
    assert routine(h, there)["house"]["id"] == str(other)


def test_employees_have_no_way_to_a_routine(h):
    task_id, routine_id = start(h)
    for side in (portal, tracker):
        for method, path, body in (
            ("GET", f"/{h.house}/routines", None),
            ("GET", f"/routines/{routine_id}", None),
            ("GET", f"/routines/{routine_id}/next", None),
            ("PATCH", f"/routines/{routine_id}", {"active": False}),
            ("POST", f"/tasks/{task_id}/routine", {"name": NAME}),
        ):
            response = side(h, method, path, key="visible", json=body)
            assert response.status_code in {404, 405}, (side.__name__, path)
    assert routine(h, routine_id)["active"] is True


def test_a_version_given_to_a_person_follows_the_rules_of_any_new_task(h):
    _task_id, routine_id = start(h)
    add_person(h, "ana")
    task = given(h, "ana", next_version=follows(routine_id, 2))
    assert (held_by(h, task["id"]), task["routine"]["number"]) == ("ana", 2)
    rule(h, "assignment.direct", False)
    body = payload(h, next_version=follows(routine_id, 3))
    refused(send_task(h, body), "DIRECT_ASSIGNMENT_OFF", 409)
    assert numbers(h, routine_id) == [1, 2]


def test_a_cancelled_version_is_published_again_as_the_same_version(h):
    task_id, routine_id = start(h)
    cancel(h, task_id)
    data(dash(h, "POST", f"/tasks/{task_id}/publish", json=wide()))
    assert numbers(h, routine_id) == [1]
    assert rows(h, RoutineVersion)[0].task_id == UUID(task_id)
