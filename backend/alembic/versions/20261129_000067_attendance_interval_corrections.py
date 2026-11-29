"""Auditable exclusions within a workday without rewriting session evidence."""
import sqlalchemy as sa
from alembic import op

revision = "20261129_000067"
down_revision = "20261128_000066"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("attendance_corrections", sa.Column("excluded_intervals", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("attendance_corrections", "excluded_intervals")
