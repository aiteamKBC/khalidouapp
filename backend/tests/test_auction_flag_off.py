"""Spec 023 section 14: with auction houses off, the tracker does exactly what it did before.

Expected values were read from the ``main`` branch before auction houses: what the tracker's own
task routes answer, what the points history lists, and which task an automatic restart keeps.
"""

# ruff: noqa: F811 - fixtures are imported by name
from datetime import timedelta
from decimal import Decimal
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
from app.core.exceptions import ApiError
from app.models import (
    TaskAward,
    TaskAwardShare,
    TaskChecklistItem,
    TaskNotification,
    TaskPointEntry,
    WorkSession,
)
from app.schemas.session import ActivityEventRequest
from app.services.session_tracking import record_agent_event, utc

TASKS = "/api/v1/agent/tasks"

# Every field the tracker reads from a task on ``main``, checklist routes included.
TASK_KEYS = {
    "id", "company_id", "project_id", "assignee_employee_id", "created_by_employee_id",
    "collaborator_employee_ids", "team_id", "name", "description", "status", "stage",
    "reward_points", "delivery_mode", "auction_state", "position", "completed_at", "start_date",
    "deadline", "estimated_minutes", "labels", "recurrence_rule", "priority", "blocked_reason",
    "blocked_at", "blocked_by_employee_id", "blocked_by_admin_user_id", "block_resolution_note",
    "review_note", "completion_note", "is_system_default", "reviewed_by_admin_user_id",
    "reviewed_at", "checklist", "created_at", "updated_at", "project_name", "team_name",
}  # fmt: skip


@pytest.fixture(autouse=True)
def production(monkeypatch):
    """The two switches as they are in production while this feature is built."""
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    monkeypatch.setattr(settings, "task_points_enabled", True)


def answer(response, status=200):
    assert response.status_code == status, response.text
    return response.json()["data"]


def refused(response, status, code):
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code


def step(world, task, title="Step"):
    item = world.add(TaskChecklistItem(task_id=task.id, title=title, completed=False, position=0))
    world.db.commit()
    return item


# ---- the tracker's own task routes -----------------------------------------------------


def test_moving_an_own_task_answers_the_same(world, http):
    task = world.old_task()
    moved = answer(
        http.patch(f"{TASKS}/{task.id}", headers=http.agent, json={"stage": "in_progress"})
    )
    assert set(moved) == TASK_KEYS
    assert (moved["id"], moved["name"], moved["stage"]) == (str(task.id), "Old task", "in_progress")
    assert (moved["project_id"], moved["project_name"]) == (str(world.project.id), "Site")
    assert (moved["team_id"], moved["team_name"]) == (str(world.team.id), "Design")


def test_refusals_on_an_own_task_are_the_same(world, http):
    path = f"{TASKS}/{world.old_task().id}"
    for body, status, code in (
        ({"name": "Renamed"}, 403, "TASK_FIELDS_FORBIDDEN"),
        ({"stage": "blocked"}, 400, "BLOCK_REASON_REQUIRED"),
    ):
        refused(http.patch(path, headers=http.agent, json=body), status, code)
    refused(http.patch(f"{TASKS}/{uuid4()}", headers=http.agent, json={}), 404, "TASK_NOT_FOUND")


def test_the_checklist_routes_answer_the_same(world, http):
    path = f"{TASKS}/{world.old_task().id}/checklist"
    added = answer(http.post(path, headers=http.agent, json={"title": " First "}))
    assert set(added) == TASK_KEYS
    (item,) = added["checklist"]
    assert item == {
        "id": item["id"],
        "title": "First",
        "completed": False,
        "position": 0,
        "assignee_employee_id": str(world.employee.id),
    }
    one = f"{path}/{item['id']}"
    ticked = answer(http.patch(one, headers=http.agent, json={"completed": True}))
    assert ticked["checklist"] == [{**item, "completed": True}]
    assert answer(http.delete(one, headers=http.agent)) == {"deleted": True}
    refused(http.delete(one, headers=http.agent), 404, "CHECKLIST_ITEM_NOT_FOUND")


def test_a_house_task_left_over_is_unknown_to_the_task_routes(world, http):
    left = world.house_task()
    old = world.old_task()
    path = f"{TASKS}/{left.id}"
    item = f"{path}/checklist/{step(world, left).id}"
    for method, url, body in (
        ("PATCH", path, {"stage": "in_progress"}),
        ("POST", f"{path}/checklist", {"title": "Added"}),
        ("PATCH", item, {"completed": True}),
        ("DELETE", item, None),
    ):
        response = http.request(method, url, headers=http.agent, json=body)
        refused(response, 404, "TASK_NOT_FOUND")
    for url in (TASKS, f"{TASKS}/recent"):
        assert [row["id"] for row in answer(http.get(url, headers=http.agent))] == [str(old.id)]
    refused(
        http.post(
            "/api/v1/agent/sessions/start", headers=http.agent, json={"task_id": str(left.id)}
        ),
        404,
        "TASK_NOT_FOUND",
    )


