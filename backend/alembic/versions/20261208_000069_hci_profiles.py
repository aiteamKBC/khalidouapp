"""Development metadata links to existing employees; reads do not create rows."""

from alembic import op
import sqlalchemy as sa

revision = "20261208_000069"
down_revision = "20261208_000068"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "hci_employee_profiles",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("employee_id", sa.Uuid(), sa.ForeignKey("employees.id"), nullable=False),
        sa.Column("department_id", sa.Uuid(), sa.ForeignKey("hci_departments.id"), nullable=True),
        sa.Column("specialization", sa.String(40), nullable=True),
        sa.Column("seniority", sa.String(20), nullable=True),
        sa.Column(
            "updated_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.UniqueConstraint("company_id", "employee_id", name="uq_hci_profile_employee"),
    )
    for column in ("company_id", "employee_id", "department_id"):
        op.create_index("ix_hci_employee_profiles_" + column, "hci_employee_profiles", [column])


def downgrade():
    op.drop_table("hci_employee_profiles")
