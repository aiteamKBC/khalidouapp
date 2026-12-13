"""Spec 013 review fixes: survey holding table, pause cap, device confirmation,
per-employee wrong-code count.

- assessment_survey_pending_responses: answers wait here while the window is
  open and are moved, shuffled and re-sealed under new ids, into
  assessment_survey_responses in one transaction when the window closes, so a
  participation row and a response row never share a transaction id (xmin) or
  an insertion order.
- assessment_capture_pause_usage: pause time granted per employee per survey
  window or check-in, for the cumulative cap.
- assessment_capture_pauses.device_confirmed_at: the employee's desktop has
  seen this pause; questions are shown only after it.
- assessment_exam_code_failures: wrong exam codes per employee, counted over
  15 minutes across sign-ins.

New tables only and one nullable column: nothing existing is rewritten.
Downgrade refuses while answers are still waiting in the holding table.
"""

from alembic import op
import sqlalchemy as sa

revision = "20261212_000078"
down_revision = "20261212_000077"
branch_labels = None
depends_on = None


def pk():
    return sa.Column("id", sa.Uuid(), primary_key=True)


def company():
    return sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False)


def fk(name, table, nullable=False, ondelete=None):
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(table + ".id", ondelete=ondelete), nullable=nullable
    )


def index(table, *columns, unique=False):
    op.create_index(f"ix_{table}_{'_'.join(columns)}", table, list(columns), unique=unique)


def upgrade():
    # Same shape as assessment_survey_responses: no employee, no timestamp.
    op.create_table(
        "assessment_survey_pending_responses",
        pk(),
        company(),
        fk("window_id", "assessment_survey_windows"),
        fk("team_id", "teams", True, ondelete="SET NULL"),
        sa.Column("encrypted_answers", sa.Text(), nullable=False),
    )
    for name in ("company_id", "window_id"):
        index("assessment_survey_pending_responses", name)

    op.create_table(
        "assessment_capture_pause_usage",
        pk(),
        company(),
        fk("employee_id", "employees", ondelete="CASCADE"),
        sa.Column("reason", sa.String(16), nullable=False),
        # The survey window id, or the check-in assignment id. No foreign key:
        # it points at one of two tables.
        sa.Column("scope_id", sa.Uuid(), nullable=False),
        sa.Column("granted_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_until", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint(
            "company_id", "employee_id", "reason", "scope_id",
            name="uq_assessment_capture_pause_usage",
        ),
    )
    for name in ("company_id", "employee_id", "last_until"):
        index("assessment_capture_pause_usage", name)

    op.add_column(
        "assessment_capture_pauses",
        sa.Column("device_confirmed_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "assessment_exam_code_failures",
        pk(),
        company(),
        fk("employee_id", "employees", ondelete="CASCADE"),
        sa.Column("failed_at", sa.DateTime(timezone=True), nullable=False),
    )
    index("assessment_exam_code_failures", "company_id")
    index("assessment_exam_code_failures", "employee_id", "failed_at")


def downgrade():
    waiting = op.get_bind().scalar(
        sa.text("select count(*) from assessment_survey_pending_responses")
    )
    if waiting:
        raise RuntimeError(
            "Survey answers are still waiting for their window to close; close the window "
            "(the job moves them) before downgrading."
        )
    op.drop_table("assessment_exam_code_failures")
    op.drop_column("assessment_capture_pauses", "device_confirmed_at")
    op.drop_table("assessment_capture_pause_usage")
    op.drop_table("assessment_survey_pending_responses")
