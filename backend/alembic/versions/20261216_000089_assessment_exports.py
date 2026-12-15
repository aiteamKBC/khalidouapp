"""Spec 018: bulk exports of assessment results (Excel, CSV, PDF, ZIP).

One row per export or per "generate missing summaries" job. Small exports
(25 people or fewer) are built in the request and recorded here as ready;
larger ones run in the background and report progress here. The built file
lives under ASSESSMENT_EXPORT_STORAGE_PATH and is deleted, with
``status`` set to ``expired``, 24 hours after it is ready. Nothing existing
changes; downgrade drops only this new table.
"""

import sqlalchemy as sa
from alembic import op

revision = "20261216_000089"
down_revision = "20261215_000088"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "assessment_exports",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "requested_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(12), nullable=False),  # export | summaries
        sa.Column("format", sa.String(12), nullable=True),  # xlsx | csv | pdf | zip
        sa.Column("scope", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(12), nullable=False, server_default="queued"),
        sa.Column("progress_done", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("progress_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("people_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("attempt_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("row_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("file_path", sa.String(500), nullable=True),
        sa.Column("file_name", sa.String(255), nullable=True),
        sa.Column("error", sa.String(500), nullable=False, server_default=""),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind in ('export','summaries')", name="ck_assessment_exports_kind"),
        sa.CheckConstraint(
            "status in ('queued','running','ready','failed','expired')",
            name="ck_assessment_exports_status",
        ),
    )
    op.create_index("ix_assessment_exports_company_id", "assessment_exports", ["company_id"])
    op.create_index(
        "ix_assessment_exports_admin_created",
        "assessment_exports",
        ["requested_by_admin_user_id", "created_at"],
    )
    op.create_index("ix_assessment_exports_status", "assessment_exports", ["status"])


def downgrade() -> None:
    op.drop_index("ix_assessment_exports_status", table_name="assessment_exports")
    op.drop_index("ix_assessment_exports_admin_created", table_name="assessment_exports")
    op.drop_index("ix_assessment_exports_company_id", table_name="assessment_exports")
    op.drop_table("assessment_exports")
