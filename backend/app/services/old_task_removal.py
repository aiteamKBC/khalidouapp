"""Remove one company's old projects and tasks (spec 023, M8). Run by hand: ``app.cli.remove_old_tasks``.

An old task is a task without an auction house. Sessions, screenshots and meetings only lose their link to
it: their times, and every row that hours and pay are made of, stay exactly as they are.

Plain SQL on purpose: the tables of the old system have no models any more, and the command has to work
before and after the migration that drops them.
"""

import posixpath
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import Connection, Engine, text
from sqlalchemy.exc import DBAPIError

from app.services.auction_files import TASK_FILES, private_root

LOCK_WAIT = "5s"
# The updates touch every old session and screenshot, which the web server's 30 seconds may not cover.
STATEMENT_LIMIT = "15min"
OLD_TASKS = "SELECT id FROM tasks WHERE company_id = :company AND house_id IS NULL"
OF_COMPANY = "company_id = :company"
OF_OLD_TASK = f"task_id IN ({OLD_TASKS})"
UNLINKED = ("work_sessions", "screenshots", "meeting_records")

LABELS = {
    "projects": "projects",
    "tasks": "old tasks",
    "task_comments": "comments",
    "task_attachments": "attachments",
    "task_checklist_items": "checklist items",
    "task_dependencies": "dependencies",
    "task_activities": "activity entries",
    "task_collaborators": "collaborators",
    "task_workflow_requests": "workflow requests",
    "task_notifications": "old notifications",
    "task_deliveries": "old agreed points",
    "task_bids": "old bids",
    "work_focus_requests": '"working on this now" choices',
    "work_sessions": "sessions",
    "screenshots": "screenshots",
    "meeting_records": "meetings",
}


class RemovalStopped(Exception):
    """Nothing was changed. The message says why, in plain words."""


class OutcomeUnknown(Exception):
    """The connection was lost while saving, so it may or may not have been saved."""


@dataclass(frozen=True)
class AttachedFile:
    name: str
    storage_path: str


@dataclass
class Plan:
    """What there is to remove, and what forbids it."""

    deleted: dict[str, int]
    unlinked: dict[str, int]
    point_entries: int
    refusals: list[str]
    files: list[AttachedFile]

    @property
    def nothing_left(self) -> bool:
        return not (any(self.deleted.values()) or any(self.unlinked.values()) or self.point_entries)


@dataclass
class FileResult:
    removed: int = 0
    missing: int = 0
    kept: int = 0
    failed: list[str] = field(default_factory=list)


Columns = dict[str, set[str]]


def _columns(db: Connection) -> Columns:
    found: Columns = {}
    for table, column in db.execute(
        text(
            "SELECT table_name, column_name FROM information_schema.columns"
            " WHERE table_schema = 'public'"
        )
    ):
        found.setdefault(table, set()).add(column)
    return found


def _doomed(columns: Columns) -> dict[str, str]:
    """``{table: which rows go}``, in the order in which they go."""
    notices = OF_OLD_TASK
    if "workflow_request_id" in columns["task_notifications"]:
        notices += (
            " OR (task_id IS NULL AND workflow_request_id IN"
            f" (SELECT id FROM task_workflow_requests WHERE {OF_COMPANY}))"
        )
    order = {
        "task_bids": OF_COMPANY,
        "task_deliveries": OF_COMPANY,
        "task_notifications": notices,
        "task_workflow_requests": OF_COMPANY,
        # Houses share work in another table, so every row here is of the old system.
        "task_collaborators": f"task_id IN (SELECT id FROM tasks WHERE {OF_COMPANY})",
        # Between an old and a house task the dependency goes and the house task stays.
        "task_dependencies": f"{OF_OLD_TASK} OR depends_on_task_id IN ({OLD_TASKS})",
        "task_checklist_items": OF_OLD_TASK,
        "task_comments": OF_OLD_TASK,
        "task_attachments": OF_OLD_TASK,
        "task_activities": OF_OLD_TASK,
        "work_focus_requests": OF_OLD_TASK,
        "tasks": f"{OF_COMPANY} AND house_id IS NULL",
        "projects": OF_COMPANY,
    }
    return {table: rows for table, rows in order.items() if table in columns}


def _to_unlink(columns: Columns, table: str) -> str:
    named = "project_id IS NOT NULL OR " if "project_id" in columns[table] else ""
    return f"{OF_COMPANY} AND ({named}{OF_OLD_TASK})"


