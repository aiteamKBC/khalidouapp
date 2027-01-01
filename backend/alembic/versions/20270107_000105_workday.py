"""Opt-in workday rules. Existing dates and comments keep their meaning."""

import sqlalchemy as sa
from alembic import op

revision = "20270107_000105"
down_revision = "20270106_000104"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("tasks", sa.Column("deadline_time", sa.String(5)))
    op.add_column("tasks", sa.Column("deliverable", sa.String(12)))
    op.add_column("tasks", sa.Column("waiting_on", sa.String(40)))
    op.add_column("tasks", sa.Column("extension", sa.JSON))
    op.add_column("tasks", sa.Column("reminded", sa.String(12)))
    op.add_column("task_comments", sa.Column("reply_to", sa.Uuid()))
    op.add_column("task_comments", sa.Column("mention", sa.String(40)))
    op.add_column("task_comments", sa.Column("revisions", sa.JSON))
    op.add_column("routine_tasks", sa.Column("schedule", sa.JSON))
    op.add_column("routine_tasks", sa.Column("next_run", sa.Date))
    op.create_index("ix_routine_tasks_next_run", "routine_tasks", ["next_run"])


def downgrade():
    op.drop_index("ix_routine_tasks_next_run", table_name="routine_tasks")
    op.drop_column("tasks", "reminded")
    op.drop_column("tasks", "extension")
    op.drop_column("tasks", "waiting_on")
    op.drop_column("tasks", "deliverable")
    op.drop_column("tasks", "deadline_time")
    op.drop_column("task_comments", "revisions")
    op.drop_column("task_comments", "mention")
    op.drop_column("task_comments", "reply_to")
    op.drop_column("routine_tasks", "next_run")
    op.drop_column("routine_tasks", "schedule")
