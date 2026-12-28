"""Spec 023, section 15: the acceptance scenarios 10 to 17, from the first request to the last, as the
people they are about. Scenarios 1 to 9 are in ``test_auction_acceptance.py``, which says who is who.
"""

# ruff: noqa: F811 - fixtures are imported by name
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from auction_points_world import back, leaders, middle, ranking, row_of, statistics
from auction_routine_world import dated
from auction_strike_world import fail, give_to, second_house, standing, strike, strike_rows
from auction_world import (
    accept,
    acceptors,
    add_person,
    ask,
    auctions,
    award,
    close,
    fix,
    give,
    hand_in,
    held_by,
    ledger,
    lot,
    on_board,
    on_ticket,
    open_ticket,
    person_id,
    publish,
    publish_new,
    queue,
    refused,
    review,
    send_bid,
    share,
    task_of,
    told,
    tracker,
)
from test_assessment_survey import employee_headers
from test_auction_evidence import shot, tracked
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    new,
    payload,
    portal,
    rule,
    send_task,
)
from test_auction_tracking import factory, houses, http, world  # noqa: F401 - fixtures
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.models import Task, WorkSession

MINUTE = timedelta(minutes=1)


def in_queue(h, who):
    return [item["task_id"] for item in queue(h, who)["items"]]


def test_10_tester_then_manager(h):
    """10. "Chain tester → manager: tester opens a ticket, work returns, employee fixes, tester closes,
    manager accepts, points post once, split by shares."""
    for key in ("ana", "tester"):
        add_person(h, key)
    acceptors(h, "tester")
    task_id = give(h, points=55)
    share(h, task_id, "ana", 30)
    data(hand_in(h, task_id))
    assert in_queue(h, "tester") == [task_id]
    assert in_queue(h, "admin lead") == []  # not the manager's turn yet
    assert accept(h, task_id).status_code == 404

    data(open_ticket(h, task_id, "tester"))
    assert task_of(h, task_id, "visible")["meaning"] == "working"
    refused(hand_in(h, task_id), "TICKETS_OPEN", 409)
    data(fix(h, task_id))
    data(hand_in(h, task_id))
    refused(accept(h, task_id, "tester"), "TICKETS_OPEN", 409)
    data(on_ticket(h, task_id, "close", "tester"))
    data(accept(h, task_id, "tester"))
    assert ledger(h, task_id) == {}  # points wait for the end of the chain

    assert in_queue(h, "admin lead") == [task_id]
    data(accept(h, task_id))
    assert accept(h, task_id).status_code in {404, 409}
    assert ledger(h, task_id) == {"visible": 38.5, "ana": 16.5}  # 70% and 30% of 55
    assert {key: data(portal(h, "GET", "/points", key=key))["balance"] for key in ("visible", "ana")} == {
        "visible": 38.5, "ana": 16.5,
    }  # fmt: skip
    assert data(portal(h, "GET", "/points", key="tester"))["balance"] == 0


def test_11_time_and_screenshots_for_the_acceptors(h):
    """11. "Time and screenshots for the task are visible to the acceptors."

    A manager sees both. An employee who accepts sees the time, and the screenshots where the house shows
    them to employees (``acceptance.employee_screenshots``, off at first): the owner's later answer."""
    for key in ("tester", "ana"):
        add_person(h, key)
    acceptors(h, "tester")
    task_id = give(h)
    tracked(h, "visible", task_id, MINUTE, 600)
    picture = shot(h, "visible", task_id, -MINUTE)
    other = shot(h, "visible", None, -MINUTE)
    data(hand_in(h, task_id))
    pages = f"/reviews/{task_id}/screenshots"

    shown = review(h, task_id, "tester")
    assert (shown["time"]["total_seconds"], shown["screenshots"]) == (600, None)
    assert ask(h, "tester", "GET", pages).status_code == 404
    rule(h, "acceptance.employee_screenshots", True)
    assert review(h, task_id, "tester")["screenshots"] == 1
    data(accept(h, task_id, "tester"))

    shown = review(h, task_id)
    assert (shown["time"]["total_seconds"], shown["screenshots"]) == (600, 1)
    assert [one["id"] for one in data(ask(h, "admin lead", "GET", pages))["items"]] == [picture]
    assert ask(h, "admin lead", "GET", f"{pages}/{picture}/file").status_code == 200
    assert ask(h, "admin lead", "GET", f"{pages}/{other}/file").status_code == 404
    # An outsider, and a colleague who does not accept it.
    for who in ("hidden", "ana", "admin empty", "admin foreign"):
        assert ask(h, who, "GET", f"/reviews/{task_id}").status_code == 404, who
        assert ask(h, who, "GET", f"{pages}/{picture}/file").status_code == 404, who


