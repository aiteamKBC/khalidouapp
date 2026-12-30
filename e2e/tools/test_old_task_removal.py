"""Spec 023, M8: the command that removes the old projects and tasks, on the disposable PostgreSQL only.

Two invented companies with weeks of work are filled once (``old_task_world``); every test works on its own
copy. The main one reads every figure of hours and pay through the real services before and after. Set
``KHALIDUO_REMOVAL_REPORT`` to a path to get that comparison as a table, and ``KHALIDUO_REMOVAL_LARGE=1``
to measure 5,000 old tasks, 200,000 sessions and 300,000 screenshots.
"""

import os
import time
from datetime import UTC, datetime
from types import SimpleNamespace

import old_task_figures as shown
import old_task_world as worlds
import pytest
from anyio.from_thread import start_blocking_portal
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from starlette.testclient import TestClient

from app.cli import remove_old_tasks as command
from app.core.config import settings
from app.services import old_task_removal as removal

pytestmark = pytest.mark.skipif(not worlds.URL, reason="Only on the disposable PostgreSQL")

COMPANY, OTHER = "Invented Works", "Other Works"
WORD = "DELETE-OLD-TASKS"
UNLINKED = ("work_sessions", "screenshots", "meeting_records")
# Tables that lose rows. Every other table of the database must not even be written to.
OLD_TABLES = {
    "projects", "tasks", "task_comments", "task_attachments", "task_checklist_items", "task_dependencies",
    "task_activities", "task_collaborators", "task_workflow_requests", "task_notifications",
    "task_deliveries", "task_bids", "work_focus_requests",
}  # fmt: skip


@pytest.fixture(scope="module")
def template():
    with worlds.new_database() as base:
        done = worlds.alembic(base.name, "upgrade", worlds.BEFORE_DROP)
        assert done.returncode == 0, done.stderr[-3000:]
        ours = worlds.fill(base.engine, COMPANY, seed=1, days=45)
        other = worlds.fill(base.engine, OTHER, seed=2, days=14)
        ours.now = other.now = datetime.now(UTC)
        base.engine.dispose()
        yield SimpleNamespace(name=base.name, ours=ours, other=other)


@pytest.fixture()
def base(template, tmp_path):
    with worlds.new_database(template.name) as copy:
        copy.ours, copy.other = template.ours, template.other
        copy.storage = tmp_path / "screenshots"
        copy.files = worlds.write_files(copy.engine, copy.storage)
        yield copy


def run(base, *arguments, houses="true"):
    return worlds.python(
        base.name, "app.cli.remove_old_tasks", *arguments,
        AUCTION_HOUSES_ENABLED=houses, SCREENSHOT_STORAGE_PATH=str(base.storage),
    )  # fmt: skip


@pytest.fixture()
def here(base, monkeypatch):
    """The command inside this process, where a part of it can be made to fail."""
    monkeypatch.setattr(command, "get_engine", lambda: base.engine)
    monkeypatch.setattr(settings, "auction_houses_enabled", True)
    monkeypatch.setattr(settings, "screenshot_storage_path", base.storage)
    return base


def change(base, statement, **values):
    with base.engine.begin() as db:
        return db.execute(text(statement), values)


def on_disk(base):
    return {path.relative_to(base.files).as_posix() for path in base.files.rglob("*") if path.is_file()}


@pytest.fixture()
def untouched(base):
    """Checks at the end that nothing changed: no row was written again, and no file went."""
    checks = SimpleNamespace(active=False)

    def start():
        checks.rows, checks.files, checks.active = worlds.all_rows(base.engine), on_disk(base), True

    yield start
    assert checks.active
    assert worlds.all_rows(base.engine) == checks.rows
    assert on_disk(base) == checks.files


def counts(output, title):
    """The numbers printed under a title."""
    block = output.split(title, 1)[1].split("\n\n", 1)[0]
    return {
        line.split(None, 1)[1]: int(line.split()[0].replace(",", ""))
        for line in block.splitlines()
        if line.strip()
    }


# ---------- counting ----------


