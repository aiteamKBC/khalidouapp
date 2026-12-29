"""Spec 023: a session's link to a house task, and proof that the link never changes counted time."""

import json
from datetime import UTC, datetime, time, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.security import (
    create_device_token,
    create_employee_access_token,
    create_jwt_token,
    hash_token,
)
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionSettingValue,
    Company,
    DailyAttendance,
    Device,
    DeviceToken,
    Employee,
    EmployeeWorkProfile,
    Project,
    Screenshot,
    Task,
    TaskAward,
    TaskAwardShare,
    TaskNotification,
    Team,
    TeamMember,
    WorkFocusRequest,
    WorkSession,
)
from app.schemas.session import ActivityEventRequest, HeartbeatRequest, SessionStartRequest
from app.services import auction_tracking
from app.services.attendance import calculate_daily_attendance
from app.services.meetings import start_meeting
from app.services.projects import list_employee_tasks
from app.services.session_tracking import (
    record_agent_event,
    record_heartbeat,
    start_or_get_session,
)

START = datetime(2026, 9, 10, 9, 0, tzinfo=UTC)


class World:
    def __init__(self, db):
        self.db = db
        self.company = self.add(Company(name="House Co", status="active"))
        self.admin = self.add(
            AdminUser(
                company_id=self.company.id, name="Admin", email="admin@example.com",
                password_hash="x", role="general_admin", status="active", data_scope="company",
            )
        )
        self.team = self.add(Team(company_id=self.company.id, name="Design", status="active"))
        self.project = self.add(
            Project(company_id=self.company.id, team_id=self.team.id, name="Site", status="active")
        )
        self.house = self.add(
            AuctionHouse(
                company_id=self.company.id, name_en="Design house", everyone=True,
                status="active", created_by_admin_id=self.admin.id,
            )
        )
        self.employee, self.device = self.person("one")
        db.commit()

    def add(self, row):
        self.db.add(row)
        self.db.flush()
        return row

    def person(self, key):
        employee = self.add(
            Employee(
                company_id=self.company.id, name=key, email=f"{key}@example.com",
                employee_code=key, timezone="UTC", status="active",
            )
        )
        self.add(TeamMember(team_id=self.team.id, employee_id=employee.id, status="active"))
        self.add(
            EmployeeWorkProfile(
                company_id=self.company.id, employee_id=employee.id,
                shift_start=time(9), shift_end=time(17), working_days=[0, 1, 2, 3, 4, 5, 6],
                weekly_off_days=[], required_daily_minutes=480, break_rules=[],
            )
        )
        device = self.add(
            Device(
                company_id=self.company.id, employee_id=employee.id, device_name=key,
                installation_id=key, operating_system="Windows 11", agent_version="2.0.24",
                status="active",
            )
        )
        return employee, device

    def old_task(self, employee=None, name="Old task"):
        task = self.add(
            Task(
                company_id=self.company.id, project_id=self.project.id, name=name, status="active",
                stage="assigned", assignee_employee_id=(employee or self.employee).id,
            )
        )
        self.db.commit()
        return task

    def house_task(self, employee=None, stage="held", name="House task"):
        task = self.add(
            Task(
                company_id=self.company.id, house_id=self.house.id, name=name, status="active",
                stage=stage, assignee_employee_id=(employee or self.employee).id,
            )
        )
        self.db.commit()
        return task

    def start(self, task_id=None, at=START, device=None):
        result = start_or_get_session(
            self.db, device or self.device, SessionStartRequest(started_at=at, task_id=task_id)
        )
        return result["session"]

    def beat(self, session_id, at, active, device=None, status="active", idle=0):
        return record_heartbeat(
            self.db, device=device or self.device, session_id=UUID(session_id),
            payload=HeartbeatRequest(
                event_id=uuid4(), timestamp=at, status=status, active_seconds=active,
                idle_seconds=idle, agent_version="2.0.24",
            ),
        )


@pytest.fixture()
def factory():
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    yield sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    Base.metadata.drop_all(engine)
    engine.dispose()


@pytest.fixture()
def world(factory):
    db = factory()
    yield World(db)
    db.close()


@pytest.fixture()
def houses(monkeypatch):
    monkeypatch.setattr(settings, "auction_houses_enabled", True)


@pytest.fixture()
def http(world, factory):
    def override():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override
    token = create_device_token(
        device_id=world.device.id, company_id=world.company.id, employee_id=world.employee.id
    )
    world.add(DeviceToken(company_id=world.company.id, device_id=world.device.id, token_hash=hash_token(token)))
    world.db.commit()
    portal = create_employee_access_token(employee_id=world.employee.id, company_id=world.company.id)
    admin = create_jwt_token(
        subject=world.admin.id, company_id=world.company.id, token_type="access",
        expires_delta=timedelta(minutes=30), extra_claims={"role": world.admin.role},
    )
    client = TestClient(app)
    client.agent = {"Authorization": f"Bearer {token}"}
    client.portal_headers = {"Authorization": f"Bearer {portal}"}
    client.admin = {"Authorization": f"Bearer {admin}"}
    yield client
    app.dependency_overrides.clear()


