"""Explicit HCI access and company department mapping, without changing HR rows."""

from alembic import op
import sqlalchemy as sa

revision = "20261208_000068"
down_revision = "20261129_000067"
branch_labels = None
depends_on = None


def upgrade():
    common = lambda: [
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]
    op.create_table(
        "hci_departments",
        *common(),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("normalized_name", sa.String(240), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.UniqueConstraint("company_id", "normalized_name", name="uq_hci_department_name"),
    )
    op.create_index("ix_hci_departments_company_id", "hci_departments", ["company_id"])
    op.create_table(
        "hci_access_policies",
        *common(),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("grants", sa.JSON(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.UniqueConstraint("company_id", "admin_user_id", name="uq_hci_access_admin"),
    )
    op.create_index("ix_hci_access_policies_company_id", "hci_access_policies", ["company_id"])
    op.create_index(
        "ix_hci_access_policies_admin_user_id", "hci_access_policies", ["admin_user_id"]
    )


def downgrade():
    op.drop_table("hci_access_policies")
    op.drop_table("hci_departments")
