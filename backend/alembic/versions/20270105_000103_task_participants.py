"""Opt-in execution plans. Old tasks, bids and awards keep their terms."""

import sqlalchemy as sa
from alembic import op

revision = "20270105_000103"
down_revision = "20270104_000102"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "task_draft_slots",
        sa.Column("request_id", sa.Uuid(), primary_key=True),
        sa.Column("month", sa.String(7), nullable=False),
        sa.Column("slot", sa.Integer(), nullable=False),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("cost_micros", sa.Integer()),
        sa.UniqueConstraint("month", "slot", name="uq_task_draft_month_slot"),
        sa.CheckConstraint("slot BETWEEN 1 AND 800", name="ck_task_draft_slot"),
    )
    op.add_column("task_awards", sa.Column("team_label", sa.String(255)))
    op.add_column("tasks", sa.Column("creation_token", sa.Uuid()))
    op.create_unique_constraint("uq_task_creation", "tasks", ["house_id", "creation_token"])
    op.add_column("tasks", sa.Column("execution_mode", sa.String(8)))
    for table in ("house_bids", "task_awards"):
        op.add_column(table, sa.Column("lead_job", sa.String(500)))
    op.create_table(
        "house_bid_participants",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "bid_id", sa.Uuid(), sa.ForeignKey("house_bids.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("employee_id", sa.Uuid(), sa.ForeignKey("employees.id"), nullable=False),
        sa.Column("percent", sa.Integer(), nullable=False),
        sa.Column("job", sa.String(500), nullable=False),
        sa.Column("state", sa.String(10), nullable=False),
        sa.Column("answered_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("bid_id", "employee_id", name="uq_bid_participant"),
        sa.CheckConstraint("percent BETWEEN 1 AND 99", name="ck_bid_participant_share"),
        sa.CheckConstraint("state IN ('waiting','accepted','declined')", name="ck_bid_answer"),
    )
    op.create_index(
        "ix_bid_participant_inbox", "house_bid_participants", ["employee_id", "state", "bid_id"]
    )


def downgrade():
    op.drop_table("task_draft_slots")
    op.drop_table("house_bid_participants")
    for table in ("task_awards", "house_bids"):
        op.drop_column(table, "lead_job")
    op.drop_column("task_awards", "team_label")
    op.drop_column("tasks", "execution_mode")
    op.drop_constraint("uq_task_creation", "tasks", type_="unique")
    op.drop_column("tasks", "creation_token")
