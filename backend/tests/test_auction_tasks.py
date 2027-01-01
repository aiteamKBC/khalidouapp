"""Spec 023 M1: house tasks over HTTP (contract-m1.md).

Invented people only. Expected answers are written by hand from the contract: the exact keys an
employee receives, who may do what, and the code each refusal carries.
"""

import json
import re
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from test_assessment_survey import device_headers, employee_headers
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseManager,
    AuctionHouseTeam,
    AuctionSettingValue,
    AuditLog,
    Device,
    Employee,
    Task,
    TaskActivity,
    TaskAttachment,
    TaskAward,
    TaskComment,
    TaskNotification,
    TeamMember,
    WorkSession,
)
from app.services.auction_tasks import start_if_held

API = "/api/v1/auction-houses"
PORTAL = "/api/v1/employee-portal/auction-houses"
AGENT = "/api/v1/agent/auction-houses"

CARD_KEYS = {
    "id", "house_id", "title", "meaning", "column_id", "position", "priority", "labels", "blocked",
    "deadline", "points", "mine", "helpers", "open_tickets", "checklist", "holder", "can_move",
    "auction", "lot", "routine", "points_hidden", "came_back",
    "requested", "deadline_time",
}  # fmt: skip
DETAIL_KEYS = CARD_KEYS | {
    "house", "columns", "description", "start_date", "estimated_minutes", "blocked_reason",
    "tracked_seconds", "metrics", "checklist_items", "comments", "attachments", "dependencies",
    "activity", "shares", "delivery", "parts", "can", "archive_closes", "returned",
    "comment_private", "seen_at", "deliverable", "extension", "blocked_at", "waiting_on", "targets",
}  # fmt: skip
PERSON_KEYS = {"id", "kind", "name", "avatar_url", "team_id", "arms"}


@pytest.fixture()
def h(hci_api, tmp_path, monkeypatch):  # noqa: F811 - the shared HCI fixture
    monkeypatch.setattr(settings, "auction_houses_enabled", True)
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")
    hci_api.house = make_house(hci_api, "Fixture house")
    with hci_api.factory() as db:
        # These two share an email, and signing in to the dashboard has linked them.
        account = db.get(AdminUser, hci_api.admins["foreign"].id)
        account.employee_id = hci_api.employees["foreign"].id
        db.commit()
    return hci_api


def make_house(h, name, *, everyone=False, manager="lead", company=None):
    """A house of the fixture team, run by ``manager``."""
    with h.factory() as db:
        team_id = db.scalar(
            select(TeamMember.team_id).where(TeamMember.employee_id == h.employees["visible"].id)
        )
        house = AuctionHouse(
            company_id=company or h.company_id,
            name_en=name,
            everyone=everyone,
            status="active",
            created_by_admin_id=h.admins["owner"].id,
        )
        db.add(house)
        db.flush()
        if not everyone:
            db.add(AuctionHouseTeam(house_id=house.id, team_id=team_id))
        db.add(AuctionHouseManager(house_id=house.id, admin_user_id=h.admins[manager].id))
        db.commit()
        return house.id


def join_team(h, key="hidden"):
    with h.factory() as db:
        team_id = db.scalar(
            select(TeamMember.team_id).where(TeamMember.employee_id == h.employees["visible"].id)
        )
        db.add(TeamMember(team_id=team_id, employee_id=h.employees[key].id, status="active"))
        db.commit()


def rule(h, key, value, *, level="house", owner_id=None):
    with h.factory() as db:
        db.add(
            AuctionSettingValue(
                company_id=h.company_id,
                level=level,
                owner_id=owner_id or h.house,
                key=key,
                value=value,
                updated_by_admin_id=h.admins["owner"].id,
            )
        )
        db.commit()


def dash(h, method, path, actor="lead", **kwargs):
    return h.client.request(method, API + path, headers=h.headers[actor], **kwargs)


def portal(h, method, path, key="visible", **kwargs):
    return h.client.request(method, PORTAL + path, headers=employee_headers(h, key), **kwargs)


def payload(
    h, title="Invented task", employee="visible", *, points: float = 50, over_limit_reason=None, **extra
):
    """A task given straight to a person."""
    assignment = {"employee_id": str(h.employees[employee].id), "points": points}
    if over_limit_reason is not None:
        assignment["over_limit_reason"] = over_limit_reason
    return {"title": title, "assignment": assignment, **extra}


def send_task(h, body, *, files=(), house=None, actor="lead"):
    """Create a task: one multipart request with ``task`` as JSON and any number of ``files``."""
    parts = [("task", (None, json.dumps(body))), *(("files", file) for file in files)]
    return dash(h, "POST", f"/{house or h.house}/tasks", actor, files=parts)


def new(
    h, title="Invented task", employee="visible", *, house=None, actor="lead", files=(), **extra
):
    body = payload(h, title, employee, **extra)
    return data(send_task(h, body, files=files, house=house, actor=actor), 201)


def refused(response, status, code):
    assert response.status_code == status, response.text
    error = response.json()["error"]
    assert error["code"] == code
    return error["details"]


def rows(h, model, *where):
    with h.factory() as db:
        return db.scalars(select(model).where(*where)).all()


def notices(h, kind):
    return {
        (row.employee_id or row.admin_user_id, row.title)
        for row in rows(h, TaskNotification, TaskNotification.notification_type == kind)
    }


def finish(h, task_id):
    """Done without the way through hand-in and acceptance, which has its own tests."""
    with h.factory() as db:
        db.get(Task, UUID(task_id)).stage = "done"
        db.commit()


# ---- the flag ------------------------------------------------------------------------


