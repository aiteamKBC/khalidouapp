"""Spec 024 phase 4: HR-editable AI criteria and the personal analysis."""

import sqlalchemy as sa
from alembic import op

revision = "20261230_000113"
down_revision = "20261230_000112"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Wait at most 5 seconds for a busy table, then fail and roll back; never hang the API.
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.create_table(
        "assessment_ai_criteria",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("is_default_reset", sa.Boolean(), nullable=False),
        sa.Column("author_admin_user_id", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind in ('personal','team')", name="ck_assessment_ai_criteria_kind"),
        sa.ForeignKeyConstraint(
            ["author_admin_user_id"],
            ["admin_users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("company_id", "kind", "version", name="uq_assessment_ai_criteria"),
    )
    op.create_index(
        "ix_assessment_ai_criteria_company_id",
        "assessment_ai_criteria",
        ["company_id"],
        unique=False,
    )
    op.create_table(
        "assessment_personal_analyses",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("period", sa.Date(), nullable=False),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column("trigger", sa.String(length=12), nullable=False),
        sa.Column("language", sa.String(length=4), nullable=False),
        sa.Column("criteria_version", sa.Integer(), nullable=False),
        sa.Column("fingerprint", sa.String(length=64), nullable=False),
        sa.Column("model", sa.String(length=80), nullable=False),
        sa.Column("encrypted_result", sa.Text(), nullable=True),
        sa.Column("error_code", sa.String(length=40), nullable=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("generated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("requested_by_admin_user_id", sa.Uuid(), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
        ),
        sa.ForeignKeyConstraint(["employee_id"], ["employees.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["requested_by_admin_user_id"],
            ["admin_users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_assessment_personal_analyses_company_id",
        "assessment_personal_analyses",
        ["company_id"],
        unique=False,
    )
    op.create_index(
        "ix_assessment_personal_analyses_person",
        "assessment_personal_analyses",
        ["employee_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "uq_assessment_personal_analysis_waiting",
        "assessment_personal_analyses",
        ["employee_id"],
        unique=True,
        postgresql_where=sa.text("state = 'queued'"),
        sqlite_where=sa.text("state = 'queued'"),
    )


def downgrade() -> None:
    # Wait at most 5 seconds for a busy table, then fail and roll back; never hang the API.
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.drop_index(
        "uq_assessment_personal_analysis_waiting",
        table_name="assessment_personal_analyses",
        postgresql_where=sa.text("state = 'queued'"),
        sqlite_where=sa.text("state = 'queued'"),
    )
    op.drop_index(
        "ix_assessment_personal_analyses_person", table_name="assessment_personal_analyses"
    )
    op.drop_index(
        "ix_assessment_personal_analyses_company_id", table_name="assessment_personal_analyses"
    )
    op.drop_table("assessment_personal_analyses")
    op.drop_index("ix_assessment_ai_criteria_company_id", table_name="assessment_ai_criteria")
    op.drop_table("assessment_ai_criteria")
