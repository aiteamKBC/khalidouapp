"""Spec 023 M4, M5: the tasks cut from a bulk or split task (contract-m4.md, "The model", "cut_piece").

A piece is an ordinary task: what it takes from the task it was cut from, how it is delivered and
paid, what waits for it, and what archiving a partly given-out task closes (contract-m5.md). Invented
people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from decimal import Decimal
from uuid import UUID

import pytest

from auction_world import (
    accept,
    add_person,
    award,
    award_parts,
    award_row,
    award_units,
    bid_parts_of,
    bid_units,
    bulk,
    cancel,
    close,
    cut_from,
    finish_piece,
    give,
    hand_in,
    ledger,
    lot_of,
    lot_row,
    on_board,
    part,
    part_ids,
    person_id,
    piece_of,
    publish_new,
    refused,
    rest,
    run,
    send_bid,
    share,
    split,
    task_of,
    task_row,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    finish,
    h,
    new,
    portal,
    rows,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AuctionSettingValue, TaskAttachment, TaskLot

BRIEF = ("brief.txt", b"invented brief", "text/plain")


def shared_out(h, units, sent, **task):
    """A bulk task closed and awarded to everyone in ``sent``: (units, price) by person."""
    task_id = publish_new(h, "Photos", auction=bulk(units, 1), **task)["id"]
    hand_out(h, task_id, sent)
    return task_id


def hand_out(h, task_id, sent):
    """Bid, close and award: everyone in ``sent`` gets what they asked for."""
    for key, (wanted, price) in sent.items():
        if key not in h.employees:
            add_person(h, key)
        data(bid_units(h, task_id, key, wanted, price))
    close(h, task_id)
    picks = [(key, wanted) for key, (wanted, _price) in sent.items()]
    data(award_units(h, task_id, *picks))


def relist_units(h, task_id, left, size=None):
    """Put back in auction; the ids of the new lots."""
    before = set(cut_from(h, task_id))
    body = {"left": left, "lot_size": size, "min_points": 0.3, "max_points": 0.5}
    data(rest(h, task_id, "relist", **body))
    return [one for one in cut_from(h, task_id) if one not in before]


def win_single(h, task_id, key, points):
    data(send_bid(h, task_id, key, points))
    close(h, task_id)
    data(award(h, task_id, key))


def stage(h, task_id):
    return task_row(h, task_id).stage


# ---- what a piece takes with it --------------------------------------------------------


def test_a_piece_is_a_copy_of_what_the_managers_wrote(h):
    add_person(h, "tester")
    needed = new(h, "Needed")["id"]
    task_id = publish_new(
        h, "Photos", auction=bulk(300, 1), files=[BRIEF],
        description="Invented description", start_date="2031-01-02", deadline="2031-01-10",
        estimated_minutes=90, labels=["Alpha"], priority="high",
        metrics=[{"metric_id": "m1", "score": 7}], checklist=["First", "Second"],
        depends_on=[needed],
        task_settings={
            "acceptance.steps": [f"employee:{person_id(h, 'tester')}"],
            "bonus.max_percent": 30,
            "bulk.award_fewer": "asked",
        },
    )["id"]  # fmt: skip
    first = task_of(h, task_id)["checklist_items"][0]["id"]
    data(dash(h, "PATCH", f"/tasks/{task_id}/checklist/{first}", json={"completed": True}))
    data(run(h, task_id, "comments", body="Invented talk among managers"))
    hand_out(h, task_id, {"ana": (100, 0.3)})

    piece = piece_of(h, task_id, "ana")
    task = task_of(h, piece)
    for field in ("description", "start_date", "deadline", "labels", "priority", "metrics"):
        assert task[field] == task_of(h, task_id)[field], field
    # A step the managers had ticked is done for everyone.
    steps = [(one["title"], one["completed"]) for one in task["checklist_items"]]
    assert steps == [("Second", False)]
    assert [one["task_id"] for one in task["dependencies"]] == [needed]
    assert {
        row.key: row.value
        for row in rows(h, AuctionSettingValue, AuctionSettingValue.owner_id == UUID(piece))
    } == {
        "acceptance.steps": [f"employee:{person_id(h, 'tester')}"], "bonus.max_percent": 30,
    }  # fmt: skip

    # The estimate was for all of it, and what was said during the auction is not the winner's.
    assert (task["estimated_minutes"], task["comments"]) == (None, [])
    actions = {entry["action"] for entry in task["activity"]}
    assert "created" in actions and "published" not in actions

    # One stored file, a row for each task.
    kept = rows(h, TaskAttachment)
    assert {str(row.task_id) for row in kept} == {task_id, piece}
    assert len({row.storage_path for row in kept}) == 1
    (file,) = task["attachments"]
    path = f"/tasks/{piece}/attachments/{file['id']}/file"
    assert portal(h, "GET", path, key="ana").content == b"invented brief"


def test_changing_one_piece_changes_no_other(h):
    task_id = shared_out(h, 300, {"ana": (100, 0.3), "ben": (100, 0.3)}, checklist=["Step"])
    anas, bens = piece_of(h, task_id, "ana"), piece_of(h, task_id, "ben")
    item = task_of(h, anas)["checklist_items"][0]["id"]
    path = f"/tasks/{anas}/checklist/{item}"
    data(portal(h, "PATCH", path, key="ana", json={"completed": True}))
    data(dash(h, "PATCH", f"/tasks/{anas}", json={"title": "Renamed"}))
    for other in (bens, task_id):
        task = task_of(h, other)
        assert (task["title"], task["checklist"]) == ("Photos", {"done": 0, "total": 1})


def test_a_part_has_its_own_description_or_the_tasks(h):
    parts = [part("Header", description="About the header"), part("Footer")]
    task_id = publish_new(h, "Site", description="About the site", auction=split(*parts))["id"]
    data(bid_parts_of(h, task_id, "visible", {"Header": 20, "Footer": 20}))
    close(h, task_id)
    data(award_parts(h, task_id, {"Header": "visible", "Footer": "visible"}))
    found = {task["title"]: task["description"] for task in on_board_details(h)}
    assert found == {"Header": "About the header", "Footer": "About the site"}


def on_board_details(h):
    return [task_of(h, task_id) for task_id in on_board(h)]


# ---- delivery and points ---------------------------------------------------------------


def test_a_piece_is_delivered_accepted_and_paid_like_any_task(h):
    task_id = shared_out(h, 300, {"visible": (7, 0.35), "ana": (100, 0.3)})
    piece = piece_of(h, task_id, "visible")
    assert award_row(h, piece).agreed_points == Decimal("2.45")
    # A third of 2.45 is 0.8085: the helper's part is cut to the cent, the rest stays.
    share(h, piece, "ana", 33)
    data(hand_in(h, piece))
    assert (stage(h, piece), stage(h, piece_of(h, task_id, "ana"))) == ("submitted", "held")
    data(accept(h, piece))
    assert ledger(h, piece) == {"visible": 1.65, "ana": 0.8}
    assert (stage(h, piece), ledger(h, task_id)) == ("done", {})


def test_the_bonus_is_on_the_points_of_the_piece(h):
    task_id = shared_out(h, 300, {"ana": (300, 0.35)})
    piece = piece_of(h, task_id, "ana")
    data(hand_in(h, piece, "ana"))
    data(accept(h, piece, bonus_percent=10, bonus_reason="Invented"))
    assert ledger(h, piece) == {"ana": 115.5}


# ---- a settled task --------------------------------------------------------------------


def test_nothing_about_a_settled_task_changes_but_the_talk(h):
    task_id = publish_new(h, "Photos", auction=bulk(100, 1), checklist=["Step"])["id"]
    item = task_of(h, task_id)["checklist_items"][0]["id"]
    other = new(h, "Other")["id"]
    hand_out(h, task_id, {"ana": (100, 0.3)})
    path = f"/tasks/{task_id}"
    for method, address, request in (
        ("PATCH", path, {"json": {"title": "Changed"}}),
        ("POST", f"{path}/archive", {"json": {"reason": "Invented"}}),
        ("POST", f"{path}/checklist", {"json": {"title": "Added"}}),
        ("PATCH", f"{path}/checklist/{item}", {"json": {"completed": True}}),
        ("DELETE", f"{path}/checklist/{item}", {}),
        ("POST", f"{path}/attachments", {"files": {"file": BRIEF}}),
        ("POST", f"{path}/block", {"json": {"reason": "Invented"}}),
        ("POST", f"{path}/dependencies", {"json": {"depends_on_task_id": other}}),
    ):
        refused(dash(h, method, address, **request), "TASK_SETTLED", 409)
    data(run(h, task_id, "comments", body="Invented talk"))
    task = task_of(h, task_id)
    assert (task["title"], task["checklist"], task["blocked"], task["attachments"]) == (
        "Photos", {"done": 0, "total": 1}, False, [],
    )  # fmt: skip
    assert len(task["comments"]) == 1
    assert task_row(h, task_id).status == "active"


# ---- what waits for all of it ----------------------------------------------------------


def test_a_dependent_task_waits_for_every_piece(h):
    rule(h, "work.dependencies_block_start", True)
    task_id = publish_new(h, "Photos", auction=bulk(300, 1))["id"]
    after = give(h, title="After", depends_on=[task_id])
    move = f"/tasks/{after}/move"

    def still_waits():
        refused(portal(h, "POST", move, json={"column_id": "c3"}), "WAITING_FOR_DEPENDENCIES", 409)
        (needed,) = task_of(h, after)["dependencies"]
        assert needed["done"] is False

    hand_out(h, task_id, {"ana": (100, 0.3), "ben": (100, 0.3)})
    for key in ("ana", "ben"):
        finish_piece(h, piece_of(h, task_id, key), key)
    still_waits()  # 100 are nobody's yet
    (lot,) = relist_units(h, task_id, 100)
    assert lot_row(h, task_id).settled_at is not None
    still_waits()  # in auction
    hand_out(h, lot, {"cara": (100, 0.3)})
    still_waits()  # being done
    finish_piece(h, piece_of(h, lot, "cara"), "cara")
    assert (stage(h, lot), stage(h, task_id)) == ("done", "done")
    data(portal(h, "POST", move, json={"column_id": "c3"}))
    (needed,) = task_of(h, after)["dependencies"]
    assert needed["done"] is True


def test_a_part_back_in_auction_finishes_the_whole(h):
    """A split task, one part of it relisted, won and accepted."""
    task_id = publish_new(h, auction=split(part("Header"), part("Footer")))["id"]
    data(bid_parts_of(h, task_id, "visible", {"Header": 20}))
    close(h, task_id)
    data(award_parts(h, task_id, {"Header": "visible"}))
    finish_piece(h, piece_of(h, task_id, "visible"), "visible")
    footer = part_ids(h, task_id)["Footer"]
    data(rest(h, task_id, "relist", part_id=footer, min_points=10, max_points=60))
    (piece,) = [one for one in cut_from(h, task_id) if str(lot_row(h, one).part_id) == footer]
    assert stage(h, task_id) == "auction"
    win_single(h, piece, "visible", 30)
    assert stage(h, task_id) == "auction"
    finish_piece(h, piece, "visible")
    assert (stage(h, task_id), ledger(h, piece)) == ("done", {"visible": 30})
    response = rest(h, task_id, "drop", part_id=footer)
    refused(response, "TASK_FINISHED", 409)


def test_units_relisted_twice_finish_three_levels_up(h):
    top = shared_out(h, 300, {"ana": (100, 0.3)})
    (middle,) = relist_units(h, top, 200)
    hand_out(h, middle, {"ben": (100, 0.3)})
    (bottom,) = relist_units(h, middle, 100)
    hand_out(h, bottom, {"cara": (100, 0.3)})
    assert [lot_of(h, one)["left"] for one in (top, middle, bottom)] == [0, 0, 0]
    # The last piece of the first level is not the last of the work.
    for above, key in ((top, "ana"), (middle, "ben")):
        finish_piece(h, piece_of(h, above, key), key)
        assert {stage(h, one) for one in (top, middle, bottom)} == {"auction"}
    finish_piece(h, piece_of(h, bottom, "cara"), "cara")
    assert {stage(h, one) for one in (top, middle, bottom)} == {"done"}
    units = [row.units for row in rows(h, TaskLot, TaskLot.kind == "single")]
    assert units == [100, 100, 100]


# ---- archiving -------------------------------------------------------------------------


def test_an_archived_piece_was_decided_and_nobody_waits_for_it(h):
    task_id = shared_out(h, 300, {"ana": (100, 0.3), "ben": (200, 0.3)})
    finish_piece(h, piece_of(h, task_id, "ana"), "ana")
    assert stage(h, task_id) == "auction"
    data(run(h, piece_of(h, task_id, "ben"), "archive", reason="Invented"))
    assert stage(h, task_id) == "done"
    shown = lot_of(h, task_id)
    assert shown["left"] == 0  # the units do not come back
    states = {piece["person"]["id"]: piece["state"] for piece in shown["pieces"]}
    assert states == {person_id(h, "ana"): "done", person_id(h, "ben"): "archived"}


def test_an_archived_lot_ends_its_auction_and_frees_the_task_above(h):
    task_id = shared_out(h, 300, {"ana": (200, 0.3)})
    (lot,) = relist_units(h, task_id, 100)
    finish_piece(h, piece_of(h, task_id, "ana"), "ana")
    assert stage(h, task_id) == "auction"
    data(run(h, lot, "archive", reason="Invented"))
    assert 400 <= bid_units(h, lot, "ana", 50, 0.3).status_code < 500
    assert (stage(h, task_id), lot_of(h, task_id)["left"]) == ("done", 0)


@pytest.mark.parametrize("kind", ["bulk", "split"])
def test_a_task_nobody_took_can_be_archived_whole(h, kind):
    task_id = publish_new(h, auction=bulk() if kind == "bulk" else split())["id"]
    cancel(h, task_id)
    data(run(h, task_id, "archive", reason="Invented"))
    assert on_board(h) == {} and cut_from(h, task_id) == []
    assert not any(task_of(h, task_id)["can"].values())


# ---- archiving a partly given-out task ---------------------------------------------------


@pytest.fixture()
def partly(h):
    """100 of 300 given to "ana"; 200 are nobody's."""
    return shared_out(h, 300, {"ana": (100, 0.3)})


