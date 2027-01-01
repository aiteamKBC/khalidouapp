"""Auction houses (spec 023): the nine migrations over a database that already holds work.

Runs only in the disposable PostgreSQL harness (``postgres_contracts.py``). A template database stands where
``main`` stands today, with a company, a project task, points, notices and comments in it. Each test works on
its own copy: up revision by revision, down again, refused where houses hold work, and the old screens with
the feature off on the upgraded database. Invented people only.
"""

import os
import subprocess
import sys
import time
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import MetaData, create_engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.core.security import create_jwt_token
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models import (
    AdminUser,
    AuctionHouse,
    HouseBid,
    HouseStrike,
    HouseTaskRequest,
    RoutineTask,
    Task,
    TaskAuction,
    TaskAward,
    TaskAwardShare,
    TaskLot,
    TaskPointEntry,
    TaskSubmission,
)

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from e2e_port_config import port_layout  # noqa: E402

URL = os.environ.get("KHALIDUO_TIME_TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="Only on the disposable PostgreSQL")

BEFORE = "20261230_000098"  # the head of main
REVISIONS = [
    "20261227_000094",  # houses
    "20261228_000095",  # auctions
    "20261229_000096",  # delivery and shares
    "20261230_000097_lots",  # bulk and split
    "20261231_000098",  # routines
    "20270101_000099",  # strikes
    "20270102_000100",  # managers
    "20270103_000101",  # own sign-in
    "20270104_000102",  # requests for work
    "20270105_000103",  # agreed team execution
    "20270106_000104",  # estimates, quality and weekly brief
    "20270107_000105",  # workday and comment revisions
    "20270108_000106",  # terminal failover
    "20270109_000107",  # prospective workday rules
    "20270110_000108",  # per-employee capture decisions
    "20270111_000109",  # task intake and restricted review
    "20270112_000110",  # limited task admin roles
    "20270113_000111",  # assignee plans and replacement invitations
]
HEAD = REVISIONS[-1]


# ---------- databases ----------


def database(name):
    """A URL of this harness, never of anything else."""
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


def alembic(name, direction, revision):
    runtime = ROOT / "e2e/.runtime"
    return subprocess.run(
        [sys.executable, "-m", "alembic", "-c", str(runtime / "alembic.ini"), direction, revision],
        cwd=runtime,
        env={
            **os.environ,
            "DATABASE_URL": database(name).render_as_string(hide_password=False),
            "APP_ENV": "testing",
            "PYTHONPATH": str(ROOT / "backend"),
        },
        capture_output=True,
        text=True,
        errors="replace",
        timeout=180,
    )


def move(base, direction, revision):
    done = alembic(base.name, direction, revision)
    assert done.returncode == 0, done.stderr[-3000:]


def version(base):
    with base.engine.connect() as connection:
        return connection.scalar(text("SELECT version_num FROM alembic_version"))


@pytest.fixture(scope="module")
def template():
    """The database of today: main's head, with old rows in it."""
    name = "khaliduo_time_test_" + uuid4().hex
    server(f'CREATE DATABASE "{name}"')
    try:
        base = SimpleNamespace(name=name, engine=create_engine(database(name), poolclass=NullPool))
        move(base, "upgrade", BEFORE)
        ids = old_rows(base.engine)
        base.engine.dispose()
        yield SimpleNamespace(name=name, ids=ids)
    finally:
        server(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')


@pytest.fixture()
def base(template):
    name = "khaliduo_time_test_" + uuid4().hex
    server(f'CREATE DATABASE "{name}" TEMPLATE "{template.name}"')
    engine = create_engine(database(name), poolclass=NullPool)
    try:
        yield SimpleNamespace(name=name, engine=engine, ids=template.ids)
    finally:
        engine.dispose()
        server(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')


# ---------- what is in them ----------


def old_rows(engine):
    """One row in every old table that the migrations touch, and in those they hang on.

    Written through the tables as they are at ``BEFORE``: today's models have columns that do not exist yet.
    """
    tables = MetaData()
    tables.reflect(engine)
    ids = SimpleNamespace()

    def add(connection, table_name, **values):
        present = tables.tables[table_name]
        now = datetime.now(UTC)
        # The old projects have no model any more (M8), so what theirs filled in by itself is said here.
        known = {"id": uuid4(), "created_at": now, "updated_at": now}
        if table_name == "task_deliveries":
            known |= {
                "mode": "direct", "allocations": [], "eligible_employee_ids": [], "complexity": "medium",
                "creativity_mode": "none", "auction_round": 1, "auction_state": "not_applicable",
                "submission_revision": 0, "bonus_percent": 0,
            }  # fmt: skip
        row = {key: value for key, value in known.items() if key in present.columns}
        modelled = Base.metadata.tables.get(table_name)
        for column in modelled.columns if modelled is not None else ():
            if column.name not in present.columns or column.default is None:
                continue
            default = column.default
            # Some defaults read the other values of their row, as when the row is really written.
            seen = SimpleNamespace(get_current_parameters=lambda: values)
            row[column.name] = default.arg(seen) if default.is_callable else default.arg
        row |= values
        connection.execute(present.insert().values(**row))
        return row.get("id")

    with engine.begin() as c:
        company = ids.company = add(c, "companies", name="Migration fixture")
        ids.admin = add(
            c, "admin_users", company_id=company, name="Invented Owner", email="owner@example.invalid",
            password_hash="unused", role="general_admin", data_scope="company", is_super_admin=True,
        )  # fmt: skip
        ids.team = add(c, "teams", company_id=company, name="Old team", status="active")
        ids.employee = add(
            c, "employees", company_id=company, name="Invented Person", email="person@example.invalid",
            employee_code="OLD-1", status="active",
        )  # fmt: skip
        add(c, "team_members", team_id=ids.team, employee_id=ids.employee, status="active")
        ids.project = add(
            c, "projects", company_id=company, team_id=ids.team, name="Old project", status="active"
        )
        ids.task = add(
            c, "tasks", company_id=company, project_id=ids.project, name="Old task", status="active",
            assignee_employee_id=ids.employee,
        )  # fmt: skip
        add(
            c, "task_deliveries", company_id=company, task_id=ids.task, base_points=Decimal("12.50"),
            agreed_points=Decimal("12.50"), acceptance_criteria="It opens",
            configured_by_admin_id=ids.admin,
        )  # fmt: skip
        add(
            c, "task_point_entries", company_id=company, task_id=ids.task, employee_id=ids.employee,
            amount=Decimal("12.50"), entry_key="acceptance:1", reason="Accepted",
            admin_user_id=ids.admin,
        )  # fmt: skip
        add(
            c, "task_notifications", company_id=company, employee_id=ids.employee, task_id=ids.task,
            notification_type="task_assigned", title="Old notice", message="An old task",
            dedupe_key="old:1",
        )  # fmt: skip
        add(c, "task_checklist_items", task_id=ids.task, title="Old step")
        add(c, "task_comments", task_id=ids.task, body="Old comment")
    return ids


TOUCHED = ("tasks", "task_point_entries", "task_notifications", "task_checklist_items")


def contents(engine, columns=None):
    """Every row of every table. ``columns``: only these, so that new ones do not count."""
    tables = MetaData()
    tables.reflect(engine)
    columns = columns or {
        name: sorted(table.columns.keys())
        for name, table in tables.tables.items()
        if name != "alembic_version"
    }
    with engine.connect() as connection:
        rows = {
            name: sorted(
                map(repr, connection.execute(select(*(tables.tables[name].c[key] for key in keys))))
            )
            for name, keys in columns.items()
        }
    return columns, rows


def structure(engine):
    """Columns, indexes and constraints. The order of the columns is not part of it."""
    parts = {
        "columns": "SELECT table_name, column_name, data_type, character_maximum_length, numeric_precision,"
        " numeric_scale, is_nullable, column_default FROM information_schema.columns"
        " WHERE table_schema = 'public'",
        "indexes": "SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public'",
        "constraints": "SELECT conrelid::regclass::text, conname, pg_get_constraintdef(oid)"
        " FROM pg_constraint WHERE connamespace = 'public'::regnamespace",
    }
    with engine.connect() as connection:
        return {
            part: sorted(map(repr, connection.execute(text(query)))) for part, query in parts.items()
        }


# ---------- up and down ----------


def test_auction_migrations_keep_every_old_row_on_the_way_up(base):
    columns, before = contents(base.engine)
    assert all(len(before[name]) == 1 for name in TOUCHED)
    for revision in REVISIONS:
        move(base, "upgrade", revision)
        assert version(base) == revision
        assert contents(base.engine, columns)[1] == before, revision
    with Session(base.engine) as db:
        task = db.get(Task, base.ids.task)
        assert (task.house_id, task.house_column_id) == (None, None)
        project = db.scalar(text("SELECT project_id FROM tasks"))
        assert str(project) == str(base.ids.project)
        entry = db.scalars(select(TaskPointEntry)).one()
        assert (entry.house_id, entry.amount) == (None, Decimal("12.50"))
        for column in (
            "task_notifications.title_ar",
            "task_notifications.message_ar",
            "task_checklist_items.created_by_employee_id",
        ):
            table, name = column.split(".")
            assert db.scalar(text(f"SELECT count({name}) FROM {table}")) == 0, column


def test_auction_migrations_go_down_step_by_step_and_up_again(base):
    columns, before = contents(base.engine)
    seen = {BEFORE: structure(base.engine)}
    for revision in REVISIONS:
        move(base, "upgrade", revision)
        seen[revision] = structure(base.engine)
    # Houses hold nothing, so every step may be undone, and leaves what was there before it.
    for revision in reversed([BEFORE, *REVISIONS[:-1]]):
        move(base, "downgrade", revision)
        assert version(base) == revision
        assert structure(base.engine) == seen[revision], revision
        assert contents(base.engine, columns)[1] == before, revision
    move(base, "upgrade", HEAD)
    assert structure(base.engine) == seen[HEAD]
    assert contents(base.engine, columns)[1] == before


# ---------- a table that somebody else is using ----------


@pytest.mark.parametrize("table", ["tasks", "admin_users"])
def test_auction_migrations_give_up_soon_when_a_table_is_in_use(base, table):
    """An open transaction on an early or later migration must block the whole upgrade."""
    columns, before = contents(base.engine)
    with base.engine.connect() as other:
        other.execute(text(f"SELECT count(*) FROM {table}"))
        started = time.monotonic()
        done = alembic(base.name, "upgrade", HEAD)
        waited = time.monotonic() - started
    assert done.returncode != 0
    assert "lock timeout" in done.stderr, done.stderr[-3000:]
    assert waited < 60
    # One transaction for every revision: not even the first of them is left behind.
    assert version(base) == BEFORE
    assert contents(base.engine)[1] == before
    move(base, "upgrade", HEAD)
    assert contents(base.engine, columns)[1] == before


# ---------- refused where there is work ----------


def house_with_task(db, ids):
    house = AuctionHouse(
        company_id=ids.company, name_en="Invented house", created_by_admin_id=ids.admin
    )  # fmt: skip
    db.add(house)
    db.flush()
    task = Task(company_id=ids.company, house_id=house.id, name="House task")
    db.add(task)
    db.flush()
    return house, task


def awarded(db, ids, house, task, **more):
    award = TaskAward(
        company_id=ids.company, house_id=house.id, task_id=task.id, employee_id=ids.employee,
        agreed_points=Decimal(20), source="direct", state="active", awarded_by_admin_id=ids.admin,
        **more,
    )  # fmt: skip
    db.add(award)
    db.flush()
    return award


def a_task(db, ids, house, task):
    """The house and its task are enough."""


def a_bid(db, ids, house, task):
    now = datetime.now(UTC)
    auction = TaskAuction(
        company_id=ids.company, house_id=house.id, task_id=task.id, opens_at=now,
        closes_at=now + timedelta(hours=1), published_by_admin_id=ids.admin,
    )  # fmt: skip
    db.add(auction)
    db.flush()
    db.add(
        HouseBid(
            company_id=ids.company, auction_id=auction.id, task_id=task.id,
            employee_id=ids.employee, points=Decimal(20), sent_at=now,
        )
    )  # fmt: skip


def a_delivery(db, ids, house, task):
    award = awarded(db, ids, house, task)
    db.add(
        TaskSubmission(
            company_id=ids.company, house_id=house.id, task_id=task.id, award_id=award.id,
            employee_id=ids.employee, revision=1, submitted_at=datetime.now(UTC),
        )
    )  # fmt: skip


def a_share(db, ids, house, task):
    award = awarded(db, ids, house, task)
    db.add(
        TaskAwardShare(
            company_id=ids.company, task_id=task.id, award_id=award.id, employee_id=ids.employee,
            percent=30,
        )
    )  # fmt: skip


def points(db, ids, house, task):
    db.add(
        TaskPointEntry(
            company_id=ids.company, house_id=house.id, task_id=task.id, employee_id=ids.employee,
            amount=Decimal(20), entry_key="award:1", reason="Accepted", admin_user_id=ids.admin,
        )
    )  # fmt: skip


def a_quantity(db, ids, house, task):
    db.add(TaskLot(company_id=ids.company, task_id=task.id, kind="bulk", units=5))


def a_routine(db, ids, house, task):
    db.add(
        RoutineTask(
            company_id=ids.company, house_id=house.id, name_en="Invented routine",
            created_by_admin_id=ids.admin,
        )
    )  # fmt: skip


def a_strike(db, ids, house, task):
    db.add(
        HouseStrike(
            company_id=ids.company, employee_id=ids.employee, house_id=house.id,
            given_by_admin_id=ids.admin,
        )
    )  # fmt: skip


def returned_work(db, ids, house, task):
    awarded(db, ids, house, task, failed_at=datetime.now(UTC), fail_reason="Too late")


def a_request(db, ids, house, task):
    db.add(
        HouseTaskRequest(
            company_id=ids.company, house_id=house.id, task_id=task.id, employee_id=ids.employee,
            asked={"title": "House task"},
        )
    )  # fmt: skip


def an_own_sign_in(db, ids, house, task):
    """An account linked by hand. Without its mark the next sign-in would change the employee's."""
    account = db.get(AdminUser, ids.admin)
    account.employee_id, account.keeps_own_sign_in = ids.employee, True


@pytest.mark.parametrize(
    ("put", "says"),
    [
        (a_task, "Tasks exist in auction houses."),
        (a_bid, "Bids exist."),
        (a_delivery, "Delivered work or shares exist."),
        (a_share, "Delivered work or shares exist."),
        (points, "House points were posted."),
        (a_quantity, "Bulk or split tasks exist."),
        (a_routine, "Routine tasks exist."),
        (a_strike, "Strikes or returned work exist."),
        (returned_work, "Strikes or returned work exist."),
        (a_request, "Task requests exist."),
        (an_own_sign_in, "Linked accounts that keep their own sign-in exist."),
    ],
)
def test_auction_migrations_refuse_to_go_down_over_house_work(base, put, says):
    move(base, "upgrade", HEAD)
    with Session(base.engine) as db:
        put(db, base.ids, *house_with_task(db, base.ids))
        db.commit()
    kept, shape = contents(base.engine), structure(base.engine)
    # All the way down in one command: the steps before the refusal are taken back with it.
    refused = alembic(base.name, "downgrade", BEFORE)
    assert refused.returncode != 0
    assert says in refused.stderr
    assert version(base) == HEAD
    assert structure(base.engine) == shape
    assert contents(base.engine) == kept


# ---------- the screens, with the feature off ----------


def test_screens_answer_on_the_upgraded_database_before_the_old_rows_are_removed(base, monkeypatch):
    move(base, "upgrade", HEAD)
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    ids = base.ids
    factory = sessionmaker(base.engine, expire_on_commit=False, autoflush=False)

    def session():
        with factory() as db:
            yield db

    def bearer(subject, kind, **claims):
        token = create_jwt_token(
            subject=subject, company_id=ids.company, token_type=kind,
            expires_delta=timedelta(minutes=30), extra_claims=claims,
        )  # fmt: skip
        return {"Authorization": f"Bearer {token}"}

    headers = {
        "admin": bearer(ids.admin, "access", role="general_admin"),
        "employee": bearer(ids.employee, "employee_access"),
    }
    monkeypatch.setitem(app.dependency_overrides, get_db, session)
    client = TestClient(app)

    def call(who, method, path, **more):
        answer = client.request(method, f"/api/v1{path}", headers=headers[who], **more)
        assert answer.status_code == 200, (who, path, answer.text[:500])
        return answer.json()["data"]

    portal = "/employee-portal"
    # The server runs without the old projects while their rows still stand.
    preview = call("admin", "GET", f"/employees/{ids.employee}/task-preview")
    assert preview == {"items": [], "total": 0}
    assert call("employee", "GET", f"{portal}/notifications") == []  # it leads to an old task
    for who, path in (
        ("admin", "/employees-overview"), ("admin", "/notifications"), ("admin", "/screenshots"),
        ("admin", "/sessions"), ("employee", f"{portal}/summary"),
    ):  # fmt: skip
        call(who, "GET", path)
    for path in ("/projects", "/tasks", f"/tasks/{ids.task}/workspace"):
        assert client.get(f"/api/v1{path}", headers=headers["admin"]).status_code == 404, path

    for who, path in (
        ("admin", "/auction-houses"),
        ("admin", "/auction-houses/leaderboard"),
        ("employee", f"{portal}/auction-houses/work"),
        ("employee", f"{portal}/auction-houses/points"),
    ):
        answer = client.get(f"/api/v1{path}", headers=headers[who])
        assert answer.status_code == 404, path
