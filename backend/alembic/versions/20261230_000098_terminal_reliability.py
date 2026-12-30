"""Preserve raw times and mark five-second repeats for consistent display."""

from datetime import timedelta

import sqlalchemy as sa
from alembic import op

revision = "20261230_000098"
down_revision = "20261230_000097"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "terminal_events",
        sa.Column("is_repeat", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column("terminal_events", sa.Column("received_at", sa.DateTime(timezone=True)))
    op.add_column("terminal_pairs", sa.Column("last_delivery_at", sa.DateTime(timezone=True)))
    op.add_column("terminal_pairs", sa.Column("last_device_at", sa.DateTime()))
    # Never invent receipt times for existing rows. Stream by identity and device time.
    bind = op.get_bind()
    raw = sa.table(
        "terminal_events",
        sa.column("roster_id", sa.Uuid),
        sa.column("number", sa.String),
        sa.column("employee_id", sa.Uuid),
        sa.column("kind", sa.Integer),
        sa.column("occurred_at", sa.DateTime),
        sa.column("is_repeat", sa.Boolean),
    )
    c = raw.c
    rows = bind.execute(
        sa.select(c.roster_id, c.number, c.employee_id, c.kind, c.occurred_at)
        .order_by(c.roster_id, c.number, c.employee_id, c.kind, c.occurred_at)
        .execution_options(yield_per=1000)
    )
    mark = (
        raw.update()
        .where(
            c.roster_id == sa.bindparam("r"),
            c.number == sa.bindparam("n"),
            c.kind == sa.bindparam("k"),
            c.occurred_at == sa.bindparam("t"),
        )
        .values(is_repeat=True)
    )
    anchor = previous = None
    for batch in rows.partitions(1000):
        repeats = []
        for roster, number, owner, kind, at in batch:
            identity = (roster, number, owner, kind, at.date())
            if identity != previous or at - anchor > timedelta(seconds=5):
                previous, anchor = identity, at
            else:
                repeats.append(dict(r=roster, n=number, k=kind, t=at))
        if repeats:
            bind.execute(mark, repeats)
    rows.close()


def downgrade() -> None:
    op.drop_column("terminal_pairs", "last_device_at")
    op.drop_column("terminal_pairs", "last_delivery_at")
    op.drop_column("terminal_events", "received_at")
    op.drop_column("terminal_events", "is_repeat")
