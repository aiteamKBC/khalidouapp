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
    linked = "SELECT count(*) FROM admin_users WHERE keeps_own_sign_in AND employee_id IS NOT NULL"
    if op.get_bind().scalar(sa.text(linked)):
        # Without the mark, their next sign-in would copy it onto the employee.
        raise RuntimeError("Linked accounts that keep their own sign-in exist. Unlink them first.")
    op.drop_column("admin_users", "keeps_own_sign_in")
