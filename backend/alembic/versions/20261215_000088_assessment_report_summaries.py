"""Spec 016: AI manager summaries of a person's assessment report.

One row per generation; "Regenerate" marks the previous row superseded and
adds a new one, so older summaries stay as history. The summary text and the
figures rendered with it are sealed in ``encrypted_result``. Nothing existing
changes; downgrade drops only this new table.
"""

import sqlalchemy as sa
from alembic import op

revision = "20261215_000088"
down_revision = "20261215_000087"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "assessment_report_summaries",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("language", sa.String(2), nullable=False, server_default="en"),
        sa.Column("attempt_ids", sa.JSON(), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False, server_default=""),
        sa.Column("model", sa.String(80), nullable=False, server_default=""),
        sa.Column("encrypted_result", sa.Text(), nullable=False),
        sa.Column("generated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "generated_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id"),
            nullable=True,
        ),
        sa.Column("superseded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_assessment_report_summaries_company_id",
        "assessment_report_summaries",
        ["company_id"],
    )
    op.create_index(
        "ix_assessment_report_summaries_person_created",
        "assessment_report_summaries",
        ["employee_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_assessment_report_summaries_person_created", table_name="assessment_report_summaries"
    )
    op.drop_index(
        "ix_assessment_report_summaries_company_id", table_name="assessment_report_summaries"
    )
    op.drop_table("assessment_report_summaries")
