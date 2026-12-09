"""Isolate owner demonstration scenarios from real employee evaluations."""

from alembic import op
import sqlalchemy as sa

revision = "20261209_000075"
down_revision = "20261209_000074"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "hci_demonstrations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False),
        sa.Column("employee_id", sa.Uuid(), sa.ForeignKey("employees.id"), nullable=False),
        sa.Column("encrypted_payload", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("admin_user_id", name="uq_hci_demo_owner"),
    )
    for name in ("company_id", "admin_user_id", "employee_id"):
        op.create_index(f"ix_hci_demonstrations_{name}", "hci_demonstrations", [name])


def downgrade():
    op.drop_table("hci_demonstrations")
