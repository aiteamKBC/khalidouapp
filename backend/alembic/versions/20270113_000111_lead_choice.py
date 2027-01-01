"""Preserve original invitations and distinguish confirmed solo work from an open choice."""

from alembic import op
import sqlalchemy as sa

revision = "20270113_000111"
down_revision = "20270112_000110"
branch_labels = depends_on = None


def upgrade():
    op.add_column(
        "task_awards",
        sa.Column("lead_confirmed", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column("house_bid_participants", sa.Column("released_at", sa.DateTime(timezone=True)))


def downgrade():
    if not op.get_context().as_sql and op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS(SELECT 1 FROM task_awards WHERE lead_confirmed) OR "
            "EXISTS(SELECT 1 FROM house_bid_participants WHERE released_at IS NOT NULL) OR "
            "EXISTS(SELECT 1 FROM task_awards a JOIN tasks t ON t.id=a.task_id "
            "WHERE a.source='direct' AND t.execution_mode='either')"
        )
    ):
        raise RuntimeError("Existing agreements require the lead choice schema.")
    op.drop_column("house_bid_participants", "released_at")
    op.drop_column("task_awards", "lead_confirmed")
