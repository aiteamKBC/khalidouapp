"""Spec 023 M3: helpers' shares, handing in, acceptance, tickets, points per house.

Additive: seven new tables and new nullable columns. No existing row is changed. A point entry
that exists today has no house, which is how the old feature's points stay apart from these.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20261229_000096"
down_revision = "20261228_000095"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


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
        "task_award_shares",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        _fk("award_id", "task_awards.id", ondelete="CASCADE"),
        _fk("employee_id", "employees.id"),
        sa.Column("percent", sa.Integer(), nullable=False),
        sa.Column("job", sa.String(500), nullable=True),
        sa.Column("state", sa.String(12), nullable=False),
        sa.Column("reason", sa.String(1000), nullable=True),
        _time("answered_at", nullable=True),
        _time("ended_at", nullable=True),
        _fk("decided_by_admin_id", "admin_users.id", nullable=True),
        sa.CheckConstraint("percent BETWEEN 0 AND 99", name="ck_task_share_percent"),
        sa.CheckConstraint(
            "state IN ('waiting','approval','accepted','declined','ended')", name="ck_task_share_state"
        ),
    )
    _indexes("task_award_shares", "company_id", "task_id", "award_id", "employee_id")
    op.create_index(
        "uq_task_share_in_force", "task_award_shares", ["award_id", "employee_id"],
        unique=True, postgresql_where=sa.text("state = 'accepted'"),
    )
    op.create_index(
        "uq_task_share_offered", "task_award_shares", ["award_id", "employee_id"],
        unique=True, postgresql_where=sa.text("state IN ('waiting','approval','declined')"),
    )

    op.create_table(
        "task_submissions",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("house_id", "auction_houses.id"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        _fk("award_id", "task_awards.id", ondelete="CASCADE"),
        _fk("employee_id", "employees.id"),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(8000), nullable=True),
        sa.Column("creativity", sa.String(4000), nullable=True),
        sa.Column("state", sa.String(12), nullable=False),
        _time("submitted_at"),
        _time("decided_at", nullable=True),
        sa.UniqueConstraint("award_id", "revision", name="uq_task_submission_revision"),
        sa.CheckConstraint(
            "state IN ('review','returned','accepted','ended')", name="ck_task_submission_state"
        ),
    )
    _indexes("task_submissions", "company_id", "house_id", "task_id", "award_id")
    op.create_index(
        "uq_task_submission_live", "task_submissions", ["task_id"],
        unique=True, postgresql_where=sa.text("state = 'review'"),
    )

    op.create_table(
        "task_submission_files",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("submission_id", "task_submissions.id", ondelete="CASCADE"),
        sa.Column("file_name", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(150), nullable=True),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("storage_path", sa.String(1000), nullable=False),
    )
    _indexes("task_submission_files", "submission_id")

    op.create_table(
        "task_acceptance_steps",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        _fk("award_id", "task_awards.id", ondelete="CASCADE"),
        sa.Column("position", sa.Integer(), nullable=False),
        _fk("employee_id", "employees.id", nullable=True),
        _fk("admin_user_id", "admin_users.id", nullable=True),
        sa.Column("state", sa.String(12), nullable=False),
        _time("decided_at", nullable=True),
        _fk("decided_by_admin_id", "admin_users.id", nullable=True),
        sa.Column("skip_reason", sa.String(1000), nullable=True),
        sa.UniqueConstraint("award_id", "position", name="uq_task_step_position"),
        # Nobody named means the last step: any manager of the house, or an admin.
        sa.CheckConstraint(
            "employee_id IS NULL OR admin_user_id IS NULL", name="ck_task_step_person"
        ),
        sa.CheckConstraint("state IN ('waiting','accepted','skipped')", name="ck_task_step_state"),
    )
    _indexes("task_acceptance_steps", "task_id", "award_id", "employee_id", "admin_user_id")

    op.create_table(
        "task_tickets",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        _fk("award_id", "task_awards.id", ondelete="CASCADE"),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("state", sa.String(10), nullable=False),
        # Whoever may close it. This changes only when a manager takes over from someone who cannot.
        _fk("opener_employee_id", "employees.id", nullable=True),
        _fk("opener_admin_id", "admin_users.id", nullable=True),
        _time("fixed_at", nullable=True),
        _time("closed_at", nullable=True),
        sa.UniqueConstraint("award_id", "number", name="uq_task_ticket_number"),
        sa.CheckConstraint("state IN ('open','fixed','closed')", name="ck_task_ticket_state"),
        sa.CheckConstraint(
            "(opener_employee_id IS NULL) <> (opener_admin_id IS NULL)", name="ck_task_ticket_opener"
        ),
    )
    _indexes("task_tickets", "company_id", "task_id", "award_id")

    op.create_table(
        "task_ticket_messages",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("ticket_id", "task_tickets.id", ondelete="CASCADE"),
        _fk("employee_id", "employees.id", nullable=True),
        _fk("admin_user_id", "admin_users.id", nullable=True),
        sa.Column("body", sa.String(4000), nullable=False),
        sa.CheckConstraint(
            "(employee_id IS NULL) <> (admin_user_id IS NULL)", name="ck_task_ticket_message_author"
        ),
    )
    _indexes("task_ticket_messages", "ticket_id")

    op.create_table(
        "task_bid_readers",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        _fk("employee_id", "employees.id"),
        sa.UniqueConstraint("task_id", "employee_id", name="uq_task_bid_reader"),
    )
    _indexes("task_bid_readers", "task_id")

    op.add_column("task_awards", sa.Column("bonus_percent", sa.Integer(), nullable=True))
    op.add_column("task_awards", sa.Column("bonus_reason", sa.String(1000), nullable=True))
    op.add_column("task_awards", sa.Column("creative", sa.Boolean(), nullable=True))
    op.add_column("task_awards", _time("posted_at", nullable=True))
    op.add_column("task_awards", _fk("posted_by_admin_id", "admin_users.id", nullable=True))
    op.add_column("task_point_entries", _fk("house_id", "auction_houses.id", nullable=True))
    op.create_index(
        "ix_task_point_entries_house_employee", "task_point_entries", ["house_id", "employee_id"]
    )


def downgrade() -> None:
    bind = op.get_bind()
    for table in ("task_submissions", "task_award_shares"):
        if bind.scalar(sa.text(f"SELECT count(*) FROM {table}")):
            raise RuntimeError("Delivered work or shares exist. Export or remove them first.")
    if bind.scalar(sa.text("SELECT count(*) FROM task_point_entries WHERE house_id IS NOT NULL")):
        raise RuntimeError("House points were posted. They cannot be undone by a migration.")
    op.drop_index("ix_task_point_entries_house_employee", "task_point_entries")
    op.drop_column("task_point_entries", "house_id")
    for column in ("posted_by_admin_id", "posted_at", "creative", "bonus_reason", "bonus_percent"):
        op.drop_column("task_awards", column)
    for table in (
        "task_bid_readers",
        "task_ticket_messages",
        "task_tickets",
        "task_acceptance_steps",
        "task_submission_files",
        "task_submissions",
        "task_award_shares",
    ):
        op.drop_table(table)
