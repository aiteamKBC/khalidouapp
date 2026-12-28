"""Spec 023 M6: work that did not work out and comes back to the manager (contract-m6.md, "Work
taken back").

"visible" holds the work for 55 points; "ana" helps and "ben" is free. Expected answers are written by
hand from the contract. Invented people only.
"""

# ruff: noqa: F811 - fixtures are imported by name
from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy import select

from auction_routine_world import bid_and_win, follows, routine, share_out, start, wide
from auction_strike_world import (
    WHY,
    bans,
    company_rule,
    fail,
    give_to,
    heard,
    of_award,
    strike_rows,
)
from auction_world import (
    accept,
    acceptors,
    add_manager,
    add_person,
    award,
    award_parts,
    award_row,
    bid_parts_of,
    bulk,
    cancel,
    close,
    cut_from,
    everything,
    finish_piece,
    give,
    hand_in,
    held_by,
    in_force,
    ledger,
    link_account,
    lot,
    lot_of,
    offer,
    on_board,
    open_ticket,
    part,
    person_id,
    piece_of,
    publish,
    publish_new,
    refused,
    rest,
    run,
    send_bid,
    share,
    split,
    task_of,
    task_row,
    tracker,
    withdraw,
)
from test_auction_evidence import HOUR, shot, tracked
from test_auction_lot_sealed import numbers_in
from test_auction_scope import leave_team
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    PERSON_KEYS,
    dash,
    h,
    portal,
    rows,
    rule,
    send_task,
)
from test_auction_tracking import (  # noqa: F401 - fixtures
    START,
    factory,
    houses,
    http,
    lose_connection,
    world,
)
from test_auction_veil import managers_bid, photos, win_single  # noqa: F401 - fixtures
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import (
    Screenshot,
    TaskAcceptanceStep,
    TaskAward,
    TaskAwardShare,
    TaskSubmission,
    TaskTicket,
    WorkSession,
)
from app.services.projects import list_employee_tasks

RETURNED_KEYS = {"person", "reason", "at", "by", "strikes", "banned", "earlier", "sealed"}
EARLIER_KEYS = {
    "person", "points", "units", "unit_points", "deadline", "had_it", "banned", "still_member",
    "open_tasks", "at_limit",
}  # fmt: skip
KIND = "house_work_returned"


@pytest.fixture()
def work(h):
    add_person(h, "ana")
    add_person(h, "ben")
    return give(h)


def returned(h, task_id, actor="lead"):
    return task_of(h, task_id, f"admin {actor}")["returned"]


def earlier(h, task_id, actor="lead"):
    """Who bid before, as (name, points), in the order shown."""
    keys = {person_id(h, key): key for key in h.employees}
    return [(keys[row["person"]["id"]], row["points"]) for row in returned(h, task_id, actor)["earlier"]]


def untouched(h, task_id):
    """It is still with "visible" and nobody was told anything."""
    assert held_by(h, task_id) == "visible"
    assert (award_row(h, task_id).failed_at, heard(h, KIND)) == (None, {})


# ---- what happens to the work ----------------------------------------------------------


def test_the_task_comes_back_with_nobody_on_it(h, work):
    assert task_of(h, work)["can"]["take_back"] is True
    shown = data(fail(h, work))
    assert shown["id"] == work
    assert (shown["meaning"], shown["column_id"], shown["came_back"]) == ("auction", "c1", True)
    assert (shown["holder"], shown["points"], shown["auction"]) == (None, None, None)
    can = shown["can"]
    assert (can["publish"], can["assign"], can["edit"], can["take_back"]) == (True, True, True, False)
    card = on_board(h)[work]
    assert (card["came_back"], card["holder"], card["meaning"]) == (True, None, "auction")
    assert task_row(h, work).assignee_employee_id is None

    (row,) = rows(h, TaskAward, TaskAward.task_id == UUID(work))
    assert (row.state, row.fail_reason) == ("ended", WHY)
    assert row.failed_at is not None and row.ended_at is not None
    assert row.ended_by_admin_id == h.admins["lead"].id


def test_nobody_gets_points(h, work):
    share(h, work, "ana", 30)
    data(hand_in(h, work))
    data(fail(h, work))
    assert ledger(h, work) == {} and in_force(h, work) == {}
    for key in ("visible", "ana"):
        points = data(portal(h, "GET", "/points", key=key))
        assert (points["balance"], points["pending"]) == (0, 0), key


