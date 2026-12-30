"""Spec 023 M1: auction houses, settings engine, direct assignment.

Additive. New tables, two new nullable columns on ``tasks`` and one relaxed
rule: ``tasks.project_id`` may be empty when the task belongs to a house. Every
existing row keeps its project, so the old project system reads exactly as
before. ``work_sessions``, ``screenshots`` and ``meeting_records`` are untouched.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20261227_000094"
down_revision = "20261230_000098"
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


def _indexes(table: str, *columns: str) -> None:
    for column in columns:
        op.create_index(f"ix_{table}_{column}", table, [column])


def upgrade() -> None:
    op.create_table(
        "auction_houses",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        sa.Column("name_en", sa.String(120), nullable=True),
        sa.Column("name_ar", sa.String(120), nullable=True),
        sa.Column("everyone", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("status", sa.String(20), nullable=False, server_default="active"),
        _fk("created_by_admin_id", "admin_users.id"),
        sa.CheckConstraint("name_en IS NOT NULL OR name_ar IS NOT NULL", name="ck_auction_house_name"),
        sa.CheckConstraint("status IN ('active','archived')", name="ck_auction_house_status"),
    )
    _indexes("auction_houses", "company_id", "status")

    op.create_table(
        "auction_house_teams",
        *_id_and_times(),
        _fk("house_id", "auction_houses.id", ondelete="CASCADE"),
        _fk("team_id", "teams.id"),
        sa.UniqueConstraint("house_id", "team_id", name="uq_auction_house_team"),
    )
    _indexes("auction_house_teams", "house_id", "team_id")

    op.create_table(
        "auction_house_managers",
        *_id_and_times(),
        _fk("house_id", "auction_houses.id", ondelete="CASCADE"),
        _fk("admin_user_id", "admin_users.id"),
        sa.UniqueConstraint("house_id", "admin_user_id", name="uq_auction_house_manager"),
    )
    _indexes("auction_house_managers", "house_id", "admin_user_id")

    op.create_table(
        "team_arms",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("team_id", "teams.id", ondelete="CASCADE"),
        sa.Column("color", sa.String(20), nullable=False),
        sa.Column("shape", sa.String(20), nullable=False),
        sa.UniqueConstraint("team_id", name="uq_team_arms_team"),
        sa.UniqueConstraint("company_id", "color", "shape", name="uq_team_arms_pair"),
    )
    _indexes("team_arms", "company_id")

    op.create_table(
        "auction_setting_values",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        sa.Column("level", sa.String(10), nullable=False),
        sa.Column("owner_id", UUID, nullable=False),
        sa.Column("key", sa.String(80), nullable=False),
        sa.Column("value", sa.JSON(), nullable=False),
        _fk("updated_by_admin_id", "admin_users.id"),
        sa.UniqueConstraint("company_id", "level", "owner_id", "key", name="uq_auction_setting_value"),
        sa.CheckConstraint("level IN ('company','house','task')", name="ck_auction_setting_level"),
    )
    _indexes("auction_setting_values", "company_id", "owner_id")

    op.create_table(
        "auction_setting_changes",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        sa.Column("level", sa.String(10), nullable=False),
        sa.Column("owner_id", UUID, nullable=False),
        sa.Column("key", sa.String(80), nullable=False),
        sa.Column("before", sa.JSON(), nullable=False),
        sa.Column("after", sa.JSON(), nullable=False),
        _fk("admin_user_id", "admin_users.id"),
    )
    op.create_index(
        "ix_auction_setting_changes_recent",
        "auction_setting_changes",
        ["company_id", "level", "owner_id", "created_at"],
    )

    op.add_column("tasks", _fk("house_id", "auction_houses.id", nullable=True))
    op.add_column("tasks", sa.Column("house_column_id", sa.String(40), nullable=True))
    _indexes("tasks", "house_id")
    op.alter_column("tasks", "project_id", existing_type=UUID, nullable=True)
    op.create_check_constraint(
        "ck_tasks_one_parent", "tasks", "(project_id IS NULL) <> (house_id IS NULL)"
    )

    op.create_table(
        "task_metric_scores",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        sa.Column("metric_id", sa.String(40), nullable=False),
        sa.Column("score", sa.Integer(), nullable=False),
        sa.UniqueConstraint("task_id", "metric_id", name="uq_task_metric_score"),
        sa.CheckConstraint("score BETWEEN 0 AND 10", name="ck_task_metric_score"),
    )
    _indexes("task_metric_scores", "company_id", "task_id")

    op.create_table(
        "task_awards",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("house_id", "auction_houses.id"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        _fk("employee_id", "employees.id"),
        sa.Column("agreed_points", sa.Numeric(12, 2), nullable=False),
        sa.Column("source", sa.String(10), nullable=False),
        sa.Column("state", sa.String(10), nullable=False),
        sa.Column("over_limit_reason", sa.String(1000), nullable=True),
        _fk("awarded_by_admin_id", "admin_users.id"),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        _fk("ended_by_admin_id", "admin_users.id", nullable=True),
        sa.CheckConstraint("agreed_points > 0", name="ck_task_award_points"),
        sa.CheckConstraint("source IN ('direct','bid')", name="ck_task_award_source"),
        sa.CheckConstraint("state IN ('active','ended')", name="ck_task_award_state"),
    )
    _indexes("task_awards", "company_id", "house_id", "task_id", "employee_id", "state")
    op.create_index(
        "uq_task_award_active_person",
        "task_awards",
        ["task_id", "employee_id"],
        unique=True,
        postgresql_where=sa.text("state = 'active'"),
    )

    op.create_table(
        "work_focus_requests",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("employee_id", "employees.id", ondelete="CASCADE"),
        _fk("task_id", "tasks.id", nullable=True, ondelete="CASCADE"),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("employee_id", name="uq_work_focus_employee"),
    )
    _indexes("work_focus_requests", "company_id")


def downgrade() -> None:
    # House tasks have no project to return to. Refuse rather than delete work.
    if op.get_bind().execute(sa.text("SELECT 1 FROM tasks WHERE house_id IS NOT NULL LIMIT 1")).first():
        raise RuntimeError("Tasks exist in auction houses. Move or remove them before downgrading.")
    op.drop_table("work_focus_requests")
    op.drop_table("task_awards")
    op.drop_table("task_metric_scores")
    op.drop_constraint("ck_tasks_one_parent", "tasks", type_="check")
    op.alter_column("tasks", "project_id", existing_type=UUID, nullable=False)
    op.drop_index("ix_tasks_house_id", table_name="tasks")
    op.drop_column("tasks", "house_column_id")
    op.drop_column("tasks", "house_id")
    op.drop_table("auction_setting_changes")
    op.drop_table("auction_setting_values")
    op.drop_table("team_arms")
    op.drop_table("auction_house_managers")
    op.drop_table("auction_house_teams")
    op.drop_table("auction_houses")
