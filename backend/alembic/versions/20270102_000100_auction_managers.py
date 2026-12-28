"""Spec 023: a manager's comment that is also for the person doing the work.

Additive: one column on ``task_comments``, false for every comment there is.
House managers need no change here: a manager is still an account, linked to its employee.
"""

import sqlalchemy as sa
from alembic import op

revision = "20270102_000100"
down_revision = "20270101_000099"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "task_comments",
        sa.Column("for_worker", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("task_comments", "for_worker")
