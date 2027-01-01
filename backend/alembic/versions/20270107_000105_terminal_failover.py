"""One locked reader per MB20, opt-in backup PCs. Existing grants stay valid."""

import sqlalchemy as sa
from alembic import op

revision = "20270107_000105"
down_revision = "20270106_000104"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "terminal_pairs",
        sa.Column("supports_lease", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    for name in ("backup_for", "reader_id", "lease_id"):
        op.add_column("terminal_pairs", sa.Column(name, sa.Uuid()))
    for name in ("lease_until", "priority_until"):
        op.add_column("terminal_pairs", sa.Column(name, sa.DateTime(timezone=True)))
    op.create_index("ix_terminal_pairs_backup_for", "terminal_pairs", ["backup_for"])


def downgrade():
    # Revoke standby credentials before removing their distinguishing column.
    op.execute("DELETE FROM terminal_pairs WHERE backup_for IS NOT NULL")
    op.drop_index("ix_terminal_pairs_backup_for", table_name="terminal_pairs")
    for name in (
        "priority_until",
        "lease_until",
        "lease_id",
        "reader_id",
        "backup_for",
        "supports_lease",
    ):
        op.drop_column("terminal_pairs", name)
