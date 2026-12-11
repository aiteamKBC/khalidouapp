"""Enforce the owner's application-wide 30-day screenshot policy."""

from alembic import op
import sqlalchemy as sa

revision = "20261211_000076"
down_revision = "20261209_000075"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        sa.text(
            "update tracking_settings set screenshot_retention_days = 30 where screenshot_retention_days <> 30"
        )
    )
    op.create_check_constraint(
        "ck_tracking_screenshot_retention_30_days",
        "tracking_settings",
        "screenshot_retention_days = 30",
    )


def downgrade():
    # Expired image bytes cannot be restored by a schema downgrade.
    op.drop_constraint(
        "ck_tracking_screenshot_retention_30_days", "tracking_settings", type_="check"
    )
