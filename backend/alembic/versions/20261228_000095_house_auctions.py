"""Spec 023 M2: sealed auctions, Arabic notification text, who added a checklist step.

Additive: four new tables and new nullable columns. No existing row is changed. A checklist step
that exists today has no recorded author, so it counts as a manager's.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20261228_000095"
down_revision = "20261227_000094"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)
LIVE = sa.text("state IN ('open','closed')")


def _id_and_times() -> list[sa.Column]:
    return [
        sa.Column("id", UUID, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def _fk(name: str, target: str, *, nullable: bool = False, ondelete: str | None = None) -> sa.Column:
    return sa.Column(name, UUID, sa.ForeignKey(target, ondelete=ondelete), nullable=nullable)


def _time(name: str, *, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def _indexes(table: str, *columns: str) -> None:
    for column in columns:
        op.create_index(f"ix_{table}_{column}", table, [column])


def upgrade() -> None:
    op.create_table(
        "task_auctions",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("house_id", "auction_houses.id"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        sa.Column("state", sa.String(12), nullable=False),
        sa.Column("min_points", sa.Numeric(12, 2), nullable=True),
        sa.Column("max_points", sa.Numeric(12, 2), nullable=True),
        sa.Column("negotiable", sa.Boolean(), nullable=False),
        sa.Column("deadline", sa.Date(), nullable=True),
        sa.Column("audience", sa.String(10), nullable=False),
        sa.Column("managers_may_bid", sa.Boolean(), nullable=False),
        _time("opens_at"),
        _time("closes_at"),
        _time("reminded_at", nullable=True),
        _fk("published_by_admin_id", "admin_users.id"),
        _fk("ended_by_admin_id", "admin_users.id", nullable=True),
        _time("ended_at", nullable=True),
        sa.Column("cancel_reason", sa.String(1000), nullable=True),
        sa.CheckConstraint(
            "state IN ('open','closed','awarded','cancelled')", name="ck_task_auction_state"
        ),
        sa.CheckConstraint("audience IN ('house','teams','people')", name="ck_task_auction_audience"),
        sa.CheckConstraint("min_points IS NULL OR min_points > 0", name="ck_task_auction_minimum"),
        sa.CheckConstraint(
            "max_points IS NULL OR max_points >= COALESCE(min_points, 0.01)",
            name="ck_task_auction_maximum",
        ),
        sa.CheckConstraint("closes_at > opens_at", name="ck_task_auction_times"),
    )
    _indexes("task_auctions", "company_id", "house_id", "task_id")
    op.create_index("ix_task_auctions_due", "task_auctions", ["state", "closes_at"])
    op.create_index(
        "uq_task_auction_live", "task_auctions", ["task_id"], unique=True, postgresql_where=LIVE
    )

    op.create_table(
        "auction_invites",
        *_id_and_times(),
        _fk("auction_id", "task_auctions.id", ondelete="CASCADE"),
        _fk("team_id", "teams.id", nullable=True),
        _fk("employee_id", "employees.id", nullable=True),
        sa.CheckConstraint("(team_id IS NULL) <> (employee_id IS NULL)", name="ck_auction_invite_one"),
        sa.UniqueConstraint("auction_id", "team_id", name="uq_auction_invite_team"),
        sa.UniqueConstraint("auction_id", "employee_id", name="uq_auction_invite_employee"),
    )
    _indexes("auction_invites", "auction_id", "employee_id")

    op.create_table(
        "house_bids",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("auction_id", "task_auctions.id", ondelete="CASCADE"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        _fk("employee_id", "employees.id"),
        sa.Column("points", sa.Numeric(12, 2), nullable=False),
        sa.Column("proposed_deadline", sa.Date(), nullable=True),
        sa.Column("deadline_reason", sa.String(1000), nullable=True),
        sa.Column("proposal", sa.String(4000), nullable=True),
        sa.Column("link", sa.String(1000), nullable=True),
        sa.Column("state", sa.String(12), nullable=False),
        _time("sent_at"),
        _time("withdrawn_at", nullable=True),
        sa.UniqueConstraint("auction_id", "employee_id", name="uq_house_bid_person"),
        sa.CheckConstraint("points > 0", name="ck_house_bid_points"),
        sa.CheckConstraint("state IN ('sent','withdrawn','won','lost')", name="ck_house_bid_state"),
    )
    _indexes("house_bids", "company_id", "auction_id", "employee_id")
    op.create_index("ix_house_bids_task_person", "house_bids", ["task_id", "employee_id"])

    op.create_table(
        "house_bid_files",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("bid_id", "house_bids.id", ondelete="CASCADE"),
        sa.Column("file_name", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(150), nullable=True),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("storage_path", sa.String(1000), nullable=False),
    )
    _indexes("house_bid_files", "bid_id")

    op.add_column("task_awards", _fk("bid_id", "house_bids.id", nullable=True, ondelete="SET NULL"))
    op.add_column("task_awards", sa.Column("choice_reason", sa.String(1000), nullable=True))
    op.add_column(
        "task_checklist_items",
        _fk("created_by_employee_id", "employees.id", nullable=True, ondelete="SET NULL"),
    )
    op.add_column("task_notifications", sa.Column("title_ar", sa.String(255), nullable=True))
    op.add_column("task_notifications", sa.Column("message_ar", sa.String(1000), nullable=True))


def downgrade() -> None:
    bids = op.get_bind().scalar(sa.text("SELECT count(*) FROM house_bids"))
    if bids:
        raise RuntimeError("Bids exist. Export or remove them before undoing this migration.")
    op.drop_column("task_notifications", "message_ar")
    op.drop_column("task_notifications", "title_ar")
    op.drop_column("task_checklist_items", "created_by_employee_id")
    op.drop_column("task_awards", "choice_reason")
    op.drop_column("task_awards", "bid_id")
    op.drop_table("house_bid_files")
    op.drop_table("house_bids")
    op.drop_table("auction_invites")
    op.drop_table("task_auctions")