def test_dry_run_counts_everything_and_changes_nothing(base, untouched):
    untouched()
    done = run(base, "--company", COMPANY)
    assert (done.returncode, done.stderr) == (0, ""), done.stderr[-3000:]
    assert f"Database: {base.name} on 127.0.0.1\nCompany: {COMPANY}\n" in done.stdout
    assert worlds.URL.split("//")[1].split("@")[0].split(":")[0] not in done.stdout
    assert counts(done.stdout, "Would be deleted:") == {
        "projects": 4, "old tasks": 12, "comments": 24, "attachments": 13, "checklist items": 24,
        "dependencies": 13, "activity entries": 12, "collaborators": 12, "workflow requests": 12,
        "old notifications": 24, "old agreed points": 4, "old bids": 8, '"working on this now" choices': 1,
    }  # fmt: skip
    old = {str(task) for task, _ in base.ours.old.tasks}
    rows = worlds.all_rows(base.engine)
    linked = {
        table: sum(
            row["company_id"] == str(base.ours.company)
            and (row["project_id"] is not None or row["task_id"] in old)
            for _, row in rows[table].values()
        )
        for table in UNLINKED
    }
    assert counts(done.stdout, "Would stay, without the link to the old task or project:") == {
        "sessions": linked["work_sessions"], "screenshots": linked["screenshots"],
        "meetings": linked["meeting_records"],
    }  # fmt: skip
    assert min(linked.values()) > 5
    assert "13 of 13" in done.stdout


def test_dry_run_cannot_write_even_by_mistake(here, untouched, monkeypatch):
    untouched()

    def writes(db, _name):
        db.execute(text("DELETE FROM task_comments"))

    monkeypatch.setattr(removal, "find_company", writes)
    with pytest.raises(removal.RemovalStopped, match="read-only transaction"):
        removal.preview(here.engine, COMPANY, houses_on=True)


# ---------- refusing ----------


def test_nothing_happens_without_the_company_and_the_exact_word(base, untouched):
    untouched()
    for arguments, says in (
        ([], "Name the company"),
        (["--confirm", WORD], "Name the company"),
        (["--company", "Invented"], 'no company named exactly "Invented"'),
        (["--company", COMPANY.lower(), "--confirm", WORD], "no company named exactly"),
        (["--company", COMPANY, "--confirm", "delete-old-tasks"], f"exactly {WORD}"),
        (["--company", COMPANY, "--confirm", "yes"], f"exactly {WORD}"),
        (["--company", COMPANY, "--confirm", ""], f"exactly {WORD}"),
    ):
        done = run(base, *arguments)
        assert done.returncode == 2, (arguments, done.stdout, done.stderr)
        assert "REFUSED. Nothing was changed." in done.stdout and says in done.stdout, done.stdout
    assert run(base, "--company", COMPANY, "--conf", WORD).returncode == 2


def refuses(base, *says, houses="true"):
    """In the dry run as well as in the real one."""
    before, files = worlds.all_rows(base.engine), on_disk(base)
    for more in ([], ["--confirm", WORD]):
        done = run(base, "--company", COMPANY, *more, houses=houses)
        assert done.returncode == 2, done.stdout + done.stderr
        assert "REFUSED. Nothing was changed." in done.stdout
        for words in says:
            assert words in done.stdout, done.stdout
    assert worlds.all_rows(base.engine) == before
    assert on_disk(base) == files


def test_two_companies_with_one_name_are_refused(base):
    change(base, "ALTER TABLE companies DROP CONSTRAINT companies_name_key")
    change(base, "DROP INDEX ix_companies_name")
    change(base, "UPDATE companies SET name = :name", name=COMPANY)
    refuses(base, "2 companies are named")


def test_refused_while_auction_houses_are_off(base):
    refuses(base, "AUCTION_HOUSES_ENABLED", houses="false")


@pytest.mark.parametrize("kind", ["old task", "no house"])
def test_refused_while_there_are_old_points(base, kind):
    ours = base.ours
    task, name = (
        (ours.old.tasks[3][0], "Old task 4") if kind == "old task" else (ours.house.tasks[0], "House task 1")
    )
    change(
        base,
        "INSERT INTO task_point_entries (id, company_id, task_id, employee_id, amount, entry_key, reason,"
        " admin_user_id, created_at, updated_at) VALUES (gen_random_uuid(), :company, :task, :person, 12.5,"
        " 'old', 'Good work', :admin, '2026-05-06 10:00+00', now())",
        company=ours.company, task=task, person=ours.people[1].id, admin=ours.admin,
    )  # fmt: skip
    refuses(
        base,
        f"{COMPANY} person 2, {name} of {COMPANY}, 12.50 points, Good work, 2026-05-06 13:00 (Africa/Cairo)",
    )


