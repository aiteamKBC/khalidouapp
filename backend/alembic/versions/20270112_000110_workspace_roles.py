"""Separate, opt-in admin workspace for assigned work only."""

from alembic import op
import sqlalchemy as sa

revision = "20270112_000110"
down_revision = "20270111_000109"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "workspace_roles",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("name", sa.String(70), nullable=False),
        sa.Column("slug", sa.String(210), nullable=False),
        sa.Column("propose", sa.Boolean(), nullable=False),
        sa.Column("test", sa.Boolean(), nullable=False),
        sa.Column("notices", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("company_id", "slug", name="uq_workspace_role_name"),
    )
    op.add_column(
        "work_grants",
        sa.Column("workspace_role_id", sa.Uuid(), sa.ForeignKey("workspace_roles.id")),
    )
    op.create_index("ix_work_grants_workspace_role_id", "work_grants", ["workspace_role_id"])


def downgrade():
    if not op.get_context().as_sql and op.get_bind().scalar(
        sa.text("SELECT count(*) FROM workspace_roles")
    ):
        raise RuntimeError("Revoke and remove the task workspace roles before downgrade.")
    op.drop_index("ix_work_grants_workspace_role_id", "work_grants")
    op.drop_column("work_grants", "workspace_role_id")
    op.drop_table("workspace_roles")
