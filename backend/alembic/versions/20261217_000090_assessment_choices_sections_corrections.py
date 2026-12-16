"""Spec 020: section names per test, and corrections to released results.

1. ``hci_instruments.show_sections``: whether the person answering sees
   section names. Backfilled by kind: on for exam, reasoning and conduct
   (they keep showing sections exactly as now), off for questionnaire,
   staff_survey, checkin and wellbeing. Scoring by section is unchanged.
2. ``hci_assignments.result_corrected_at``: when HR last corrected the
   released result (shown to HR only).
3. ``assessment_mark_corrections``: one row per question whose mark changed
   in a correction or a re-mark. Old and new mark, the totals before and
   after, who, when, and the sealed reason. Nothing is ever deleted from it
   except with the attempt itself.

Choice questions with 2 to 8 options (A to H) need no schema change: choices
are JSON on the version and keys are sealed per item id.
"""

import sqlalchemy as sa
from alembic import op

revision = "20261217_000090"
down_revision = "20261216_000089"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "hci_instruments",
        sa.Column("show_sections", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.execute(
        "UPDATE hci_instruments SET show_sections = TRUE "
        "WHERE assessment_kind IN ('exam', 'reasoning', 'conduct')"
    )
    op.add_column(
        "hci_assignments",
        sa.Column("result_corrected_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "assessment_mark_corrections",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "attempt_id",
            sa.Uuid(),
            sa.ForeignKey("hci_assignments.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # One save (a correction or an applied re-mark) shares a batch id.
        sa.Column("batch_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(12), nullable=False),  # correction | remark
        sa.Column("item_id", sa.String(120), nullable=False),
        sa.Column("old_mark", sa.Numeric(6, 2), nullable=True),
        sa.Column("new_mark", sa.Numeric(6, 2), nullable=True),
        sa.Column("old_total", sa.Numeric(4, 1), nullable=True),
        sa.Column("new_total", sa.Numeric(4, 1), nullable=True),
        # For a re-mark: the version whose keys were used.
        sa.Column("keys_version_id", sa.Uuid(), nullable=True),
        sa.Column("encrypted_reason", sa.Text(), nullable=False),
        sa.Column(
            "corrected_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id"),
            nullable=False,
        ),
        sa.Column("corrected_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('correction', 'remark')", name="ck_assessment_mark_correction_kind"),
    )
    op.create_index(
        "ix_assessment_mark_corrections_attempt",
        "assessment_mark_corrections",
        ["attempt_id", "corrected_at"],
    )
    op.create_index(
        "ix_assessment_mark_corrections_company",
        "assessment_mark_corrections",
        ["company_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_assessment_mark_corrections_company", table_name="assessment_mark_corrections")
    op.drop_index("ix_assessment_mark_corrections_attempt", table_name="assessment_mark_corrections")
    op.drop_table("assessment_mark_corrections")
    op.drop_column("hci_assignments", "result_corrected_at")
    op.drop_column("hci_instruments", "show_sections")
