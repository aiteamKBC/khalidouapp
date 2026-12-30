"""M8: a tracker that was installed before the old projects were removed keeps calling them.

Every address must answer calmly, and nothing it asks may refuse a start, split the running time or
cost anybody a meeting.
"""

# ruff: noqa: F811 - fixtures are imported by name
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID, uuid4

import pytest
from PIL import Image
from sqlalchemy import func, select

from test_auction_tracking import START, factory, http, world  # noqa: F401 - fixtures
from app.core.config import settings
from app.models import MeetingRecord, Screenshot, WorkSession

AGENT = "/api/v1/agent"
SOME = "5e1f0000-0000-4000-8000-000000000001"


@pytest.fixture(params=[True, False], ids=["houses on", "houses off"])
def switch(request, monkeypatch):
    monkeypatch.setattr(settings, "auction_houses_enabled", request.param)
    return request.param


@pytest.fixture(params=["deleted", "left"])
def old_id(request, world):
    """What the tracker still remembers: a task the removal command deleted, or one still there."""
    return SOME if request.param == "deleted" else str(world.old_task().id)


@pytest.fixture()
def folder():
    """Shorter than pytest's own: with it the path of a picture is too long for Windows."""
    with TemporaryDirectory(prefix="kh") as name:
        yield Path(name)


def data(response, status=200):
    assert response.status_code == status, response.text
    return response.json()["data"]


def test_the_lists_are_empty(world, http, switch):
    world.old_task()
    for path in ("/projects", "/tasks", "/tasks/recent"):
        assert data(http.get(AGENT + path, headers=http.agent)) == [], path
    board = data(
        http.get(f"{AGENT}/task-board?tab=mine&page=2&page_size=10", headers=http.agent)
    )
    assert board == {"enabled": False, "items": [], "total": 0, "page": 2, "page_size": 10}
    feed = data(http.get(f"{AGENT}/task-notifications", headers=http.agent))
    assert feed == {"enabled": False, "unread_count": 0, "items": []}


def test_the_punches_still_travel_with_the_notices(world, http, switch):
    path = f"{AGENT}/task-notifications"
    newer = http.get(f"{path}?include_punch=1&include_punches=1", headers=http.agent)
    assert newer.headers["cache-control"] == "private, no-store"
    assert "punches_today" in data(newer) and "last_punch" not in data(newer)
    older = data(http.get(f"{path}?include_punch=1", headers=http.agent))
    assert "last_punch" in older and "punches_today" not in older


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "/tasks", {"name": "Quick", "project_id": SOME}),
        ("POST", "/tasks", {}),
        ("PATCH", f"/tasks/{SOME}", {"stage": "in_progress"}),
        ("POST", f"/tasks/{SOME}/checklist", {"title": "Step"}),
        ("PATCH", f"/tasks/{SOME}/checklist/{SOME}", {"completed": True}),
        ("DELETE", f"/tasks/{SOME}/checklist/{SOME}", None),
    ],
)
def test_a_change_says_to_update(world, http, switch, method, path, body):
    response = http.request(method, AGENT + path, headers=http.agent, json=body)
    assert response.status_code == 410, response.text
    error = response.json()["error"]
    assert error["code"] == "UPDATE_REQUIRED"
    assert "Update Khaliduo" in error["message"]


def test_the_addresses_still_need_the_device(world, http):
    for method, path in (("GET", "/projects"), ("GET", "/task-board"), ("POST", "/tasks")):
        assert http.request(method, AGENT + path, headers=http.portal_headers).status_code == 401