def closes(h, task_id, who="admin lead"):
    return task_of(h, task_id, who)["archive_closes"]


def archive(h, task_id, **body):
    return run(h, task_id, "archive", reason="Invented", **body)


def test_archiving_says_what_it_closes_and_waits_for_a_yes(h, partly):
    rule(h, "work.dependencies_block_start", True)
    after = give(h, title="After", depends_on=[partly])
    finish(h, give(h, title="Finished", depends_on=[partly]))
    data(archive(h, give(h, title="Archived", depends_on=[partly])))
    give(h, title="Unrelated")
    expected = {"units": 200, "parts": 0, "waiting": [{"id": after, "title": "After"}]}
    assert closes(h, partly) == expected

    for body in ({}, {"confirm_closes": False}):
        assert refused(archive(h, partly, **body), "CONFIRM_CLOSES", 409) == expected
    assert task_row(h, partly).status == "active" and partly in on_board(h)

    data(archive(h, partly, confirm_closes=True))
    assert task_row(h, partly).status == "archived"
    # What was given out goes on, and the task that waited can start.
    finish_piece(h, piece_of(h, partly, "ana"), "ana")
    data(portal(h, "POST", f"/tasks/{after}/move", json={"column_id": "c3"}))


def test_parts_nobody_took_are_counted(h):
    task_id = publish_new(h, auction=split())["id"]
    data(bid_parts_of(h, task_id, "visible", {"Header": 20}))
    close(h, task_id)
    data(award_parts(h, task_id, {"Header": "visible"}))
    expected = {"units": None, "parts": 2, "waiting": []}
    assert closes(h, task_id) == expected
    assert refused(archive(h, task_id), "CONFIRM_CLOSES", 409) == expected
    data(archive(h, task_id, confirm_closes=True))


def test_nothing_to_confirm_when_nothing_was_cut_or_nothing_is_left(h, partly):
    ordinary = give(h, title="Ordinary")
    give(h, title="After", depends_on=[ordinary])
    whole = publish_new(h, auction=bulk(300, 1))["id"]
    cancel(h, whole)
    piece = piece_of(h, partly, "ana")
    for task_id in (ordinary, whole, piece):
        assert closes(h, task_id) is None
        data(archive(h, task_id))
    data(rest(h, partly, "drop", left=200))
    assert closes(h, partly) is None


def test_the_people_doing_the_work_are_not_told_what_is_left(h, partly):
    assert closes(h, piece_of(h, partly, "ana"), "ana") is None