def test_while_off_only_status_answers(h, monkeypatch):
    task = new(h)
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    refused(dash(h, "GET", f"/{h.house}/board"), 404, "NOT_FOUND")
    refused(dash(h, "GET", f"/tasks/{task['id']}"), 404, "NOT_FOUND")
    for base, headers in ((PORTAL, employee_headers(h)), (AGENT, device_headers(h))):
        off = data(h.client.get(f"{base}/status", headers=headers))
        assert off == {
            "enabled": False, "house_count": 0, "work_count": 0, "auction_count": 0,
            "offer_count": 0, "review_count": 0, "standing": None,
            "leaderboard": False, "statistics": False, "statistics_all": False,
            "manages": None, "requests": False, "request_count": 0,
        }  # fmt: skip
        refused(h.client.get(f"{base}/work", headers=headers), 404, "NOT_FOUND")
        refused(h.client.get(f"{base}/tasks/{task['id']}", headers=headers), 404, "NOT_FOUND")


# ---- creating ------------------------------------------------------------------------


def test_creating_gives_the_work_at_once(h):
    task = new(
        h,
        description="Invented description",
        start_date="2027-01-03",
        deadline="2027-01-10",
        estimated_minutes=90,
        labels=["Alpha", "Alpha", " Beta "],
        priority="high",
        metrics=[{"metric_id": "m1", "score": 7}],
        checklist=["First", "Second"],
    )
    assert set(task) == DETAIL_KEYS
    assert (task["meaning"], task["column_id"], task["points"]) == ("held", "c2", 50)
    assert task["labels"] == ["Alpha", "Beta"]
    assert (task["start_date"], task["deadline"]) == ("2027-01-03", "2027-01-10")
    assert (task["estimated_minutes"], task["priority"]) == (90, "high")
    assert task["metrics"] == [
        {"id": "m1", "name": {"en": "Difficulty", "ar": "الصعوبة"}, "score": 7}
    ]
    assert [item["title"] for item in task["checklist_items"]] == ["First", "Second"]
    assert task["checklist"] == {"done": 0, "total": 2}
    assert task["holder"]["id"] == str(h.employees["visible"].id)
    assert task["can_move"] is False

    saved = rows(h, Task)[0]
    award = rows(h, TaskAward)[0]
    assert (saved.house_id, saved.stage) == (h.house, "held")
    assert saved.assignee_employee_id == award.employee_id == h.employees["visible"].id
    assert (award.state, award.source, int(award.agreed_points)) == ("active", "direct", 50)
    assert {row.action for row in rows(h, TaskActivity)} == {"created", "assigned"}
    assert {
        row.action for row in rows(h, AuditLog, AuditLog.entity_type == "house_task")
    } == {"created", "assigned"}
    assert notices(h, "house_assigned") == {(h.employees["visible"].id, "New work assigned")}


def test_only_the_title_person_and_points_are_needed_and_titles_may_repeat(h):
    first, second = new(h), new(h)
    assert first["title"] == second["title"]
    assert first["priority"] is None
    assert second["position"] > first["position"]


def test_creation_refusals_save_nothing(h):
    refused(send_task(h, payload(h, employee="hidden")), 422, "NOT_IN_HOUSE")
    refused(send_task(h, payload(h, employee="foreign")), 422, "NOT_IN_HOUSE")
    refused(send_task(h, payload(h, points=12.5)), 422, "POINTS_PRECISION")
    details = refused(
        send_task(h, payload(h, metrics=[{"metric_id": "nope", "score": 1}])),
        422,
        "UNKNOWN_METRIC",
    )
    assert details == {"metric_id": "nope"}
    refused(
        send_task(h, payload(h, start_date="2027-02-02", deadline="2027-02-01")),
        422,
        "DEADLINE_BEFORE_START",
    )
    assert rows(h, Task) == [] and rows(h, TaskAward) == []


def test_half_points_and_direct_assignment_are_house_rules(h):
    rule(h, "points.precision", "half")
    assert new(h, points=12.5)["points"] == 12.5
    refused(send_task(h, payload(h, points=12.25)), 422, "POINTS_PRECISION")
    task = new(h)
    rule(h, "assignment.direct", False)
    refused(send_task(h, payload(h)), 409, "DIRECT_ASSIGNMENT_OFF")
    body = {"employee_id": str(h.employees["visible"].id), "points": 9}
    refused(
        dash(h, "POST", f"/tasks/{task['id']}/assign", json=body), 409, "DIRECT_ASSIGNMENT_OFF"
    )
    assert data(dash(h, "GET", f"/tasks/{task['id']}"))["can"]["assign"] is False


@pytest.mark.parametrize(
    ("key", "field", "value"),
    [
        ("description", "description", "Text"),
        ("deadline", "deadline", "2027-01-10"),
        ("priority", "priority", "low"),
        ("labels", "labels", ["One"]),
        ("estimate", "estimated_minutes", 30),
        ("checklist", "checklist", ["One"]),
        ("metrics", "metrics", [{"metric_id": "m2", "score": 3}]),
    ],
)
def test_form_fields_follow_the_house(h, key, field, value):
    rule(h, f"task_form.{key}", "required")
    assert refused(send_task(h, payload(h)), 422, "FIELD_REQUIRED") == {"field": field}
    new(h, **{field: value})
    with h.factory() as db:
        db.scalar(select(AuctionSettingValue)).value = "off"
        db.commit()
    response = send_task(h, payload(h, **{field: value}))
    assert refused(response, 422, "FIELD_HIDDEN") == {"field": field}
    new(h)