def test_refused_while_somebody_works_on_an_old_task(base):
    change(
        base, "UPDATE work_sessions SET task_id = :task, started_at = '2026-12-01 07:30+00' WHERE id = :id",
        task=base.ours.old.tasks[4][0], id=base.ours.open[1],
    )  # fmt: skip
    refuses(base, f"{COMPANY} person 2, on Old task 5 of {COMPANY}, since 2026-12-01 09:30 (Africa/Cairo)")


def test_refused_when_a_table_it_does_not_know_names_an_old_task(base):
    """Even one whose key would delete the row silently."""
    change(
        base,
        "CREATE TABLE later_feature (id integer PRIMARY KEY, about uuid REFERENCES tasks ON DELETE CASCADE)",
    )
    change(base, "INSERT INTO later_feature VALUES (1, :task)", task=base.ours.old.tasks[0][0])
    refuses(base, "later_feature: 1 rows name old tasks (about)")
    # About a house task it is nobody's business.
    change(base, "UPDATE later_feature SET about = :task", task=base.ours.house.tasks[0])
    assert run(base, "--company", COMPANY).returncode == 0


def test_refused_when_house_rows_or_another_company_name_an_old_task(base):
    ours = base.ours
    change(base, "UPDATE house_strikes SET task_id = :task WHERE company_id = :company",
           task=ours.old.tasks[0][0], company=ours.company)  # fmt: skip
    change(base, "UPDATE meeting_records SET task_id = :task WHERE id ="
           " (SELECT id FROM meeting_records WHERE company_id = :other LIMIT 1)",
           task=ours.old.tasks[0][0], other=base.other.company)  # fmt: skip
    refuses(base, "house_strikes: 1 rows name old tasks", "meeting_records: 1 rows name old tasks")


# ---------- removing ----------


def expected_after(before, world):
    """What must be left, worked out from the ids of the fixture and not with the SQL of the command."""
    company, old = str(world.company), {str(task) for task, _ in world.old.tasks}
    house = {str(task) for task in world.house.tasks}
    after = {table: dict(rows) for table, rows in before.items()}
    for table in OLD_TABLES:
        for key, (_, row) in before[table].items():
            if table == "tasks":
                gone = row["id"] in old
            elif table in ("projects", "task_deliveries", "task_bids", "task_workflow_requests"):
                gone = row["company_id"] == company
            else:
                gone = row["task_id"] in old or row.get("depends_on_task_id") in old
            if gone:
                del after[table][key]
    for table in UNLINKED:
        for key, (writer, row) in before[table].items():
            if row["company_id"] == company and (row["project_id"] or row["task_id"] in old):
                kept = row["task_id"] if row["task_id"] in house else None
                after[table][key] = ("changed", row | {"project_id": None, "task_id": kept})
    return after


def assert_removed(base, before):
    expected, after = expected_after(before, base.ours), worlds.all_rows(base.engine)
    assert set(after) == set(expected)
    for table, rows in expected.items():
        assert set(after[table]) == set(rows), table
        for key, (writer, row) in rows.items():
            now_writer, now_row = after[table][key]
            # ``updated_at`` is among the columns compared here.
            assert now_row == row, (table, key)
            if writer != "changed":
                assert now_writer == writer, (table, key, "was written again")
    other = str(base.other.company)
    for table, rows in before.items():
        mine = {key: one for key, one in rows.items() if one[1].get("company_id") == other}
        assert {key: after[table][key] for key in mine} == mine, table


