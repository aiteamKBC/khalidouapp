"""Spec 023 section 14: with auction houses off there are no tasks, and time is counted as ever."""

# ruff: noqa: F811 - fixtures are imported by name
from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from test_auction_tracking import (  # noqa: F401 - fixtures
    START,
    factory,
    http,
    lose_connection,
    world,
)
from app.core.config import settings
from app.models import (
    TaskNotification,
    WorkSession,
)
from app.schemas.session import ActivityEventRequest
from app.services.session_tracking import record_agent_event, utc

@pytest.fixture(autouse=True)
def production(monkeypatch):
    monkeypatch.setattr(settings, "auction_houses_enabled", False)


def answer(response, status=200):
    assert response.status_code == status, response.text
    return response.json()["data"]


def refused(response, status, code):
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code


def test_a_house_task_left_over_is_not_listed_and_never_refuses_a_start(world, http):
    left = world.house_task()
    for url in ("/api/v1/agent/tasks", "/api/v1/agent/tasks/recent"):
        assert answer(http.get(url, headers=http.agent)) == []
    started = answer(
        http.post(
            "/api/v1/agent/sessions/start", headers=http.agent, json={"task_id": str(left.id)}
        )
    )
    assert started["session"]["task_id"] is None


# ---- automatic restarts ----------------------------------------------------------------


def after_a_new_day(world, session_id):
    return world.beat(session_id, START + timedelta(days=1), 300)


def after_being_offline(world, session_id):
    lose_connection(world, session_id)
    return world.beat(session_id, START + timedelta(hours=1), 300)


def after_a_long_idle(world, session_id):
    left_at = START + timedelta(minutes=5)

    def event(kind, at, idle):
        return record_agent_event(
            world.db, device=world.device, session_id=UUID(session_id),
            payload=ActivityEventRequest(
                event_id=uuid4(), event_type=kind, event_timestamp=at,
                payload={"idle_seconds": idle},
            ),
        )

    event("idle_started", left_at, 0)
    return event("idle_ended", left_at + timedelta(hours=4, seconds=1), 14401)


RESTARTS = [after_a_new_day, after_being_offline, after_a_long_idle]


def worked_five_minutes(world, task):
    session = world.start(task.id)
    assert session["task_id"] == str(task.id)
    world.beat(session["id"], START + timedelta(minutes=5), 300)
    return session["id"]


@pytest.mark.parametrize("restart", RESTARTS)
def test_a_restart_from_a_house_task_continues_with_no_task_and_loses_no_time(
    world, monkeypatch, restart
):
    monkeypatch.setattr(settings, "auction_houses_enabled", True)
    left = world.house_task()
    first = worked_five_minutes(world, left)
    monkeypatch.setattr(settings, "auction_houses_enabled", False)

    result = restart(world, first)
    assert result["restarted"] is True
    session = result["session"]
    assert session["task_id"] is None

    row = world.db.get(WorkSession, UUID(session["id"]))
    later = world.beat(
        session["id"], utc(row.started_at) + timedelta(minutes=10), 600
    )["session"]
    assert (later["id"], later["active_seconds"]) == (session["id"], 600)
    before = world.db.get(WorkSession, UUID(first))
    world.db.refresh(before)
    assert before.active_seconds == 300 and before.ended_at is not None
    # The finished part still says which task it was spent on.
    assert before.task_id == left.id


def test_the_same_restart_counts_the_same_time_with_and_without_a_house_task(
    world, monkeypatch
):
    """Two people, one recorded day: 5 minutes, a lost connection, 20 minutes."""
    counted = {}
    for key, make in (("none", None), ("house", world.house_task)):
        employee, device = world.person(key)
        task_id = make(employee, name=key).id if make else None
        monkeypatch.setattr(settings, "auction_houses_enabled", key == "house")
        first = world.start(task_id, device=device)["id"]
        monkeypatch.setattr(settings, "auction_houses_enabled", False)
        world.beat(first, START + timedelta(minutes=5), 300, device=device)
        lose_connection(world, first)
        back = START + timedelta(hours=1)
        second = world.beat(first, back, 300, device=device)["session"]["id"]
        world.beat(second, back + timedelta(minutes=20), 1200, device=device)
        counted[key] = [
            (utc(row.started_at), row.active_seconds, row.idle_seconds, row.normal_seconds)
            for row in world.db.scalars(
                select(WorkSession)
                .where(WorkSession.employee_id == employee.id)
                .order_by(WorkSession.started_at)
            )
        ]
    assert [row[:2] for row in counted["none"]] == [
        (START, 300), (START + timedelta(hours=1), 1200),
    ]  # fmt: skip
    assert counted["house"] == counted["none"]


# ---- the routes of M3 to M6 ------------------------------------------------------------


