"""Spec 024 phase 3: AI readings of aggregate figures; survey actions gain a month and a finding."""

import sqlalchemy as sa
from alembic import op

revision = "20261230_000112"
down_revision = "20261230_000111"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Wait at most 5 seconds for a busy table, then fail and roll back; never hang the API.
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.create_table(
        "assessment_period_readings",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("period", sa.Date(), nullable=False),
        sa.Column("compare_period", sa.Date(), nullable=True),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("scope_key", sa.String(length=36), nullable=False),
        sa.Column("team_id", sa.Uuid(), nullable=True),
        sa.Column("language", sa.String(length=2), nullable=False),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column("trigger", sa.String(length=12), nullable=False),
        sa.Column("fingerprint", sa.String(length=64), nullable=False),
        sa.Column("criteria_version", sa.Integer(), nullable=True),
        sa.Column("model", sa.String(length=80), nullable=False),
        sa.Column("result", sa.JSON(), nullable=True),
        sa.Column("error_code", sa.String(length=40), nullable=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("generated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("requested_by_admin_user_id", sa.Uuid(), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "kind in ('company_month','team_month','team_mix')",
            name="ck_assessment_period_reading_kind",
        ),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
        ),
        sa.ForeignKeyConstraint(
            ["requested_by_admin_user_id"],
            ["admin_users.id"],
        ),
        sa.ForeignKeyConstraint(["team_id"], ["teams.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_assessment_period_readings_lookup",
        "assessment_period_readings",
        ["company_id", "period", "kind", "scope_key"],
        unique=False,
    )
    op.add_column("assessment_survey_actions", sa.Column("period", sa.Date(), nullable=True))
    op.add_column("assessment_survey_actions", sa.Column("instrument_id", sa.Uuid(), nullable=True))
    op.add_column(
        "assessment_survey_actions",
        sa.Column("finding_dimension", sa.String(length=160), server_default="", nullable=False),
    )
    op.create_index(
        "ix_assessment_survey_actions_period", "assessment_survey_actions", ["period"], unique=False
    )
    op.create_foreign_key(
        "fk_assessment_survey_actions_instrument_id",
        "assessment_survey_actions",
        "hci_instruments",
        ["instrument_id"],
        ["id"],
    )


def downgrade() -> None:
    # Wait at most 5 seconds for a busy table, then fail and roll back; never hang the API.
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.drop_constraint(
        "fk_assessment_survey_actions_instrument_id",
        "assessment_survey_actions",
        type_="foreignkey",
    )
    op.drop_index("ix_assessment_survey_actions_period", table_name="assessment_survey_actions")
    op.drop_column("assessment_survey_actions", "finding_dimension")
    op.drop_column("assessment_survey_actions", "instrument_id")
    op.drop_column("assessment_survey_actions", "period")
    op.drop_index("ix_assessment_period_readings_lookup", table_name="assessment_period_readings")
    op.drop_table("assessment_period_readings")
