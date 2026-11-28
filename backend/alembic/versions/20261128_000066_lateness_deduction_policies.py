"""Effective-dated automatic lateness deduction rules."""

import sqlalchemy as sa

from alembic import op

revision = "20261128_000066"
down_revision = "20261114_000065"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "lateness_deduction_policies",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "created_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("brackets", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_lateness_policy_company_start",
        "lateness_deduction_policies",
        ["company_id", "starts_on"],
    )


def downgrade():
    op.drop_index("ix_lateness_policy_company_start", table_name="lateness_deduction_policies")
    op.drop_table("lateness_deduction_policies")