# ---- flag off: today's behaviour ----


def test_flag_off_still_picks_the_first_task(world, monkeypatch):
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    task = world.old_task()
    assert world.start()["task_id"] == str(task.id)
    assert [item["id"] for item in list_employee_tasks(world.db, world.device)] == [str(task.id)]


def test_flag_off_new_team_gets_general_work_and_quick_task_uses_it(world, http, monkeypatch):
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    team = http.post("/api/v1/teams", headers=http.admin, json={"name": "New team"})
    assert team.status_code == 200, team.text
    general = select(func.count()).select_from(Project).where(Project.name == "General Work")
    assert world.db.scalar(general) == 1
    quick = http.post("/api/v1/agent/tasks", headers=http.agent, json={"name": "Quick"})
    assert quick.status_code == 200, quick.text
    assert world.db.scalar(general) == 2
    for path in ("focus", "notices"):
        answer = http.get(f"/api/v1/agent/auction-houses/{path}", headers=http.agent)
        assert (answer.status_code, answer.json()["error"]["code"]) == (404, "NOT_FOUND")


# ---- flag on ----


def test_new_team_gets_no_general_work_and_quick_task_needs_a_project(world, http, houses):
    assert http.post("/api/v1/teams", headers=http.admin, json={"name": "New team"}).status_code == 200
    assert world.db.scalar(select(func.count()).select_from(Project)) == 1
    quick = http.post("/api/v1/agent/tasks", headers=http.agent, json={"name": "Quick"})
    assert (quick.status_code, quick.json()["error"]["code"]) == (400, "PROJECT_REQUIRED")


def test_session_starts_and_stays_without_a_task(world, houses):
    world.old_task()
    world.house_task()
    session = world.start()
    assert session["task_id"] is None
    assert world.beat(session["id"], START + timedelta(minutes=5), 300)["session"]["task_id"] is None


def test_tracker_list_has_old_and_open_house_work(world, houses):
    old, held = world.old_task(), world.house_task()
    working = world.house_task(stage="working", name="Working")
    world.house_task(stage="submitted", name="Handed in")
    other, _device = world.person("two")
    world.house_task(employee=other, name="Not mine")
    items = {item["id"]: item for item in list_employee_tasks(world.db, world.device)}
    assert set(items) == {str(old.id), str(held.id), str(working.id)}
    assert items[str(working.id)]["stage"] == "in_progress"
    house = items[str(held.id)]
    assert (house["stage"], house["project_id"], house["project_name"], house["team_id"]) == (
        "assigned", None, "Design house", None,
    )
    assert house["house_id"] == str(world.house.id)
    assert house["can_update_stage"] is False


def lose_connection(world, session_id):
    """What the server records when a tracker stops answering in the middle of a day."""
    world.db.get(WorkSession, UUID(session_id)).status = "offline"
    world.db.commit()


@pytest.mark.parametrize("kind", ["house", "old"])
@pytest.mark.parametrize("still_selectable", [True, False])
def test_same_day_restart_keeps_the_task_only_while_selectable(world, houses, kind, still_selectable):
    task = world.house_task() if kind == "house" else world.old_task()
    session = world.start(task.id)
    assert session["task_id"] == str(task.id)
    world.beat(session["id"], START + timedelta(minutes=5), 300)
    lose_connection(world, session["id"])
    if not still_selectable:
        task.stage = "submitted" if kind == "house" else "ready_for_review"
        world.db.commit()
    result = world.beat(session["id"], START + timedelta(hours=1), 300)
    assert result["restarted"] is True
    assert result["session"]["task_id"] == (str(task.id) if still_selectable else None)


@pytest.mark.parametrize("kind", ["house", "old"])
def test_a_new_day_starts_with_no_task(world, houses, kind):
    task = world.house_task() if kind == "house" else world.old_task()
    session = world.start(task.id)
    world.beat(session["id"], START + timedelta(minutes=5), 300)
    result = world.beat(session["id"], START + timedelta(days=1), 300)
    assert result["restarted"] is True
    assert result["session"]["task_id"] is None


def test_long_idle_restart_drops_a_task_given_to_someone_else(world, houses):
    task = world.house_task()
    session = world.start(task.id)
    idle_at = START + timedelta(hours=1)
    world.beat(session["id"], idle_at, 3600)
    record_agent_event(
        world.db, device=world.device, session_id=UUID(session["id"]),
        payload=ActivityEventRequest(
            event_id=uuid4(), event_type="idle_started", event_timestamp=idle_at,
            payload={"idle_seconds": 0},
        ),
    )
    other, _device = world.person("two")
    task.assignee_employee_id = other.id
    world.db.commit()
    result = record_agent_event(
        world.db, device=world.device, session_id=UUID(session["id"]),
        payload=ActivityEventRequest(
            event_id=uuid4(), event_type="idle_ended",
            event_timestamp=idle_at + timedelta(hours=4, seconds=1), payload={"idle_seconds": 14400},
        ),
    )
    assert result["restart_reason"] == "long_idle"
    assert result["session"]["task_id"] is None


