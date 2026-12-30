"""Capture verified ownership at ingestion. Existing unverified punches stay unassigned."""

import sqlalchemy as sa
from alembic import op

revision = "20261230_000097"
down_revision = "20261230_000096"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("terminal_roster_people", sa.Column("eligible_from", sa.DateTime()))
    op.add_column(
        "terminal_events",
        sa.Column("origin", sa.String(16), nullable=False, server_default="terminal"),
    )
    with op.batch_alter_table("terminal_events") as batch:
        batch.add_column(sa.Column("employee_id", sa.Uuid()))
        batch.create_foreign_key(
            "fk_terminal_punch_employee", "employees", ["employee_id"], ["id"], ondelete="SET NULL"
        )
        batch.create_index("ix_terminal_event_dates", ["roster_id", "occurred_at"])
        batch.create_index("ix_terminal_event_owner", ["roster_id", "employee_id", "occurred_at"])


def downgrade() -> None:
    with op.batch_alter_table("terminal_events") as batch:
        batch.drop_index("ix_terminal_event_owner")
        batch.drop_index("ix_terminal_event_dates")
        batch.drop_constraint("fk_terminal_punch_employee", type_="foreignkey")
        batch.drop_column("employee_id")
        batch.drop_column("origin")
    op.drop_column("terminal_roster_people", "eligible_from")
