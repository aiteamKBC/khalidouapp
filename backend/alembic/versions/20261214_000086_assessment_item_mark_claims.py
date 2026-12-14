"""Claims on AI marking runs (owner request, 14 Dec).

AI marking can now start from three places: HR's "Mark with AI now" button,
a background task after submit, and the worker. A run claims the answers it
marks; another run skips them while the claim is newer than 5 minutes.

Two nullable columns on ``assessment_item_marks``; no data is converted.
"""

import sqlalchemy as sa
from alembic import op

revision = "20261214_000086"
down_revision = "20261214_000085"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("assessment_item_marks", sa.Column("claim_token", sa.Uuid(), nullable=True))
    op.add_column(
        "assessment_item_marks",
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("assessment_item_marks", "claimed_at")
    op.drop_column("assessment_item_marks", "claim_token")