def test_open_task_limit_blocks_or_asks_for_a_reason(h):
    rule(h, "work.max_open_tasks", 1)
    first = new(h)
    details = refused(send_task(h, payload(h)), 409, "LIMIT_REASON_REQUIRED")
    assert details == {"open_tasks": 1, "limit": 1}
    second = new(h, over_limit_reason="Invented reason")
    award = rows(h, TaskAward, TaskAward.task_id == UUID(second["id"]))[0]
    assert award.over_limit_reason == "Invented reason"
    # Other points for the same person is not more work.
    body = {"employee_id": str(h.employees["visible"].id), "points": 60, "reason": "Invented"}
    assert data(dash(h, "POST", f"/tasks/{first['id']}/assign", json=body))["points"] == 60

    rule(h, "work.limit_action", "block")
    response = send_task(h, payload(h, over_limit_reason="Another"))
    assert refused(response, 409, "OPEN_TASK_LIMIT") == {"open_tasks": 2, "limit": 1}
    # Finished work is not counted.
    finish(h, first["id"])
    finish(h, second["id"])
    new(h)


def test_rules_chosen_in_the_form_are_saved_at_their_level(h):
    metrics = [{"id": "x1", "name": {"en": "Invented", "ar": ""}, "active": True}]
    task = new(
        h,
        task_settings={"metrics.list": metrics},
        house_settings={"points.precision": "half"},
        metrics=[{"metric_id": "x1", "score": 4}],
        points=1.5,
    )
    assert [metric["id"] for metric in task["metrics"]] == ["x1"]
    house = data(dash(h, "GET", f"/{h.house}/form"))["settings"]
    assert house["points.precision"] == "half"
    assert [metric["id"] for metric in house["metrics.list"]] == ["m1", "m2", "m3", "m4"]
    # A bad rule leaves neither the task nor the good rule behind.
    body = payload(
        h, house_settings={"assignment.direct": False}, task_settings={"nope": True}
    )
    refused(send_task(h, body), 422, "INVALID_SETTING")
    assert len(rows(h, Task)) == 1
    assert data(dash(h, "GET", f"/{h.house}/form"))["settings"]["assignment.direct"] is True


# ---- form, board, editing ------------------------------------------------------------


def test_form_lists_members_and_tasks_that_cannot_make_a_loop(h):
    rule(h, "work.max_open_tasks", 2)
    a, b, c = new(h, "A"), new(h, "B"), new(h, "C", over_limit_reason="Invented")
    data(dash(h, "POST", f"/tasks/{b['id']}/dependencies", json={"depends_on_task_id": a["id"]}))
    form = data(dash(h, "GET", f"/{h.house}/form"))
    assert set(form) == {"house", "settings", "members", "tasks"}
    (member,) = form["members"]
    assert set(member) == PERSON_KEYS | {"open_tasks", "workload", "away", "at_limit", "is_you", "banned"}
    assert (member["open_tasks"], member["at_limit"]) == (3, True)
    assert (member["is_you"], member["banned"]) == (False, False)
    assert [task["title"] for task in form["tasks"]] == ["A", "B", "C"]
    editing = data(dash(h, "GET", f"/{h.house}/form?task_id={a['id']}"))
    assert editing["tasks"] == [{"id": c["id"], "title": "C", "done": False}]
    assert editing["members"][0]["open_tasks"] == 2


def test_board_shows_the_house_in_its_own_columns(h):
    columns = [
        {"id": "z1", "name": {"en": "Start", "ar": ""}, "meaning": "held"},
        {"id": "z2", "name": {"en": "Open", "ar": ""}, "meaning": "auction"},
        {"id": "z3", "name": {"en": "Doing", "ar": ""}, "meaning": "working"},
        {"id": "z4", "name": {"en": "In", "ar": ""}, "meaning": "submitted"},
        {"id": "z5", "name": {"en": "Check", "ar": ""}, "meaning": "review"},
        {"id": "z6", "name": {"en": "End", "ar": ""}, "meaning": "done"},
    ]
    task = new(h, checklist=["One"])
    rule(h, "board.columns", columns)  # the card's old column is gone
    board = data(dash(h, "GET", f"/{h.house}/board"))
    assert set(board) == {"house", "columns", "counts", "cards"}
    assert board["counts"] == {"z1": 1, "z2": 0, "z3": 0, "z4": 0, "z5": 0, "z6": 0}
    assert [column["id"] for column in board["columns"]] == ["z1", "z2", "z3", "z4", "z5", "z6"]
    (card,) = board["cards"]
    assert set(card) == CARD_KEYS
    assert (card["id"], card["column_id"], card["points"]) == (task["id"], "z1", 50)
    assert card["checklist"] == {"done": 0, "total": 1}
    assert card["can_move"] is False


def test_update_changes_only_what_is_sent(h):
    task = new(
        h, description="Before", deadline="2027-01-10", metrics=[{"metric_id": "m1", "score": 5}]
    )
    path = f"/tasks/{task['id']}"
    changed = data(dash(h, "PATCH", path, json={"title": "After", "priority": "urgent"}))
    assert (changed["title"], changed["priority"]) == ("After", "urgent")
    assert (changed["description"], changed["deadline"]) == ("Before", "2027-01-10")
    assert changed["metrics"][0]["score"] == 5
    assert data(dash(h, "PATCH", path, json={"deadline": None, "reason": "Moved"}))["deadline"] is None
    refused(dash(h, "PATCH", path, json={"title": None}), 422, "FIELD_REQUIRED")
    refused(
        dash(h, "PATCH", path, json={"metrics": [{"metric_id": "nope", "score": 1}]}),
        422,
        "UNKNOWN_METRIC",
    )
    assert dash(h, "PATCH", path, json={"points": 3}).status_code == 422


