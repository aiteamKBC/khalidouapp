"""Two invented companies with weeks of work, for the tests of the removal of the old tasks (spec 023, M8).

The tables of the old system are written as the database describes them: their models are being deleted.
"""

import os
import subprocess
import sys
from contextlib import contextmanager
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from random import Random
from types import SimpleNamespace
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import MetaData, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app.core.security import create_device_token, hash_token
from app.models import (
    AdminUser,
    AttendanceCorrection,
    AuctionHouse,
    AuctionHouseTeam,
    Company,
    Device,
    DeviceToken,
    Employee,
    EmployeeWorkProfile,
    FinancialPolicyPeriod,
    HouseBid,
    HouseStrike,
    LatenessDeductionPolicy,
    LeaveRequest,
    OvertimeRecord,
    PauseBalance,
    PauseSession,
    TaskAuction,
    TaskAward,
    TaskAwardShare,
    TaskLot,
    TaskSubmission,
    Team,
    TeamMember,
    TimeAdjustmentRequest,
    TrackingSettings,
)

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from e2e_port_config import port_layout  # noqa: E402

URL = os.environ.get("KHALIDUO_TIME_TEST_DATABASE_URL")
BEFORE_DROP = "20270112_000110"  # Seed current models while legacy project tables still exist.
CAIRO = ZoneInfo("Africa/Cairo")
VERSION = "2.0.24"


# ---------- databases of this harness, never of anything else ----------


def database(name):
    url = make_url(URL)
    assert url.host == "127.0.0.1" and url.port == port_layout()["db"]
    assert url.database.startswith("khaliduo_time_test_")
    assert name == "postgres" or name.startswith("khaliduo_time_test_")
    return url.set(database=name)


def server(statement):
    engine = create_engine(database("postgres"), isolation_level="AUTOCOMMIT", poolclass=NullPool)
    with engine.connect() as connection:
        connection.exec_driver_sql(statement)
    engine.dispose()


