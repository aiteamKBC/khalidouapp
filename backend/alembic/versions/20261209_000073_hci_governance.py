"""Versioned technical settings, review evidence and frozen assessment timing."""

from alembic import op
import sqlalchemy as sa

revision = "20261209_000073"
down_revision = "20261208_000072"
branch_labels = None
depends_on = None


def common():
    return [
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
    ]


def upgrade():
    op.create_table(
        "hci_assessment_plans",
        *common(),
        sa.Column("title", sa.String(240), nullable=False),
        sa.Column("kind", sa.String(40), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="draft"),
        sa.Column("configuration", sa.JSON(), nullable=False),
        sa.Column("request_key", sa.String(80), nullable=False),
        sa.Column(
            "created_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.UniqueConstraint("company_id", "request_key", name="uq_hci_assessment_plan_request"),
    )
    op.create_index("ix_hci_assessment_plans_company_id", "hci_assessment_plans", ["company_id"])
    op.add_column(
        "hci_campaigns",
        sa.Column(
            "assessment_plan_id", sa.Uuid(), sa.ForeignKey("hci_assessment_plans.id"), nullable=True
        ),
    )
    op.create_index("ix_hci_campaigns_assessment_plan_id", "hci_campaigns", ["assessment_plan_id"])
    op.add_column(
        "hci_campaigns",
        sa.Column("session_title", sa.String(240), nullable=False, server_default=""),
    )
    op.add_column(
        "hci_campaigns",
        sa.Column("session_order", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_table(
        "hci_catalog_versions",
        *common(),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(160), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="draft"),
        sa.Column("configuration", sa.JSON(), nullable=False),
        sa.Column("approval_reference", sa.String(1000), nullable=False, server_default=""),
        sa.Column(
            "created_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("company_id", "sequence", name="uq_hci_catalog_sequence"),
    )
    op.create_index("ix_hci_catalog_versions_company_id", "hci_catalog_versions", ["company_id"])
    op.create_table(
        "hci_validation_evidence",
        *common(),
        sa.Column(
            "version_id", sa.Uuid(), sa.ForeignKey("hci_content_versions.id"), nullable=False
        ),
        sa.Column("method", sa.String(48), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="recorded"),
        sa.Column("evidence_reference", sa.String(1600), nullable=False),
        sa.Column("reviewer_name", sa.String(240), nullable=False),
        sa.Column("reviewer_role", sa.String(240), nullable=False, server_default=""),
        sa.Column("sample_size", sa.Integer(), nullable=True),
        sa.Column("measurements", sa.JSON(), nullable=False),
        sa.Column("limitations", sa.Text(), nullable=False, server_default=""),
        sa.Column("review_reference", sa.String(1600), nullable=False, server_default=""),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "recorded_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
    )
    op.create_index(
        "ix_hci_validation_evidence_company_id", "hci_validation_evidence", ["company_id"]
    )
    op.create_index(
        "ix_hci_validation_evidence_version_id", "hci_validation_evidence", ["version_id"]
    )
    op.add_column(
        "hci_campaigns",
        sa.Column(
            "technical_blueprint_id", sa.String(40), nullable=False, server_default="default"
        ),
    )
    op.add_column(
        "hci_campaigns",
        sa.Column("technical_snapshot", sa.JSON(), nullable=False, server_default="{}"),
    )
    op.add_column(
        "hci_campaigns",
        sa.Column("scheduling_snapshot", sa.JSON(), nullable=False, server_default="{}"),
    )
    op.add_column("hci_assignments", sa.Column("duration_minutes", sa.Integer(), nullable=True))
    op.add_column(
        "hci_assignments",
        sa.Column(
            "department_snapshot_id", sa.Uuid(), sa.ForeignKey("hci_departments.id"), nullable=True
        ),
    )
    op.add_column(
        "hci_assignments",
        sa.Column("next_notification_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_hci_assignments_next_notification_at", "hci_assignments", ["next_notification_at"]
    )
    op.execute(
        "UPDATE hci_assignments SET next_notification_at = (SELECT opens_at FROM hci_campaigns WHERE hci_campaigns.id = hci_assignments.campaign_id) WHERE status IN ('assigned', 'in_progress')"
    )
    op.add_column(
        "hci_assignments",
        sa.Column("adjustment_reference", sa.String(1000), nullable=False, server_default=""),
    )
    for name, size in (
        ("learning_need", 2000),
        ("agreed_action", 2000),
        ("responsible_owner", 240),
        ("outcome_evidence", 4000),
    ):
        op.add_column(
            "hci_development_actions",
            sa.Column(name, sa.String(size), nullable=False, server_default=""),
        )
    op.add_column(
        "hci_development_actions",
        sa.Column("shared_with_employee", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "hci_development_actions",
        sa.Column("progress_percent", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "hci_development_actions",
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "hci_development_actions",
        sa.Column(
            "follow_up_assignment_id", sa.Uuid(), sa.ForeignKey("hci_assignments.id"), nullable=True
        ),
    )
    op.create_table(
        "hci_report_releases",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False, index=True
        ),
        sa.Column(
            "campaign_id", sa.Uuid(), sa.ForeignKey("hci_campaigns.id"), nullable=False, index=True
        ),
        sa.Column("instrument_code", sa.String(40), nullable=False, index=True),
        sa.Column(
            "version_id", sa.Uuid(), sa.ForeignKey("hci_content_versions.id"), nullable=False
        ),
        sa.Column("classification", sa.String(20), nullable=False),
        sa.Column("encrypted_payload", sa.Text(), nullable=True),
        sa.Column("encrypted_cohorts", sa.Text(), nullable=True),
        sa.Column(
            "released_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("campaign_id", name="uq_hci_report_release_campaign"),
    )
    op.create_table(
        "hci_response_assets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False, index=True
        ),
        sa.Column(
            "assignment_id",
            sa.Uuid(),
            sa.ForeignKey("hci_assignments.id"),
            nullable=False,
            index=True,
        ),
        sa.Column("item_id", sa.String(120), nullable=False),
        sa.Column("original_name", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(40), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("encrypted_payload", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("assignment_id", "item_id", "sha256", name="uq_hci_response_asset"),
    )


def downgrade():
    op.drop_table("hci_response_assets")
    op.drop_column("hci_campaigns", "session_order")
    op.drop_column("hci_campaigns", "session_title")
    op.drop_index("ix_hci_campaigns_assessment_plan_id", table_name="hci_campaigns")
    op.drop_column("hci_campaigns", "assessment_plan_id")
    op.drop_table("hci_assessment_plans")
    op.drop_table("hci_report_releases")
    for name in (
        "follow_up_assignment_id",
        "reviewed_at",
        "progress_percent",
        "outcome_evidence",
        "responsible_owner",
        "agreed_action",
        "learning_need",
        "shared_with_employee",
    ):
        op.drop_column("hci_development_actions", name)
    op.drop_column("hci_assignments", "adjustment_reference")
    op.drop_column("hci_assignments", "duration_minutes")
    op.drop_index("ix_hci_assignments_next_notification_at", table_name="hci_assignments")
    op.drop_column("hci_assignments", "next_notification_at")
    op.drop_column("hci_assignments", "department_snapshot_id")
    op.drop_column("hci_campaigns", "technical_snapshot")
    op.drop_column("hci_campaigns", "scheduling_snapshot")
    op.drop_column("hci_campaigns", "technical_blueprint_id")
    op.drop_table("hci_validation_evidence")
    op.drop_table("hci_catalog_versions")
