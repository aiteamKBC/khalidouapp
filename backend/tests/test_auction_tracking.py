"""Spec 023: a session's link to a house task, and proof that the link never changes counted time."""

from datetime import UTC, datetime, time, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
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
    Task,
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
    client.portal = {"Authorization": f"Bearer {portal}"}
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


@pytest.mark.parametrize("kind", ["house", "old"])
@pytest.mark.parametrize("still_selectable", [True, False])
def test_heartbeat_restart_keeps_the_task_only_while_selectable(world, houses, kind, still_selectable):
    task = world.house_task() if kind == "house" else world.old_task()
    session = world.start(task.id)
    assert session["task_id"] == str(task.id)
    world.beat(session["id"], START + timedelta(minutes=5), 300)
    if not still_selectable:
        task.stage = "submitted" if kind == "house" else "ready_for_review"
        world.db.commit()
    result = world.beat(session["id"], START + timedelta(days=1), 300)
    assert result["restarted"] is True
    assert result["session"]["task_id"] == (str(task.id) if still_selectable else None)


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
    chosen = http.put(path, headers=http.portal, json={"task_id": str(task.id)})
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
    after = http.get(path, headers=http.portal).json()["data"]
    assert after == {
        "current_task_id": str(task.id),
        "other_work": False,
        "tracker_running": True,
        "pending": None,
    }

    again = http.put(path, headers=http.portal, json={"task_id": None}).json()["data"]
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
    assert http.get("/api/v1/agent/auction-houses/notices", headers=http.portal).status_code == 401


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
        if lose:
            task.stage = "submitted"
            world.db.commit()
        next_day = START + timedelta(days=1)
        second = world.beat(first["id"], next_day, 1800, device=device)["session"]
        world.beat(second["id"], next_day + timedelta(minutes=20), 1200, device=device)
        rows = world.db.scalars(
            select(WorkSession).where(WorkSession.employee_id == employee.id).order_by(WorkSession.started_at)
        ).all()
        results.append(
            [(r.started_at, r.ended_at, r.active_seconds, r.idle_seconds, r.normal_seconds, r.extra_seconds) for r in rows]
        )
    assert results[0] == results[1]