def test_a_metric_switched_off_later_keeps_its_name_and_score(h):
    task = new(h, metrics=[{"metric_id": "m1", "score": 5}, {"metric_id": "m2", "score": 6}])
    names = {"m1": "First", "m2": "Second"}
    rule(
        h,
        "metrics.list",
        [
            {"id": key, "name": {"en": name, "ar": ""}, "active": key == "m2"}
            for key, name in names.items()
        ],
    )
    path = f"/tasks/{task['id']}"
    body = {"metrics": [{"metric_id": "m2", "score": 9}], "reason": "Invented"}
    shown = data(dash(h, "PATCH", path, json=body))
    assert [(row["name"]["en"], row["score"]) for row in shown["metrics"]] == [
        ("First", 5),
        ("Second", 9),
    ]
    refused(
        dash(h, "PATCH", path, json={"metrics": [{"metric_id": "m1", "score": 1}]}),
        422,
        "UNKNOWN_METRIC",
    )


# ---- giving it to someone else -------------------------------------------------------


def test_reassigning_moves_the_work_and_keeps_history(h):
    join_team(h)
    task = new(h)
    path = f"/tasks/{task['id']}"
    data(portal(h, "POST", f"{path}/move", json={"column_id": "c3"}))
    body = {"employee_id": str(h.employees["hidden"].id), "points": 40}
    moved = data(dash(h, "POST", f"{path}/assign", json=body))
    assert (moved["meaning"], moved["column_id"], moved["points"]) == ("held", "c2", 40)
    assert moved["holder"]["id"] == str(h.employees["hidden"].id)
    awards = {row.employee_id: row for row in rows(h, TaskAward)}
    old, present = awards[h.employees["visible"].id], awards[h.employees["hidden"].id]
    assert (old.state, old.ended_by_admin_id) == ("ended", h.admins["lead"].id)
    assert old.ended_at is not None and present.state == "active"
    assert rows(h, Task)[0].assignee_employee_id == h.employees["hidden"].id
    assert notices(h, "house_assigned") == {
        (h.employees["visible"].id, "New work assigned"),
        (h.employees["hidden"].id, "New work assigned"),
        (h.employees["visible"].id, "Work moved to someone else"),
    }
    refused(portal(h, "GET", path), 404, "TASK_NOT_FOUND")
    theirs = data(portal(h, "GET", path, key="hidden"))
    # The new holder does not read what the previous one did.
    assert "moved" not in {entry["action"] for entry in theirs["activity"]}
    assert h.employees["visible"].name not in json.dumps(theirs)


def test_other_points_for_the_same_person_leave_the_card_where_it_is(h):
    task = new(h)
    path = f"/tasks/{task['id']}"
    data(portal(h, "POST", f"{path}/move", json={"column_id": "c3"}))
    body = {"employee_id": str(h.employees["visible"].id), "points": 70, "reason": "Invented"}
    changed = data(dash(h, "POST", f"{path}/assign", json=body))
    assert (changed["meaning"], changed["points"]) == ("working", 70)
    assert sorted(row.state for row in rows(h, TaskAward)) == ["active", "ended"]
    data(dash(h, "POST", f"{path}/assign", json=body))  # nothing to change
    assert len(rows(h, TaskAward)) == 2


@pytest.mark.parametrize("who", ["manager", "holder"])
@pytest.mark.parametrize("what", ["comment", "file"])
def test_what_is_added_to_a_task_is_saved_once_and_in_the_answer(h, who, what):
    task_id = new(h)["id"]
    send = {"manager": dash, "holder": portal}[who]
    path, model = f"/tasks/{task_id}", {"comment": TaskComment, "file": TaskAttachment}[what]
    if what == "comment":
        response = send(h, "POST", f"{path}/comments", json={"body": "Invented words"})
    else:
        file = ("proof.txt", b"Invented bytes", "text/plain")
        response = send(h, "POST", f"{path}/attachments", files={"file": file})
    assert 200 <= response.status_code < 300, response.text
    (row,) = rows(h, model)
    (shown,) = data(response)["comments" if what == "comment" else "attachments"]
    assert (str(row.task_id), shown["id"]) == (task_id, str(row.id))
    if what == "comment":
        assert row.body == shown["body"] == "Invented words"
    else:
        assert send(h, "GET", f"{path}/attachments/{row.id}/file").content == b"Invented bytes"


def test_archived_work_leaves_every_list_and_cannot_change(h):
    task = new(h)
    path = f"/tasks/{task['id']}"
    archived = data(dash(h, "POST", f"{path}/archive", json={"reason": "Invented"}))
    assert archived == {"archived": True}
    assert data(dash(h, "GET", f"/{h.house}/board"))["cards"] == []
    refused(portal(h, "GET", path), 404, "TASK_NOT_FOUND")
    can = data(dash(h, "GET", path))["can"]
    # A strike is about the person, so it stays possible after the work is put away.
    assert [name for name, allowed in can.items() if allowed] == ["strike"]
    refused(dash(h, "PATCH", path, json={"title": "New"}), 409, "TASK_ARCHIVED")
    refused(dash(h, "POST", f"{path}/comments", json={"body": "Late"}), 409, "TASK_ARCHIVED")


def test_an_archived_house_gives_out_no_work(h):
    with h.factory() as db:
        db.get(AuctionHouse, h.house).status = "archived"
        db.commit()
    refused(send_task(h, payload(h)), 409, "HOUSE_ARCHIVED")


# ---- moving --------------------------------------------------------------------------


def test_the_holder_moves_only_between_waiting_and_working(h):
    task = new(h)
    path = f"/tasks/{task['id']}/move"
    assert data(portal(h, "POST", path, json={"column_id": "c3"}))["meaning"] == "working"
    assert data(portal(h, "POST", path, json={"column_id": "c2"}))["meaning"] == "held"
    for column in ("c1", "c4", "c5", "c6"):
        refused(portal(h, "POST", path, json={"column_id": column}), 409, "MOVE_IS_A_DECISION")
    refused(portal(h, "POST", path, json={"column_id": "gone"}), 404, "COLUMN_NOT_FOUND")
    # Managers have no such route.
    assert dash(h, "POST", path, json={"column_id": "c3"}).status_code in {404, 405}
    device = h.client.post(AGENT + path, headers=device_headers(h), json={"column_id": "c3"})
    assert data(device)["meaning"] == "working"


