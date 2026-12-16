"""Spec 022 follow-up: HR chooses the exam device when there are several.

``devices.exam_device_marked_at`` / ``exam_device_marked_by_admin_user_id``:
HR or a general admin marks one of an employee's computers "Exam device".
At most one marked device per employee (partial unique index). The exam
device is the marked one while it is active; otherwise the only active
device; otherwise none. Existing rows start unmarked.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20261220_000093"
down_revision = "20261219_000092"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "devices",
        sa.Column("exam_device_marked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "devices",
        sa.Column(
            "exam_device_marked_by_admin_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey(
                "admin_users.id",
                name="fk_devices_exam_device_marked_by",
                ondelete="SET NULL",
            ),
            nullable=True,
        ),
    )
    op.create_index(
        "uq_devices_exam_device_employee",
        "devices",
        ["employee_id"],
        unique=True,
        postgresql_where=sa.text("exam_device_marked_at IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_devices_exam_device_employee", table_name="devices")
    op.drop_column("devices", "exam_device_marked_by_admin_user_id")
    op.drop_column("devices", "exam_device_marked_at")