def test_removes_the_old_system_and_nothing_else(base):
    before, files = worlds.all_rows(base.engine), on_disk(base)
    promised = run(base, "--company", COMPANY).stdout
    done = run(base, "--company", COMPANY, "--confirm", WORD)
    assert (done.returncode, done.stderr) == (0, ""), done.stdout + done.stderr[-3000:]
    assert_removed(base, before)
    # A task of a house that waited for an old one is still there, and still waits for the other house task.
    assert counts(done.stdout, "Deleted:") == counts(promised, "Would be deleted:")
    link = "without the link to the old task or project:"
    assert counts(done.stdout, link) == counts(promised, link)
    # The files of the old tasks went; the one a house task uses as well did not.
    old = set(base.ours.old.files)
    assert files - on_disk(base) == old
    assert base.ours.old.shared_file in on_disk(base) and set(base.ours.house.files) <= on_disk(base)
    assert "Attachment files deleted from disk: 12\n  kept, because another task uses the same file: 1" in done.stdout
    assert not any((base.files / path).parent.exists() for path in old if path != base.ours.old.shared_file
                   and base.ours.old.shared_file.rsplit("/", 1)[0] not in path)  # fmt: skip

    again, left = worlds.all_rows(base.engine), on_disk(base)
    for more in ([], ["--confirm", WORD]):
        second = run(base, "--company", COMPANY, *more)
        assert second.returncode == 0 and "Nothing left to remove." in second.stdout, second.stdout
    assert (worlds.all_rows(base.engine), on_disk(base)) == (again, left)


def test_unlinks_before_it_deletes_and_deletes_projects_last(here, monkeypatch, capsys):
    from sqlalchemy import event

    said = []

    @event.listens_for(here.engine, "before_cursor_execute")
    def note(_connection, _cursor, statement, *_more):
        words = statement.replace("DELETE FROM", "DELETE").split()
        if words[0] in ("UPDATE", "DELETE"):
            said.append((words[0], words[1]))

    assert command.main(["--company", COMPANY, "--confirm", WORD]) == 0, capsys.readouterr().out
    assert said[:3] == [("UPDATE", table) for table in UNLINKED]
    assert {kind for kind, _ in said[3:]} == {"DELETE"}
    order = [table for _, table in said[3:]]
    assert set(order) == OLD_TABLES and len(order) == len(OLD_TABLES)
    assert order[-2:] == ["tasks", "projects"]
    # What hangs from the old requests and agreed points goes before them.
    assert order.index("task_bids") < order.index("task_deliveries")
    assert order.index("task_notifications") < order.index("task_workflow_requests")


@pytest.mark.parametrize("held", ["old task", "session"])
def test_gives_up_in_five_seconds_when_a_row_is_in_use(base, untouched, held):
    untouched()
    ours = base.ours
    with base.engine.connect() as other:
        if held == "old task":
            # What saving a session on this task does.
            other.execute(text("SELECT id FROM tasks WHERE id = :id FOR KEY SHARE"), {"id": ours.old.tasks[0][0]})
        else:
            other.execute(
                text("SELECT id FROM work_sessions WHERE task_id = :id FOR UPDATE"), {"id": ours.old.tasks[0][0]}
            )
        started = time.monotonic()
        done = run(base, "--company", COMPANY, "--confirm", WORD)
        waited = time.monotonic() - started
        other.rollback()
    assert done.returncode == 2 and "Traceback" not in done.stderr, done.stderr
    assert "Nothing was changed." in done.stdout and "not free within 5 seconds" in done.stdout
    assert 5 <= waited < 20


def test_what_happens_after_the_first_look_is_seen_under_the_locks(here, monkeypatch, capsys, untouched):
    """Somebody starts on an old task between the dry look and the locks."""
    real, ours = removal._lock, here.ours

    def slips_in(db, columns, company):
        change(here, "UPDATE work_sessions SET task_id = :task WHERE id = :id",
               task=ours.old.tasks[0][0], id=ours.open[1])  # fmt: skip
        untouched()
        real(db, columns, company)
        # And from here on nobody can: the row of the task is locked.
        with here.engine.connect() as other:
            other.execute(text("SET LOCAL lock_timeout = '200ms'"))
            with pytest.raises(OperationalError):
                other.execute(text("UPDATE work_sessions SET task_id = :task WHERE id = :id"),
                              {"task": ours.old.tasks[1][0], "id": ours.open[0]})  # fmt: skip
        with here.engine.begin() as other:
            other.execute(text("SET LOCAL lock_timeout = '200ms'"))
            # House work goes on.
            other.execute(text("SELECT id FROM tasks WHERE id = :id FOR KEY SHARE"), {"id": ours.house.tasks[0]})

    monkeypatch.setattr(removal, "_lock", slips_in)
    assert command.main(["--company", COMPANY, "--confirm", WORD]) == 2
    assert "Somebody is working on an old task right now" in capsys.readouterr().out


