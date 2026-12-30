"""Spec 023, M8: the migration that drops the tables of the old projects and tasks. Only on the disposable
PostgreSQL, over the two invented companies of ``old_task_world``."""

from datetime import UTC, datetime
from types import SimpleNamespace

import old_task_figures as shown
import old_task_world as worlds
import pytest
from anyio.from_thread import start_blocking_portal
from sqlalchemy import inspect, text
from starlette.testclient import TestClient
from test_auction_houses_migrations import structure

from app.core.config import settings
from app.models import Task, WorkSession

pytestmark = pytest.mark.skipif(not worlds.URL, reason="Only on the disposable PostgreSQL")

HEAD = "20270105_000103"
COMPANY, OTHER = "Invented Works", "Other Works"
DROPPED = {"projects", "task_workflow_requests", "task_collaborators", "task_deliveries", "task_bids"}


@pytest.fixture(scope="module")
def template():
    with worlds.new_database() as base:
        done = worlds.alembic(base.name, "upgrade", worlds.BEFORE_DROP)
        assert done.returncode == 0, done.stderr[-3000:]
        ours = worlds.fill(base.engine, COMPANY, seed=1, days=45)
        worlds.fill(base.engine, OTHER, seed=2, days=7)
        ours.now = datetime.now(UTC)
        base.engine.dispose()
        yield SimpleNamespace(name=base.name, ours=ours)


@pytest.fixture()
def base(template, tmp_path):
    with worlds.new_database(template.name) as copy:
        copy.ours, copy.storage = template.ours, tmp_path / "screenshots"
        yield copy


def move(base, direction, revision):
    done = worlds.alembic(base.name, direction, revision)
    assert done.returncode == 0, done.stderr[-3000:]


def remove(base, company, *more):
    done = worlds.python(
        base.name, "app.cli.remove_old_tasks", "--company", company, *more,
        AUCTION_HOUSES_ENABLED="true", SCREENSHOT_STORAGE_PATH=str(base.storage),
    )  # fmt: skip
    assert done.returncode == 0, done.stdout + done.stderr[-3000:]
    return done.stdout


def remove_all(base):
    for company in (COMPANY, OTHER):
        remove(base, company, "--confirm", "DELETE-OLD-TASKS")


def refused(base, *says):
    kept, shape = worlds.all_rows(base.engine), structure(base.engine)
    done = worlds.alembic(base.name, "upgrade", HEAD)
    assert done.returncode != 0
    for words in ("Run the removal command first", *says):
        assert words in done.stderr, done.stderr[-2000:]
    assert structure(base.engine) == shape
    assert worlds.all_rows(base.engine) == kept
    return done.stderr


def values(rows):
    """Without who wrote them, and without the columns that went."""
    gone = {
        "project_id", "recurrence_rule", "review_note", "completion_note", "reviewed_by_admin_user_id",
        "reviewed_at", "workflow_request_id",
    }  # fmt: skip
    touched = {"tasks", "work_sessions", "screenshots", "meeting_records", "task_notifications"}
    return {
        table: {
            key: {
                name: value
                for name, value in row.items()
                # Meetings have a review of their own, which stays.
                if table not in touched or name not in (gone if table == "tasks" else {"project_id", "workflow_request_id"})
            }
            for key, (_, row) in found.items()
        }
        for table, found in rows.items()
        if table not in DROPPED | {"alembic_version"}
    }  # fmt: skip


def test_refuses_until_every_company_was_done(base):
    refused(base, "8 projects", "24 old tasks", "24 workflow requests", "8 old agreed points", "16 old bids",
            "sessions with a project", "screenshots with a project", "meetings with a project")  # fmt: skip
    remove(base, COMPANY, "--confirm", "DELETE-OLD-TASKS")
    refused(base, "4 projects", "12 old tasks")
    remove(base, OTHER, "--confirm", "DELETE-OLD-TASKS")
    move(base, "upgrade", HEAD)


@pytest.mark.parametrize(
    ("put", "says"),
    [
        ("INSERT INTO projects (id, company_id, team_id, name, status, created_at, updated_at) SELECT"
         " gen_random_uuid(), company_id, id, 'Late', 'active', now(), now() FROM teams LIMIT 1", "1 projects."),
        ("INSERT INTO task_workflow_requests (id, company_id, task_id, requested_by_employee_id, request_type,"
         " from_stage, requested_stage, created_at, updated_at) SELECT gen_random_uuid(), t.company_id, t.id,"
         " p.id, 'completion', 'a', 'b', now(), now() FROM tasks t JOIN employees p USING (company_id) LIMIT 1",
         "1 workflow requests."),
        ("INSERT INTO task_collaborators SELECT t.id, p.id FROM tasks t JOIN employees p USING (company_id)"
         " LIMIT 1", "1 collaborators."),
    ],
    ids=["project", "request", "collaborator"],
)  # fmt: skip
def test_refuses_over_a_single_row_and_the_command_clears_it(base, put, says):
    remove_all(base)
    with base.engine.begin() as db:
        assert db.execute(text(put)).rowcount == 1
    refused(base, f"all companies together: {says}")
    remove_all(base)
    move(base, "upgrade", HEAD)


def test_down_brings_back_the_same_structure_and_up_again_works(base):
    remove_all(base)
    shape, rows = structure(base.engine), values(worlds.all_rows(base.engine))
    move(base, "upgrade", HEAD)
    after = structure(base.engine)
    found = inspect(base.engine)
    assert not DROPPED & set(found.get_table_names())
    assert {one["name"]: one["nullable"] for one in found.get_columns("tasks")}["house_id"] is False
    for table in ("tasks", "work_sessions", "screenshots", "meeting_records"):
        assert "project_id" not in {one["name"] for one in found.get_columns(table)}
    assert values(worlds.all_rows(base.engine)) == rows
    # Nothing else of the structure changed: what is left was there before.
    for part in ("indexes", "constraints"):
        assert set(after[part]) <= set(shape[part]), part
    assert len(set(after["columns"]) - set(shape["columns"])) == 1  # tasks.house_id, now required

    move(base, "downgrade", worlds.BEFORE_DROP)
    assert structure(base.engine) == shape
    assert values(worlds.all_rows(base.engine)) == rows
    move(base, "upgrade", HEAD)
    assert structure(base.engine) == after


def test_the_command_finds_nothing_after_the_drop(base):
    remove_all(base)
    move(base, "upgrade", HEAD)
    before = worlds.all_rows(base.engine)
    for more in ([], ["--confirm", "DELETE-OLD-TASKS"]):
        assert "Nothing left to remove." in remove(base, COMPANY, *more)
    assert worlds.all_rows(base.engine) == before


@pytest.mark.skipif(
    "project_id" in Task.__table__.c or "project_id" in WorkSession.__table__.c,
    reason="The models still have the old columns, so the services cannot read a database without them",
)
def test_hours_and_pay_are_the_same_after_the_drop(base, monkeypatch):
    monkeypatch.setattr(settings, "auction_houses_enabled", True)
    reader = shown.Reader(base.engine, base.ours)
    with start_blocking_portal() as portal:
        TestClient.portal = portal
        try:
            shown.freeze_previous_run(reader, shown.months(base.ours)[0][0])
            shown.figures(reader)
            before = shown.figures(reader)
            reader.engine.dispose()
            remove_all(base)
            move(base, "upgrade", HEAD)
            assert shown.differences(before, shown.figures(reader))[:20] == []
        finally:
            TestClient.portal = None
