"""Spec 023: the migration behind contract-managers.md, by itself. The whole chain over a PostgreSQL
database that holds work is in ``e2e/tools/test_auction_houses_migrations.py``.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.models import TaskComment

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
FILE = VERSIONS / "20270102_000100_auction_managers.py"


@pytest.fixture()
def migration():
    spec = importlib.util.spec_from_file_location("auction_managers_migration", FILE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def columns(connection):
    return {one["name"]: one for one in sa.inspect(connection).get_columns("task_comments")}


def test_it_follows_strikes(migration):
    assert (migration.revision, migration.down_revision) == (
        "20270102_000100", "20270101_000099",
    )  # fmt: skip
    assert len(list(VERSIONS.glob("20270101_000099_*.py"))) == 1


def test_comments_from_before_are_not_marked_and_nothing_else_changes(migration):
    engine = sa.create_engine("sqlite+pysqlite:///:memory:")
    with engine.begin() as connection:
        connection.execute(sa.text("CREATE TABLE task_comments (id INTEGER PRIMARY KEY, body TEXT)"))
        connection.execute(sa.text("INSERT INTO task_comments (body) VALUES ('Invented')"))
        migration.op = Operations(MigrationContext.configure(connection))
        migration.upgrade()
        added = columns(connection)
        assert set(added) == {"id", "body", "for_worker"}
        assert added["for_worker"]["nullable"] is False
        # Rows of a version that does not know the column yet are saved as well.
        connection.execute(sa.text("INSERT INTO task_comments (body) VALUES ('Later')"))
        found = connection.execute(sa.text("SELECT body, for_worker FROM task_comments ORDER BY id"))
        assert [tuple(row) for row in found] == [("Invented", 0), ("Later", 0)]
        migration.downgrade()
        assert set(columns(connection)) == {"id", "body"}
    engine.dispose()


def test_the_model_says_the_same():
    column = TaskComment.__table__.c.for_worker
    assert isinstance(column.type, sa.Boolean) and column.nullable is False
