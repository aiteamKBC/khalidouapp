"""Spec 023, M8: the tables and columns of the old projects and tasks go.

Refuses while any company still has something in them. Run the removal command first, once for each company:
``python -m app.cli.remove_old_tasks``. Going down again brings back the empty tables, not what was in them.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20270105_000103"
down_revision = "20270104_000102"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)

LEFT = {
    "projects": "projects",
    "old tasks": "tasks WHERE house_id IS NULL",
    "workflow requests": "task_workflow_requests",
    "old agreed points": "task_deliveries",
    "old bids": "task_bids",
    "collaborators": "task_collaborators",
    "tasks with a project": "tasks WHERE project_id IS NOT NULL",
    "sessions with a project": "work_sessions WHERE project_id IS NOT NULL",
    "screenshots with a project": "screenshots WHERE project_id IS NOT NULL",
    "meetings with a project": "meeting_records WHERE project_id IS NOT NULL",
}
# Tables that lose their column, with the name its key has had since it was made.
LINKED = {
    "tasks": "tasks_project_id_fkey",
    "work_sessions": "fk_work_sessions_project_id_projects",
    "screenshots": "fk_screenshots_project_id_projects",
    "meeting_records": "meeting_records_project_id_fkey",
}
OLD_TABLES = (
    "task_bids",
    "task_deliveries",
    "task_collaborators",
    "task_workflow_requests",
    "projects",
)


def upgrade() -> None:
    # Before counting, so that nothing can be added between the count and the drop.
    op.execute(
        f"LOCK TABLE {', '.join((*OLD_TABLES, *LINKED, 'task_notifications'))} IN ACCESS EXCLUSIVE MODE"
    )
    connection = op.get_bind()
    left = {name: connection.scalar(sa.text(f"SELECT count(*) FROM {rows}")) for name, rows in LEFT.items()}
    if any(left.values()):
        found = ", ".join(f"{count} {name}" for name, count in left.items() if count)
        raise RuntimeError(
            "Run the removal command first: python -m app.cli.remove_old_tasks --company NAME, once for each"
            f" company. Still there, all companies together: {found}. Nothing was changed."
        )

    # Dropping a column takes its index, its foreign key and the constraints that name it along.
    op.drop_constraint("ck_tasks_one_parent", "tasks", type_="check")
    op.drop_constraint("uq_tasks_project_name", "tasks", type_="unique")
    for table in LINKED:
        op.drop_column(table, "project_id")
    for column in (
        "recurrence_rule",
        "review_note",
        "completion_note",
        "reviewed_by_admin_user_id",
        "reviewed_at",
    ):
        op.drop_column("tasks", column)
    op.alter_column("tasks", "house_id", existing_type=UUID, nullable=False)
    op.drop_column("task_notifications", "workflow_request_id")
    for table in OLD_TABLES:
        op.drop_table(table)


def _id_and_times() -> list[sa.Column]:
    return [
        sa.Column("id", UUID, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def _to(column: str, target: str, *, nullable: bool = False, ondelete: str | None = None) -> sa.Column:
    return sa.Column(column, UUID, sa.ForeignKey(target, ondelete=ondelete), nullable=nullable)


def _indexes(table: str, *columns: str) -> None:
    for column in columns:
        op.create_index(f"ix_{table}_{column}", table, [column])


def downgrade() -> None:
    op.create_table(
        "projects",
        *_id_and_times(),
        _to("company_id", "companies.id"),
        _to("team_id", "teams.id"),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("description", sa.String(1000), nullable=True),
        sa.Column("status", sa.String(50), nullable=False),
        sa.UniqueConstraint("company_id", "team_id", "name", name="uq_projects_team_name"),
    )
    _indexes("projects", "company_id", "team_id", "status")

    for table, key in LINKED.items():
        op.add_column(table, sa.Column("project_id", UUID, nullable=True))
        op.create_foreign_key(key, table, "projects", ["project_id"], ["id"])
        _indexes(table, "project_id")
    op.alter_column("tasks", "house_id", existing_type=UUID, nullable=True)
    op.create_check_constraint(
        "ck_tasks_one_parent", "tasks", "(project_id IS NULL) <> (house_id IS NULL)"
    )
    op.create_unique_constraint("uq_tasks_project_name", "tasks", ["company_id", "project_id", "name"])
    op.add_column("tasks", sa.Column("recurrence_rule", sa.String(80), nullable=True))
    op.add_column("tasks", sa.Column("review_note", sa.String(1000), nullable=True))
    op.add_column("tasks", sa.Column("completion_note", sa.String(1000), nullable=True))
    op.add_column("tasks", sa.Column("reviewed_by_admin_user_id", UUID, nullable=True))
    op.add_column("tasks", sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True))
    op.create_foreign_key(
        "fk_tasks_reviewed_by_admin", "tasks", "admin_users", ["reviewed_by_admin_user_id"], ["id"]
    )
    _indexes("tasks", "reviewed_by_admin_user_id")

    op.create_table(
        "task_collaborators",
        sa.Column(
            "task_id", UUID, sa.ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column(
            "employee_id", UUID, sa.ForeignKey("employees.id", ondelete="CASCADE"), primary_key=True
        ),
    )

    op.create_table(
        "task_workflow_requests",
        *_id_and_times(),
        _to("company_id", "companies.id"),
        _to("task_id", "tasks.id", ondelete="CASCADE"),
        _to("requested_by_employee_id", "employees.id"),
        sa.Column("request_type", sa.String(40), nullable=False),
        sa.Column("from_stage", sa.String(80), nullable=False),
        sa.Column("requested_stage", sa.String(80), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("request_note", sa.String(1000), nullable=True),
        sa.Column("decision_note", sa.String(1000), nullable=True),
        sa.Column("return_stage", sa.String(80), nullable=True),
        _to("reviewed_by_admin_user_id", "admin_users.id", nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "request_type IN ('task_creation', 'completion')", name="ck_task_workflow_requests_type"
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'rejected')", name="ck_task_workflow_requests_status"
        ),
    )
    _indexes(
        "task_workflow_requests",
        "company_id",
        "task_id",
        "requested_by_employee_id",
        "request_type",
        "status",
        "reviewed_by_admin_user_id",
    )
    op.create_index(
        "uq_task_workflow_requests_pending_task",
        "task_workflow_requests",
        ["task_id"],
        unique=True,
        postgresql_where=sa.text("status = 'pending'"),
    )
    op.add_column("task_notifications", sa.Column("workflow_request_id", UUID, nullable=True))
    op.create_foreign_key(
        "fk_task_notifications_workflow_request_id",
        "task_notifications",
        "task_workflow_requests",
        ["workflow_request_id"],
        ["id"],
        ondelete="SET NULL",
    )
    _indexes("task_notifications", "workflow_request_id")

    op.create_table(
        "task_deliveries",
        *_id_and_times(),
        _to("company_id", "companies.id"),
        _to("task_id", "tasks.id", ondelete="CASCADE"),
        sa.Column("mode", sa.String(30), nullable=False),
        sa.Column("base_points", sa.Numeric(12, 2), nullable=False),
        sa.Column("agreed_points", sa.Numeric(12, 2), nullable=True),
        sa.Column("allocations", sa.JSON(), nullable=False),
        sa.Column("eligible_employee_ids", sa.JSON(), nullable=False),
        sa.Column("acceptance_criteria", sa.String(4000), nullable=False),
        sa.Column("complexity", sa.String(20), nullable=False),
        sa.Column("creativity_mode", sa.String(20), nullable=False),
        sa.Column("creativity_criteria", sa.String(2000), nullable=True),
        sa.Column("auction_round", sa.Integer(), nullable=False),
        sa.Column("auction_state", sa.String(20), nullable=False),
        sa.Column("closes_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("awarded_bid_id", UUID, nullable=True),
        sa.Column("selection_note", sa.String(2000), nullable=True),
        sa.Column("submitted_evidence", sa.String(6000), nullable=True),
        sa.Column("submission_revision", sa.Integer(), nullable=False),
        sa.Column("tested_revision", sa.Integer(), nullable=True),
        _to("tested_by_admin_id", "admin_users.id", nullable=True),
        sa.Column("test_note", sa.String(4000), nullable=True),
        sa.Column("creativity_passed", sa.Boolean(), nullable=True),
        sa.Column("bonus_percent", sa.Integer(), nullable=False),
        sa.Column("bonus_note", sa.String(2000), nullable=True),
        sa.Column("posted_at", sa.DateTime(timezone=True), nullable=True),
        _to("configured_by_admin_id", "admin_users.id"),
        sa.CheckConstraint(
            "creativity_mode IN ('none','required','bonus')", name="ck_delivery_creativity"
        ),
        sa.CheckConstraint(
            "mode IN ('direct','selected_auction','team_auction')", name="ck_delivery_mode"
        ),
        sa.CheckConstraint("base_points > 0", name="ck_delivery_positive_points"),
        sa.CheckConstraint("bonus_percent BETWEEN 0 AND 20", name="ck_delivery_bonus"),
        sa.UniqueConstraint("task_id", name="uq_task_delivery_task"),
    )
    _indexes("task_deliveries", "auction_state", "company_id", "task_id")

    op.create_table(
        "task_bids",
        *_id_and_times(),
        _to("company_id", "companies.id"),
        _to("delivery_id", "task_deliveries.id", ondelete="CASCADE"),
        _to("employee_id", "employees.id"),
        sa.Column("round", sa.Integer(), nullable=False),
        sa.Column("points", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(2000), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("price_submitted_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("points > 0", name="ck_task_bid_positive"),
        sa.UniqueConstraint(
            "delivery_id", "round", "employee_id", name="uq_task_bid_employee_round"
        ),
    )
    _indexes("task_bids", "company_id", "delivery_id", "employee_id")