def _count(db: Connection, table: str, rows: str, company: UUID) -> int:
    return int(
        db.scalar(text(f"SELECT count(*) FROM {table} WHERE {rows}"), {"company": company}) or 0
    )


def find_company(db: Connection, name: str) -> UUID:
    found = db.scalars(text("SELECT id FROM companies WHERE name = :name"), {"name": name}).all()
    if not found:
        raise RemovalStopped(f'There is no company named exactly "{name}".')
    if len(found) > 1:
        raise RemovalStopped(
            f'{len(found)} companies are named "{name}", so it is not clear which one you mean.'
        )
    return found[0]


# ---------- what forbids it ----------


def _when(moment: Any, zone: str | None) -> str:
    try:
        local = ZoneInfo(zone or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        zone, local = "UTC", ZoneInfo("UTC")
    return f"{moment.astimezone(local):%Y-%m-%d %H:%M} ({zone or 'UTC'})"


def _point_entries(db: Connection, company: UUID) -> list[str]:
    rows = db.execute(
        text(
            "SELECT p.name AS person, t.name AS task, e.amount, e.reason, e.created_at, p.timezone"
            " FROM task_point_entries e JOIN tasks t ON t.id = e.task_id"
            " JOIN employees p ON p.id = e.employee_id"
            " WHERE e.company_id = :company AND (t.house_id IS NULL OR e.house_id IS NULL)"
            " ORDER BY e.created_at, e.id"
        ),
        {"company": company},
    )
    return [
        f"{row.person}, {row.task}, {row.amount} points, {row.reason}, "
        f"{_when(row.created_at, row.timezone)}"
        for row in rows
    ]


def _open_sessions(db: Connection, company: UUID) -> list[str]:
    rows = db.execute(
        text(
            "SELECT p.name AS person, t.name AS task, s.started_at, p.timezone"
            " FROM work_sessions s JOIN tasks t ON t.id = s.task_id"
            " JOIN employees p ON p.id = s.employee_id"
            " WHERE s.company_id = :company AND t.house_id IS NULL AND s.ended_at IS NULL"
            " ORDER BY s.started_at"
        ),
        {"company": company},
    )
    return [f"{row.person}, on {row.task}, since {_when(row.started_at, row.timezone)}" for row in rows]


def _other_rows(db: Connection, company: UUID, columns: Columns) -> list[str]:
    """Rows that name something about to go, and that this command does not take care of.

    Read from the database itself, so that a table added later is noticed instead of being emptied by a
    cascade. A known table counts too when the row belongs to another company.
    """
    doomed = _doomed(columns)
    keys = db.execute(
        text(
            "SELECT k.conname, k.conrelid::regclass::text AS source, k.confrelid::regclass::text AS target,"
            " (SELECT quote_ident(a.attname) FROM unnest(k.conkey, k.confkey) AS pair(source, target)"
            "  JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = pair.source"
            "  JOIN pg_attribute b ON b.attrelid = k.confrelid AND b.attnum = pair.target"
            "  WHERE b.attname = 'id') AS link"
            " FROM pg_constraint k WHERE k.contype = 'f'"
            " AND k.confrelid::regclass::text = ANY(:targets) ORDER BY source, k.conname"
        ),
        {"targets": list(doomed)},
    ).all()
    found = []
    for key in keys:
        if key.link is None:
            found.append(f"{key.source}: its link {key.conname} to {key.target} cannot be read")
            continue
        if key.source in doomed:
            handled = doomed[key.source]
        elif key.source in UNLINKED and key.link in ("project_id", "task_id"):
            handled = OF_COMPANY
        else:
            handled = "FALSE"
        named = f"{key.link} IN (SELECT id FROM {key.target} WHERE {doomed[key.target]})"
        count = _count(db, key.source, f"{named} AND ({handled}) IS NOT TRUE", company)
        if count:
            found.append(f"{key.source}: {count} rows name {LABELS[key.target]} ({key.link})")
    return found


def _listed(title: str, lines: list[str]) -> list[str]:
    return ["\n".join([title, *(f"  - {line}" for line in lines)])] if lines else []


def inspect(db: Connection, company: UUID, *, houses_on: bool) -> Plan:
    columns = _columns(db)
    doomed = _doomed(columns)
    points = _point_entries(db, company)
    refusals = []
    if not houses_on:
        refusals.append(
            "Auction houses are switched off (AUCTION_HOUSES_ENABLED). Switch them on first: without them"
            " nobody would have any tasks."
        )
    refusals += _listed(
        "There are points from the old system. Decide with the owner what happens to them first:", points
    )
    refusals += _listed(
        "Somebody is working on an old task right now. Ask them to stop or to choose other work:",
        _open_sessions(db, company),
    )
    refusals += _listed(
        "Other rows still name the old tasks or projects, and this command does not know what to do with"
        " them:",
        _other_rows(db, company, columns),
    )
    files = db.execute(
        text(
            f"SELECT file_name, storage_path FROM task_attachments WHERE {doomed['task_attachments']}"
            " ORDER BY created_at, id"
        ),
        {"company": company},
    )
    return Plan(
        deleted={
            table: _count(db, table, doomed[table], company) if table in doomed else 0
            for table in LABELS
            if table not in UNLINKED
        },
        unlinked={
            table: _count(db, table, _to_unlink(columns, table), company) for table in UNLINKED
        },
        point_entries=len(points),
        refusals=refusals,
        files=[AttachedFile(row.file_name, row.storage_path) for row in files],
    )


# ---------- removing ----------


def _changes(db: Connection) -> dict[str, tuple[int, int, int]]:
    """Rows inserted, updated and deleted by this transaction, table by table, cascades and triggers
    included. What other people save in the meantime is not in it, so it can be checked while they work."""
    return {
        row.relname: (row.n_tup_ins, row.n_tup_upd, row.n_tup_del)
        for row in db.execute(
            text(
                "SELECT relname, n_tup_ins, n_tup_upd, n_tup_del FROM pg_stat_xact_user_tables"
                " WHERE schemaname = 'public'"
            )
        )
    }


def _check_changes(
    db: Connection, before: dict[str, tuple[int, int, int]], removed: Plan
) -> None:
    """No row was added or deleted in, or changed by a side effect of the deletion in, any table but
    these: hours, pay, house tasks and the ledger are all among the others."""
    expected = {table: (0, count, 0) for table, count in removed.unlinked.items()}
    expected |= {table: (0, 0, count) for table, count in removed.deleted.items()}
    for table, now in _changes(db).items():
        inserted, updated, deleted = before.get(table, (0, 0, 0))
        done = (now[0] - inserted, now[1] - updated, now[2] - deleted)
        if done != expected.pop(table, (0, 0, 0)):
            raise RemovalStopped(
                f"The check before saving failed: {table} would have {done[0]} rows added, {done[1]}"
                f" changed and {done[2]} deleted, which is not what was planned."
            )
    if any(any(counts) for counts in expected.values()):
        raise RemovalStopped("The check before saving failed: the database does not count its changes.")


def _lock(db: Connection, columns: Columns, company: UUID) -> None:
    """Nobody can add or change an old project or task from here on, nor save anything that names one.
    House tasks are not locked, and time that names no old task is saved as usual."""
    if "projects" in columns:
        db.execute(text("LOCK TABLE projects IN SHARE ROW EXCLUSIVE MODE"))
        db.execute(
            text(f"SELECT id FROM projects WHERE {OF_COMPANY} ORDER BY id FOR UPDATE"),
            {"company": company},
        )
    db.execute(text(f"{OLD_TASKS} ORDER BY id FOR UPDATE"), {"company": company})


def _remove(db: Connection, company: UUID, *, houses_on: bool) -> Plan:
    columns = _columns(db)
    _lock(db, columns, company)
    plan = inspect(db, company, houses_on=houses_on)
    if plan.refusals:
        raise RemovalStopped("\n".join(plan.refusals))
    before = _changes(db)
    values = {"company": company}
    unlinked = {}
    for table in UNLINKED:
        project = "project_id = NULL, " if "project_id" in columns[table] else ""
        unlinked[table] = db.execute(
            text(
                f"UPDATE {table} SET {project}"
                f"task_id = CASE WHEN {OF_OLD_TASK} THEN NULL ELSE task_id END"
                f" WHERE {_to_unlink(columns, table)}"
            ),
            values,
        ).rowcount
    deleted = dict.fromkeys(plan.deleted, 0)
    for table, rows in _doomed(columns).items():
        deleted[table] = db.execute(text(f"DELETE FROM {table} WHERE {rows}"), values).rowcount
    done = Plan(deleted, unlinked, 0, [], plan.files)
    _check_changes(db, before, done)
    if not inspect(db, company, houses_on=houses_on).nothing_left:
        raise RemovalStopped("The check before saving failed: some old rows would be left.")
    return done


@contextmanager
def _plain_words() -> Iterator[None]:
    """Never the text of a connection error: it can hold the name of the database user."""
    try:
        yield
    except DBAPIError as error:
        state = getattr(error.orig, "sqlstate", None)
        if state == "55P03":
            raise RemovalStopped(
                "Somebody else is using these rows, and they were not free within 5 seconds."
                " Try again in a few minutes."
            ) from error
        if state == "40P01":
            raise RemovalStopped(
                "This and somebody else's work were waiting for each other. Try again."
            ) from error
        if state == "57014":
            raise RemovalStopped("The database took too long and gave up.") from error
        diagnosis = getattr(getattr(error.orig, "diag", None), "message_primary", None)
        if state and diagnosis:
            raise RemovalStopped(f"The database refused: {diagnosis}") from error
        raise RemovalStopped("The connection to the database failed or was lost.") from error


def preview(engine: Engine, name: str, *, houses_on: bool) -> Plan:
    """Counts only. The database itself refuses every change in this transaction."""
    with _plain_words(), engine.connect() as db:
        db.execute(text("SET TRANSACTION READ ONLY"))
        db.execute(text(f"SET LOCAL statement_timeout = '{STATEMENT_LIMIT}'"))
        try:
            return inspect(db, find_company(db, name), houses_on=houses_on)
        finally:
            db.rollback()


def remove(engine: Engine, name: str, *, houses_on: bool) -> Plan:
    """All of it in one transaction, or nothing. The files are the caller's next step."""
    with _plain_words(), engine.connect() as db:
        db.execute(text(f"SET LOCAL lock_timeout = '{LOCK_WAIT}'"))
        db.execute(text(f"SET LOCAL statement_timeout = '{STATEMENT_LIMIT}'"))
        done = _remove(db, find_company(db, name), houses_on=houses_on)
        try:
            db.commit()
        except DBAPIError as error:
            state = getattr(error.orig, "sqlstate", None)
            if state and not state.startswith(("08", "57P")):
                raise
            raise OutcomeUnknown from error
        return done


# ---------- files ----------


def _spelling(storage_path: str) -> str:
    return posixpath.normpath(storage_path.replace("\\", "/")).casefold()


def _still_used(engine: Engine, files: list[AttachedFile]) -> set[str]:
    """Paths of these files that another attachment also names, however they are written."""
    wanted = {_spelling(file.storage_path) for file in files}
    with engine.connect() as db:
        rows = db.scalars(text("SELECT storage_path FROM task_attachments"))
        return wanted & {_spelling(path) for path in rows}


def files_on_disk(files: Iterable[AttachedFile]) -> int:
    root = private_root(TASK_FILES)
    targets = {(root / file.storage_path).resolve() for file in files}
    return sum(root in target.parents and target.is_file() for target in targets)


def remove_files(engine: Engine, files: list[AttachedFile]) -> FileResult:
    """After the commit. One file that cannot go never stops the others."""
    result = FileResult()
    if not files:
        return result
    root = private_root(TASK_FILES)
    try:
        used = _still_used(engine, files)
    except DBAPIError:
        result.failed = [
            f"{file.name}: {root / file.storage_path} (not checked whether another task uses it)"
            for file in files
        ]
        return result
    seen = set()
    for file in files:
        path = _spelling(file.storage_path)
        if path in seen:
            continue
        seen.add(path)
        if path in used:
            result.kept += 1
            continue
        try:
            target = (root / file.storage_path).resolve()
            if root not in target.parents:
                result.failed.append(f"{file.name}: {file.storage_path} (outside the attachments folder)")
                continue
            target.unlink()
            result.removed += 1
        except FileNotFoundError:
            result.missing += 1
        except (OSError, ValueError) as error:
            reason = getattr(error, "strerror", None) or type(error).__name__
            result.failed.append(f"{file.name}: {root / file.storage_path} ({reason})")
        else:
            _remove_empty_folder(root, target.parent)
    return result


def _remove_empty_folder(root: Path, folder: Path) -> None:
    """The folder of the task, once its last file is gone."""
    if root in folder.parent.parents:
        try:
            folder.rmdir()
        except OSError:
            pass  # Not empty yet.