def test_an_explicit_choice_stays_strict(world, houses):
    other, _device = world.person("two")
    for task in (world.house_task(employee=other), world.house_task(stage="review", name="In review")):
        with pytest.raises(ApiError) as refused:
            world.start(task.id)
        assert refused.value.code == "TASK_NOT_FOUND"
        world.db.rollback()


def _switch(http, session_id, task_id):
    return http.post(
        f"/api/v1/agent/sessions/{session_id}/task", headers=http.agent, json={"task_id": task_id}
    )


@pytest.mark.parametrize("follow", [True, False])
def test_explicit_switch_starts_a_held_card_when_the_house_follows(world, http, houses, follow):
    if not follow:
        world.add(
            AuctionSettingValue(
                company_id=world.company.id, level="house", owner_id=world.house.id,
                key="board.follow_working_on", value=False, updated_by_admin_id=world.admin.id,
            )
        )
    task = world.house_task()
    session = world.start(at=datetime.now(UTC) - timedelta(minutes=1))
    answer = _switch(http, session["id"], str(task.id))
    assert answer.status_code == 200, answer.text
    assert answer.json()["data"]["session"]["task_id"] == str(task.id)
    world.db.refresh(task)
    assert task.stage == ("working" if follow else "held")
    cleared = _switch(http, answer.json()["data"]["session"]["id"], None)
    assert cleared.json()["data"]["session"]["task_id"] is None


def test_portal_choice_waits_for_the_tracker_and_is_spent_once(world, http, houses):
    task = world.house_task()
    path = "/api/v1/employee-portal/auction-houses/focus"
    chosen = http.put(path, headers=http.portal_headers, json={"task_id": str(task.id)})
    assert chosen.status_code == 200, chosen.text
    assert chosen.json()["data"]["pending"]["task_id"] == str(task.id)
    assert chosen.json()["data"]["tracker_running"] is False
    assert world.db.scalar(select(func.count()).select_from(WorkSession)) == 0

    session = world.start(at=datetime.now(UTC) - timedelta(minutes=1))
    assert session["task_id"] is None
    seen = http.get("/api/v1/agent/auction-houses/focus", headers=http.agent).json()["data"]
    assert seen["tracker_running"] is True
    assert seen["pending"]["task_id"] == str(task.id)
    assert _switch(http, session["id"], str(task.id)).status_code == 200
    after = http.get(path, headers=http.portal_headers).json()["data"]
    assert after == {
        "current_task_id": str(task.id),
        "other_work": False,
        "tracker_running": True,
        "last_task": None,
        "pending": None,
    }

    again = http.put(path, headers=http.portal_headers, json={"task_id": None}).json()["data"]
    assert again["pending"]["task_id"] is None
    assert world.db.scalar(select(func.count()).select_from(WorkFocusRequest)) == 1


def test_a_choice_that_can_no_longer_be_made_is_not_offered(world, houses):
    task = world.house_task()
    auction_tracking.request_focus(world.db, world.employee, task.id)
    task.stage = "submitted"
    world.db.commit()
    assert auction_tracking.focus(world.db, world.employee)["pending"] is None
    with pytest.raises(ApiError) as refused:
        auction_tracking.request_focus(world.db, world.employee, task.id)
    assert refused.value.code == "TASK_NOT_FOUND"


def test_notices_are_this_persons_unread_house_rows(world, http, houses):
    other, _device = world.person("two")
    moved, old = world.house_task(employee=other), world.old_task()

    def notice(key, task, kind="house_assigned", employee=world.employee, read=None):
        world.add(
            TaskNotification(
                company_id=world.company.id, employee_id=employee.id, task_id=task.id,
                notification_type=kind, title=key, message=key, dedupe_key=key, read_at=read,
            )
        )

    notice("moved on", moved)
    notice("read", moved, read=START)
    notice("other person", moved, employee=other)
    notice("old type", moved, kind="houses")
    notice("old task", old)
    world.db.commit()
    data = http.get("/api/v1/agent/auction-houses/notices", headers=http.agent).json()["data"]
    assert (data["enabled"], data["unread_count"]) == (True, 1)
    assert [item["title"] for item in data["items"]] == ["moved on"]
    assert set(data["items"][0]) == {"id", "task_id", "type", "title", "message", "created_at"}
    assert http.get("/api/v1/agent/auction-houses/notices", headers=http.portal_headers).status_code == 401


def test_a_meeting_can_name_a_held_house_task(world, houses):
    other, _device = world.person("two")
    mine, theirs = world.house_task(), world.house_task(employee=other, name="Not mine")

    def meet(task):
        return start_meeting(
            world.db, device=world.device, title="Call", reason="Client call",
            started_at=START, expected_end_at=START + timedelta(minutes=30),
            idempotency_key=str(uuid4()), task_id=task.id,
        )

    with pytest.raises(ApiError) as refused:
        meet(theirs)
    assert refused.value.code == "MEETING_TASK_FORBIDDEN"
    row = meet(mine)
    assert (row.task_id, row.project_id) == (mine.id, None)