def test_blocked_work_does_not_move(h):
    task = new(h)
    path = f"/tasks/{task['id']}"
    blocked = data(portal(h, "POST", f"{path}/block", json={"reason": "Invented reason"}))
    assert (blocked["blocked"], blocked["can_move"]) == (True, False)
    assert blocked["blocked_reason"] == "Invented reason"
    refused(portal(h, "POST", f"{path}/move", json={"column_id": "c3"}), 409, "TASK_BLOCKED")
    assert notices(h, "house_blocked") == {(h.admins["lead"].id, "Work blocked")}
    free = data(dash(h, "POST", f"{path}/unblock", json={"note": "Solved"}))
    assert (free["blocked"], free["blocked_reason"]) == (False, None)
    assert (h.employees["visible"].id, "Work can continue") in notices(h, "house_blocked")
    refused(dash(h, "POST", f"{path}/unblock", json={}), 409, "NOT_BLOCKED")


def test_waiting_for_dependencies_is_a_rule_one_task_may_change(h):
    first = new(h, "First")
    task = new(h, "Second", depends_on=[first["id"]])
    path = f"/tasks/{task['id']}/move"
    data(portal(h, "POST", path, json={"column_id": "c3"}))  # off by default
    data(portal(h, "POST", path, json={"column_id": "c2"}))
    rule(h, "work.dependencies_block_start", True, level="task", owner_id=UUID(task["id"]))
    refused(portal(h, "POST", path, json={"column_id": "c3"}), 409, "WAITING_FOR_DEPENDENCIES")
    cards = {card["title"]: card for card in data(portal(h, "GET", "/work"))["cards"]}
    assert (cards["First"]["can_move"], cards["Second"]["can_move"]) == (True, False)
    finish(h, first["id"])
    assert data(portal(h, "POST", path, json={"column_id": "c3"}))["meaning"] == "working"


def test_start_if_held_moves_once_and_never_raises_for_a_refusal(h):
    task_id = UUID(new(h)["id"])
    other_id = UUID(new(h, "Other")["id"])
    data(portal(h, "POST", f"/tasks/{other_id}/block", json={"reason": "Invented"}))
    with h.factory() as db:
        employee = db.get(Employee, h.employees["visible"].id)
        assert start_if_held(db, employee, db.get(Task, task_id)) is True
        assert start_if_held(db, employee, db.get(Task, task_id)) is False
        assert start_if_held(db, employee, db.get(Task, other_id)) is False
        stranger = db.get(Employee, h.employees["hidden"].id)
        assert start_if_held(db, stranger, db.get(Task, other_id)) is False
        db.commit()
    assert {row.name: row.stage for row in rows(h, Task)} == {
        "Invented task": "working",
        "Other": "held",
    }


# ---- checklist, comments, files ------------------------------------------------------


def test_the_holder_ticks_every_step_and_changes_only_their_own(h):
    task = new(h, checklist=["One", "Two"])
    path = f"/tasks/{task['id']}/checklist"
    given = task["checklist_items"][0]["id"]
    ticked = data(portal(h, "PATCH", f"{path}/{given}", json={"completed": True}))
    assert ticked["checklist"] == {"done": 1, "total": 2}
    for change in ({"title": "Mine now"}, {"position": 1}):
        refused(
            portal(h, "PATCH", f"{path}/{given}", json=change), 403, "CHECKLIST_ITEM_LOCKED"
        )
    refused(portal(h, "DELETE", f"{path}/{given}"), 403, "CHECKLIST_ITEM_LOCKED")

    added = data(portal(h, "POST", path, json={"title": "Three"}))["checklist_items"]
    assert [(item["title"], item["can_change"]) for item in added] == [
        ("One", False), ("Two", False), ("Three", True),
    ]  # fmt: skip
    own = added[2]["id"]
    renamed = data(portal(h, "PATCH", f"{path}/{own}", json={"title": "Third"}))
    assert [item["title"] for item in renamed["checklist_items"]] == ["One", "Two", "Third"]
    left = data(portal(h, "DELETE", f"{path}/{own}"))["checklist_items"]
    assert [(item["title"], item["completed"]) for item in left] == [("One", True), ("Two", False)]


def test_a_manager_changes_any_step(h):
    task = new(h, checklist=["One"])
    path = f"/tasks/{task['id']}/checklist"
    assert task["checklist_items"][0]["can_change"] is True
    data(portal(h, "POST", path, json={"title": "Two"}))
    items = data(dash(h, "GET", f"/tasks/{task['id']}"))["checklist_items"]
    assert [item["can_change"] for item in items] == [True, True]
    data(dash(h, "PATCH", f"{path}/{items[1]['id']}", json={"title": "Reworded"}))
    left = data(dash(h, "DELETE", f"{path}/{items[0]['id']}"))["checklist_items"]
    assert [item["title"] for item in left] == ["Reworded"]
    refused(dash(h, "DELETE", f"{path}/{uuid4()}"), 404, "CHECKLIST_ITEM_NOT_FOUND")


