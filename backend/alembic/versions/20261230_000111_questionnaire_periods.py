"""Spec 024 phase 2: monthly snapshots, figures and participation. The backfill of earlier
months is done by the worker (sealed scores need the application key)."""

import sqlalchemy as sa
from alembic import op

revision = "20261230_000111"
down_revision = "20261230_000110"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Wait at most 5 seconds for a busy table, then fail and roll back; never hang the API.
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.create_table(
        "assessment_periods",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("period", sa.Date(), nullable=False),
        sa.Column("computed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("needs_recompute", sa.Boolean(), nullable=False),
        sa.Column("frozen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("company_id", "period", name="uq_assessment_period"),
    )
    op.create_index(
        "ix_assessment_periods_company_id", "assessment_periods", ["company_id"], unique=False
    )
    op.create_table(
        "assessment_period_figures",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("period", sa.Date(), nullable=False),
        sa.Column("instrument_id", sa.Uuid(), nullable=False),
        sa.Column("scope_key", sa.String(length=36), nullable=False),
        sa.Column("team_id", sa.Uuid(), nullable=True),
        sa.Column("team_name", sa.String(length=240), nullable=False),
        sa.Column("dimension", sa.String(length=160), nullable=False),
        sa.Column("variant", sa.String(length=8), nullable=False),
        sa.Column("mean", sa.Numeric(precision=6, scale=3), nullable=True),
        sa.Column("answer_count", sa.Integer(), nullable=False),
        sa.Column("low_count", sa.Integer(), nullable=False),
        sa.Column("middle_count", sa.Integer(), nullable=False),
        sa.Column("high_count", sa.Integer(), nullable=False),
        sa.Column("scale_min", sa.Numeric(precision=5, scale=1), nullable=False),
        sa.Column("scale_max", sa.Numeric(precision=5, scale=1), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "variant in ('all','clean')", name="ck_assessment_period_figure_variant"
        ),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
        ),
        sa.ForeignKeyConstraint(
            ["instrument_id"],
            ["hci_instruments.id"],
        ),
        sa.ForeignKeyConstraint(["team_id"], ["teams.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "company_id",
            "period",
            "instrument_id",
            "scope_key",
            "dimension",
            "variant",
            name="uq_assessment_period_figure",
        ),
    )
    op.create_table(
        "assessment_period_participation",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("period", sa.Date(), nullable=False),
        sa.Column("instrument_id", sa.Uuid(), nullable=False),
        sa.Column("scope_key", sa.String(length=36), nullable=False),
        sa.Column("team_id", sa.Uuid(), nullable=True),
        sa.Column("team_name", sa.String(length=240), nullable=False),
        sa.Column("assigned_count", sa.Integer(), nullable=False),
        sa.Column("submitted_count", sa.Integer(), nullable=False),
        sa.Column("flagged_count", sa.Integer(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
        ),
        sa.ForeignKeyConstraint(
            ["instrument_id"],
            ["hci_instruments.id"],
        ),
        sa.ForeignKeyConstraint(["team_id"], ["teams.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "company_id",
            "period",
            "instrument_id",
            "scope_key",
            name="uq_assessment_period_participation",
        ),
    )
    op.create_table(
        "assessment_period_scores",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("period", sa.Date(), nullable=False),
        sa.Column("instrument_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("attempt_id", sa.Uuid(), nullable=False),
        sa.Column("team_id", sa.Uuid(), nullable=True),
        sa.Column("team_name", sa.String(length=240), nullable=False),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("quality_flags", sa.JSON(), nullable=False),
        sa.Column("encrypted_scores", sa.Text(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["attempt_id"], ["hci_assignments.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
        ),
        sa.ForeignKeyConstraint(["employee_id"], ["employees.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["instrument_id"],
            ["hci_instruments.id"],
        ),
        sa.ForeignKeyConstraint(["team_id"], ["teams.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "company_id",
            "period",
            "instrument_id",
            "employee_id",
            name="uq_assessment_period_score",
        ),
    )
    op.create_index(
        "ix_assessment_period_scores_attempt_id",
        "assessment_period_scores",
        ["attempt_id"],
        unique=False,
    )
    op.create_index(
        "ix_assessment_period_scores_person",
        "assessment_period_scores",
        ["employee_id", "period"],
        unique=False,
    )
    op.add_column(
        "assessment_company_settings",
        sa.Column(
            "quality_min_seconds",
            sa.Numeric(precision=4, scale=1),
            server_default="2.0",
            nullable=False,
        ),
    )


def downgrade() -> None:
    # Wait at most 5 seconds for a busy table, then fail and roll back; never hang the API.
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.drop_column("assessment_company_settings", "quality_min_seconds")
    op.drop_index("ix_assessment_period_scores_person", table_name="assessment_period_scores")
    op.drop_index("ix_assessment_period_scores_attempt_id", table_name="assessment_period_scores")
    op.drop_table("assessment_period_scores")
    op.drop_table("assessment_period_participation")
    op.drop_table("assessment_period_figures")
    op.drop_index("ix_assessment_periods_company_id", table_name="assessment_periods")
    op.drop_table("assessment_periods")
