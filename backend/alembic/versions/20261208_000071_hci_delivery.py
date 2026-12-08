"""Explicit department eligibility, immutable assignments and encrypted responses."""

from alembic import op
import sqlalchemy as sa

revision = "20261208_000071"
down_revision = "20261208_000070"
branch_labels = None
depends_on = None


def common():
    return [
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
    ]


def fk(name, table, nullable=False):
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(table + ".id"), nullable=nullable)


def col(name, type_, nullable=False):
    return sa.Column(name, type_, nullable=nullable)


def upgrade():
    op.add_column("hci_employee_profiles", col("stack", sa.String(120), True))
    op.create_table(
        "hci_department_policies",
        *common(),
        fk("department_id", "hci_departments"),
        col("technical_enabled", sa.Boolean()),
        col("specializations", sa.JSON()),
        col("stacks", sa.JSON()),
        col("approval_reference", sa.String(1000)),
        col("revision", sa.Integer()),
        sa.UniqueConstraint("department_id", name="uq_hci_department_policy"),
    )
    op.create_table(
        "hci_scoring_definitions",
        *common(),
        fk("version_id", "hci_content_versions"),
        col("encrypted_rules", sa.Text()),
        col("source_reference", sa.String(1000)),
        col("source_fingerprint", sa.String(64)),
        col("revision", sa.Integer()),
        sa.UniqueConstraint("version_id", name="uq_hci_scoring_version"),
    )
    op.create_table(
        "hci_campaigns",
        *common(),
        fk("version_id", "hci_content_versions"),
        col("title", sa.String(240)),
        col("purpose", sa.String(2000)),
        col("consent_text", sa.String(4000)),
        col("opens_at", sa.DateTime(timezone=True)),
        col("closes_at", sa.DateTime(timezone=True)),
        col("timezone", sa.String(80)),
        col("status", sa.String(20)),
        col("classification", sa.String(24)),
        col("instrument_code", sa.String(40)),
        col("duration_minutes", sa.Integer(), True),
        col("retention_days", sa.Integer()),
        col("purge_after", sa.DateTime(timezone=True)),
        col("disclose_results", sa.Boolean()),
        col("governance_reference", sa.String(1000)),
        col("request_key", sa.String(80)),
        col("repeat_months", sa.Integer(), True),
        col("recurrence_error", sa.String(120), True),
        col("next_cycle_at", sa.DateTime(timezone=True), True),
        fk("parent_campaign_id", "hci_campaigns", True),
        col("revision", sa.Integer()),
        fk("created_by_admin_user_id", "admin_users"),
        sa.UniqueConstraint("company_id", "request_key", name="uq_hci_campaign_request"),
    )
    op.create_table(
        "hci_assignments",
        *common(),
        fk("campaign_id", "hci_campaigns"),
        fk("employee_id", "employees"),
        col("status", sa.String(20)),
        col("form_sha256", sa.String(64)),
        col("question_sha256", sa.String(64)),
        col("encrypted_form", sa.Text()),
        col("language", sa.String(2), True),
        col("started_at", sa.DateTime(timezone=True), True),
        col("deadline", sa.DateTime(timezone=True), True),
        col("consented_at", sa.DateTime(timezone=True), True),
        col("submitted_at", sa.DateTime(timezone=True), True),
        col("encrypted_answers", sa.Text(), True),
        col("encrypted_result", sa.Text(), True),
        col("revision", sa.Integer()),
        sa.UniqueConstraint("campaign_id", "employee_id", name="uq_hci_assignment"),
    )
    op.create_table(
        "hci_notifications",
        *common(),
        fk("assignment_id", "hci_assignments"),
        col("kind", sa.String(20)),
        sa.UniqueConstraint("assignment_id", "kind", name="uq_hci_notification"),
    )
    op.create_table(
        "hci_development_actions",
        *common(),
        fk("employee_id", "employees"),
        col("title", sa.String(240)),
        fk("owner_admin_user_id", "admin_users"),
        col("due_at", sa.DateTime(timezone=True)),
        col("state", sa.String(20)),
        col("review_note", sa.String(4000)),
        col("revision", sa.Integer()),
    )
    for table, columns in {
        "hci_department_policies": ["company_id", "department_id"],
        "hci_scoring_definitions": ["company_id", "version_id"],
        "hci_campaigns": [
            "company_id",
            "version_id",
            "opens_at",
            "closes_at",
            "status",
            "purge_after",
            "next_cycle_at",
        ],
        "hci_assignments": [
            "company_id",
            "campaign_id",
            "employee_id",
            "status",
            "question_sha256",
        ],
        "hci_notifications": ["company_id", "assignment_id"],
        "hci_development_actions": ["company_id", "employee_id"],
    }.items():
        for column in columns:
            op.create_index(f"ix_{table}_{column}", table, [column])


def downgrade():
    for table in (
        "hci_development_actions",
        "hci_notifications",
        "hci_assignments",
        "hci_campaigns",
        "hci_scoring_definitions",
        "hci_department_policies",
    ):
        op.drop_table(table)
    op.drop_column("hci_employee_profiles", "stack")
