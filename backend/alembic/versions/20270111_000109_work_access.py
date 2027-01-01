"""Opt-in house authority, work requests, tester decisions and close queue."""

from alembic import op
import sqlalchemy as sa

revision = "20270111_000109"
down_revision = "20270110_000108"
branch_labels = None
depends_on = None


def upgrade():
    for table, column in (
        ("auction_houses", "restricted_review"),
        ("auction_houses", "test_required"),
        ("task_submissions", "test_required"),
    ):
        op.add_column(
            table, sa.Column(column, sa.Boolean(), nullable=False, server_default=sa.false())
        )
    for table in ["work_grants", "work_requests", "work_checks"]:
        common = [
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
            sa.Column(
                "house_id",
                sa.Uuid(),
                sa.ForeignKey(
                    "auction_houses.id", ondelete="CASCADE" if table == "work_grants" else None
                ),
                nullable=False,
            ),
            sa.Column(
                "employee_id",
                sa.Uuid(),
                sa.ForeignKey(
                    "employees.id", ondelete="CASCADE" if table == "work_grants" else None
                ),
                nullable=table == "work_requests",
            ),
        ]
        if table == "work_grants":
            op.create_table(
                table,
                *common,
                sa.Column("role", sa.String(70), nullable=False),
                *(
                    sa.Column(col, sa.Boolean(), nullable=False)
                    for col in [
                        "propose",
                        "test",
                        "triage",
                        "assign_self",
                        "approve",
                        "approve_self",
                    ]
                ),
                sa.UniqueConstraint("house_id", "employee_id", name="uq_work_grant"),
            )
            op.create_index("ix_work_person", table, ["company_id", "employee_id", "house_id"])
        elif table == "work_requests":
            op.create_table(
                table,
                *common,
                sa.Column("source", sa.String(16), nullable=False),
                sa.Column("source_key", sa.String(100), nullable=False),
                sa.Column("title", sa.String(200), nullable=False),
                sa.Column("description", sa.Text(), nullable=False),
                sa.Column("state", sa.String(30), nullable=False),
                sa.Column("reason", sa.String(1500)),
                sa.Column("task_id", sa.Uuid(), sa.ForeignKey("tasks.id"), unique=True),
                sa.Column("decided_by", sa.Uuid(), sa.ForeignKey("admin_users.id")),
                sa.Column("retry_at", sa.DateTime(timezone=True)),
                sa.Column("attempts", sa.Integer(), nullable=False),
                sa.UniqueConstraint(
                    "company_id", "source", "source_key", name="uq_work_request_source"
                ),
            )
            op.create_index(
                "ix_work_inbox", table, ["company_id", "house_id", "state", "created_at"]
            )
            op.create_index("ix_work_mine", table, ["company_id", "employee_id", "created_at"])
        else:
            op.create_table(
                table,
                *common,
                sa.Column(
                    "submission_id",
                    sa.Uuid(),
                    sa.ForeignKey("task_submissions.id", ondelete="CASCADE"),
                    nullable=False,
                ),
                sa.Column(
                    "assigned_by", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
                ),
                sa.Column("state", sa.String(20), nullable=False),
                sa.Column("note", sa.String(1500)),
            )
            op.create_index("ix_work_test_queue", table, ["company_id", "employee_id", "state"])
            op.create_index("ix_work_test_version", table, ["submission_id", "state"])


def downgrade():
    for table in ("work_checks", "work_requests", "work_grants"):
        op.drop_table(table)
    op.drop_column("task_submissions", "test_required")
    op.drop_column("auction_houses", "test_required")
    op.drop_column("auction_houses", "restricted_review")