def test_the_next_holder_does_not_own_the_steps_of_the_one_before(h):
    join_team(h)
    task = new(h)
    path = f"/tasks/{task['id']}"
    item = data(portal(h, "POST", f"{path}/checklist", json={"title": "Mine"}))["checklist_items"][0]
    body = {"employee_id": str(h.employees["hidden"].id), "points": 5}
    data(dash(h, "POST", f"{path}/assign", json=body))
    theirs = data(portal(h, "GET", path, key="hidden"))["checklist_items"]
    assert [row["can_change"] for row in theirs] == [False]
    refused(
        portal(h, "DELETE", f"{path}/checklist/{item['id']}", key="hidden"),
        403,
        "CHECKLIST_ITEM_LOCKED",
    )


def test_with_the_rule_off_the_holder_only_ticks(h):
    task = new(h, checklist=["One"])
    path = f"/tasks/{task['id']}/checklist"
    given = task["checklist_items"][0]["id"]
    own = data(portal(h, "POST", path, json={"title": "Mine"}))["checklist_items"][1]["id"]
    rule(h, "work.holder_edits_checklist", False)
    refused(portal(h, "POST", path, json={"title": "More"}), 403, "CHECKLIST_LOCKED")
    for item in (given, own):
        refused(portal(h, "PATCH", f"{path}/{item}", json={"title": "X"}), 403, "CHECKLIST_LOCKED")
        refused(portal(h, "DELETE", f"{path}/{item}"), 403, "CHECKLIST_LOCKED")
        shown = data(portal(h, "PATCH", f"{path}/{item}", json={"completed": True}))
    assert (shown["can"]["tick_checklist"], shown["can"]["edit_checklist"]) == (True, False)
    assert [(row["completed"], row["can_change"]) for row in shown["checklist_items"]] == [
        (True, False), (True, False),
    ]  # fmt: skip


def test_every_change_by_the_holder_is_in_the_activity(h):
    task = new(h, checklist=["One"])
    path = f"/tasks/{task['id']}"
    given = task["checklist_items"][0]["id"]
    items = data(portal(h, "POST", f"{path}/checklist", json={"title": "Mine"}))["checklist_items"]
    own = f"{path}/checklist/{items[1]['id']}"
    data(portal(h, "PATCH", f"{path}/checklist/{given}", json={"completed": True}))
    data(portal(h, "PATCH", f"{path}/checklist/{given}", json={"completed": False}))
    data(portal(h, "PATCH", own, json={"title": "Reworded"}))
    data(portal(h, "PATCH", own, json={"position": 0}))
    data(portal(h, "DELETE", own))
    data(portal(h, "POST", f"{path}/block", json={"reason": "Invented reason"}))
    data(portal(h, "POST", f"{path}/unblock", json={"note": "Solved"}))
    name = h.employees["visible"].name
    expected = [
        ("checklist_added", {"title": "Mine"}),
        ("checklist_changed", {"title": "One", "change": "ticked"}),
        ("checklist_changed", {"title": "One", "change": "unticked"}),
        ("checklist_changed", {"title": "Reworded", "change": "renamed"}),
        ("checklist_changed", {"title": "Reworded", "change": "reordered"}),
        ("checklist_removed", {"title": "Reworded"}),
        ("blocked", {"reason": "Invented reason"}),
        ("unblocked", {"note": "Solved"}),
    ]
    for shown in (data(portal(h, "GET", path)), data(dash(h, "GET", path))):
        theirs = [
            (row["action"], row["details"]) for row in shown["activity"] if row["actor"] == name
        ]
        # Two entries can share a clock tick, so the order is not part of this check.
        assert sorted(theirs, key=str) == sorted(expected, key=str)


def test_checklist_order_has_no_gaps_after_removing_a_step(h):
    task = new(h, checklist=["One", "Two", "Three", "Four"])
    path = f"/tasks/{task['id']}/checklist"
    one, two, _three, _four = [item["id"] for item in task["checklist_items"]]
    left = data(dash(h, "DELETE", f"{path}/{two}"))["checklist_items"]
    assert [(item["title"], item["position"]) for item in left] == [
        ("One", 0), ("Three", 1), ("Four", 2),
    ]  # fmt: skip
    # The screens move a step by sending its neighbour's position.
    moved = data(dash(h, "PATCH", f"{path}/{one}", json={"position": left[1]["position"]}))
    assert [item["title"] for item in moved["checklist_items"]] == ["Three", "One", "Four"]


def test_holder_can_block_is_a_rule(h):
    rule(h, "work.holder_can_block", False)
    path = f"/tasks/{new(h)['id']}/block"
    refused(portal(h, "POST", path, json={"reason": "Invented"}), 403, "BLOCK_NOT_ALLOWED")
    assert data(dash(h, "POST", path, json={"reason": "Invented"}))["blocked"] is True


def test_comments_reach_the_other_side_and_never_the_writer(h):
    path = f"/tasks/{new(h)['id']}/comments"
    data(portal(h, "POST", path, json={"body": "From the holder"}))
    assert notices(h, "house_comment") == {(h.admins["lead"].id, "New comment")}
    task = data(dash(h, "POST", path, json={"body": "From the manager"}))
    assert notices(h, "house_comment") == {
        (h.admins["lead"].id, "New comment"),
        (h.employees["visible"].id, "New comment"),
    }
    assert [(row["body"], row["author"]["kind"]) for row in task["comments"]] == [
        ("From the holder", "employee"),
        ("From the manager", "admin"),
    ]