def test_12_tracking_without_a_task(world, http, houses):
    """12. "Tracking starts and runs with no task selected."

    The server half. That the installed tracker starts by itself and says "No task" is checked by hand."""
    world.house_task()
    began = datetime.now(UTC) - timedelta(minutes=10)
    start = {"started_at": began.isoformat()}
    response = http.post("/api/v1/agent/sessions/start", headers=http.agent, json=start)
    session = data(response)["session"]
    assert session["task_id"] is None
    beat = {
        "event_id": str(uuid4()), "timestamp": (began + 5 * MINUTE).isoformat(),
        "status": "active", "active_seconds": 300, "idle_seconds": 0, "agent_version": "2.0.24",
    }  # fmt: skip
    path = f"/api/v1/agent/sessions/{session['id']}/heartbeat"
    assert data(http.post(path, headers=http.agent, json=beat))["session"]["task_id"] is None
    (row,) = world.db.query(WorkSession).all()
    world.db.refresh(row)
    assert (row.task_id, row.active_seconds) == (None, 300)
    # Nothing was invented to put it on.
    assert [task.name for task in world.db.query(Task).all()] == ["House task"]


@pytest.fixture()
def awarded(h):
    """"visible" bid 20 and won; "ana" bid 30 and "ben" 40."""
    for key in ("ana", "ben"):
        add_person(h, key)
    task_id = publish_new(h)["id"]
    for key, points in (("visible", 20), ("ana", 30), ("ben", 40)):
        data(send_bid(h, task_id, key, points))
    close(h, task_id)
    data(award(h, task_id, "visible"))
    return task_id


def test_13_failure(h, awarded):
    """13. "Failure returns the work to the manager with previous bidders visible."""
    data(fail(h, awarded))
    assert held_by(h, awarded) is None and awarded in on_board(h)
    assert portal(h, "GET", f"/tasks/{awarded}").status_code == 404
    shown = task_of(h, awarded)
    assert [
        (row["person"]["id"], row["points"], row["had_it"]) for row in shown["returned"]["earlier"]
    ] == [
        (person_id(h, "visible"), 20, True),
        (person_id(h, "ana"), 30, False),
        (person_id(h, "ben"), 40, False),
    ]
    # No points, and no strike by itself.
    assert ledger(h, awarded) == {} and strike_rows(h) == []
    assert [shown["can"][what] for what in ("edit", "assign", "publish")] == [True] * 3

    # Changed, then given to someone who bid before.
    data(dash(h, "PATCH", f"/tasks/{awarded}", json={"title": "Smaller"}))
    data(give_to(h, awarded, "ana", 30))
    data(hand_in(h, awarded, "ana"))
    data(accept(h, awarded))
    assert ledger(h, awarded) == {"ana": 30}


def test_13_failure_and_back_in_the_auction(h, awarded):
    """13, the other way out: "or put it back in the auction" (section 11)."""
    data(fail(h, awarded))
    data(publish(h, awarded))
    data(send_bid(h, awarded, "ben", 35))
    close(h, awarded)
    data(award(h, awarded, "ben"))
    assert held_by(h, awarded) == "ben"


def test_14_the_third_strike(h):
    """14. "Third strike bans bidding in every house; current work continues; a manager cannot lift it; an
    admin can, and strikes reset."""
    other = second_house(h)
    held = give(h, title="Current work")
    lots = [publish_new(h, "Here")["id"]]
    lots.append(data(send_task(h, lot("There"), house=other, actor="empty"), 201)["id"])

    # One from each manager, in two houses, and the third from an admin.
    data(strike(h, "visible"))
    data(strike(h, "visible", "empty", house=other))
    assert standing(h)["banned_since"] is None
    data(strike(h, "visible", "hr"))
    assert standing(h)["banned_since"] is not None
    assert told(h, "house_auction_opened").count("visible") == 2  # both came before the ban
    for task_id in lots:
        refused(send_bid(h, task_id), "BANNED", 403)

    data(hand_in(h, held))
    data(accept(h, held))
    assert ledger(h, held) == {"visible": 55}

    path = f"/bans/{person_id(h, 'visible')}/lift"
    for manager in ("lead", "empty"):
        refused(dash(h, "POST", path, manager, json={}), "ADMINS_ONLY", 403)
    refused(send_bid(h, lots[0]), "BANNED", 403)
    data(dash(h, "POST", path, "owner", json={}))
    assert standing(h) is None or standing(h)["count"] == 0
    assert strike_rows(h, "visible", "active") == []
    for task_id in lots:
        data(send_bid(h, task_id))
    data(strike(h, "visible"))  # one, not a fourth
    assert standing(h)["banned_since"] is None