# ---- the link never changes time ----


def _day(world, key, make_task):
    """The same recorded hour: 20 min of work, 20 min idle, 20 min of work."""
    employee, device = world.person(key)
    world.db.commit()
    task = make_task(employee)
    session = world.start(task.id if task else None, device=device)
    assert session["task_id"] == (str(task.id) if task else None)
    for minute in range(2, 61, 2):
        idle = min(max(minute - 20, 0), 20)
        world.beat(
            session["id"], START + timedelta(minutes=minute), (minute - idle) * 60,
            device=device, status="idle" if 20 < minute <= 40 else "active", idle=idle * 60,
        )
    row = world.db.get(WorkSession, UUID(session["id"]))
    attendance, timeline = calculate_daily_attendance(
        world.db, employee=employee, work_date=START.date(), now=START + timedelta(minutes=60)
    )
    counted = {
        f"session.{name}": getattr(row, name)
        for name in ("active_seconds", "idle_seconds", "deducted_seconds", "normal_seconds", "extra_seconds", "paid_pause_seconds")
    }
    counted |= {
        column.key: getattr(attendance, column.key)
        for column in DailyAttendance.__table__.columns
        if column.key.endswith("_seconds") or column.key == "status"
    }
    counted |= {f"timeline.{name}": value for name, value in timeline.items() if name.endswith("_seconds")}
    counted["intervals"] = [
        (item["type"], item["started_at"], item["ended_at"], item["duration_seconds"])
        for item in timeline["intervals"]
    ]
    return counted


def test_the_same_day_counts_the_same_with_and_without_a_task(world, houses):
    without = _day(world, "none", lambda _employee: None)
    assert without["session.active_seconds"] == 2400
    assert without["timeline.worked_seconds"] > 0
    assert _day(world, "house", lambda employee: world.house_task(employee)) == without
    assert _day(world, "old", lambda employee: world.old_task(employee)) == without


def test_losing_a_task_on_restart_does_not_change_the_new_sessions_time(world, houses):
    results = []
    for key, lose in (("keeps", False), ("loses", True)):
        employee, device = world.person(key)
        world.db.commit()
        task = world.house_task(employee, name=key)
        first = world.start(task.id, device=device)
        world.beat(first["id"], START + timedelta(minutes=30), 1800, device=device)
        lose_connection(world, first["id"])
        if lose:
            task.stage = "submitted"
            world.db.commit()
        back = START + timedelta(hours=1)
        second = world.beat(first["id"], back, 1800, device=device)["session"]
        assert second["task_id"] == (None if lose else str(task.id))
        world.beat(second["id"], back + timedelta(minutes=20), 1200, device=device)
        rows = world.db.scalars(
            select(WorkSession).where(WorkSession.employee_id == employee.id).order_by(WorkSession.started_at)
        ).all()
        results.append(
            [(r.started_at, r.ended_at, r.active_seconds, r.idle_seconds, r.normal_seconds, r.extra_seconds) for r in rows]
        )
    assert results[0] == results[1]


REPORT = f"/api/v1/reports/employees?date_from={START.date()}&date_to={START.date()}"


def test_timesheet_and_report_show_the_same_day_with_and_without_a_task(world, http, houses):
    """The same recorded hour as above, read through the screens' own routes."""
    kinds = {
        "old": lambda employee: world.old_task(employee),
        "none": lambda _employee: None,
        "house": lambda employee: world.house_task(employee),
    }
    for key, make_task in kinds.items():
        _day(world, key, make_task)
    world.db.commit()

    report = {row["name"]: row for row in http.get(REPORT, headers=http.admin).json()["data"]}
    sheets = {}
    for key in kinds:
        person = report[key]["employee_id"]
        answer = http.get(
            f"/api/v1/attendance/employee/{person}"
            f"?start_date={START.date()}&end_date={START.date()}",
            headers=http.admin,
        )
        assert answer.status_code == 200, answer.text
        sheet = answer.json()["data"]
        (row,) = sheet["rows"]
        sheets[key] = {
            **{f"summary.{name}": value for name, value in sheet["summary"].items()},
            **{name: value for name, value in row.items() if name.endswith("_seconds")},
        }
    assert sheets["old"]["summary.worked_days"] == 1
    assert sheets["old"]["summary.normal_seconds"] > 0
    assert sheets["none"] == sheets["old"] and sheets["house"] == sheets["old"]

    def totals(key):
        return {name: report[key][name] for name in ("active_seconds", "idle_seconds", "total_seconds")}

    assert totals("old")["active_seconds"] == 2400
    assert totals("none") == totals("old") and totals("house") == totals("old")