def test_files_are_stored_and_read_like_todays_task_files(h):
    path = f"/tasks/{new(h)['id']}/attachments"
    upload = {"file": ("note.txt", b"invented", "text/plain")}
    (file,) = data(portal(h, "POST", path, files=upload))["attachments"]
    assert set(file) == {"id", "file_name", "content_type", "size_bytes", "created_at"}
    for response in (
        portal(h, "GET", f"{path}/{file['id']}/file"),
        dash(h, "GET", f"{path}/{file['id']}/file"),
    ):
        assert response.content == b"invented"
        assert response.headers["content-disposition"].startswith("attachment")
        assert response.headers["x-content-type-options"] == "nosniff"
    refused(portal(h, "GET", f"{path}/{file['id']}/file", key="hidden"), 404, "TASK_NOT_FOUND")
    other = new(h, "Other")
    refused(
        dash(h, "GET", f"/tasks/{other['id']}/attachments/{file['id']}/file"),
        404,
        "ATTACHMENT_NOT_FOUND",
    )
    empty = {"file": ("empty.txt", b"", "text/plain")}
    refused(portal(h, "POST", path, files=empty), 400, "EMPTY_ATTACHMENT")
    rule(h, "task_form.attachments", "off")
    refused(portal(h, "POST", path, files=upload), 422, "FIELD_HIDDEN")


# ---- dependencies --------------------------------------------------------------------


def test_loops_of_any_length_are_refused(h):
    ids = [new(h, name)["id"] for name in "ABCD"]
    for task, needed in zip(ids, ids[1:], strict=False):
        body = {"depends_on_task_id": needed}
        shown = data(dash(h, "POST", f"/tasks/{task}/dependencies", json=body))
        assert [row["task_id"] for row in shown["dependencies"]] == [needed]
    for needed in ids:  # D on A closes a loop of four; D on D one of one
        body = {"depends_on_task_id": needed}
        refused(
            dash(h, "POST", f"/tasks/{ids[3]}/dependencies", json=body), 409, "DEPENDENCY_CYCLE"
        )
    dependency = data(dash(h, "GET", f"/tasks/{ids[0]}"))["dependencies"][0]
    cut = data(dash(h, "DELETE", f"/tasks/{ids[0]}/dependencies/{dependency['id']}"))
    assert cut["dependencies"] == []
    data(dash(h, "POST", f"/tasks/{ids[3]}/dependencies", json={"depends_on_task_id": ids[0]}))


def test_a_dependency_stays_inside_the_house(h):
    other = make_house(h, "Second house")
    there = new(h, house=other)
    task = new(h)
    body = {"depends_on_task_id": there["id"]}
    path = f"/tasks/{task['id']}/dependencies"
    refused(dash(h, "POST", path, json=body), 422, "DEPENDENCY_NOT_IN_HOUSE")
    response = send_task(h, payload(h, depends_on=[there["id"]]))
    refused(response, 422, "DEPENDENCY_NOT_IN_HOUSE")


# ---- what an employee receives -------------------------------------------------------


def test_employee_task_answer_is_exactly_this(h):
    join_team(h)
    rule(h, "work.max_open_tasks", 1)
    needed = new(h, "Needed", employee="hidden")
    new(h, "Mine already")
    task = new(
        h,
        "Mine",
        depends_on=[needed["id"]],
        over_limit_reason="SECRET-REASON",
        checklist=["One"],
        metrics=[{"metric_id": "m1", "score": 2}],
    )
    path = f"/tasks/{task['id']}"
    data(dash(h, "POST", f"{path}/comments", json={"body": "From the manager"}))
    data(portal(h, "POST", f"{path}/comments", json={"body": "From me"}))
    upload = {"file": ("note.txt", b"invented", "text/plain")}
    data(portal(h, "POST", f"{path}/attachments", files=upload))
    mine = data(portal(h, "GET", path))
    agent = data(h.client.get(AGENT + path, headers=device_headers(h)))
    assert agent == mine

    assert set(mine) == DETAIL_KEYS
    assert set(mine["holder"]) == PERSON_KEYS
    assert mine["holder"]["id"] == str(h.employees["visible"].id)
    assert set(mine["house"]) == {"id", "name", "everyone", "teams"}
    assert set(mine["house"]["teams"][0]) == {"id", "name", "arms", "member_count"}
    assert set(mine["columns"][0]) == {"id", "name", "meaning"}
    assert set(mine["metrics"][0]) == {"id", "name", "score"}
    assert set(mine["checklist_items"][0]) == {
        "id", "title", "completed", "position", "can_change",
    }  # fmt: skip
    assert mine["auction"] is None
    assert set(mine["comments"][0]) == {"id", "body", "author", "created_at", "private", "reply_to", "mention", "mine", "revision"}
    assert (mine["comment_private"], [row["private"] for row in mine["comments"]]) == (
        False, [False, False],
    )  # fmt: skip
    assert set(mine["comments"][0]["author"]) == PERSON_KEYS
    assert [row["author"]["kind"] for row in mine["comments"]] == ["admin", "employee"]
    assert mine["comments"][1]["author"]["id"] == str(h.employees["visible"].id)
    assert set(mine["attachments"][0]) == {
        "id", "file_name", "content_type", "size_bytes", "created_at",
    }  # fmt: skip
    (dependency,) = mine["dependencies"]
    assert set(dependency) == {"id", "task_id", "title", "done"}
    assert (dependency["title"], dependency["done"]) == ("Needed", False)
    assert set(mine["activity"][0]) == {"id", "action", "actor", "created_at", "details"}
    assert mine["can"] == {
        "move": True,
        "tick_checklist": True,
        "edit_checklist": True,
        "block": True,
        "comment": True,
        "attach": True,
        "track": True,
        "hand_in": True,
        "share": True,
        "edit_shares": False,
        "skip_step": False,
        "edit": False,
        "edit_terms": False,
        "assign": False,
        "archive": False,
        "publish": False,
        "run_auction": False,
        "rest": False,
        "make_routine": False,
        "take_back": False,
        "strike": False,
    }
    assert (mine["lot"], mine["parts"]) == (None, [])
    assert (mine["routine"], mine["points_hidden"], mine["archive_closes"]) == (None, False, None)
    assert (mine["came_back"], mine["returned"]) == (False, None)
    everything = json.dumps(mine)
    assert "SECRET-REASON" not in everything and "over_limit" not in everything
    assert h.employees["hidden"].name not in everything


