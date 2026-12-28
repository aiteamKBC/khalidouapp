"""Spec 023: a dashboard account that keeps its own name, email and password beside its employee's.

Additive: one column on ``admin_users``, false for every account there is, which then behaves as before.
"""

import sqlalchemy as sa
from alembic import op

revision = "20270103_000101"
down_revision = "20270102_000100"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "admin_users",
        sa.Column("keeps_own_sign_in", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("admin_users", "keeps_own_sign_in")
