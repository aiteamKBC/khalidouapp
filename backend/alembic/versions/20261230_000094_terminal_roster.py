"""Company-scoped terminal name review, with no link to payroll or attendance."""

import sqlalchemy as sa
from alembic import op

revision = "20261230_000094"
down_revision = "20261220_000093"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "terminal_rosters",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False, unique=True
        ),
        sa.Column("issued_by", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False),
        sa.Column("grant_digest", sa.String(128), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("imported_at", sa.DateTime(timezone=True)),
        sa.Column("request_id", sa.Uuid()),
        sa.Column("count", sa.Integer(), nullable=False),
    )
    op.create_table(
        "terminal_roster_people",
        sa.Column("roster_id", sa.Uuid(), sa.ForeignKey("terminal_rosters.id"), primary_key=True),
        sa.Column("number", sa.String(32), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("employee_id", sa.Uuid(), sa.ForeignKey("employees.id"), unique=True),
    )


def downgrade() -> None:
    op.drop_table("terminal_roster_people")
    op.drop_table("terminal_rosters")
