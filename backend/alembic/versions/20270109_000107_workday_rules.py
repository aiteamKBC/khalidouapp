"""Dated, opt-in workday policies. Preserve existing companies until configured."""

from alembic import op
import sqlalchemy as sa

revision = "20270109_000107"
down_revision = "20270108_000106"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("overtime_records", sa.Column("date_decisions", sa.JSON(), nullable=True))
    op.add_column("tracking_settings", sa.Column("workday_rules", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("overtime_records", "date_decisions")
    op.drop_column("tracking_settings", "workday_rules")
