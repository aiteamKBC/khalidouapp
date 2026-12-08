"""Versioned source content, private assessor material and immutable source figures."""

from alembic import op
import sqlalchemy as sa

revision = "20261208_000070"
down_revision = "20261208_000069"
branch_labels = None
depends_on = None


def _common():
    return [
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
    ]


def upgrade():
    op.create_table(
        "hci_instruments",
        *_common(),
        sa.Column("code", sa.String(40), nullable=False),
        sa.Column("title", sa.String(240), nullable=False),
        sa.Column("module", sa.String(2), nullable=False),
        sa.Column("classification", sa.String(24), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.UniqueConstraint("company_id", "code", name="uq_hci_instrument_code"),
    )
    op.create_table(
        "hci_content_versions",
        *_common(),
        sa.Column("instrument_id", sa.Uuid(), sa.ForeignKey("hci_instruments.id"), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(80), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("source_metadata", sa.JSON(), nullable=False),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("item_count", sa.Integer(), nullable=False),
        sa.Column("assessor_ready", sa.Boolean(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column(
            "created_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column(
            "reviewed_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=True
        ),
        sa.Column("approval_reference", sa.String(1000), nullable=True),
        sa.Column("review_note", sa.Text(), nullable=True),
        sa.Column("content_sha256", sa.String(64), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("instrument_id", "sequence", name="uq_hci_content_sequence"),
    )
    op.create_table(
        "hci_assessor_materials",
        *_common(),
        sa.Column(
            "version_id", sa.Uuid(), sa.ForeignKey("hci_content_versions.id"), nullable=False
        ),
        sa.Column("encrypted_payload", sa.Text(), nullable=False),
        sa.Column(
            "updated_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.UniqueConstraint("version_id", name="uq_hci_assessor_version"),
    )
    op.create_table(
        "hci_content_assets",
        *_common(),
        sa.Column("instrument_id", sa.Uuid(), sa.ForeignKey("hci_instruments.id"), nullable=False),
        sa.Column("storage_key", sa.String(240), nullable=False, unique=True),
        sa.Column("original_name", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(40), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.UniqueConstraint("company_id", "instrument_id", "sha256", name="uq_hci_asset_content"),
    )
    for table in (
        "hci_instruments",
        "hci_content_versions",
        "hci_assessor_materials",
        "hci_content_assets",
    ):
        op.create_index("ix_" + table + "_company_id", table, ["company_id"])
    for table, column in (
        ("hci_content_versions", "instrument_id"),
        ("hci_assessor_materials", "version_id"),
        ("hci_content_assets", "instrument_id"),
    ):
        op.create_index("ix_" + table + "_" + column, table, [column])


def downgrade():
    for table in (
        "hci_content_assets",
        "hci_assessor_materials",
        "hci_content_versions",
        "hci_instruments",
    ):
        op.drop_table(table)