def test_employee_work_answer_is_exactly_this(h):
    join_team(h)
    new(h, "Theirs", employee="hidden")
    task = new(h, "Mine")
    mixed = data(portal(h, "GET", "/work"))
    assert set(mixed) == {
        "houses", "columns", "counts", "cards", "offer_count", "review_count", "focus",
    }  # fmt: skip
    assert (mixed["columns"], mixed["counts"]) == ([], {})
    assert set(mixed["focus"]) == {
        "current_task_id", "tracker_running", "last_task", "pending",
    }  # fmt: skip
    (house,) = mixed["houses"]
    assert set(house) == {"id", "name", "everyone", "teams"}
    (card,) = mixed["cards"]
    assert set(card) == CARD_KEYS
    assert (card["id"], card["can_move"]) == (task["id"], True)
    assert h.employees["hidden"].name not in json.dumps(mixed)
    one = data(portal(h, "GET", f"/work?house_id={h.house}"))
    assert [column["id"] for column in one["columns"]] == ["c1", "c2", "c3", "c4", "c5", "c6"]
    assert one["cards"] == mixed["cards"]
    assert data(portal(h, "GET", "/status")) == {
        "enabled": True,
        "employee_id": str(h.employees["visible"].id),
        "house_count": 1,
        "work_count": 1,
        "auction_count": 0,
        "offer_count": 0,
        "review_count": 0,
        "standing": None,
        "leaderboard": True,
        "statistics": True,
        "statistics_all": False,
        "manages": None,
        "requests": True,
        "request_count": 0,
    }


def test_tracked_time_is_the_session_total_and_an_employee_sees_only_their_own(h):
    join_team(h)
    task = new(h)
    now = datetime.now(UTC)
    with h.factory() as db:
        for key, active, deducted in (("visible", 600, 60), ("hidden", 300, 0)):
            device = Device(
                company_id=h.company_id,
                employee_id=h.employees[key].id,
                device_name=f"Synthetic {key}",
                installation_id=str(uuid4()),
                operating_system="Windows",
                agent_version="test",
                status="active",
            )
            db.add(device)
            db.flush()
            db.add(
                WorkSession(
                    company_id=h.company_id,
                    employee_id=h.employees[key].id,
                    device_id=device.id,
                    task_id=UUID(task["id"]),
                    started_at=now - timedelta(hours=1),
                    ended_at=now,
                    status="ended",
                    active_seconds=active,
                    deducted_seconds=deducted,
                )
            )
        db.commit()
    path = f"/tasks/{task['id']}"
    assert data(dash(h, "GET", path))["tracked_seconds"] == 840
    assert data(portal(h, "GET", path))["tracked_seconds"] == 540


# ---- notices in two languages --------------------------------------------------------


def test_every_notice_about_given_work_is_in_arabic_and_english(h):
    join_team(h)
    rule(h, "notifications.assigned", ["holder", "managers"])
    with h.factory() as db:
        # A second manager, because nobody is told about what they did themselves.
        db.add(AuctionHouseManager(house_id=h.house, admin_user_id=h.admins["hr"].id))
        db.commit()
    path = f"/tasks/{new(h)['id']}"
    person = str(h.employees["visible"].id)
    more = {"employee_id": person, "points": 60, "reason": "Invented"}
    data(dash(h, "POST", f"{path}/assign", json=more))
    for side in (portal, dash):
        data(side(h, "POST", f"{path}/comments", json={"body": "Invented"}))
        data(side(h, "POST", f"{path}/block", json={"reason": "Invented"}))
        data(side(h, "POST", f"{path}/unblock", json={}))
    other = str(h.employees["hidden"].id)
    data(dash(h, "POST", f"{path}/assign", json={"employee_id": other, "points": 60}))

    saved = rows(h, TaskNotification)
    assert {row.title for row in saved} == {
        "New work assigned", "Agreed points changed", "Work moved to someone else",
        "New comment", "Work blocked", "Work can continue",
    }  # fmt: skip
    arabic = re.compile(r"[\u0600-\u06ff]")
    for row in saved:
        assert row.title and row.message, row.title
        assert arabic.search(row.title_ar or "") and arabic.search(row.message_ar or ""), row.title
        assert not arabic.search(row.title) and not arabic.search(row.message), row.title

    feeds = {
        "/employee-portal/notifications": employee_headers(h),
        "/notifications": h.headers["hr"],
    }
    listed = [data(h.client.get("/api/v1" + url, headers=who)) for url, who in feeds.items()]
    tracker = h.client.get(f"{AGENT}/notices", headers=device_headers(h))
    listed.append(data(tracker)["items"])
    for feed in listed:
        assert feed
        assert all(arabic.search(row["title_ar"] + row["message_ar"]) for row in feed)


def test_old_kinds_carry_no_new_fields(h):
    with h.factory() as db:
        for person in (
            {"employee_id": h.employees["visible"].id}, {"admin_user_id": h.admins["lead"].id}
        ):
            db.add(
                TaskNotification(
                    company_id=h.company_id, notification_type="deadline_soon", title="Old",
                    message="Old", dedupe_key=str(uuid4()), **person,
                )
            )
        db.commit()
    for url, who in (
        ("/employee-portal/notifications", employee_headers(h)),
        ("/notifications", h.headers["lead"]),
    ):
        (item,) = data(h.client.get("/api/v1" + url, headers=who))
        assert set(item) == {
            "id", "task_id", "type", "title",
            "message", "read_at", "created_at",
        }  # fmt: skip