def offered(h, task_id):
    data(offer(h, task_id, "ana", 30))


def handed_in(h, task_id):
    share(h, task_id, "ana", 30)
    data(hand_in(h, task_id))


def with_a_ticket(h, task_id):
    handed_in(h, task_id)
    data(open_ticket(h, task_id, "tester"))


@pytest.mark.parametrize("so_far", [offered, handed_in, with_a_ticket])
def test_what_hung_on_it_ends_as_when_the_work_goes_to_someone_else(h, work, so_far):
    add_person(h, "tester")
    acceptors(h, "tester")
    given_away, taken_back = give(h, title="Given away"), give(h, title="Taken back")
    old = {task_id: award_row(h, task_id).id for task_id in (given_away, taken_back)}
    for task_id in old:
        so_far(h, task_id)
    data(give_to(h, given_away, "ben"))
    data(fail(h, taken_back))

    def states(task_id):
        return [
            sorted(row.state for row in of_award(h, model, old[task_id]))
            for model in (TaskAwardShare, TaskSubmission, TaskAcceptanceStep, TaskTicket)
        ]

    assert states(taken_back) == states(given_away)
    assert {row.state for row in of_award(h, TaskAwardShare, old[taken_back])} == {"ended"}
    shown = task_of(h, taken_back)
    assert (shown["helpers"], shown["open_tickets"], shown["shares"]["helpers"]) == (0, 0, [])
    # Nobody is asked to look at it any more, or to answer.
    assert data(portal(h, "GET", "/reviews", key="tester"))["items"] == []
    assert data(portal(h, "GET", "/offers", key="ana"))["waiting"] == 0


def test_files_comments_checklist_and_history_stay(h):
    task_id = give(
        h, checklist=["First", "Second"], description="Invented text", labels=["Alpha"],
        deadline="2031-01-10", metrics=[{"metric_id": "m1", "score": 7}],
        files=[("brief.txt", b"invented brief", "text/plain")],
    )
    data(run(h, task_id, "comments", body="Invented comment"))
    before = task_of(h, task_id)
    data(fail(h, task_id))
    after = task_of(h, task_id)
    for field in (
        "title", "description", "labels", "deadline", "metrics", "checklist_items", "comments",
        "attachments", "priority",
    ):  # fmt: skip
        assert after[field] == before[field], field
    kept = {row["id"] for row in after["activity"]}
    assert {row["id"] for row in before["activity"]} < kept


def test_tracked_time_and_screenshots_are_not_touched(h, work):
    share(h, work, "ana", 30)
    tracked(h, "visible", work, 3 * HOUR, 600, deducted=60)
    tracked(h, "ana", work, 2 * HOUR, 120)
    shot(h, "visible", work, 2 * HOUR)

    def everything_tracked():
        return [
            {column.key: getattr(row, column.key) for column in model.__table__.columns}
            for model in (WorkSession, Screenshot)
            for row in sorted(rows(h, model), key=lambda one: str(one.id))
        ]

    before = everything_tracked()
    assert len(before) == 3 and task_of(h, work)["tracked_seconds"] == 660  # 600 - 60 and 120
    data(fail(h, work))
    assert everything_tracked() == before
    assert task_of(h, work)["tracked_seconds"] == 660


@pytest.mark.parametrize("change", ["given away", "taken back"])
def test_a_tracker_still_on_it_falls_to_no_task(world, http, houses, change):
    """The same rule, and the same session, as when the work goes to someone else."""
    task = world.house_task()
    other, _device = world.person("two")
    world.add(
        TaskAward(
            company_id=world.company.id, house_id=world.house.id, task_id=task.id,
            employee_id=world.employee.id, agreed_points=55, source="direct", state="active",
            awarded_by_admin_id=world.admin.id,
        )
    )
    world.db.commit()
    first = world.start(task.id)
    world.beat(first["id"], START + timedelta(minutes=5), 300)

    path, body = {
        "given away": ("assign", {"employee_id": str(other.id), "points": 40}),
        "taken back": ("fail", {"reason": WHY}),
    }[change]
    url = f"/api/v1/auction-houses/tasks/{task.id}/{path}"
    answer = http.post(url, headers=http.admin, json=body)
    assert answer.status_code == 200, answer.text
    world.db.expire_all()

    session = world.db.get(WorkSession, UUID(first["id"]))
    assert (session.task_id, session.active_seconds, session.ended_at) == (task.id, 300, None)
    assert list_employee_tasks(world.db, world.device) == []
    lose_connection(world, first["id"])
    again = world.beat(first["id"], START + timedelta(hours=1), 300)
    assert (again["restarted"], again["session"]["task_id"]) == (True, None)
    old = world.db.scalar(select(WorkSession).where(WorkSession.id == UUID(first["id"])))
    assert (old.task_id, old.active_seconds) == (task.id, 300)