GLITTER = {"id": "glitter", "name": {"en": "Glitter", "ar": ""}, "active": True}


def metric_names(h):
    """What the form for a new task offers."""
    values = data(dash(h, "GET", f"/{h.house}/form"))["settings"]["metrics.list"]
    return [metric["id"] for metric in values]


def test_15_this_task_only_or_the_house_default(h):
    """15. "A manager changes a metric on one task "this task only"; the house default is unchanged. The
    same change "as house default" appears on the next task."""
    before = metric_names(h)
    glitter = {"metrics": [{"metric_id": "glitter", "score": 7}]}
    one = new(h, "Only here", task_settings={"metrics.list": [GLITTER]}, **glitter)
    assert one["metrics"] == [{"id": "glitter", "name": GLITTER["name"], "score": 7}]
    assert metric_names(h) == before and "glitter" not in before
    refused(send_task(h, payload(h, **glitter)), "UNKNOWN_METRIC", 422)

    new(h, "From now on", house_settings={"metrics.list": [GLITTER]}, **glitter)
    assert metric_names(h) == ["glitter"]
    following = new(h, "The next one", **glitter)
    assert following["metrics"][0]["name"] == GLITTER["name"]


def test_16_last_month_all_time_and_the_average(h):
    """16. "Leaderboard for last month differs from all-time; the statistics page places an employee
    relative to the average."""
    add_person(h, "ana")
    last = middle(back(1))
    for key, points, posted in (("ana", 40, last), ("visible", 20, last), ("visible", 50, None)):
        task_id = new(h, "Invented", key, points=points)["id"]
        data(hand_in(h, task_id, key))
        data(accept(h, task_id))
        if posted:
            dated(h, task_id, posted=posted)
    for who in ("admin lead", "admin owner", "visible"):
        month = ranking(h, leaders(h, who, back(1)))
        assert month == [(1, "ana", 40), (2, "visible", 20)], who
        assert ranking(h, leaders(h, who, "all")) == [(1, "visible", 70), (2, "ana", 40)], who

    shown = statistics(h, period=back(1))
    # 60 over two is 30: 40 is 133% of it and 20 is 67%.
    assert shown["totals"]["average"] == 30
    assert [row_of(h, shown, key)["band"] for key in ("ana", "visible")] == ["above", "below"]


def test_17_switched_off(h, monkeypatch):
    """17. "With AUCTION_HOUSES_ENABLED off, nothing of this feature is visible and the existing system
    behaves as before."

    One walk by each kind of person. Every route and the old system are in ``test_auction_flag_off.py``."""
    held = give(h, title="Quillfeather")
    lot_id = publish_new(h, "Quillfeather lot")["id"]
    assert len(auctions(h)["open"]) == 1
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    for actor in ("owner", "hr", "lead", "empty"):
        assert data(dash(h, "GET", "/status", actor))["enabled"] is False
        for path in ("", f"/{h.house}/board", f"/tasks/{held}", "/leaderboard", "/strikes", "/reviews"):
            refused(dash(h, "GET", path, actor), "NOT_FOUND", 404)
    for side in (portal, tracker):
        assert data(side(h, "GET", "/status"))["enabled"] is False
        for path in ("/work", "/auctions", f"/auctions/{lot_id}", "/points", "/leaderboard"):
            refused(side(h, "GET", path), "NOT_FOUND", 404)
        refused(side(h, "POST", f"/auctions/{lot_id}/withdraw"), "NOT_FOUND", 404)
    # The old task page still opens, without the work of the houses.
    old = h.client.get("/api/v1/employee-portal/tasks", headers=employee_headers(h))
    assert old.status_code == 200 and "Quillfeather" not in old.text