ONE, SOME = "{task}", str(uuid4())
FILE = f"/submissions/{SOME}/files/{SOME}"
REPLY = {"body": "Invented"}
TICKET = {"submission_id": SOME, "title": "Invented", "body": "Invented"}
REVIEWS = [
    ("GET", "/reviews", None),
    ("GET", f"/reviews/{ONE}", None),
    ("POST", f"/reviews/{ONE}/accept", {"submission_id": SOME, "step_id": SOME}),
    ("POST", f"/reviews/{ONE}/tickets", TICKET),
    ("POST", f"/reviews/{ONE}/tickets/{SOME}/reply", REPLY),
    ("GET", f"/reviews/{ONE}/screenshots", None),
    ("GET", f"/reviews/{ONE}/screenshots/{SOME}/thumbnail", None),
    ("GET", f"/reviews/{ONE}/screenshots/{SOME}/file", None),
    ("GET", f"/reviews/{ONE}/files/{SOME}", None),
    ("GET", f"/reviews/{ONE}{FILE}", None),
    ("GET", f"/tasks/{ONE}{FILE}", None),
]
EMPLOYEE = [
    *REVIEWS,
    ("GET", f"/shares/{ONE}", None),
    ("POST", f"/shares/{ONE}/offers", {"offers": [{"employee_id": SOME, "percent": 5}]}),
    ("DELETE", f"/shares/{ONE}/offers/{SOME}", None),
    ("GET", "/offers", None),
    ("POST", f"/offers/{ONE}/accept", {"share_id": SOME, "points": 5}),
    ("POST", f"/offers/{ONE}/decline", {"share_id": SOME}),
    ("POST", f"/tasks/{ONE}/hand-in", "form"),
    ("POST", f"/tasks/{ONE}/tickets/{SOME}/reply", REPLY),
    ("GET", "/requests", None),
    ("GET", "/requests/form", None),
    ("POST", "/requests", "form"),
    ("GET", f"/requests/{ONE}", None),
    ("POST", f"/requests/{ONE}/withdraw", None),
    ("POST", f"/requests/{ONE}/accept", {"version": 1}),
    ("POST", f"/requests/{ONE}/refuse", {"version": 1}),
    ("GET", f"/requests/{ONE}/files/{SOME}", None),
    ("GET", "/points", None),
    ("GET", "/points/history", None),
    ("GET", "/leaderboard", None),
    ("GET", "/statistics", None),
    ("GET", f"/statistics/{SOME}", None),
    ("POST", "/notices/seen", {"all": True}),
]
DASHBOARD = [
    *REVIEWS,
    ("GET", "/accounts", None),
    ("PUT", f"/accounts/{SOME}/employee", {"employee_id": SOME}),
    ("DELETE", f"/accounts/{SOME}/employee", None),
    ("GET", "/requests", None),
    ("GET", f"/requests/{ONE}", None),
    ("POST", f"/requests/{ONE}/answer", {"version": 1, "title": "Invented", "points": 5}),
    ("POST", f"/requests/{ONE}/decline", {"version": 1, "reason": "Invented"}),
    ("GET", f"/requests/{ONE}/files/{SOME}", None),
    ("GET", "/notices", None),
    ("POST", "/notices/seen", {"all": True}),
    ("POST", f"/tasks/{ONE}/returned/open", None),
    ("PUT", f"/tasks/{ONE}/shares", {"shares": [], "reason": "Invented"}),
    ("POST", f"/tasks/{ONE}/shares/{SOME}/decide", {"approve": True}),
    ("POST", f"/tasks/{ONE}/skip-step", {"step_id": SOME, "reason": "Invented"}),
    ("POST", f"/tasks/{ONE}/bids/read", None),
    ("POST", f"/tasks/{ONE}/award-units", {"picks": [{"bid_id": SOME, "units": 1}]}),
    ("POST", f"/tasks/{ONE}/award-parts", {"picks": [{"part_id": SOME, "bid_id": SOME}]}),
    ("POST", f"/tasks/{ONE}/rest/relist", {"left": 1, "min_points": 1, "max_points": 2}),
    (
        "POST", f"/tasks/{ONE}/rest/assign",
        {"left": 1, "employee_id": SOME, "units": 1, "unit_points": 1},
    ),
    ("POST", f"/tasks/{ONE}/rest/drop", {"left": 1}),
    ("GET", f"/{SOME}/routines", None),
    ("GET", f"/routines/{SOME}", None),
    ("GET", f"/routines/{SOME}/next", None),
    ("PATCH", f"/routines/{SOME}", {"active": False}),
    ("POST", f"/tasks/{ONE}/routine", {"name": {"en": "Invented"}}),
    ("POST", f"/tasks/{ONE}/fail", {"reason": "Invented"}),
    ("GET", "/strikes", None),
    ("GET", f"/{SOME}/strikes/people", None),
    ("POST", "/strikes", {"employee_id": SOME, "house_id": SOME, "reason": "Invented", "seen": 0}),
    ("POST", f"/strikes/{SOME}/cancel", {"reason": "Invented"}),
    ("POST", f"/bans/{SOME}/lift", {}),
    ("GET", "/leaderboard", None),
    ("GET", "/statistics", None),
    ("GET", f"/statistics/{SOME}", None),
]


@pytest.mark.parametrize("side", ["portal", "agent", "admin"])
def test_every_new_route_is_not_there(world, http, side):
    """Bodies are complete, so only the switch can be the reason."""
    task = world.house_task()
    base = {
        "portal": "/api/v1/employee-portal/auction-houses",
        "agent": "/api/v1/agent/auction-houses",
        "admin": "/api/v1/auction-houses",
    }[side]
    routes = DASHBOARD if side == "admin" else EMPLOYEE
    if side == "agent":
        routes = [*routes, ("GET", "/notices/list", None)]
    notice = world.add(
        TaskNotification(
            company_id=world.company.id, employee_id=world.employee.id, task_id=task.id,
            notification_type="house_assigned", title="Left", message="Left", dedupe_key="left",
        )
    )
    world.db.commit()
    for method, path, body in routes:
        request = {"json": body}
        if body == "form":
            request = {"files": [("delivery", (None, '{"note": "Invented"}'))]}
        url = base + path.replace(ONE, str(task.id))
        response = http.request(method, url, headers=getattr(http, "portal_headers" if side == "portal" else side), **request)
        refused(response, 404, "NOT_FOUND")
    world.db.refresh(notice)
    world.db.refresh(task)
    assert (notice.read_at, task.stage) == (None, "held")