# ---- who may ---------------------------------------------------------------------------


@pytest.mark.parametrize("actor", ["lead", "hr", "owner"])
def test_managers_of_the_house_and_admins_take_it_back(h, work, actor):
    data(fail(h, work, actor))
    assert returned(h, work, actor)["by"] == f"Fixture {actor}"


@pytest.mark.parametrize("actor", ["empty", "foreign"])
def test_nobody_else_does(h, work, actor):
    refused(fail(h, work, actor), "TASK_NOT_FOUND", 404)
    untouched(h, work)


@pytest.mark.parametrize("part_in_it", ["holds it", "helps", "was offered a share"])
@pytest.mark.parametrize("account", ["lead", "hr"])
def test_nobody_takes_back_their_own_work(h, work, account, part_in_it):
    if part_in_it == "helps":
        share(h, work, "ana", 30)
    elif part_in_it == "was offered a share":
        data(offer(h, work, "ana", 30))
    link_account(h, account, "visible" if part_in_it == "holds it" else "ana")
    refused(fail(h, work, account), "OWN_WORK", 403)
    assert task_of(h, work, f"admin {account}")["can"]["take_back"] is False
    untouched(h, work)
    data(fail(h, work, "owner"))


def test_whoever_bid_on_it_does_not_take_it_from_the_winner(h, managers_bid):
    task_id = publish_new(h)["id"]
    win_single(h, task_id, ana=20, boss=30)
    refused(fail(h, task_id), "OWN_BID", 409)
    assert task_of(h, task_id)["can"]["take_back"] is False
    assert held_by(h, task_id) == "ana"
    data(fail(h, task_id, "hr"))


def test_a_manager_who_does_not_see_the_price_does_not_either(h, photos):
    refused(fail(h, photos.piece), "POINTS_SEALED", 409)
    assert held_by(h, photos.piece) == "ana"
    data(fail(h, photos.piece, "hr"))


def test_only_held_and_unfinished_work_comes_back(h, work):
    never_held = publish_new(h)["id"]
    cancel(h, never_held)
    data(fail(h, work))
    for task_id in (never_held, work):
        refused(fail(h, task_id, reason="Again"), "NO_HOLDER", 409)
    assert task_of(h, never_held)["came_back"] is False
    assert returned(h, work)["reason"] == WHY and len(heard(h, KIND)["visible"]) == 1

    done = give(h, title="Done")
    data(hand_in(h, done))
    data(accept(h, done))
    refused(fail(h, done), "TASK_FINISHED", 409)
    assert task_of(h, done)["can"]["take_back"] is False
    assert ledger(h, done) == {"visible": 55}


# ---- the reason ------------------------------------------------------------------------


@pytest.mark.parametrize("reason", [None, "", "   "])
def test_a_reason_is_needed(h, work, reason):
    assert refused(fail(h, work, reason=reason), "FIELD_REQUIRED", 422)["field"] == "reason"
    refused(dash(h, "POST", f"/tasks/{work}/fail", json={}), "FIELD_REQUIRED", 422)
    untouched(h, work)
    assert fail(h, work, reason="x" * 2001).status_code == 422


@pytest.mark.parametrize("level", ["company", "house", "task"])
def test_the_reason_is_a_rule_at_every_level(h, level):
    key = "failure.reason_required"
    if level == "company":
        company_rule(h, key, False)
    elif level == "house":
        rule(h, key, False)
    task_id = give(h, **({"task_settings": {key: False}} if level == "task" else {}))
    data(fail(h, task_id, reason=None))
    assert returned(h, task_id)["reason"] is None
    # The closest rule counts.
    strict = give(h, title="Strict", task_settings={key: True})
    refused(fail(h, strict, reason=None), "FIELD_REQUIRED", 422)


