"""Spec 021: forced submit after leaving the exam page, and the Assessments log.

1. ``hci_instruments.exam_exit_limit``: exits allowed before an exam is
   submitted (1 to 10); NULL means "count only, never submit" (today's
   behaviour, kept by every existing test). New exam, reasoning and conduct
   tests get 3 from the application.
2. On ``hci_assignments``: the limit frozen at start (``exit_limit``; NULL =
   count only), when the person ticked "I understand" (``exit_rule_acknowledged_at``),
   why it was submitted (``submit_reason``: person | time_up | forced), and an
   HR exemption from forced submit (who, when, sealed reason). The same three
   columns on ``assessment_exam_requests`` let HR exempt an assigned exam
   before the person opens it; they are copied onto the attempt at open.
3. ``assessment_exam_exits``: one row per reported exit (left at, returned at,
   seconds away, counted or not). The server is the source of truth for the count.
4. ``assessment_log_events``: activity and error entries for the Logs page.
   Never answers, keys, passwords, codes or tokens. Kept 12 months
   (ASSESSMENT_LOG_RETENTION_DAYS), deleted with a candidate.
5. ``assessment_problem_reports``: "Report a problem" from the exam page,
   exam list and questionnaire player, with HR status and note.

Scale point labels (part 1) need no schema change: they live in the item JSON.
"""

import sqlalchemy as sa
from alembic import op

revision = "20261218_000091"
down_revision = "20261217_000090"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("hci_instruments", sa.Column("exam_exit_limit", sa.SmallInteger(), nullable=True))
    op.create_check_constraint(
        "ck_hci_instruments_exam_exit_limit",
        "hci_instruments",
        "exam_exit_limit IS NULL OR (exam_exit_limit BETWEEN 1 AND 10)",
    )
    op.add_column("hci_assignments", sa.Column("exit_limit", sa.SmallInteger(), nullable=True))
    op.add_column(
        "hci_assignments",
        sa.Column("exit_rule_acknowledged_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("hci_assignments", sa.Column("submit_reason", sa.String(12), nullable=True))
    op.create_index("ix_hci_assignments_submit_reason", "hci_assignments", ["submit_reason"])
    op.add_column(
        "hci_assignments",
        sa.Column("exit_exempt_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "hci_assignments",
        sa.Column(
            "exit_exempt_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id"),
            nullable=True,
        ),
    )
    op.add_column(
        "hci_assignments", sa.Column("encrypted_exit_exempt_reason", sa.Text(), nullable=True)
    )
    op.add_column(
        "assessment_exam_requests",
        sa.Column("exit_exempt_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "assessment_exam_requests",
        sa.Column(
            "exit_exempt_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id"),
            nullable=True,
        ),
    )
    op.add_column(
        "assessment_exam_requests",
        sa.Column("encrypted_exit_exempt_reason", sa.Text(), nullable=True),
    )

    op.create_table(
        "assessment_exam_exits",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "attempt_id",
            sa.Uuid(),
            sa.ForeignKey("hci_assignments.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # The client's own id for the exit, so a retried report is stored once.
        sa.Column("client_exit_id", sa.String(64), nullable=False),
        sa.Column("left_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("returned_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("seconds_away", sa.Numeric(8, 1), nullable=False),
        sa.Column("counted", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("attempt_id", "client_exit_id", name="uq_assessment_exam_exit_client"),
    )
    op.create_index(
        "ix_assessment_exam_exits_attempt", "assessment_exam_exits", ["attempt_id", "left_at"]
    )

    op.create_table(
        "assessment_log_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),  # activity | error
        sa.Column("event_type", sa.String(48), nullable=False),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column(
            "attempt_id",
            sa.Uuid(),
            sa.ForeignKey("hci_assignments.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("instrument_id", sa.Uuid(), nullable=True),
        sa.Column(
            "admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("summary", sa.String(300), nullable=False),
        # Technical detail: route, status, error code, request id, versions, counts.
        sa.Column("details", sa.JSON(), nullable=False),
        # Repeats of the same error share a key and are grouped on the page.
        sa.Column("group_key", sa.String(120), nullable=True),
        sa.CheckConstraint("kind IN ('activity', 'error')", name="ck_assessment_log_event_kind"),
    )
    op.create_index(
        "ix_assessment_log_events_company_time",
        "assessment_log_events",
        ["company_id", "occurred_at"],
    )
    op.create_index("ix_assessment_log_events_attempt", "assessment_log_events", ["attempt_id"])
    op.create_index("ix_assessment_log_events_employee", "assessment_log_events", ["employee_id"])
    op.create_index(
        "ix_assessment_log_events_type", "assessment_log_events", ["company_id", "event_type"]
    )
    # Retention clean-up deletes by age across companies.
    op.create_index("ix_assessment_log_events_occurred", "assessment_log_events", ["occurred_at"])

    op.create_table(
        "assessment_problem_reports",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "attempt_id",
            sa.Uuid(),
            sa.ForeignKey("hci_assignments.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("instrument_id", sa.Uuid(), nullable=True),
        sa.Column("where", sa.String(16), nullable=False),  # exam | exam_list | player
        sa.Column("problem_type", sa.String(24), nullable=False),
        sa.Column("encrypted_message", sa.Text(), nullable=False),
        sa.Column("context", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(12), nullable=False, server_default="open"),
        sa.Column("encrypted_note", sa.Text(), nullable=True),
        sa.Column(
            "handled_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("handled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('open', 'looking', 'resolved')", name="ck_assessment_problem_report_status"
        ),
    )
    op.create_index(
        "ix_assessment_problem_reports_company_status",
        "assessment_problem_reports",
        ["company_id", "status", "created_at"],
    )
    op.create_index(
        "ix_assessment_problem_reports_attempt", "assessment_problem_reports", ["attempt_id"]
    )
    # Retention clean-up: resolved reports by last change.
    op.create_index(
        "ix_assessment_problem_reports_status_updated",
        "assessment_problem_reports",
        ["status", "updated_at"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_assessment_problem_reports_status_updated", table_name="assessment_problem_reports"
    )
    op.drop_index("ix_assessment_problem_reports_attempt", table_name="assessment_problem_reports")
    op.drop_index(
        "ix_assessment_problem_reports_company_status", table_name="assessment_problem_reports"
    )
    op.drop_table("assessment_problem_reports")
    for name in (
        "ix_assessment_log_events_occurred",
        "ix_assessment_log_events_type",
        "ix_assessment_log_events_employee",
        "ix_assessment_log_events_attempt",
        "ix_assessment_log_events_company_time",
    ):
        op.drop_index(name, table_name="assessment_log_events")
    op.drop_table("assessment_log_events")
    op.drop_index("ix_assessment_exam_exits_attempt", table_name="assessment_exam_exits")
    op.drop_table("assessment_exam_exits")
    for column in (
        "encrypted_exit_exempt_reason",
        "exit_exempt_by_admin_user_id",
        "exit_exempt_at",
    ):
        op.drop_column("assessment_exam_requests", column)
        op.drop_column("hci_assignments", column)
    op.drop_index("ix_hci_assignments_submit_reason", table_name="hci_assignments")
    op.drop_column("hci_assignments", "submit_reason")
    op.drop_column("hci_assignments", "exit_rule_acknowledged_at")
    op.drop_column("hci_assignments", "exit_limit")
    op.drop_constraint("ck_hci_instruments_exam_exit_limit", "hci_instruments", type_="check")
    op.drop_column("hci_instruments", "exam_exit_limit")
