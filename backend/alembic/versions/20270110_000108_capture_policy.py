"""Employee capture opt out. Null revisions preserve pre-upgrade capture ownership."""
import sqlalchemy as sa
from alembic import op

revision = "20270110_000108"
down_revision = "20270109_000107"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("employees", sa.Column("capture_allowed", sa.Boolean(), nullable=False, server_default=sa.true()))
    for table, name in (("employees", "capture_revision"), ("devices", "capture_ack"), ("screenshots", "capture_revision")):
        op.add_column(table, sa.Column(name, sa.String(36), nullable=True))


def downgrade():
    op.drop_column("screenshots", "capture_revision")
    op.drop_column("devices", "capture_ack")
    op.drop_column("employees", "capture_revision")
    op.drop_column("employees", "capture_allowed")
