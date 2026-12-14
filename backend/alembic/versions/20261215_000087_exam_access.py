"""Spec 015: exam access without exam devices (owner decisions, 14 Dec).

- Exam sessions no longer need a device: ``device_id`` becomes nullable and is
  no longer written. Sessions record the person kind and the employee code
  that opened their exam list.
- One code per employee covers every exam ready at reveal:
  ``assessment_exam_code_requests``; ``request_id``/``instrument_id`` on codes
  become nullable (set only on older codes).
- ``assessment_exam_sign_in_failures``: wrong /exam passwords, keyed by an
  HMAC of the email, for the 5-in-15-minutes lock.
- ``hci_assignments.exam_leave_count`` / ``exam_leave_seconds``.

The device tables and every existing row are kept; nothing is dropped.
"""

import sqlalchemy as sa
from alembic import op

revision = "20261215_000087"
down_revision = "20261214_000086"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column(
        "assessment_exam_station_sessions", "device_id", existing_type=sa.Uuid(), nullable=True
    )
    op.add_column(
        "assessment_exam_station_sessions", sa.Column("person", sa.String(12), nullable=True)
    )
    op.alter_column("assessment_exam_codes", "request_id", existing_type=sa.Uuid(), nullable=True)
    op.alter_column(
        "assessment_exam_codes", "instrument_id", existing_type=sa.Uuid(), nullable=True
    )
    op.add_column(
        "assessment_exam_station_sessions",
        sa.Column(
            "exam_code_id",
            sa.Uuid(),
            sa.ForeignKey(
                "assessment_exam_codes.id",
                name="fk_assessment_exam_station_sessions_exam_code_id",
                ondelete="SET NULL",
            ),
            nullable=True,
        ),
    )
    op.create_table(
        "assessment_exam_code_requests",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "code_id",
            sa.Uuid(),
            sa.ForeignKey("assessment_exam_codes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "request_id",
            sa.Uuid(),
            sa.ForeignKey("assessment_exam_requests.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.UniqueConstraint("code_id", "request_id"),
    )
    for column in ("company_id", "code_id", "request_id"):
        op.create_index(
            f"ix_assessment_exam_code_requests_{column}",
            "assessment_exam_code_requests",
            [column],
        )
    op.create_table(
        "assessment_exam_sign_in_failures",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("account_key", sa.String(64), nullable=False),
        sa.Column("failed_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_assessment_exam_sign_in_failures_company_id",
        "assessment_exam_sign_in_failures",
        ["company_id"],
    )
    op.create_index(
        "ix_assessment_exam_sign_in_failures_key_failed_at",
        "assessment_exam_sign_in_failures",
        ["account_key", "failed_at"],
    )
    for column in ("exam_leave_count", "exam_leave_seconds"):
        op.add_column(
            "hci_assignments",
            sa.Column(column, sa.Integer(), nullable=False, server_default="0"),
        )


def downgrade() -> None:
    for column in ("exam_leave_seconds", "exam_leave_count"):
        op.drop_column("hci_assignments", column)
    op.drop_table("assessment_exam_sign_in_failures")
    op.drop_table("assessment_exam_code_requests")
    op.drop_constraint(
        "fk_assessment_exam_station_sessions_exam_code_id",
        "assessment_exam_station_sessions",
        type_="foreignkey",
    )
    op.drop_column("assessment_exam_station_sessions", "exam_code_id")
    op.drop_column("assessment_exam_station_sessions", "person")
    # Rows written without a device (spec 015) cannot satisfy NOT NULL again;
    # they are removed with the downgrade, like every spec 015 code below.
    op.execute("DELETE FROM assessment_exam_station_sessions WHERE device_id IS NULL")
    op.execute("DELETE FROM assessment_exam_codes WHERE request_id IS NULL")
    op.alter_column(
        "assessment_exam_codes", "instrument_id", existing_type=sa.Uuid(), nullable=False
    )
    op.alter_column("assessment_exam_codes", "request_id", existing_type=sa.Uuid(), nullable=False)
    op.alter_column(
        "assessment_exam_station_sessions", "device_id", existing_type=sa.Uuid(), nullable=False
    )
