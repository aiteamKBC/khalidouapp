"""Spec 023 M6: strikes, bidding bans, and why work was taken back.

Additive: two new tables, and two empty columns on ``task_awards``, a table of this feature.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20270101_000099"
down_revision = "20261231_000098"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def _id_and_times() -> list[sa.Column]:
    return [
        sa.Column("id", UUID, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def _fk(name: str, target: str, *, ondelete: str | None = None, nullable: bool = False) -> sa.Column:
    return sa.Column(name, UUID, sa.ForeignKey(target, ondelete=ondelete), nullable=nullable)


def upgrade() -> None:
    op.create_table(
        "house_strikes",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("employee_id", "employees.id"),
        _fk("house_id", "auction_houses.id"),
        _fk("task_id", "tasks.id", ondelete="SET NULL", nullable=True),
        sa.Column("reason", sa.String(2000), nullable=True),
        sa.Column("state", sa.String(10), nullable=False),
        _fk("given_by_admin_id", "admin_users.id"),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        _fk("ended_by_admin_id", "admin_users.id", nullable=True),
        sa.Column("end_reason", sa.String(2000), nullable=True),
        sa.CheckConstraint("state IN ('active','cancelled','reset')", name="ck_house_strike_state"),
    )
    op.create_index("ix_house_strikes_house_id", "house_strikes", ["house_id"])
    op.create_index("ix_house_strikes_company_state", "house_strikes", ["company_id", "state"])
    op.create_index("ix_house_strikes_employee_state", "house_strikes", ["employee_id", "state"])

    op.create_table(
        "bidding_bans",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("employee_id", "employees.id"),
        sa.Column("strikes", sa.Integer(), nullable=False),
        sa.Column("lifted_at", sa.DateTime(timezone=True), nullable=True),
        _fk("lifted_by_admin_id", "admin_users.id", nullable=True),
        sa.Column("lift_note", sa.String(2000), nullable=True),
        sa.CheckConstraint("strikes > 0", name="ck_bidding_ban_strikes"),
    )
    op.create_index("ix_bidding_bans_company_id", "bidding_bans", ["company_id"])
    op.create_index(
        "uq_bidding_ban_active",
        "bidding_bans",
        ["employee_id"],
        unique=True,
        postgresql_where=sa.text("lifted_at IS NULL"),
        sqlite_where=sa.text("lifted_at IS NULL"),
    )

    op.add_column("task_awards", sa.Column("failed_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("task_awards", sa.Column("fail_reason", sa.String(2000), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    if bind.scalar(sa.text("SELECT count(*) FROM house_strikes")) or bind.scalar(
        sa.text("SELECT count(*) FROM task_awards WHERE failed_at IS NOT NULL")
    ):
        raise RuntimeError("Strikes or returned work exist. Export or remove them first.")
    op.drop_column("task_awards", "fail_reason")
    op.drop_column("task_awards", "failed_at")
    op.drop_table("bidding_bans")
    op.drop_table("house_strikes")