@pytest.mark.parametrize("enabled", [True, False])
def test_monitoring_shows_the_same_day_with_and_without_a_task(world, http, houses, monkeypatch, enabled):
    """The month sheet of Khaliduo Monitoring, and the screenshots its day opens."""
    kinds = {
        "old": lambda employee: world.old_task(employee),
        "none": lambda _employee: None,
        "house": lambda employee: world.house_task(employee),
    }
    for key, make_task in kinds.items():
        _day(world, key, make_task)
        session = world.db.scalars(select(WorkSession).join(Employee).where(Employee.name == key)).one()
        world.add(
            Screenshot(
                company_id=session.company_id, employee_id=session.employee_id, device_id=session.device_id,
                session_id=session.id, task_id=session.task_id, project_id=session.project_id,
                captured_at=START + timedelta(minutes=5), mime_type="image/png", storage_path="invented",
                file_size=1, checksum=key, width=1, height=1,
            )
        )
    world.db.commit()
    monkeypatch.setattr(settings, "auction_houses_enabled", enabled)

    day = START.date()
    sheet = answer_of(http, f"/api/v1/cycle-review?start={day}&end={day}")
    rows = {row["name"]: row for row in sheet["rows"]}
    shown = {key: {name: rows[key][name] for name in ("days", "totals")} for key in kinds}
    assert shown["old"]["totals"]["scheduled"] == 1
    assert "absent" != shown["old"]["days"][0]["status"]
    assert shown["none"] == shown["old"] and shown["house"] == shown["old"]

    names = {}
    for key in kinds:
        (one,) = answer_of(
            http,
            f"/api/v1/screenshots?employee_id={rows[key]['id']}&page_size=8"
            "&captured_from=2026-09-10T00:00:00Z&captured_until=2026-09-11T00:00:00Z",
        )
        names[key] = (one.get("task_name"), one.get("house_name"))
    # Switched off, no name of the feature is left anywhere.
    assert names["house"] == (("House task", "Design house") if enabled else (None, None))
    assert names["none"] == (("No task", None) if enabled else (None, None))


def answer_of(http, path):
    answer = http.get(path, headers=http.admin)
    assert answer.status_code == 200, answer.text
    return answer.json()["data"]


# ---- the last task is offered, never selected ----


def _focus(world):
    return auction_tracking.focus(world.db, world.employee)


@pytest.mark.parametrize(
    ("kind", "house"), [("house", {"en": "Design house", "ar": "Design house"}), ("old", None)]
)
def test_the_last_task_is_offered_on_a_new_day_and_never_selected(world, houses, kind, house):
    task = world.house_task() if kind == "house" else world.old_task()
    session = world.start(task.id)
    assert _focus(world)["last_task"] is None  # it is selected now
    world.beat(session["id"], START + timedelta(minutes=5), 300)
    fresh = world.beat(session["id"], START + timedelta(days=1), 300)["session"]

    seen = _focus(world)
    assert seen["last_task"] == {"id": str(task.id), "title": task.name, "house": house}
    assert (seen["current_task_id"], seen["other_work"], seen["pending"]) == (None, False, None)
    row = world.db.get(WorkSession, UUID(fresh["id"]))
    world.db.refresh(row)
    world.db.refresh(task)
    assert row.task_id is None
    assert task.stage == ("held" if kind == "house" else "assigned")


@pytest.mark.parametrize("kind", ["house", "old"])
@pytest.mark.parametrize("change", ["finished", "given away", "archived"])
def test_a_last_task_that_is_no_longer_theirs_or_open_is_not_offered(world, houses, kind, change):
    task = world.house_task() if kind == "house" else world.old_task()
    session = world.start(task.id)
    world.beat(session["id"], START + timedelta(minutes=5), 300)
    world.beat(session["id"], START + timedelta(days=1), 300)
    if change == "finished":
        task.stage = "submitted" if kind == "house" else "completed"
    elif change == "given away":
        task.assignee_employee_id = world.person("two")[0].id
    else:
        task.status = "archived"
    world.db.commit()
    assert _focus(world)["last_task"] is None


def test_a_waiting_portal_choice_replaces_the_offer(world, houses):
    last, chosen = world.house_task(name="Last"), world.house_task(name="Chosen")
    session = world.start(last.id)
    world.beat(session["id"], START + timedelta(minutes=5), 300)
    world.beat(session["id"], START + timedelta(days=1), 300)
    auction_tracking.request_focus(world.db, world.employee, chosen.id)
    seen = _focus(world)
    assert (seen["pending"]["task_id"], seen["last_task"]) == (str(chosen.id), None)


# ---- names on the monitoring screens ----


OLD_SESSION_KEYS = {"id", "team_id", "project_id", "task_id"}
NO_TASK = {"task_name": "No task"}
HOUSE_TASK = {"task_name": "House task", "house_name": "Design house"}


def _selected(world, kind):
    make = {"none": lambda: None, "house": world.house_task, "old": world.old_task}[kind]
    return make()


