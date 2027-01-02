"""Task estimates and quality are independent of the points ledger."""

import sqlalchemy as sa
from alembic import op

revision = "20270106_000104"
down_revision = "20270105_000103"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("tasks", sa.Column("estimated_points", sa.Integer()))
    op.add_column("task_awards", sa.Column("quality_stars", sa.Integer()))
    op.create_table(
        "task_weekly_briefs",
        sa.Column(
            "house_id",
            sa.Uuid(),
            sa.ForeignKey("auction_houses.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("week_end", sa.DateTime(timezone=True), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("completed", sa.Integer(), nullable=False),
        sa.Column("changes", sa.Integer(), nullable=False),
        sa.Column("handed_in", sa.Integer(), nullable=False),
        sa.Column("advice", sa.String(20)),
    )


def downgrade():
    op.drop_table("task_weekly_briefs")
    op.drop_column("task_awards", "quality_stars")
    op.drop_column("tasks", "estimated_points")
