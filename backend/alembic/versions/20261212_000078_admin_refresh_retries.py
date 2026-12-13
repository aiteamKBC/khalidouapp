"""Keep bounded refresh retries and logout linked to the issued replacement."""

from alembic import op
import sqlalchemy as sa

revision = "20261212_000078"
down_revision = "20261212_000077"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("admin_refresh_tokens") as batch:
        batch.add_column(sa.Column("replacement_token_id", sa.Uuid(), nullable=True))
        batch.add_column(sa.Column("rotation_request_hash", sa.String(64), nullable=True))
        batch.create_foreign_key(
            "fk_admin_refresh_replacement", "admin_refresh_tokens",
            ["replacement_token_id"], ["id"], ondelete="SET NULL",
        )
        batch.create_index("ix_admin_refresh_tokens_replacement_token_id", ["replacement_token_id"])


def downgrade():
    with op.batch_alter_table("admin_refresh_tokens") as batch:
        batch.drop_index("ix_admin_refresh_tokens_replacement_token_id")
        batch.drop_constraint("fk_admin_refresh_replacement", type_="foreignkey")
        batch.drop_column("rotation_request_hash")
        batch.drop_column("replacement_token_id")