# While the feature is off a house task can only be left over from before.
@pytest.mark.parametrize(
    ("enabled", "kind", "added"),
    [
        (True, "none", NO_TASK),
        (True, "house", HOUSE_TASK),
        (True, "old", {}),
        (False, "none", {}),
        (False, "house", {}),
        (False, "old", {}),
    ],
)
def test_monitoring_and_screenshots_name_the_task_only_while_on(
    world, http, houses, monkeypatch, enabled, kind, added
):
    task = _selected(world, kind)
    now = datetime.now(UTC)
    session = world.start(task.id if task else None, at=now - timedelta(minutes=1))
    world.beat(session["id"], now, 60)
    row = world.db.get(WorkSession, UUID(session["id"]))
    world.add(
        Screenshot(
            company_id=world.company.id, employee_id=world.employee.id, device_id=world.device.id,
            session_id=row.id, team_id=row.team_id, project_id=row.project_id, task_id=row.task_id,
            captured_at=now, storage_path="invented.png", mime_type="image/png", width=1, height=1,
            file_size=1, checksum="invented",
        )
    )
    world.db.commit()
    monkeypatch.setattr(settings, "auction_houses_enabled", enabled)

    overview = http.get("/api/v1/employees-overview", headers=http.admin)
    assert overview.status_code == 200, overview.text
    (person,) = overview.json()["data"]
    shown = person["current_session"]
    assert shown["task_id"] == (str(task.id) if task else None)
    assert {key: shown[key] for key in shown.keys() - OLD_SESSION_KEYS} == added

    listed = http.get("/api/v1/screenshots", headers=http.admin)
    assert listed.status_code == 200, listed.text
    (shot,) = listed.json()["data"]
    names = {key: shot[key] for key in ("task_name", "house_name") if key in shot}
    assert names == added


def test_time_and_screenshots_can_be_listed_by_house_task_only_while_on(
    world, http, houses, monkeypatch
):
    task = world.house_task()
    now = datetime.now(UTC)
    session = world.start(task.id, at=now - timedelta(minutes=1))
    world.beat(session["id"], now, 60)

    listed = http.get(f"/api/v1/sessions?task_id={task.id}", headers=http.admin)
    assert listed.status_code == 200, listed.text
    assert [row["id"] for row in listed.json()["data"]] == [session["id"]]
    shots = http.get(f"/api/v1/screenshots?task_id={task.id}", headers=http.admin)
    assert (shots.status_code, shots.json()["data"]) == (200, [])
    unknown = http.get(f"/api/v1/sessions?task_id={uuid4()}", headers=http.admin)
    assert unknown.status_code == 404

    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    for path in ("sessions", "screenshots"):
        assert http.get(f"/api/v1/{path}?task_id={task.id}", headers=http.admin).status_code == 404


@pytest.mark.parametrize(
    ("enabled", "kind", "names"),
    [
        (True, "none", ("No task", None)),
        (True, "house", ("House task", "Design house")),
        (True, "old", ("Old task", "Site")),
        (False, "none", (None, None)),
        (False, "old", ("Old task", "Site")),
    ],
)
def test_the_workday_timeline_names_the_task(world, monkeypatch, enabled, kind, names):
    monkeypatch.setattr(settings, "auction_houses_enabled", enabled)
    task = _selected(world, kind)
    session = world.start(task.id if task else None)
    for minute in range(2, 21, 2):
        world.beat(session["id"], START + timedelta(minutes=minute), minute * 60)
    _attendance, timeline = calculate_daily_attendance(
        world.db, employee=world.employee, work_date=START.date(), now=START + timedelta(minutes=20)
    )
    worked = [item for item in timeline["intervals"] if item["type"] == "worked"]
    assert worked
    assert {(item["task_name"], item["project_name"]) for item in worked} == {names}


def test_the_employee_page_lists_house_work_only_while_on(world, http, houses, monkeypatch):
    old, held = world.old_task(), world.house_task()
    world.house_task(employee=world.person("two")[0], name="Not theirs")
    path = f"/api/v1/employees/{world.employee.id}/task-preview"
    shown = http.get(path, headers=http.admin).json()["data"]
    assert shown["total"] == 2
    items = {item["id"]: item for item in shown["items"]}
    assert set(items) == {str(old.id), str(held.id)}
    assert (items[str(held.id)]["name"], items[str(held.id)]["project_name"]) == (
        "House task", "Design house",
    )  # fmt: skip
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    shown = http.get(path, headers=http.admin).json()["data"]
    assert ([item["id"] for item in shown["items"]], shown["total"]) == ([str(old.id)], 1)


# ---- a house open to everyone ----


def _names(people):
    return {person["name"] for person in people}


def test_someone_in_no_team_works_in_a_house_open_to_everyone(world, http, houses):
    world.db.execute(delete(TeamMember).where(TeamMember.employee_id == world.employee.id))
    world.person("left")[0].status = "archived"
    world.db.commit()
    dashboard = "/api/v1/auction-houses"
    form = http.get(f"{dashboard}/{world.house.id}/form", headers=http.admin).json()["data"]
    listed = http.get(f"{dashboard}/directory", headers=http.admin).json()["data"]
    assert _names(form["members"]) == _names(listed["employees"]) == {"one"}

    body = {"title": "Given", "assignment": {"employee_id": str(world.employee.id), "points": 5}}
    created = http.post(
        f"{dashboard}/{world.house.id}/tasks", headers=http.admin,
        files=[("task", (None, json.dumps(body)))],
    )
    assert created.status_code == 201, created.text
    task_id = created.json()["data"]["id"]
    work = http.get("/api/v1/employee-portal/auction-houses/work", headers=http.portal_headers)
    assert [card["id"] for card in work.json()["data"]["cards"]] == [task_id]
    tracker = http.get("/api/v1/agent/tasks", headers=http.agent).json()["data"]
    assert [item["id"] for item in tracker] == [task_id]

    started = http.post(
        "/api/v1/agent/sessions/start", headers=http.agent, json={"task_id": task_id}
    )
    assert started.status_code == 200, started.text
    session = started.json()["data"]["session"]
    assert (session["task_id"], session["team_id"], session["project_id"]) == (task_id, None, None)


