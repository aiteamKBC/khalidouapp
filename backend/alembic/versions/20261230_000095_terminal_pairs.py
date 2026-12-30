"""Revocable MB20 station access and a deduplicated raw punch inbox."""

import sqlalchemy as sa
from alembic import op

revision = "20261230_000095"
down_revision = "20261230_000094"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("terminal_rosters", sa.Column("terminal_tag", sa.String(64)))
    op.add_column(
        "terminal_roster_people",
        sa.Column("present", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.create_table(
        "terminal_pairs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("terminal_tag", sa.String(64), nullable=False),
        sa.Column("token_digest", sa.String(128), nullable=False, unique=True),
        sa.Column("code_digest", sa.String(128), unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False, index=True),
        sa.Column("active", sa.Boolean()),
        sa.Column("approved_by", sa.Uuid(), sa.ForeignKey("admin_users.id")),
        sa.Column("last_seen", sa.DateTime(timezone=True)),
        sa.Column("directory_at", sa.DateTime(timezone=True)),
        sa.Column("mode", sa.String(20), nullable=False),
        sa.UniqueConstraint("company_id", "active"),
    )
    op.create_table(
        "terminal_events",
        sa.Column("roster_id", sa.Uuid(), sa.ForeignKey("terminal_rosters.id"), primary_key=True),
        sa.Column("number", sa.String(32), primary_key=True),
        sa.Column("occurred_at", sa.DateTime(timezone=False), primary_key=True),
        sa.Column("kind", sa.Integer(), primary_key=True),
    )


def downgrade() -> None:
    op.drop_table("terminal_events")
    op.drop_table("terminal_pairs")
    op.drop_column("terminal_roster_people", "present")
    op.drop_column("terminal_rosters", "terminal_tag")
