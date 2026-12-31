"""Spec 023 M5: routine tasks and their versions.

Additive: two new tables. The shared ``tasks`` table is not touched, so a task that belongs to no
routine has no row here and nothing about it changes.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20261231_000098"
down_revision = "20261230_000097_lots"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def _id_and_times() -> list[sa.Column]:
    return [
        sa.Column("id", UUID, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def _fk(name: str, target: str, *, ondelete: str | None = None) -> sa.Column:
    return sa.Column(name, UUID, sa.ForeignKey(target, ondelete=ondelete), nullable=False)


def upgrade() -> None:
    op.create_table(
        "routine_tasks",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("house_id", "auction_houses.id"),
        sa.Column("name_en", sa.String(120), nullable=True),
        sa.Column("name_ar", sa.String(120), nullable=True),
        sa.Column("stopped_at", sa.DateTime(timezone=True), nullable=True),
        _fk("created_by_admin_id", "admin_users.id"),
        sa.CheckConstraint("name_en IS NOT NULL OR name_ar IS NOT NULL", name="ck_routine_task_name"),
    )
    op.create_index("ix_routine_tasks_company_id", "routine_tasks", ["company_id"])
    op.create_index("ix_routine_tasks_house_id", "routine_tasks", ["house_id"])

    op.create_table(
        "routine_versions",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("routine_id", "routine_tasks.id", ondelete="CASCADE"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("terms", sa.JSON(), nullable=False),
        sa.UniqueConstraint("task_id", name="uq_routine_version_task"),
        sa.UniqueConstraint("routine_id", "number", name="uq_routine_version_number"),
        sa.CheckConstraint("number > 0", name="ck_routine_version_number"),
    )
    op.create_index("ix_routine_versions_company_id", "routine_versions", ["company_id"])
    op.create_index("ix_routine_versions_routine_id", "routine_versions", ["routine_id"])


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM routine_tasks")):
        raise RuntimeError("Routine tasks exist. Export or remove them first.")
    op.drop_table("routine_versions")
    op.drop_table("routine_tasks")