def test_a_new_employee_takes_part_at_once_and_one_who_left_does_not(world, http, houses):
    path = f"/api/v1/auction-houses/{world.house.id}"

    def members():
        return _names(http.get(f"{path}/form", headers=http.admin).json()["data"]["members"])

    def give(employee):
        body = {"title": "Given", "assignment": {"employee_id": str(employee.id), "points": 5}}
        return http.post(
            f"{path}/tasks", headers=http.admin, files=[("task", (None, json.dumps(body)))]
        )

    fresh = world.add(
        Employee(
            company_id=world.company.id, name="fresh", email="fresh@example.com",
            employee_code="fresh", timezone="UTC", status="active",
        )
    )
    world.db.commit()
    assert members() == {"one", "fresh"}
    assert give(fresh).status_code == 201
    fresh.status = "archived"
    world.db.commit()
    assert members() == {"one"}
    answer = give(fresh)
    assert (answer.status_code, answer.json()["error"]["code"]) == (422, "NOT_IN_HOUSE")


# ---- helpers select the work too (M3) ----


def _helped(world, *, stage="held", state="accepted", award_state="active", name="Helped"):
    """Another person's work, with a share for ``world.employee``. The task and the share."""
    holder, _device = world.person(f"holder of {name}")
    task = world.house_task(employee=holder, stage=stage, name=name)
    award = world.add(
        TaskAward(
            company_id=world.company.id, house_id=world.house.id, task_id=task.id,
            employee_id=holder.id, agreed_points=55, source="direct", state=award_state,
            awarded_by_admin_id=world.admin.id,
        )
    )
    share = world.add(
        TaskAwardShare(
            company_id=world.company.id, task_id=task.id, award_id=award.id,
            employee_id=world.employee.id, percent=30, state=state,
        )
    )
    world.db.commit()
    return task, share


def test_a_helper_selects_the_work_like_the_holder(world, http, houses):
    task, _share = _helped(world)
    working, _other = _helped(world, stage="working", name="Going on")
    items = {item["id"]: item for item in list_employee_tasks(world.db, world.device)}
    assert set(items) == {str(task.id), str(working.id)}
    assert (items[str(task.id)]["stage"], items[str(working.id)]["stage"]) == (
        "assigned", "in_progress",
    )  # fmt: skip

    path = "/api/v1/employee-portal/auction-houses/focus"
    chosen = http.put(path, headers=http.portal_headers, json={"task_id": str(task.id)})
    assert chosen.status_code == 200, chosen.text
    assert chosen.json()["data"]["pending"]["task_id"] == str(task.id)
    session = world.start(at=datetime.now(UTC) - timedelta(minutes=1))
    answer = _switch(http, session["id"], str(task.id))
    assert answer.status_code == 200, answer.text
    assert answer.json()["data"]["session"]["task_id"] == str(task.id)
    seen = http.get(path, headers=http.portal_headers).json()["data"]
    assert (seen["current_task_id"], seen["pending"]) == (str(task.id), None)
    # Ambiguous: a helper cannot move the card, so choosing the work does not move it either.
    world.db.refresh(task)
    assert task.stage == "held"


@pytest.mark.parametrize(
    "change",
    [{"state": state} for state in ("waiting", "approval", "declined", "ended")]
    + [{"award_state": "ended"}]
    + [{"stage": stage} for stage in ("submitted", "review", "done")],
)
def test_only_a_share_in_force_on_open_work_can_be_selected(world, houses, change):
    task, _share = _helped(world, **change)
    assert list_employee_tasks(world.db, world.device) == []
    assert auction_tracking.selectable_task(world.db, world.employee, task.id) is None
    with pytest.raises(ApiError) as refused:
        world.start(task.id)
    assert refused.value.code == "TASK_NOT_FOUND"


@pytest.mark.parametrize("still_helps", [True, False])
def test_a_helpers_restart_keeps_the_task_only_while_they_help(world, houses, still_helps):
    task, share = _helped(world)
    session = world.start(task.id)
    world.beat(session["id"], START + timedelta(minutes=5), 300)
    lose_connection(world, session["id"])
    if not still_helps:
        share.state = "ended"
        world.db.commit()
    result = world.beat(session["id"], START + timedelta(hours=1), 300)
    assert result["session"]["task_id"] == (str(task.id) if still_helps else None)
    assert world.db.get(WorkSession, UUID(session["id"])).active_seconds == 300