def test_the_points_history_lists_old_tasks_only(world, http):
    world.house_task()
    old = world.old_task()
    expected = {
        "items": [
            {
                "task_id": str(old.id),
                "name": "Old task",
                "stage": "assigned",
                "points": None,
                "share_percent": None,
                "earned_points": 0.0,
                "bonus_percent": None,
                "entries": [],
            }
        ],
        "balance": 0.0,
        "total": 1,
        "page": 1,
        "page_size": 25,
    }
    own = http.get("/api/v1/employee-portal/task-history", headers=http.portal_headers)
    assert answer(own) == expected
    managers = http.get(
        f"/api/v1/employees/{world.employee.id}/task-history", headers=http.admin
    )
    assert answer(managers) == expected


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
def test_an_old_task_is_kept_across_every_restart(world, restart):
    # Named so that the first task of the list would be another one.
    world.old_task(name="A first task")
    task = world.old_task(name="Mine")
    result = restart(world, worked_five_minutes(world, task))
    assert result["restarted"] is True
    session = result["session"]
    assert (session["task_id"], session["project_id"], session["team_id"]) == (
        str(task.id), str(world.project.id), str(world.team.id),
    )  # fmt: skip


@pytest.mark.parametrize("restart", RESTARTS)
@pytest.mark.parametrize(
    ("change", "status", "code"),
    [
        ("handed in", 409, "TASK_NOT_TRACKABLE"),
        ("archived", 404, "TASK_NOT_FOUND"),
        ("given away", 403, "FORBIDDEN_TASK"),
    ],
)
def test_an_old_task_that_is_gone_refuses_the_restart_as_before(
    world, restart, change, status, code
):
    task = world.old_task()
    session_id = worked_five_minutes(world, task)
    if change == "handed in":
        task.stage = "ready_for_review"
    elif change == "archived":
        task.status = "archived"
    else:
        task.assignee_employee_id = world.person("two")[0].id
    world.db.commit()
    with pytest.raises(ApiError) as caught:
        restart(world, session_id)
    assert (caught.value.code, caught.value.status_code) == (code, status)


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
    assert (session["task_id"], session["project_id"]) == (None, None)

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


def test_the_same_restart_counts_the_same_time_on_an_old_and_a_house_task(
    world, monkeypatch
):
    """Two people, one recorded day: 5 minutes, a lost connection, 20 minutes."""
    counted = {}
    for key, make in (("old", world.old_task), ("house", world.house_task)):
        employee, device = world.person(key)
        task = make(employee, name=key)
        monkeypatch.setattr(settings, "auction_houses_enabled", key == "house")
        first = world.start(task.id, device=device)["id"]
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
    assert [row[:2] for row in counted["old"]] == [
        (START, 300), (START + timedelta(hours=1), 1200),
    ]  # fmt: skip
    assert counted["house"] == counted["old"]


def test_a_day_that_starts_with_no_task_still_picks_the_first_old_one(world):
    world.house_task(name="A house task")
    world.old_task(name="Second")
    first = world.old_task(name="First")
    assert world.start()["task_id"] == str(first.id)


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


def left_over(world, task, *, entry=False):
    """What M3 leaves behind for ``world.employee`` when the switch is turned off again."""
    holder, _device = world.person("holder")
    task.assignee_employee_id = holder.id
    award = world.add(
        TaskAward(
            company_id=world.company.id, house_id=world.house.id, task_id=task.id,
            employee_id=holder.id, agreed_points=55, source="direct", state="active",
            awarded_by_admin_id=world.admin.id,
        )
    )
    world.add(
        TaskAwardShare(
            company_id=world.company.id, task_id=task.id, award_id=award.id,
            employee_id=world.employee.id, percent=30, state="accepted",
        )
    )
    if entry:
        world.add(
            TaskPointEntry(
                company_id=world.company.id, house_id=world.house.id, task_id=task.id,
                employee_id=world.employee.id, amount=Decimal("16.50"), entry_key="award",
                reason="Invented", admin_user_id=world.admin.id,
            )
        )
    world.db.commit()


def test_a_helped_task_left_over_is_not_offered_or_selected(world, http):
    left = world.house_task()
    left_over(world, left)
    old = world.old_task()
    assert [row["id"] for row in answer(http.get(TASKS, headers=http.agent))] == [str(old.id)]
    started = http.post(
        "/api/v1/agent/sessions/start", headers=http.agent, json={"task_id": str(left.id)}
    )
    refused(started, 404, "TASK_NOT_FOUND")


def test_posted_house_points_do_not_reach_the_old_balance(world, http):
    history = "/api/v1/employee-portal/task-history"
    world.old_task()
    before = answer(http.get(history, headers=http.portal_headers))
    assert before["balance"] == 0.0
    left_over(world, world.house_task(stage="done"), entry=True)
    assert answer(http.get(history, headers=http.portal_headers)) == before
    managers = f"/api/v1/employees/{world.employee.id}/task-history"
    assert answer(http.get(managers, headers=http.admin)) == before
