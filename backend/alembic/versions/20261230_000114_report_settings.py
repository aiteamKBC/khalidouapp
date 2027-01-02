"""Spec 024 phase 8: what a high score means, per test, for the detailed monthly report."""

import sqlalchemy as sa
from alembic import op

revision = "20261230_000114"
down_revision = "20261230_000113"
branch_labels = None
depends_on = None

instruments = sa.table(
    "hci_instruments",
    sa.column("code", sa.String),
    sa.column("family", sa.String),
    sa.column("report_settings", sa.JSON),
)


def upgrade() -> None:
    # Wait at most 5 seconds for a busy table, then fail and roll back; never hang the API.
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.add_column("hci_instruments", sa.Column("report_settings", sa.JSON(), nullable=True))
    # One-time start for the tests that exist. After this the setting decides, not the code.
    for codes, settings in (
        (("TI",), {"direction": "lower", "line": 5.5, "topics": {}}),
        (("PSY", "WELLBEING", "MWB"), {"direction": "higher", "line": 6.0, "topics": {}}),
    ):
        op.execute(
            instruments.update()
            .where(sa.func.upper(instruments.c.code).in_(codes), instruments.c.family.is_not(None))
            .values(report_settings=settings)
        )


def downgrade() -> None:
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.drop_column("hci_instruments", "report_settings")