# ---- a piece and a version -------------------------------------------------------------


def test_a_piece_stays_its_own_card(h):
    top = publish_new(h, "Photos", auction=bulk(300, 1))["id"]
    pieces = share_out(h, top, ana=(100, 0.3), ben=(200, 0.3))
    finish_piece(h, pieces["ben"], "ben")
    shown = data(fail(h, pieces["ana"]))
    assert (shown["came_back"], shown["can"]["publish"], shown["can"]["assign"]) == (True, True, True)
    assert set(cut_from(h, top)) == set(pieces.values())
    assert lot_of(h, top)["left"] == 0  # its 100 units did not go back into the lot
    body = {"employee_id": person_id(h, "ben"), "units": 100, "unit_points": 0.3}
    assert 400 <= rest(h, top, "assign", left=100, **body).status_code < 500
    assert on_board(h)[pieces["ana"]]["came_back"] is True
    assert task_row(h, top).stage != "done"  # someone still has to do it

    data(publish(h, pieces["ana"]))
    bid_and_win(h, pieces["ana"], "cara", cara=28)
    finish_piece(h, pieces["ana"], "cara")
    assert ledger(h, pieces["ana"]) == {"cara": 28}
    assert task_row(h, top).stage == "done"


def test_a_version_of_a_routine_stays_that_version(h):
    task_id, routine_id = start(h)
    rule(h, "routine.overlap", "block")
    bid_and_win(h, task_id, "visible", visible=20)
    shown = data(fail(h, task_id))
    assert (shown["routine"]["id"], shown["routine"]["number"]) == (routine_id, 1)
    page = routine(h, routine_id)
    (row,) = page["versions"]
    assert (row["state"], row["points"], page["totals"]["finished"]) == ("auction", None, 0)
    assert (page["unfinished"]["number"], page["next_number"]) == (1, 2)
    body = lot(next_version=follows(routine_id, 2))
    refused(send_task(h, body), "VERSION_UNFINISHED", 409)

    data(give_to(h, task_id, "visible", 30))
    finish_piece(h, task_id, "visible")
    row = routine(h, routine_id)["versions"][0]
    assert (row["state"], row["points"]) == ("done", 30)


# ---- what the manager reads afterwards -------------------------------------------------


def test_the_task_says_who_had_it_and_why_it_came_back(h, work):
    assert returned(h, work) is None
    shown = data(fail(h, work))["returned"]
    assert set(shown) == RETURNED_KEYS and set(shown["person"]) == PERSON_KEYS
    assert (shown["person"]["id"], shown["reason"], shown["by"]) == (
        person_id(h, "visible"), WHY, "Fixture lead",
    )  # fmt: skip
    assert shown["at"]
    assert (shown["strikes"], shown["banned"], shown["earlier"]) == (0, False, [])

    # Until somebody has it again.
    task = data(give_to(h, work, "ben"))
    assert (task["came_back"], task["returned"]) == (False, None)
    assert on_board(h)[work]["came_back"] is False


def test_a_task_nobody_had_did_not_come_back(h):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    cancel(h, task_id)
    task = task_of(h, task_id)
    assert (task["came_back"], task["returned"]) == (False, None)


def test_everyone_who_bid_before_with_their_last_bid(h):
    """Round 1: low 15, mid 20, high 30 and "gone" 12, taken back by them. Round 2: mid 12, new 25."""
    task_id = publish_new(h)["id"]
    for key, points in (("low", 15), ("mid", 20), ("high", 30), ("gone", 12)):
        add_person(h, key)
        data(send_bid(h, task_id, key, points))
    data(withdraw(h, task_id, "gone"))
    close(h, task_id)
    data(award(h, task_id, "low"))
    data(fail(h, task_id))
    assert earlier(h, task_id) == [("low", 15), ("mid", 20), ("high", 30)]

    data(publish(h, task_id))
    add_person(h, "new")
    for key, points in (("mid", 12), ("new", 25)):
        data(send_bid(h, task_id, key, points))
    close(h, task_id)
    data(award(h, task_id, "mid"))
    data(fail(h, task_id, "hr", reason="Second time"))
    shown = returned(h, task_id)
    assert (shown["person"]["id"], shown["reason"]) == (person_id(h, "mid"), "Second time")
    assert earlier(h, task_id) == [("mid", 12), ("low", 15), ("new", 25), ("high", 30)]
    assert all(set(row) == EARLIER_KEYS for row in shown["earlier"])
    assert [row["had_it"] for row in shown["earlier"]] == [True, True, False, False]
    assert {(row["units"], row["unit_points"]) for row in shown["earlier"]} == {(None, None)}


