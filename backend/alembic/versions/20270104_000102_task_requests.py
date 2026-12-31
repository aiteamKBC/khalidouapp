"""Spec 023: an employee asks to do a task of their own, without an auction.

Additive: one new table. Each row belongs to one task, whose status is "requested" until a manager and
the employee agree on it.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20270104_000102"
down_revision = "20270103_000101"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)
STATES = "'waiting','offered','agreed','declined','refused','withdrawn'"


def upgrade() -> None:
    op.create_table(
        "house_task_requests",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("company_id", UUID, sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("house_id", UUID, sa.ForeignKey("auction_houses.id"), nullable=False),
        sa.Column("task_id", UUID, sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("employee_id", UUID, sa.ForeignKey("employees.id"), nullable=False),
        sa.Column("state", sa.String(10), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("asked", sa.JSON(), nullable=False),
        sa.Column("agreed", sa.JSON(), nullable=True),
        sa.Column("points", sa.Numeric(12, 2), nullable=True),
        sa.Column("note", sa.String(2000), nullable=True),
        sa.Column("reply", sa.String(2000), nullable=True),
        sa.Column("over_limit_reason", sa.String(1000), nullable=True),
        sa.Column("decided_by_admin_id", UUID, sa.ForeignKey("admin_users.id"), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(f"state IN ({STATES})", name="ck_house_task_request_state"),
        sa.CheckConstraint("points IS NULL OR points > 0", name="ck_house_task_request_points"),
        sa.UniqueConstraint("task_id", name="uq_house_task_request_task"),
    )
    op.create_index(
        "ix_house_task_requests_house_state", "house_task_requests", ["house_id", "state"]
    )
    op.create_index(
        "ix_house_task_requests_employee_state", "house_task_requests", ["employee_id", "state"]
    )
    op.create_index("ix_house_task_requests_company_id", "house_task_requests", ["company_id"])


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM house_task_requests")):
        raise RuntimeError("Task requests exist. Export or remove them first.")
    op.drop_table("house_task_requests")