def test_rolls_back_when_something_else_would_change(here, untouched, capsys):
    """A rule inside the database that nobody told the command about."""
    change(here, "INSERT INTO daily_attendance (id, company_id, employee_id, work_date, timezone, status,"
           " calculated_at, created_at, updated_at, normal_worked_seconds, paid_break_seconds,"
           " unpaid_break_seconds, idle_seconds, approved_manual_seconds, pending_manual_seconds,"
           " rejected_manual_seconds, raw_late_seconds, deductible_late_seconds, early_leave_seconds,"
           " pre_shift_extra_seconds, post_shift_extra_seconds, recorded_overtime_seconds,"
           " approved_overtime_seconds, unapproved_overtime_seconds, total_payable_seconds)"
           " VALUES (gen_random_uuid(), :company, :person, '2026-01-02', 'UTC', 'present', now(), now(), now(),"
           " 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)",
           company=here.ours.company, person=here.ours.people[0].id)  # fmt: skip
    change(here, "CREATE FUNCTION surprise() RETURNS trigger LANGUAGE plpgsql AS"
           " 'BEGIN DELETE FROM daily_attendance; RETURN NULL; END'")  # fmt: skip
    change(here, "CREATE TRIGGER surprise AFTER DELETE ON projects FOR EACH STATEMENT EXECUTE FUNCTION surprise()")
    untouched()
    assert command.main(["--company", COMPANY, "--confirm", WORD]) == 2
    told = capsys.readouterr().out
    assert "The check before saving failed: daily_attendance would have" in told and "Saved." not in told


def test_work_saved_by_others_in_the_meantime_does_not_stop_it(here, monkeypatch, capsys):
    real, added = removal._check_changes, []

    def busy(db, before, removed):
        with here.engine.begin() as other:
            added.append(other.execute(text(
                "INSERT INTO work_sessions SELECT (jsonb_populate_record(s, jsonb_build_object("
                "'id', gen_random_uuid(), 'task_id', NULL, 'project_id', NULL))).*"
                " FROM work_sessions s WHERE company_id = :company AND ended_at IS NOT NULL LIMIT 3"),
                {"company": here.ours.company}).rowcount)  # fmt: skip
        real(db, before, removed)

    monkeypatch.setattr(removal, "_check_changes", busy)
    before = len(worlds.all_rows(here.engine)["work_sessions"])
    assert command.main(["--company", COMPANY, "--confirm", WORD]) == 0, capsys.readouterr().out
    assert added == [3]
    assert len(worlds.all_rows(here.engine)["work_sessions"]) == before + 3


# ---------- files ----------


def test_a_file_that_cannot_go_is_named_and_stops_nothing(here, capsys):
    ours = here.ours
    stuck, missing = ours.old.files[0], ours.old.files[3]
    (here.files / stuck).unlink()
    (here.files / stuck).mkdir()  # Cannot be deleted as a file, on Windows or Linux.
    (here.files / missing).unlink()
    outside = here.storage.parent / "private.txt"
    outside.write_text("Invented", encoding="utf-8")
    change(here, "UPDATE task_attachments SET storage_path = '../private.txt', file_name = 'Escape.txt'"
           " WHERE storage_path = :path", path=ours.old.files[1])  # fmt: skip
    # The same file as a house task's, written in another way.
    change(here, "UPDATE task_attachments SET storage_path = :other WHERE storage_path = :path",
           path=ours.old.files[4], other=ours.house.files[0].replace("/", "/./", 1))  # fmt: skip
    before = worlds.all_rows(here.engine)
    assert command.main(["--company", COMPANY, "--confirm", WORD]) == 0
    told = capsys.readouterr().out
    assert_removed(here, before)
    assert "Files that could not be deleted: 2. The removal itself is complete" in told
    assert f"Report 1.txt: {here.files / stuck}" in told
    assert "Escape.txt: ../private.txt (outside the attachments folder)" in told
    assert "already gone: 1" in told and "uses the same file: 2" in told
    assert outside.exists() and (here.files / ours.house.files[0]).exists()