def test_an_earlier_bidder_with_what_a_manager_has_to_know(h):
    task_id = publish_new(h, deadline="2031-01-10")["id"]
    for key, points in (("low", 15), ("mid", 20), ("high", 30)):
        add_person(h, key)
        date = {"proposed_deadline": "2031-02-01", "deadline_reason": "Invented"}
        data(send_bid(h, task_id, key, points, **(date if key == "mid" else {})))
    close(h, task_id)
    data(award(h, task_id, "low"))
    data(fail(h, task_id))
    rule(h, "work.max_open_tasks", 1)
    give(h, title="Other", employee="mid")
    leave_team(h, "high")
    low, mid, high = returned(h, task_id)["earlier"]
    assert mid["deadline"] == "2031-02-01"
    assert [row["still_member"] for row in (low, mid, high)] == [True, True, False]
    assert (low["at_limit"], mid["at_limit"]) == (False, True)
    assert (low["open_tasks"], mid["open_tasks"]) == (0, 1)
    assert not any(row["banned"] for row in (low, mid, high))


def test_for_a_piece_of_a_quantity_the_price_of_one_unit(h):
    """And what this piece of 100 comes to: ben's 200 units do not matter here."""
    top = publish_new(h, auction=bulk(300, 1))["id"]
    share_out(h, top, ana=(100, 0.4), ben=(200, 0.3))
    piece = piece_of(h, top, "ana")
    data(fail(h, piece))
    shown = returned(h, piece)["earlier"]
    assert [
        (row["person"]["id"], row["points"], row["unit_points"], row["had_it"]) for row in shown
    ] == [(person_id(h, "ben"), 30, 0.3, False), (person_id(h, "ana"), 40, 0.4, True)]


def test_for_a_part_of_a_split_task_the_bids_on_that_part(h):
    site = publish_new(h, auction=split(part("Header"), part("Footer")))["id"]
    for key, prices in (
        ("ana", {"Header": 35, "Footer": 30}), ("ben", {"Header": 40}), ("cara", {"Footer": 11}),
    ):  # fmt: skip
        add_person(h, key)
        data(bid_parts_of(h, site, key, prices))
    close(h, site)
    data(award_parts(h, site, {"Header": "ana"}))
    piece = piece_of(h, site, "ana")
    data(fail(h, piece))
    assert earlier(h, piece) == [("ana", 35), ("ben", 40)]


def test_for_a_split_task_won_whole_only_bids_on_the_whole(h):
    """A price for one of its parts is no price for the task."""
    site = publish_new(h, auction=split(part("Header"), part("Footer")))["id"]
    for key in ("ana", "ben", "cara"):
        add_person(h, key)
    data(send_bid(h, site, "ana", 60))
    data(send_bid(h, site, "ben", 70))
    data(bid_parts_of(h, site, "cara", {"Header": 11}))
    close(h, site)
    data(award(h, site, "ana", choice_reason="Invented"))
    data(fail(h, site))
    assert earlier(h, site) == [("ana", 60), ("ben", 70)]


def test_bids_stay_sealed_for_a_manager_who_has_not_read_them(h, managers_bid):
    task_id = publish_new(h, auction=wide())["id"]
    win_single(h, task_id, ana=4327, ben=5119)
    data(fail(h, task_id, "hr"))
    task = task_of(h, task_id)
    assert (task["came_back"], task["returned"]["person"]["id"]) == (True, person_id(h, "ana"))
    assert (task["returned"]["earlier"], task["returned"]["sealed"]) == ([], True)
    assert numbers_in(task, [4327, 5119]) == set()
    assert earlier(h, task_id, "hr") == [("ana", 4327), ("ben", 5119)]
    assert returned(h, task_id, "hr")["sealed"] is False