@contextmanager
def new_database(template=None):
    name = "khaliduo_time_test_" + uuid4().hex
    server(f'CREATE DATABASE "{name}"' + (f' TEMPLATE "{template}"' if template else ""))
    engine = create_engine(database(name), poolclass=NullPool, hide_parameters=True)
    try:
        yield SimpleNamespace(name=name, engine=engine)
    finally:
        engine.dispose()
        server(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')


def python(name, *arguments, **env):
    """Runs outside ``backend/``, where a settings file could name another database."""
    return subprocess.run(
        [sys.executable, "-m", *arguments],
        cwd=ROOT / "e2e/.runtime",
        env={
            **os.environ,
            "DATABASE_URL": database(name).render_as_string(hide_password=False),
            "APP_ENV": "testing",
            "PYTHONPATH": str(ROOT / "backend"),
            "PYTHONUTF8": "1",
            **env,
        },
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=280,
    )


def alembic(name, direction, revision):
    return python(name, "alembic", "-c", str(ROOT / "e2e/.runtime/alembic.ini"), direction, revision)


# ---------- rows ----------

# What the models of the old tables used to fill in by themselves.
OLD_DEFAULTS = {
    "projects": {"status": "active"},
    "tasks": {
        "status": "active", "stage": "in_progress", "position": 0, "labels": [], "priority": "medium",
    },
    "task_checklist_items": {"completed": False, "position": 0},
    "task_comments": {"for_worker": False},
    "task_deliveries": {
        "mode": "team_auction", "allocations": [], "eligible_employee_ids": [], "complexity": "medium",
        "creativity_mode": "none", "auction_round": 1, "auction_state": "open", "submission_revision": 0,
        "bonus_percent": 0, "acceptance_criteria": "It opens",
    },
    "task_bids": {"round": 1, "active": True},
    "task_activities": {"action": "task_updated", "details": {}},
    "work_sessions": {
        "status": "ended", "active_seconds": 0, "idle_seconds": 0, "deducted_seconds": 0,
        "normal_seconds": 0, "extra_seconds": 0, "paid_pause_seconds": 0,
    },
    "screenshots": {
        "mime_type": "image/jpeg", "width": 1920, "height": 1080, "file_size": 1000,
        "work_category": "scheduled_shift", "power_source": "ac", "status": "uploaded",
        "tracked_seconds": 600, "deleted_time_seconds": 0,
    },
    "meeting_records": {"lifecycle_state": "ended", "status": "approved", "title": "Invented call",
                        "reason": "With a client"},
}  # fmt: skip


class Writer:
    def __init__(self, engine):
        self.tables = MetaData()
        self.tables.reflect(engine)
        self.waiting = {}

    def add(self, name, /, **values):
        """Kept until ``save``, so that thousands of rows go in one statement."""
        columns = self.tables.tables[name].columns
        row = dict(OLD_DEFAULTS.get(name, {}))
        if "id" in columns:
            row["id"] = uuid4()
        stamp = values.pop("stamp", datetime(2026, 1, 1, tzinfo=UTC))
        row |= {key: stamp for key in ("created_at", "updated_at") if key in columns}
        row |= values
        self.waiting.setdefault((name, tuple(sorted(row))), []).append(row)
        return row.get("id")

    def save(self, connection):
        order = {table.name: place for place, table in enumerate(self.tables.sorted_tables)}
        for (name, _), rows in sorted(self.waiting.items(), key=lambda one: order[one[0][0]]):
            connection.execute(self.tables.tables[name].insert(), rows)
        self.waiting.clear()


def local(day, hour, minute=0, second=0, micro=0):
    return datetime.combine(day, time(hour, minute, second, micro), tzinfo=CAIRO).astimezone(UTC)


def fill(engine, name, *, seed, days, people=4):
    """One company. Every id a test needs is in the answer; everything old is in ``old``."""
    chance = Random(seed)
    write = Writer(engine)
    world = SimpleNamespace(name=name, people=[], old=SimpleNamespace(), house=SimpleNamespace())
    today = datetime.now(CAIRO).date()
    world.days = [today - timedelta(days=back) for back in range(days, 0, -1)]
    db = Session(engine, expire_on_commit=False)

    def save(row):
        db.add(row)
        db.flush()
        return row.id

    company = world.company = save(Company(name=name, status="active"))
    key = f"{seed}-{company.hex[:6]}"
    world.admin = save(AdminUser(
        company_id=company, name="Invented Owner", email=f"owner-{key}@example.invalid", password_hash="-",
        role="general_admin", data_scope="company", is_super_admin=True, status="active",
    ))  # fmt: skip
    save(TrackingSettings(company_id=company, idle_threshold_minutes=15))
    save(FinancialPolicyPeriod(company_id=company, starts_on=world.days[len(world.days) // 2]))
    save(LatenessDeductionPolicy(
        company_id=company, created_by_admin_user_id=world.admin, starts_on=world.days[0], enabled=True,
        brackets=[{"after_minutes": 30, "deduct_days": "0.25", "note": "30 minutes late"},
                  {"after_minutes": 60, "deduct_days": "0.5", "note": "An hour late"}],
    ))  # fmt: skip
    teams = [save(Team(company_id=company, name=f"Team {n}", status="active")) for n in "AB"]
    world.team = teams[0]
    for n in range(people):
        person = Employee(
            company_id=company, name=f"{name} person {n + 1}", email=f"p{n}-{key}@example.invalid",
            employee_code=f"P{n}-{key}", job_title="Engineer", status="active", timezone="Africa/Cairo",
            start_date=world.days[0] - timedelta(days=400),
        )  # fmt: skip
        save(person)
        save(TeamMember(team_id=teams[n % 2], employee_id=person.id, status="active"))
        save(EmployeeWorkProfile(
            company_id=company, employee_id=person.id, shift_start=time(9), shift_end=time(17),
            working_days=[6, 0, 1, 2, 3], weekly_off_days=[4, 5], required_daily_minutes=480,
            late_grace_minutes=15, overtime_enabled=n % 2 == 0, overtime_rate_multiplier=Decimal("1.5"),
            salary_type="hourly" if n == 3 else "monthly", salary_amount=Decimal(60 if n == 3 else 9000 + n),
            salary_currency="EGP", bank_account_number=f"{n + 1:013}", bank_employee_id=f"{n + 1:010}",
            profile_completed_at=local(world.days[0], 8),
            break_rules=[{"name": "Lunch", "start_time": "12:30", "end_time": "13:00", "minutes": 30,
                          "paid": n % 2 == 0},
                         {"name": "Prayer", "start_time": "15:30", "end_time": "15:45", "minutes": 15,
                          "paid": True}],
            created_at=local(world.days[0], 8), updated_at=local(world.days[0], 8),
        ))  # fmt: skip
        devices = []
        for number in range(2):
            device = save(Device(
                company_id=company, employee_id=person.id, device_name=f"PC {number}",
                installation_id=f"{key}-{n}-{number}", operating_system="Windows 11", agent_version=VERSION,
                timezone="Africa/Cairo", timezone_checked_at=datetime.now(UTC), status="active",
            ))  # fmt: skip
            devices.append(device)
        token = create_device_token(device_id=devices[0], company_id=company, employee_id=person.id)
        save(DeviceToken(company_id=company, device_id=devices[0], token_hash=hash_token(token)))
        world.people.append(SimpleNamespace(id=person.id, devices=devices, token=token, team=teams[n % 2]))
    first = world.people[0]

    house = world.house.id = save(
        AuctionHouse(company_id=company, name_en="Invented house", created_by_admin_id=world.admin)
    )
    for team in teams:
        save(AuctionHouseTeam(house_id=house, team_id=team))
    db.commit()

    # ---- old work: projects, tasks and everything that hangs from them
    old = world.old
    old.projects = [
        write.add("projects", company_id=company, team_id=team, name=title)
        for team in teams
        for title in ("General Work", "Old website")
    ]
    old.tasks, old.task_names, old.files = [], [], []
    for number in range(12):
        project = old.projects[number % 4]
        title = f"Old task {number + 1} of {name}"
        old.task_names.append(title)
        old.tasks.append((write.add(
            "tasks", company_id=company, project_id=project, name=title, recurrence_rule="weekly",
            assignee_employee_id=world.people[number % people].id, completion_note="Done",
        ), project))  # fmt: skip
    house_tasks = world.house.tasks = [
        write.add("tasks", company_id=company, house_id=house, name=f"House task {n + 1} of {name}",
                  assignee_employee_id=world.people[n % people].id)
        for n in range(4)
    ]  # fmt: skip

    def around(task, person):
        """The rows that both kinds of task have."""
        for n in range(2):
            write.add("task_comments", task_id=task, employee_id=person, body=f"Invented comment {n}")
            write.add("task_checklist_items", task_id=task, title=f"Step {n}")
        write.add("task_activities", company_id=company, task_id=task, employee_id=person)
        write.add(
            "task_notifications", company_id=company, employee_id=person, task_id=task,
            notification_type="task_assigned", title="About a task", message="Invented",
            dedupe_key=f"about:{task}",
        )  # fmt: skip

    def attach(task, person, path=None):
        path = path or f"{company}/{task}/{uuid4().hex}"
        write.add(
            "task_attachments", company_id=company, task_id=task, uploader_employee_id=person,
            file_name=f"Report {len(old.files) + 1}.txt", content_type="text/plain", size_bytes=8,
            storage_path=path,
        )  # fmt: skip
        return path

    for number, (task, _) in enumerate(old.tasks):
        person = world.people[number % people].id
        around(task, person)
        old.files.append(attach(task, person))
        write.add("task_collaborators", task_id=task, employee_id=world.people[(number + 1) % people].id)
        request = write.add(
            "task_workflow_requests", company_id=company, task_id=task, requested_by_employee_id=person,
            request_type="completion", from_stage="in_progress", requested_stage="done",
            status="pending" if number % 2 else "approved",
        )  # fmt: skip
        write.add(
            "task_notifications", company_id=company, admin_user_id=world.admin, task_id=task,
            workflow_request_id=request, notification_type="task_completion_requested", title="Approve?",
            message="Invented", dedupe_key=f"request:{request}",
        )  # fmt: skip
        if number % 3 == 0:
            delivery = write.add(
                "task_deliveries", company_id=company, task_id=task, base_points=Decimal("12.50"),
                configured_by_admin_id=world.admin,
            )
            for bidder in world.people[:2]:
                write.add("task_bids", company_id=company, delivery_id=delivery, employee_id=bidder.id,
                          points=9, price_submitted_at=datetime(2026, 1, 2, tzinfo=UTC))  # fmt: skip
        if number:
            write.add("task_dependencies", task_id=task, depends_on_task_id=old.tasks[number - 1][0])
    # A dependency may join the two kinds, either way round.
    write.add("task_dependencies", task_id=house_tasks[0], depends_on_task_id=old.tasks[0][0])
    write.add("task_dependencies", task_id=old.tasks[1][0], depends_on_task_id=house_tasks[1])
    write.add("task_dependencies", task_id=house_tasks[0], depends_on_task_id=house_tasks[1])
    for number, task in enumerate(house_tasks):
        around(task, world.people[number % people].id)
    world.house.files = [attach(house_tasks[0], first.id)]
    # One file that an old and a house task both use.
    old.shared_file = attach(old.tasks[2][0], first.id)
    attach(house_tasks[1], first.id, old.shared_file)
    write.add("work_focus_requests", company_id=company, employee_id=first.id, task_id=old.tasks[0][0],
              requested_at=datetime.now(UTC))  # fmt: skip
    write.add("work_focus_requests", company_id=company, employee_id=world.people[1].id,
              task_id=house_tasks[1], requested_at=datetime.now(UTC))  # fmt: skip
    write.add("task_notifications", company_id=company, employee_id=first.id, title="Your profile",
              notification_type="profile_correction_requested", message="Not about a task",
              dedupe_key=f"profile:{company}")  # fmt: skip
    write.add("task_point_entries", company_id=company, house_id=house, task_id=house_tasks[2],
              employee_id=first.id, amount=Decimal("7.50"), entry_key="award:1", reason="Accepted",
              admin_user_id=world.admin)  # fmt: skip
    with engine.begin() as connection:
        write.save(connection)

    # ---- the rows of auction houses
    now = datetime.now(UTC)
    common = {"company_id": company, "house_id": house, "task_id": house_tasks[2]}
    auction = save(TaskAuction(**common, opens_at=now - timedelta(days=3), closes_at=now - timedelta(days=2),
                               published_by_admin_id=world.admin, state="awarded"))  # fmt: skip
    bid = save(HouseBid(company_id=company, auction_id=auction, task_id=house_tasks[2], state="won",
                        employee_id=first.id, points=Decimal(20), sent_at=now - timedelta(days=3)))  # fmt: skip
    award = save(TaskAward(**common, employee_id=first.id, agreed_points=Decimal(20), source="bid", bid_id=bid,
                           awarded_by_admin_id=world.admin))  # fmt: skip
    save(TaskAwardShare(company_id=company, task_id=house_tasks[2], award_id=award,
                        employee_id=world.people[1].id, percent=30))  # fmt: skip
    save(TaskSubmission(**common, award_id=award, employee_id=first.id, revision=1, submitted_at=now))
    save(TaskLot(company_id=company, task_id=house_tasks[3], kind="bulk", units=5))
    save(HouseStrike(company_id=company, employee_id=first.id, house_id=house, given_by_admin_id=world.admin))

    # ---- weeks of time
    links = [
        *({"task_id": task, "project_id": project} for task, project in old.tasks[:6]),
        {"project_id": old.projects[0]},
        *({"task_id": task} for task in house_tasks[:2]),
        {},
        # Never written by the app, but a house task has to survive it all the same.
        {"task_id": house_tasks[0], "project_id": old.projects[1]},
    ]
    world.sessions = []

    def session(person, start, end, link, *, device=0, idle=None, locked=None, beats=True):
        """Heartbeats every two and a half minutes, with the counters the tracker sends."""
        stamp = end or start
        owner = {"company_id": company, "employee_id": person.id, "device_id": person.devices[device]}
        # What was observed, second by second in effect: every part of the time that is not work.
        rests = [rest for rest in (idle, locked) if rest]

        def rested(until):
            return sum(
                max(0, int((min(until, finish) - begin).total_seconds())) for begin, finish in rests
            )

        last = end or start + timedelta(minutes=50)
        idle_total = rested(last)
        row = write.add(
            "work_sessions", **owner, team_id=person.team, timezone="Africa/Cairo", started_at=start,
            ended_at=end, status="ended" if end else "active", idle_seconds=idle_total,
            active_seconds=int((last - start).total_seconds()) - idle_total, stamp=stamp, **link,
        )  # fmt: skip
        world.sessions.append(row)

        def event(kind, at, payload=None):
            write.add("activity_events", **owner, session_id=row, event_type=kind, event_timestamp=at,
                      payload=payload or {}, idempotency_key=uuid4().hex, stamp=stamp)  # fmt: skip

        event("session_started", start)
        if idle:
            event("idle_started", idle[0])
            event("idle_ended", idle[1])
        if locked:
            event("screen_locked", locked[0])
            event("screen_unlocked", locked[1])
        at = start + timedelta(seconds=150)
        while beats and at < last:
            resting = next((rest for rest in rests if rest[0] <= at < rest[1]), None)
            state = "active" if not resting else "idle" if resting is idle else "locked"
            event("heartbeat", at, {
                "status": state, "active_seconds": int((at - start).total_seconds()) - rested(at),
                "idle_seconds": rested(at), "agent_version": VERSION,
            })  # fmt: skip
            at += timedelta(seconds=150)
        if end:
            event("session_ended", end)
        shot = start + timedelta(minutes=7)
        while shot < last:
            write.add(
                "screenshots", **owner, session_id=row, team_id=person.team, captured_at=shot,
                storage_path=f"{company}/{uuid4().hex}.jpg", checksum=uuid4().hex,
                stamp=shot, **link,
            )  # fmt: skip
            shot += timedelta(minutes=30)
        return row

    extras = []
    for index, day in enumerate(world.days):
        for n, person in enumerate(world.people):
            if day.weekday() == 4 or (day.weekday() == 5 and chance.random() < 0.8):
                continue
            if n == 1 and index % 11 == 5:
                extras.append(LeaveRequest(
                    company_id=company, employee_id=person.id, start_date=day, end_date=day, status="approved",
                    requested_days=1, leave_type="annual" if index % 2 else "unpaid",
                ))  # fmt: skip
                continue
            if chance.random() < 0.05:
                continue  # Absent.
            late = chance.choice([0, 0, 5, 20, 40, 75])
            at = local(day, 8, 55, chance.randrange(60), chance.randrange(10**6)) + timedelta(minutes=late)
            finish = local(day, 17) + timedelta(minutes=chance.choice([-90, -10, 5, 20, 80]), seconds=17)
            part = 0
            while at < finish:
                # Back to back: the next session starts in the microsecond in which this one ends.
                end = min(at + timedelta(minutes=chance.randint(35, 110), microseconds=chance.randrange(10**6)),
                          finish)  # fmt: skip
                long = end - at > timedelta(minutes=55)
                idle = locked = None
                if long and part % 2 == 0:
                    begin = at + timedelta(minutes=12, seconds=31)
                    idle = (begin, begin + timedelta(minutes=chance.randint(6, 34), microseconds=321))
                elif long and chance.random() < 0.4:
                    begin = at + timedelta(minutes=20)
                    locked = (begin, begin + timedelta(minutes=25))
                row = session(person, at, end, chance.choice(links), idle=idle, locked=locked)
                part += 1
                at = end
                if chance.random() < 0.15:
                    at += timedelta(minutes=chance.randint(4, 45))
            if finish > local(day, 17, 30):
                extras.append(OvertimeRecord(
                    company_id=company, employee_id=person.id, work_session_id=row, work_date=day,
                    recorded_extra_seconds=1800, approved_seconds=1800 if index % 3 else 0,
                    overtime_enabled_snapshot=n % 2 == 0, status="approved" if index % 3 else "rejected",
                ))  # fmt: skip
            if index % 7 == 3:
                # The second computer, at the same time and on another old task. Never two people in the
                # same microsecond: the list of sessions has no order of its own for those.
                session(person, local(day, 10, 10, n), local(day, 11, 5), links[index % 6], device=1)
            if index % 9 == 4:
                # Over midnight.
                begin = local(day, 22, 40, n)
                session(person, begin, begin + timedelta(hours=2), links[n], device=1)
            if index % 5 == 2:
                begin = local(day, 13, 10)
                write.add(
                    "meeting_records", company_id=company, employee_id=person.id, device_id=person.devices[0],
                    work_session_id=row, idempotency_key=uuid4().hex, work_date=day, started_at=begin,
                    expected_end_at=begin + timedelta(minutes=30), ended_at=begin + timedelta(minutes=35),
                    approved_seconds=2100 if n else None, status="approved" if n else "pending", stamp=begin,
                    **chance.choice(links),
                )  # fmt: skip
            if index % 6 == 1:
                extras.append(TimeAdjustmentRequest(
                    company_id=company, employee_id=person.id, device_id=person.devices[0], requested_date=day,
                    request_type=("manual_time", "delayed_break", "early_leave")[n % 3], reason="Invented",
                    requested_seconds=1200, approved_seconds=900 if n != 2 else None,
                    status="approved" if n != 2 else "pending",
                ))  # fmt: skip
            if index % 13 == 6:
                extras.append(AttendanceCorrection(
                    company_id=company, employee_id=person.id, work_date=day, reason="Invented",
                    corrected_start_at=local(day, 9), updated_by_admin_user_id=world.admin,
                    payable_seconds_delta=600 if n else 0,
                    excluded_intervals=[{"start_at": local(day, 11).isoformat(),
                                         "end_at": local(day, 11, 20).isoformat()}],
                ))  # fmt: skip
            if index % 10 == 7:
                balance = PauseBalance(company_id=company, employee_id=person.id, work_date=day,
                                       used_seconds=300)  # fmt: skip
                extras.append(balance)
                extras.append((balance, PauseSession(
                    company_id=company, employee_id=person.id, work_session_id=row, requested_seconds=300,
                    started_at=local(day, 14), scheduled_end_at=local(day, 14, 5), ended_at=local(day, 14, 5),
                    used_seconds=300, status="ended", idempotency_key=uuid4().hex,
                )))  # fmt: skip
    # Still open now, on house work and on nothing. Neither stands in the way of the removal.
    begin = datetime.now(UTC) - timedelta(hours=2)
    world.open = [
        session(world.people[0], begin, None, {"task_id": house_tasks[1]}),
        session(world.people[1], begin + timedelta(seconds=1), None, {}),
    ]
    with engine.begin() as connection:
        write.save(connection)
    for extra in extras:
        if isinstance(extra, tuple):
            balance, extra = extra
            extra.pause_balance_id = balance.id
        save(extra)
    db.commit()
    db.close()
    return world


def write_files(engine, storage):
    """The small real files of every attachment."""
    root = storage.parent / "task-attachments"
    with engine.connect() as db:
        paths = db.scalars(text("SELECT DISTINCT storage_path FROM task_attachments")).all()
    for path in paths:
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_text("Invented", encoding="utf-8")
    return root


def all_rows(engine):
    """``{table: {key: (who wrote it last, the row)}}`` for the whole database. ``xmin`` is the transaction
    that last wrote the row, so a row that was written again with the same values shows too."""
    result = {}
    with engine.connect() as db:
        tables = db.scalars(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")
        ).all()
        for table in tables:
            rows = db.execute(text(f"SELECT xmin::text, to_jsonb(t) FROM {table} t")).all()
            result[table] = {
                row.get("id") or repr(sorted(row.items())): (writer, row) for writer, row in rows
            }
    return result

