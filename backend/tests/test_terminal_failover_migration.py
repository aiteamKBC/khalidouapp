"""Migration smoke against a throwaway in-memory table with an existing pairing."""

from pathlib import Path
import runpy

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text


def test_pair_upgrade_and_rollback_preserve_primary_and_pending():
    script = (
        Path(__file__).resolve().parents[1]
        / "alembic/versions/20270107_000105_terminal_failover.py"
    )
    migration = runpy.run_path(str(script))
    engine = create_engine("sqlite+pysqlite:///:memory:")
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE terminal_pairs (id INTEGER PRIMARY KEY, active BOOLEAN, token_digest TEXT)"
            )
        )
        connection.execute(
            text("INSERT INTO terminal_pairs VALUES (1,1,'original'), (2,NULL,'pending')")
        )
        with Operations.context(MigrationContext.configure(connection)):
            migration["upgrade"]()
            assert list(
                connection.execute(
                    text("SELECT id, supports_lease FROM terminal_pairs ORDER BY id")
                )
            ) == [(1, 0), (2, 0)]
            connection.execute(
                text("INSERT INTO terminal_pairs(id,backup_for,token_digest) VALUES (3,1,'backup')")
            )
            migration["downgrade"]()
            assert [c["name"] for c in inspect(connection).get_columns("terminal_pairs")] == [
                "id",
                "active",
                "token_digest",
            ]
            assert list(connection.execute(text("SELECT * FROM terminal_pairs ORDER BY id"))) == [
                (1, 1, "original"),
                (2, None, "pending"),
            ]
    engine.dispose()