def test_and_for_a_manager_who_bid(h, managers_bid):
    task_id = publish_new(h, auction=wide())["id"]
    win_single(h, task_id, ana=4327, boss=5119)
    data(fail(h, task_id, "hr"))
    assert returned(h, task_id)["earlier"] == []
    # Whoever bid cannot open the others' prices, so nothing is offered to them.
    assert returned(h, task_id)["sealed"] is False
    assert numbers_in(task_of(h, task_id), [4327]) == set()


# ---- history, employees and notices ----------------------------------------------------


def test_the_history_names_the_person_and_the_reason(h, work):
    data(fail(h, work))
    (row,) = [row for row in task_of(h, work)["activity"] if row["action"] == "work_failed"]
    assert (row["actor"], row["details"]["employee"], row["details"]["reason"]) == (
        "Fixture lead", "Fixture visible", WHY,
    )  # fmt: skip


def test_no_employee_reads_about_someone_elses_failure(h, work):
    """Neither who bids on it next nor who holds it next."""
    data(fail(h, work))

    def silent(key, *paths):
        for side in (portal, tracker):
            for path in paths:
                shown = data(side(h, "GET", path, key=key))
                text = everything(shown)
                for secret in (WHY, "Fixture visible", "work_failed", person_id(h, "visible")):
                    assert secret not in text, (path, secret)

    data(publish(h, work))
    # Back in auction it still came back: nobody has it yet.
    task = task_of(h, work)
    assert (task["came_back"], task["returned"]["reason"]) == (True, WHY)
    silent("ben", "/auctions", f"/auctions/{work}")
    data(send_bid(h, work, "ben", 20))
    close(h, work)
    data(award(h, work, "ben"))
    silent("ben", f"/tasks/{work}", "/work", f"/auctions/{work}")
    mine = data(portal(h, "GET", f"/tasks/{work}", key="ben"))
    assert (mine["came_back"], mine["returned"], mine["can"]["take_back"]) == (False, None, False)
    assert WHY not in everything(data(tracker(h, "GET", "/notices/list", key="ben")))
    # And whoever had it does not open it any more.
    assert portal(h, "GET", f"/tasks/{work}").status_code == 404


def test_the_person_reads_why_and_the_helpers_only_that_it_ended(h, work):
    share(h, work, "ana", 30)
    data(fail(h, work))
    told = heard(h, KIND)
    assert sorted(told) == ["ana", "visible"]
    ((own,), (helper,)) = told["visible"], told["ana"]
    assert WHY in own and WHY not in helper
    # The notice of either opens "My points".
    for key in ("visible", "ana"):
        assert data(portal(h, "GET", f"/place/{work}", key=key)) == {"view": "points"}, key
    assert data(portal(h, "GET", f"/place/{work}", key="ben")) == {"view": None}


@pytest.mark.parametrize(
    ("roles", "expected"),
    [([], []), (["managers"], ["admin empty"]), (["helpers"], ["ana"]), (["holder"], ["visible"])],
)
def test_who_hears_is_a_rule_of_the_house(h, work, roles, expected):
    add_manager(h, "empty")
    rule(h, "notifications.returned", roles)
    share(h, work, "ana", 30)
    data(fail(h, work))
    assert sorted(heard(h, KIND)) == expected  # never whoever did it


def test_it_never_gives_a_strike(h, work):
    data(fail(h, work))
    assert strike_rows(h) == [] and bans(h) == []
    data(send_bid(h, publish_new(h)["id"]))


# ---- giving it out again ---------------------------------------------------------------


def test_the_next_person_starts_clean_and_is_paid_alone(h, work):
    share(h, work, "ana", 30)
    data(hand_in(h, work))
    data(fail(h, work))
    task = data(give_to(h, work, "ben", 40))
    assert (task["meaning"], task["points"], task["shares"]["helpers"]) == ("held", 40, [])
    finish_piece(h, work, "ben")
    assert ledger(h, work) == {"ben": 40}


def test_the_same_person_may_win_it_again(h, work):
    data(fail(h, work))
    data(publish(h, work))
    bid_and_win(h, work, "visible", visible=20)
    states = sorted(row.state for row in rows(h, TaskAward, TaskAward.task_id == UUID(work)))
    assert states == ["active", "ended"]
    finish_piece(h, work, "visible")
    assert ledger(h, work) == {"visible": 20}
