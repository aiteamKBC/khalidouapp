"""Spec 014 candidate assessments: every schema change for the feature.

Adds the candidate side table (temporary password hash, position, team
applied to, interview date, account expiry, outcome and scheduled deletion),
the candidate code table (HMAC only) and the station session's link to the
candidate code that opened the exam list.

A candidate is an ``employees`` row with status ``candidate``; that column is
free text, so no change is needed there. No existing row is touched.
"""

from alembic import op
import sqlalchemy as sa

revision = "20261213_000079"
down_revision = "20261212_000078"
branch_labels = None
depends_on = None


def ts():
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def index(table, *columns, unique=False):
    op.create_index(f"ix_{table}_{'_'.join(columns)}", table, list(columns), unique=unique)


def upgrade():
    op.create_table(
        "assessment_candidates",
        sa.Column("id", sa.Uuid(), primary_key=True),
        *ts(),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("phone", sa.String(40), nullable=True),
        sa.Column("position", sa.String(255), nullable=False),
        sa.Column(
            "applied_team_id",
            sa.Uuid(),
            sa.ForeignKey("teams.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("interview_date", sa.Date(), nullable=True),
        sa.Column("temp_password_hash", sa.String(255), nullable=True),
        sa.Column("password_issued_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("account_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("outcome", sa.String(12), nullable=True),
        sa.Column("outcome_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "outcome_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=True
        ),
        sa.Column("delete_after", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.UniqueConstraint("employee_id", name="uq_assessment_candidate_employee"),
        sa.CheckConstraint(
            "outcome is null or outcome in ('hired','not_hired')",
            name="ck_assessment_candidate_outcome",
        ),
    )
    for name in (
        "company_id",
        "employee_id",
        "applied_team_id",
        "account_expires_at",
        "delete_after",
    ):
        index("assessment_candidates", name)

    op.create_table(
        "assessment_candidate_codes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        *ts(),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("code_hash", sa.String(128), nullable=False),
        sa.Column(
            "revealed_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column("revealed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
    )
    for name in ("company_id", "employee_id", "expires_at"):
        index("assessment_candidate_codes", name)
    index("assessment_candidate_codes", "code_hash", unique=True)

    op.add_column(
        "assessment_exam_station_sessions",
        sa.Column(
            "candidate_code_id",
            sa.Uuid(),
            sa.ForeignKey(
                "assessment_candidate_codes.id",
                ondelete="SET NULL",
                name="fk_assessment_station_candidate_code",
            ),
            nullable=True,
        ),
    )


def downgrade():
    with op.batch_alter_table("assessment_exam_station_sessions") as batch:
        batch.drop_constraint("fk_assessment_station_candidate_code", type_="foreignkey")
        batch.drop_column("candidate_code_id")
    op.drop_table("assessment_candidate_codes")
    op.drop_table("assessment_candidates")
