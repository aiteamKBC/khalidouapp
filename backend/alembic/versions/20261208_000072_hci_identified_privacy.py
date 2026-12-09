"""Record source privacy adaptations and explicit tracked-device consent."""

from alembic import op
import sqlalchemy as sa

revision = "20261208_000072"
down_revision = "20261208_000071"
branch_labels = None
depends_on = None


def upgrade():
    for name, type_, default in (
        ("source_classification", sa.String(24), "identified"),
        ("privacy_mode", sa.String(32), "source"),
        ("privacy_adaptation_reference", sa.String(1000), ""),
        ("privacy_notice", sa.Text(), ""),
        ("administration_instructions", sa.Text(), ""),
        ("care_protocol_reference", sa.String(1000), ""),
        ("care_support_contact", sa.String(1000), ""),
    ):
        op.add_column(
            "hci_campaigns", sa.Column(name, type_, nullable=False, server_default=default)
        )
    op.execute(
        sa.text("""UPDATE hci_campaigns SET source_classification = COALESCE(
      (SELECT i.classification FROM hci_content_versions v JOIN hci_instruments i ON i.id = v.instrument_id
       WHERE v.id = hci_campaigns.version_id AND v.company_id = hci_campaigns.company_id AND i.company_id = hci_campaigns.company_id),
      classification)""")
    )
    # Existing notices/consents are not silently rewritten or retroactively acknowledged.
    op.add_column(
        "hci_assignments",
        sa.Column("capture_notice_acknowledged_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade():
    op.drop_column("hci_assignments", "capture_notice_acknowledged_at")
    for name in (
        "care_support_contact",
        "care_protocol_reference",
        "administration_instructions",
        "privacy_notice",
        "privacy_adaptation_reference",
        "privacy_mode",
        "source_classification",
    ):
        op.drop_column("hci_campaigns", name)