def test_naming_an_old_task_never_refuses_or_splits_the_day(world, http, switch, old_id):
    now = datetime.now(UTC)
    body = {"task_id": old_id, "started_at": (now - timedelta(minutes=5)).isoformat()}
    first = data(http.post(f"{AGENT}/sessions/start", headers=http.agent, json=body))["session"]
    assert first["task_id"] is None
    world.beat(first["id"], now, 300)
    # Every reconnect names it again, and so does the watcher of the chosen task.
    again = data(http.post(f"{AGENT}/sessions/start", headers=http.agent, json={"task_id": old_id}))
    chosen = data(
        http.post(
            f"{AGENT}/sessions/{first['id']}/task", headers=http.agent, json={"task_id": old_id}
        )
    )
    assert again["session"]["id"] == chosen["session"]["id"] == first["id"]
    assert world.db.scalar(select(func.count()).select_from(WorkSession)) == 1
    world.db.expire_all()
    row = world.db.get(WorkSession, UUID(first["id"]))
    assert (row.active_seconds, row.ended_at, row.task_id) == (300, None, None)


def test_a_session_recorded_on_an_old_task_goes_on(world, http, switch):
    """The update of the server arrives in the middle of somebody's day."""
    old = world.old_task()
    session = world.start()
    row = world.db.get(WorkSession, UUID(session["id"]))
    row.task_id = old.id
    world.db.commit()
    result = world.beat(session["id"], START + timedelta(minutes=5), 300)["session"]
    assert (result["id"], result["active_seconds"]) == (session["id"], 300)
    fresh = world.beat(session["id"], START + timedelta(days=1), 300)
    assert (fresh["restarted"], fresh["session"]["task_id"]) == (True, None)


def test_a_meeting_on_an_old_task_is_kept_without_it(world, http, switch, old_id):
    body = {
        "device_id": str(world.device.id), "idempotency_key": str(uuid4()), "title": "Call",
        "reason": "Client call", "started_at": START.isoformat(),
        "expected_end_at": (START + timedelta(minutes=30)).isoformat(),
        "project_id": SOME, "task_id": old_id,
    }  # fmt: skip
    meeting = data(http.post(f"{AGENT}/meetings", headers=http.agent, json=body))
    assert (meeting["project_id"], meeting["task_id"], meeting["task_name"]) == (
        None, None, "No task",
    )  # fmt: skip
    assert world.db.scalar(select(MeetingRecord.task_id)) is None


def test_a_picture_of_a_session_on_an_old_task_arrives(world, http, switch, monkeypatch, folder):
    """The three calls of an installed tracker. It names the session, never a task."""
    monkeypatch.setattr(settings, "screenshot_storage_path", folder)
    now = datetime.now(UTC)
    began = {"started_at": (now - timedelta(minutes=5)).isoformat()}
    session = data(http.post(f"{AGENT}/sessions/start", headers=http.agent, json=began))["session"]
    world.db.get(WorkSession, UUID(session["id"])).task_id = world.old_task().id
    world.db.commit()
    world.beat(session["id"], now, 300)
    picture = BytesIO()
    Image.new("RGB", (64, 36), "navy").save(picture, "JPEG")
    content, checksum = picture.getvalue(), sha256(picture.getvalue()).hexdigest()
    shot = str(uuid4())
    body = {
        "screenshot_id": shot, "session_id": session["id"], "width": 64, "height": 36,
        "captured_at": (now - timedelta(minutes=2)).isoformat(), "file_size": len(content),
        "mime_type": "image/jpeg", "checksum": checksum, "power_source": "ac",
    }  # fmt: skip
    data(http.post(f"{AGENT}/screenshots/initiate", headers=http.agent, json=body))
    file = {"file": (f"{shot}.jpg", content, "image/jpeg")}
    data(http.post(f"{AGENT}/screenshots/{shot}/upload", headers=http.agent, files=file))
    done = {"checksum": checksum, "file_size": len(content)}
    data(http.post(f"{AGENT}/screenshots/{shot}/complete", headers=http.agent, json=done))
    world.db.expire_all()
    row = world.db.get(Screenshot, UUID(shot))
    assert str(row.session_id) == session["id"]
    assert (folder / row.storage_path).read_bytes() == content
