"""Spec 023, M8: the new code on a database that still holds all the old projects and tasks.

What a deploy of this code meets on its first day. The code that was live before (``LIVE``) and today's read
every figure of hours and pay from the same invented company, with houses off and on: they must be equal, and
the start of the new server, its jobs and all that reading must leave every old row alone. Set
``KHALIDUO_CODE_CHANGE_REPORT`` to a path to get the comparison as a table.
"""

import io
import json
import os
import pickle
import subprocess
import sys
import tarfile
from datetime import UTC, datetime
from pathlib import Path

import old_task_figures as shown
import old_task_world as worlds
import pytest
from sqlalchemy import text

LIVE = "4131d553bffabec0c5cfb8c37dcd64da4ee0b6ca"  # main before auction houses
READER = Path(__file__).with_name("code_change_reader.py")
# Where the old system lives, and what is linked to it. Nobody may write to any of these rows.
KEPT = (
    "projects", "tasks", "task_comments", "task_attachments", "task_checklist_items", "task_dependencies",
    "task_activities", "task_collaborators", "task_workflow_requests", "task_notifications",
    "task_deliveries", "task_bids", "task_point_entries", "work_focus_requests", "work_sessions",
    "screenshots", "meeting_records", "activity_events", "time_adjustment_requests",
    "attendance_corrections", "leave_requests", "overtime_records",
)  # fmt: skip


def _archive():
    return subprocess.run(
        ["git", "-C", str(worlds.ROOT), "archive", LIVE, "backend"], capture_output=True, check=False
    )


pytestmark = pytest.mark.skipif(not worlds.URL, reason="Only on the disposable PostgreSQL")


@pytest.fixture(scope="module")
def live_code(tmp_path_factory):
    packed = _archive()
    if packed.returncode:
        pytest.skip("This checkout has no history, so the code of before is not here.")
    folder = tmp_path_factory.mktemp("live")
    with tarfile.open(fileobj=io.BytesIO(packed.stdout)) as archive:
        archive.extractall(folder, filter="data")
    return folder / "backend"


def without_houses(engine, company):
    """On the day of the deploy no house exists yet. Its links in the invented weeks become "no task"."""
    house = "(SELECT id FROM tasks WHERE house_id IS NOT NULL)"
    with engine.begin() as db:
        for table in ("work_sessions", "screenshots", "meeting_records"):
            db.execute(text(f"UPDATE {table} SET task_id = NULL WHERE task_id IN {house}"))
        for table in (
            "house_strikes", "task_lots", "task_submissions", "task_award_shares", "task_awards",
            "house_bids", "task_auctions",
        ):  # fmt: skip
            db.execute(text(f"DELETE FROM {table} WHERE company_id = :company"), {"company": company})
        for table in (
            "task_point_entries", "work_focus_requests", "task_notifications", "task_activities",
            "task_attachments", "task_comments", "task_checklist_items",
        ):  # fmt: skip
            db.execute(text(f"DELETE FROM {table} WHERE task_id IN {house}"))
        db.execute(
            text(f"DELETE FROM task_dependencies WHERE task_id IN {house} OR depends_on_task_id IN {house}")
        )
        for table in ("tasks WHERE house_id IS NOT NULL", "auction_house_teams", "auction_houses"):
            db.execute(text(f"DELETE FROM {table}"))


def read(base, code, folder, step, *, houses="false"):
    answer = folder / "answer.json"
    done = subprocess.run(
        [sys.executable, str(READER), str(folder / "world"), str(answer), step, str(code)],
        cwd=worlds.ROOT / "e2e/.runtime",
        env={
            **os.environ,
            "DATABASE_URL": worlds.database(base.name).render_as_string(hide_password=False),
            "APP_ENV": "testing",
            "PYTHONPATH": os.pathsep.join((str(code), str(READER.parent))),
            "PYTHONUTF8": "1",
            "AUCTION_HOUSES_ENABLED": houses,
            "TASK_POINTS_ENABLED": "true",
            "SCREENSHOT_STORAGE_PATH": str(folder / "screenshots"),
        },
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=280,
    )  # fmt: skip
    assert done.returncode == 0, done.stderr[-3000:]
    return done.stderr if step == "start" else json.loads(answer.read_text(encoding="utf-8"))


def kept(engine):
    rows = worlds.all_rows(engine)
    return {table: rows[table] for table in KEPT}


def test_the_new_code_shows_the_same_hours_and_pay_and_leaves_every_old_row(live_code, tmp_path):
    today = worlds.ROOT / "backend"
    with worlds.new_database() as base:
        done = worlds.alembic(base.name, "upgrade", worlds.BEFORE_DROP)
        assert done.returncode == 0, done.stderr[-3000:]
        # Under 30 days, or the screenshot clean-up that Khaliduo has always had would rightly remove some.
        world = worlds.fill(base.engine, "Invented Works", seed=3, days=28)
        without_houses(base.engine, world.company)
        world.now = datetime.now(UTC)
        (tmp_path / "world").write_bytes(pickle.dumps(world))

        before = read(base, live_code, tmp_path, "first")
        rows = kept(base.engine)
        for table in ("projects", "tasks", "task_bids", "task_workflow_requests", "task_collaborators"):
            assert rows[table], table
        for houses in ("false", "true"):
            problems = read(base, today, tmp_path, "start", houses=houses)
            assert "Traceback" not in problems, problems[-3000:]
            after = read(base, today, tmp_path, "later", houses=houses)
            assert set(before) == set(after)
            assert shown.differences(before, after)[:20] == [], f"houses {houses}"
            if houses == "false":
                shown.write_table(os.environ.get("KHALIDUO_CODE_CHANGE_REPORT"), before, after, world)
        # Not even written again with the same values.
        now = kept(base.engine)
        for table in KEPT:
            assert now[table] == rows[table], table
        assert sum(day["worked_seconds"] for day in before["Activity timeline: totals of each day"].values()) > 3600
