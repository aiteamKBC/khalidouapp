"""AI marking of written exam answers (owner decision, 14 Dec).

New table
- ``assessment_item_marks``: the mark of each written answer on a test set to
  "ai" marking: who gave it (AI or a person), the model, when, the sealed
  reason and the sealed history of earlier marks. Answers the AI could not
  mark are sent to the marking queue with a short reason code (``issue``).
  Deleting the attempt deletes its marks.

No data is converted. The new marking mode ``hci_instruments.marker_mode =
'ai'`` fits the existing String(8) column, which has no CHECK constraint.
"""

import sqlalchemy as sa
from alembic import op

revision = "20261214_000085"
down_revision = "20261214_000084"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "assessment_item_marks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "attempt_id",
            sa.Uuid(),
            sa.ForeignKey("hci_assignments.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("item_id", sa.String(120), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("issue", sa.String(32), nullable=True),
        sa.Column("mark", sa.Numeric(6, 2), nullable=True),
        sa.Column("source", sa.String(8), nullable=True),
        sa.Column("model", sa.String(80), nullable=False),
        sa.Column("encrypted_reason", sa.Text(), nullable=True),
        sa.Column("encrypted_history", sa.Text(), nullable=True),
        sa.Column(
            "marked_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=True
        ),
        sa.Column("marked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("attempt_id", "item_id", name="uq_assessment_item_mark"),
    )
    for column in ("company_id", "attempt_id", "state"):
        op.create_index(f"ix_assessment_item_marks_{column}", "assessment_item_marks", [column])


def downgrade() -> None:
    for column in ("state", "attempt_id", "company_id"):
        op.drop_index(f"ix_assessment_item_marks_{column}", table_name="assessment_item_marks")
    op.drop_table("assessment_item_marks")
