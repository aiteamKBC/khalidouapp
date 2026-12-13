"""AI-suggested marks for written exam answers (owner request, 14 Dec).

New table
- ``assessment_mark_suggestions``: one suggested mark per written answer of an
  attempt (advice only, never a mark). The reason is sealed. Deleting the
  attempt deletes its suggestions.

No data is converted. Mixed marking (``hci_instruments.marker_mode = 'mixed'``)
needs no schema change: the column is String(8) with no CHECK constraint.
Per-question weights and marking guides live in the existing sealed answer-key
package and the sealed scoring rules, so they need no column either. Existing
"human" tests stay "human" until HR switches them.
"""

import sqlalchemy as sa
from alembic import op

revision = "20261214_000084"
down_revision = "20261214_000083"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "assessment_mark_suggestions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "attempt_id",
            sa.Uuid(),
            sa.ForeignKey("hci_assignments.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("item_id", sa.String(120), nullable=False),
        sa.Column("suggested_mark", sa.Numeric(6, 2), nullable=False),
        sa.Column("encrypted_reason", sa.Text(), nullable=False),
        sa.Column("model", sa.String(80), nullable=False),
        sa.Column(
            "requested_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id"),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("attempt_id", "item_id", name="uq_assessment_mark_suggestion"),
    )
    op.create_index(
        "ix_assessment_mark_suggestions_company_id",
        "assessment_mark_suggestions",
        ["company_id"],
    )
    op.create_index(
        "ix_assessment_mark_suggestions_attempt_id",
        "assessment_mark_suggestions",
        ["attempt_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_assessment_mark_suggestions_attempt_id", table_name="assessment_mark_suggestions"
    )
    op.drop_index(
        "ix_assessment_mark_suggestions_company_id", table_name="assessment_mark_suggestions"
    )
    op.drop_table("assessment_mark_suggestions")