def test_the_day_of_a_helper_counts_like_any_other(world, houses):
    without = _day(world, "none", lambda _employee: None)

    def helping(employee):
        task, share = _helped(world)
        share.employee_id = employee.id
        world.db.commit()
        return task

    assert _day(world, "helper", helping) == without


# ---- the tracker's own list of notices (M3) ----


NOTICES = "/api/v1/agent/auction-houses/notices"
SEEN = {
    "agent": "/api/v1/agent/auction-houses/notices/seen",
    "portal": "/api/v1/employee-portal/auction-houses/notices/seen",
}


def _notice(world, key, task, *, kind="house_assigned", employee=None, read=False, at=START):
    row = world.add(
        TaskNotification(
            company_id=world.company.id, employee_id=(employee or world.employee).id,
            task_id=task.id, notification_type=kind, title=key, message=f"{key} message",
            title_ar="عنوان", message_ar="رسالة", dedupe_key=key, read_at=START if read else None,
            created_at=at,
        )
    )
    world.db.commit()
    return row


def _listed(http, before=None):
    params = {"before": before} if before else None
    answer = http.get(f"{NOTICES}/list", headers=http.agent, params=params)
    assert answer.status_code == 200, answer.text
    return answer.json()["data"]


def test_the_list_keeps_read_notices_newest_first(world, http, houses):
    task = world.house_task()
    other, _device = world.person("two")
    for minute, (key, read) in enumerate((("old", True), ("middle", False), ("new", True))):
        _notice(world, key, task, read=read, at=START + timedelta(minutes=minute))
    _notice(world, "theirs", task, employee=other)
    _notice(world, "old feature", task, kind="houses")
    shown = _listed(http)
    assert set(shown) == {"unread_count", "items", "next"}
    assert (shown["unread_count"], shown["next"]) == (1, None)
    assert [(item["title"], item["read"]) for item in shown["items"]] == [
        ("new", True), ("middle", False), ("old", True),
    ]  # fmt: skip
    first = shown["items"][0]
    assert set(first) == {
        "id", "task_id", "type", "title", "message", "title_ar", "message_ar", "created_at", "read",
    }  # fmt: skip
    assert (first["task_id"], first["title_ar"]) == (str(task.id), "عنوان")
    # What the running tracker reads is still the unread ones.
    unread = http.get(NOTICES, headers=http.agent).json()["data"]
    assert [item["title"] for item in unread["items"]] == ["middle"]
    assert http.get(f"{NOTICES}/list", headers=http.portal_headers).status_code == 401


def test_the_list_comes_thirty_at_a_time(world, http, houses):
    task = world.house_task()
    for number in range(35):
        _notice(world, f"{number:02}", task, at=START + timedelta(minutes=number))
    first = _listed(http)
    assert [item["title"] for item in first["items"]] == [f"{n:02}" for n in range(34, 4, -1)]
    assert first["unread_count"] == 35 and first["next"]
    second = _listed(http, first["next"])
    assert [item["title"] for item in second["items"]] == [f"{n:02}" for n in range(4, -1, -1)]
    assert second["next"] is None


@pytest.mark.parametrize("side", SEEN)
def test_opening_a_task_reads_its_notices_and_no_others(world, http, houses, side):
    headers = {"agent": http.agent, "portal": http.portal_headers}[side]
    task, second = world.house_task(), world.house_task(name="Second")
    other, _device = world.person("two")
    rows = {
        "one": _notice(world, "one", task),
        "two": _notice(world, "two", task),
        "elsewhere": _notice(world, "elsewhere", second),
        "last": _notice(world, "last", second),
        "theirs": _notice(world, "theirs", task, employee=other),
    }

    def unread():
        world.db.expire_all()
        return {key for key, row in rows.items() if row.read_at is None}

    def seen(body):
        return http.post(SEEN[side], headers=headers, json=body)

    assert seen({"task_id": str(task.id)}).status_code == 200
    assert unread() == {"elsewhere", "last", "theirs"}
    assert seen({"notice_id": str(rows["elsewhere"].id)}).status_code == 200
    assert unread() == {"last", "theirs"}
    # Someone else's notice stays unread, whatever is answered.
    assert seen({"notice_id": str(rows["theirs"].id)}).status_code in {200, 404}
    assert unread() == {"last", "theirs"}
    assert seen({"all": True}).status_code == 200
    assert unread() == {"theirs"}


def test_seen_names_exactly_one_thing_and_leaves_old_notices_alone(world, http, houses):
    task = world.house_task()
    old = _notice(world, "old feature", world.old_task(), kind="deadline_soon")
    for body in (
        {}, {"all": False}, {"all": True, "task_id": str(task.id)},
        {"task_id": str(task.id), "notice_id": str(old.id)},
    ):  # fmt: skip
        assert http.post(SEEN["agent"], headers=http.agent, json=body).status_code == 422, body
    assert http.post(SEEN["agent"], headers=http.agent, json={"all": True}).status_code == 200
    # Ambiguous: "all" is read as all of this list, which holds house notices only.
    world.db.expire_all()
    assert old.read_at is None