# ---------- hours and pay ----------


@pytest.fixture()
def one_event_loop():
    """A loop for every request, which is the default, makes the hundreds of requests take minutes."""
    with start_blocking_portal() as portal:
        TestClient.portal = portal
        yield
        TestClient.portal = None


def test_hours_and_pay_are_the_same_before_and_after(base, monkeypatch, one_event_loop):
    monkeypatch.setattr(settings, "auction_houses_enabled", True)
    ours = shown.Reader(base.engine, base.ours)
    shown.freeze_previous_run(ours, shown.months(base.ours)[0][0])
    # The first reading stores what the pages calculate on demand.
    shown.figures(ours)
    before = shown.figures(ours)
    rows = worlds.all_rows(base.engine)
    done = run(base, "--company", COMPANY, "--confirm", WORD)
    assert done.returncode == 0, done.stdout + done.stderr[-3000:]
    # Nothing that was stored was touched, attendance and pay runs included ...
    assert len(rows["daily_attendance"]) > 100 and len(rows["payroll_entries"]) == 8
    assert_removed(base, rows)
    # ... and everything that is worked out again comes to the same.
    after = shown.figures(ours)
    shown.write_table(os.environ.get("KHALIDUO_REMOVAL_REPORT"), before, after, base.ours)
    assert set(before) == set(after)
    assert shown.differences(before, after)[:20] == []
    # The comparison is not about nothing.
    totals = before["Activity timeline: totals of each day"].values()
    for key in ("worked_seconds", "idle_seconds", "locked_seconds", "untracked_seconds"):
        assert sum(day[key] for day in totals) > 3600, key
    names = {one["task_name"] for day in before["Activity timeline: intervals shown"].values() for one in day}
    assert names == {shown.NO_TASK, f"House task 1 of {COMPANY}", f"House task 2 of {COMPANY}"}


# ---------- size ----------


@pytest.mark.skipif(not os.environ.get("KHALIDUO_REMOVAL_LARGE"), reason="Takes minutes; ask for it")
def test_large_company_is_quick_enough(base):
    ours = base.ours
    with base.engine.begin() as db:
        values = {"company": ours.company, "project": ours.old.projects[0]}
        db.execute(text(
            "INSERT INTO tasks (id, company_id, project_id, name, status, stage, created_at, updated_at)"
            " SELECT gen_random_uuid(), :company, :project, 'Many ' || n, 'active', 'done', now(), now()"
            " FROM generate_series(1, 5000) n"), values)  # fmt: skip
        db.execute(text(
            "INSERT INTO task_comments (id, task_id, body, created_at, updated_at) SELECT gen_random_uuid(), id,"
            " 'Invented', now(), now() FROM tasks, generate_series(1, 4) WHERE name LIKE 'Many %'"))  # fmt: skip
        db.execute(text("CREATE TEMP TABLE many AS SELECT id, row_number() OVER () - 1 AS n FROM tasks"
                        " WHERE name LIKE 'Many %'"))  # fmt: skip
        for table, count in (("work_sessions", 200_000), ("screenshots", 300_000)):
            # One row of the fixture, many times over, spread over the many tasks.
            only = "WHERE company_id = :company" + (" AND ended_at IS NOT NULL" if table == "work_sessions" else "")
            db.execute(text(
                f"INSERT INTO {table} SELECT new.* FROM {table} s"
                f" CROSS JOIN generate_series(1, {count}) g JOIN many ON many.n = g % 5000"
                " CROSS JOIN LATERAL jsonb_populate_record(s, jsonb_build_object('id', gen_random_uuid(),"
                " 'project_id', cast(:project AS uuid), 'task_id', many.id)) new"
                f" WHERE s.id = (SELECT id FROM {table} {only} LIMIT 1)"), values)  # fmt: skip
    change(base, "ANALYZE")
    times = []
    for more in ([], ["--confirm", WORD]):
        started = time.monotonic()
        done = run(base, "--company", COMPANY, *more)
        times.append(time.monotonic() - started)
        assert done.returncode == 0, done.stdout + done.stderr[-2000:]
    print(f"\nLarge: dry run {times[0]:.1f} s, removal {times[1]:.1f} s\n{done.stdout}")
    assert times[1] < 240
