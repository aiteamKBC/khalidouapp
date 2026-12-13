"""Live staff-survey insights and the AI reading of the survey (owner decision, 13 Dec).

- Survey results are now shown live, as each answer arrives, so the holding
  table and the shuffle-at-close it served are removed. Any answers still
  waiting are first copied into ``assessment_survey_responses`` unchanged
  (same id, so their seal still opens), then the holding table is dropped.
- ``assessment_survey_readings``: one AI reading of a survey window. Only
  figures computed in code are sent to OpenAI; the reading stores the
  validated JSON it returned, never any individual answer.

Downgrade recreates the empty holding table and drops the readings.
"""

from alembic import op
import sqlalchemy as sa

revision = "20261214_000082"
down_revision = "20261214_000081"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "INSERT INTO assessment_survey_responses (id, company_id, window_id, team_id, "
        "encrypted_answers) SELECT id, company_id, window_id, team_id, encrypted_answers "
        "FROM assessment_survey_pending_responses"
    )
    op.drop_index(
        "ix_assessment_survey_pending_responses_window_id",
        table_name="assessment_survey_pending_responses",
    )
    op.drop_index(
        "ix_assessment_survey_pending_responses_company_id",
        table_name="assessment_survey_pending_responses",
    )
    op.drop_table("assessment_survey_pending_responses")

    op.create_table(
        "assessment_survey_readings",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "window_id",
            sa.Uuid(),
            sa.ForeignKey("assessment_survey_windows.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # queued | ready | error | not_configured
        sa.Column("state", sa.String(16), nullable=False, server_default="queued"),
        # auto | close | manual
        sa.Column("trigger", sa.String(8), nullable=False, server_default="auto"),
        sa.Column(
            "requested_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id"),
            nullable=True,
        ),
        sa.Column("response_count", sa.Integer(), nullable=False, server_default="0"),
        # sha256 of the computed figures sent; equal figures are not read twice.
        sa.Column("fingerprint", sa.String(64), nullable=False, server_default=""),
        sa.Column("model", sa.String(80), nullable=False, server_default=""),
        sa.Column("result", sa.JSON(), nullable=True),
        sa.Column("error_code", sa.String(40), nullable=True),
        sa.Column("generated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_assessment_survey_readings_company_id", "assessment_survey_readings", ["company_id"]
    )
    op.create_index(
        "ix_assessment_survey_readings_window_created",
        "assessment_survey_readings",
        ["window_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_assessment_survey_readings_window_created", table_name="assessment_survey_readings"
    )
    op.drop_index(
        "ix_assessment_survey_readings_company_id", table_name="assessment_survey_readings"
    )
    op.drop_table("assessment_survey_readings")
    op.create_table(
        "assessment_survey_pending_responses",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "window_id", sa.Uuid(), sa.ForeignKey("assessment_survey_windows.id"), nullable=False
        ),
        sa.Column(
            "team_id", sa.Uuid(), sa.ForeignKey("teams.id", ondelete="SET NULL"), nullable=True
        ),
        sa.Column("encrypted_answers", sa.Text(), nullable=False),
    )
    op.create_index(
        "ix_assessment_survey_pending_responses_company_id",
        "assessment_survey_pending_responses",
        ["company_id"],
    )
    op.create_index(
        "ix_assessment_survey_pending_responses_window_id",
        "assessment_survey_pending_responses",
        ["window_id"],
    )
