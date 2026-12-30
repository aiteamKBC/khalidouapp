"""Track unresolved directory changes and separate HR labels."""

from uuid import uuid4

import sqlalchemy as sa
from alembic import op

revision = "20261230_000096"
down_revision = "20261230_000095"
branch_labels = None
depends_on = None


def upgrade() -> None:
    table = "terminal_roster_people"
    op.add_column(table, sa.Column("label", sa.String(32)))
    op.add_column(table, sa.Column("previous_name", sa.String(100)))
    op.add_column(table, sa.Column("change_kind", sa.String(16)))
    op.add_column(table, sa.Column("change_token", sa.Uuid()))
    op.add_column(table, sa.Column("changed_at", sa.DateTime(timezone=True)))
    # Older versions used present=false for BOTH missing and renamed entries.
    # Mark as unresolved until the worker sends the next complete snapshot.
    op.execute(
        sa.text(
            "UPDATE terminal_roster_people SET change_kind='verify', previous_name=name, change_token=:token WHERE NOT present"
        ).bindparams(sa.bindparam("token", value=uuid4(), type_=sa.Uuid()))
    )
    op.add_column(
        "terminal_pairs",
        sa.Column("refresh_directory", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.create_table(
        "terminal_profile_labels",
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("label", sa.String(32), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("terminal_profile_labels")
    op.drop_column("terminal_pairs", "refresh_directory")
    for name in ("label", "previous_name", "change_kind", "change_token", "changed_at"):
        op.drop_column("terminal_roster_people", name)
