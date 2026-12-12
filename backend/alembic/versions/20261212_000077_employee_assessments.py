"""Spec 013 employee assessments: every schema change for the feature.

Adds subjects/levels/pass mark/track on instruments, team-to-paper mapping,
exam requests and approvals, one-use exam codes, exam devices and station
sessions, the attempt reset log, the anonymous staff-survey store with its
separate participation flag, capture pauses, versioned development criteria,
development plans, and removes the automatic purge requirement.

No data is deleted or rewritten. Existing campaigns keep their stored
purge_after values; the application stops acting on them.
"""

from alembic import op
import sqlalchemy as sa

revision = "20261212_000077"
down_revision = "20261211_000076"
branch_labels = None
depends_on = None


def ts():
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def pk():
    return sa.Column("id", sa.Uuid(), primary_key=True)


def company():
    return sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False)


def fk(name, table, nullable=False, ondelete=None):
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(table + ".id", ondelete=ondelete), nullable=nullable
    )


def col(name, type_, nullable=False, **kwargs):
    return sa.Column(name, type_, nullable=nullable, **kwargs)


def index(table, *columns, unique=False):
    op.create_index(f"ix_{table}_{'_'.join(columns)}", table, list(columns), unique=unique)


def upgrade():
    # ---- subjects -------------------------------------------------------
    op.create_table(
        "assessment_subjects",
        pk(),
        *ts(),
        company(),
        col("code", sa.String(40)),
        col("name", sa.String(160)),
        col("name_ar", sa.String(160), server_default=""),
        col("is_active", sa.Boolean(), server_default=sa.true()),
        fk("created_by_admin_user_id", "admin_users"),
        col("revision", sa.Integer(), server_default="1"),
        sa.UniqueConstraint("company_id", "code", name="uq_assessment_subject_code"),
    )
    index("assessment_subjects", "company_id")

    # ---- instrument authoring metadata ----------------------------------
    op.add_column("hci_instruments", fk("subject_id", "assessment_subjects", True))
    op.add_column("hci_instruments", col("level", sa.Integer(), True))
    op.add_column(
        "hci_instruments", col("pass_mark", sa.Numeric(3, 1), server_default=sa.text("8.0"))
    )
    op.add_column("hci_instruments", col("track", sa.String(8), server_default="open"))
    op.add_column(
        "hci_instruments", col("assessment_kind", sa.String(20), server_default="questionnaire")
    )
    op.add_column("hci_instruments", col("time_limit_minutes", sa.Integer(), True))
    op.add_column(
        "hci_instruments", col("languages", sa.JSON(), server_default=sa.text("'[\"en\"]'"))
    )
    op.add_column("hci_instruments", col("marker_mode", sa.String(8), server_default="auto"))
    op.add_column("hci_instruments", fk("marker_admin_user_id", "admin_users", True))
    op.add_column("hci_instruments", fk("author_admin_user_id", "admin_users", True))
    op.add_column("hci_instruments", fk("copied_from_instrument_id", "hci_instruments", True))
    index("hci_instruments", "subject_id")
    index("hci_instruments", "author_admin_user_id")
    op.create_check_constraint(
        "ck_hci_instrument_level", "hci_instruments", "level is null or level between 1 and 6"
    )
    op.create_check_constraint(
        "ck_hci_instrument_pass_mark", "hci_instruments", "pass_mark >= 0 and pass_mark <= 10"
    )

    # ---- team-to-paper mapping ------------------------------------------
    op.create_table(
        "assessment_team_papers",
        pk(),
        *ts(),
        company(),
        fk("team_id", "teams", ondelete="CASCADE"),
        fk("instrument_id", "hci_instruments"),
        col("role", sa.String(20), server_default="specialist"),
        fk("created_by_admin_user_id", "admin_users"),
        sa.UniqueConstraint("team_id", "instrument_id", name="uq_assessment_team_paper"),
    )
    for name in ("company_id", "team_id", "instrument_id"):
        index("assessment_team_papers", name)

    # ---- exam devices ----------------------------------------------------
    op.create_table(
        "assessment_exam_devices",
        pk(),
        *ts(),
        company(),
        col("name", sa.String(80)),
        col("status", sa.String(20), server_default="active"),
        col("credential_hash", sa.String(128), True),
        col("credential_issued_at", sa.DateTime(timezone=True), True),
        col("pairing_code_hash", sa.String(128), True),
        col("pairing_expires_at", sa.DateTime(timezone=True), True),
        col("last_seen_at", sa.DateTime(timezone=True), True),
        fk("created_by_admin_user_id", "admin_users"),
        col("revision", sa.Integer(), server_default="1"),
        sa.UniqueConstraint("company_id", "name", name="uq_assessment_exam_device_name"),
    )
    index("assessment_exam_devices", "company_id")
    index("assessment_exam_devices", "credential_hash", unique=True)
    index("assessment_exam_devices", "pairing_code_hash", unique=True)

    # ---- exam requests ---------------------------------------------------
    op.create_table(
        "assessment_exam_requests",
        pk(),
        *ts(),
        company(),
        fk("employee_id", "employees"),
        fk("instrument_id", "hci_instruments"),
        fk("team_id", "teams", True),
        col("origin", sa.String(16), server_default="employee"),
        col("status", sa.String(20), server_default="pending_leader"),
        col("employee_note", sa.String(1000), server_default=""),
        fk("leader_admin_user_id", "admin_users", True),
        col("leader_decided_at", sa.DateTime(timezone=True), True),
        fk("hr_admin_user_id", "admin_users", True),
        col("hr_decided_at", sa.DateTime(timezone=True), True),
        col("decline_reason", sa.String(1000), server_default=""),
        col("request_key", sa.String(80)),
        col("revision", sa.Integer(), server_default="1"),
        sa.UniqueConstraint("company_id", "request_key", name="uq_assessment_exam_request_key"),
    )
    for name in ("company_id", "employee_id", "instrument_id", "team_id", "status"):
        index("assessment_exam_requests", name)
    op.create_index(
        "uq_assessment_exam_request_open",
        "assessment_exam_requests",
        ["employee_id", "instrument_id"],
        unique=True,
        postgresql_where=sa.text("status in ('pending_leader','pending_hr','approved')"),
        sqlite_where=sa.text("status in ('pending_leader','pending_hr','approved')"),
    )

    # ---- one-use codes ---------------------------------------------------
    op.create_table(
        "assessment_exam_codes",
        pk(),
        *ts(),
        company(),
        fk("request_id", "assessment_exam_requests"),
        fk("employee_id", "employees"),
        fk("instrument_id", "hci_instruments"),
        col("code_hash", sa.String(128)),
        fk("revealed_by_admin_user_id", "admin_users"),
        col("revealed_at", sa.DateTime(timezone=True)),
        col("expires_at", sa.DateTime(timezone=True)),
        col("redeemed_at", sa.DateTime(timezone=True), True),
        fk("redeemed_device_id", "assessment_exam_devices", True),
        col("revoked_at", sa.DateTime(timezone=True), True),
        col("failed_attempts", sa.Integer(), server_default="0"),
    )
    for name in ("company_id", "request_id", "employee_id", "expires_at"):
        index("assessment_exam_codes", name)
    index("assessment_exam_codes", "code_hash", unique=True)

    # ---- attempts on hci_assignments ------------------------------------
    op.alter_column("hci_assignments", "campaign_id", existing_type=sa.Uuid(), nullable=True)
    op.add_column("hci_assignments", col("track", sa.String(8), server_default="open"))
    op.add_column("hci_assignments", fk("version_id", "hci_content_versions", True))
    op.add_column("hci_assignments", fk("exam_request_id", "assessment_exam_requests", True))
    op.add_column("hci_assignments", fk("exam_device_id", "assessment_exam_devices", True))
    op.add_column("hci_assignments", col("attempt_number", sa.Integer(), server_default="1"))
    op.add_column("hci_assignments", col("score_total", sa.Numeric(4, 1), True))
    op.add_column("hci_assignments", col("passed", sa.Boolean(), True))
    op.add_column("hci_assignments", col("result_released_at", sa.DateTime(timezone=True), True))
    op.add_column("hci_assignments", fk("marked_by_admin_user_id", "admin_users", True))
    op.add_column("hci_assignments", col("marked_at", sa.DateTime(timezone=True), True))
    op.add_column("hci_assignments", col("reset_at", sa.DateTime(timezone=True), True))
    index("hci_assignments", "version_id")
    index("hci_assignments", "exam_request_id")
    op.create_index(
        "uq_hci_assignment_live_exam_attempt",
        "hci_assignments",
        ["exam_request_id"],
        unique=True,
        postgresql_where=sa.text("exam_request_id is not null and reset_at is null"),
        sqlite_where=sa.text("exam_request_id is not null and reset_at is null"),
    )

    # ---- station sessions and resets ------------------------------------
    op.create_table(
        "assessment_exam_station_sessions",
        pk(),
        *ts(),
        company(),
        fk("device_id", "assessment_exam_devices"),
        fk("employee_id", "employees"),
        col("token_hash", sa.String(128)),
        col("expires_at", sa.DateTime(timezone=True)),
        col("ended_at", sa.DateTime(timezone=True), True),
        col("end_reason", sa.String(24), True),
        fk("attempt_id", "hci_assignments", True),
        col("failed_redemptions", sa.Integer(), server_default="0"),
    )
    for name in ("company_id", "device_id", "employee_id"):
        index("assessment_exam_station_sessions", name)
    index("assessment_exam_station_sessions", "token_hash", unique=True)

    op.create_table(
        "assessment_attempt_resets",
        pk(),
        *ts(),
        company(),
        fk("attempt_id", "hci_assignments"),
        fk("request_id", "assessment_exam_requests", True),
        fk("reset_by_admin_user_id", "admin_users"),
        col("reason", sa.Text()),
    )
    for name in ("company_id", "attempt_id", "request_id"):
        index("assessment_attempt_resets", name)

    # ---- anonymous staff survey -----------------------------------------
    op.create_table(
        "assessment_survey_windows",
        pk(),
        *ts(),
        company(),
        col("kind", sa.String(24), server_default="staff_survey"),
        col("period", sa.Date()),
        col("opens_at", sa.DateTime(timezone=True)),
        col("closes_at", sa.DateTime(timezone=True)),
        col("version_snapshot", sa.JSON()),
        col("status", sa.String(16), server_default="scheduled"),
        col("notice_text", sa.Text(), server_default=""),
        fk("created_by_admin_user_id", "admin_users", True),
        sa.UniqueConstraint("company_id", "kind", "period", name="uq_assessment_survey_window"),
    )
    index("assessment_survey_windows", "company_id")

    # Deliberately no employee, device, IP, session or timestamp columns.
    op.create_table(
        "assessment_survey_responses",
        pk(),
        company(),
        fk("window_id", "assessment_survey_windows"),
        fk("team_id", "teams", True, ondelete="SET NULL"),
        col("encrypted_answers", sa.Text()),
    )
    for name in ("company_id", "window_id", "team_id"):
        index("assessment_survey_responses", name)

    # Deliberately no response reference and no timestamp columns.
    op.create_table(
        "assessment_survey_participation",
        pk(),
        company(),
        fk("window_id", "assessment_survey_windows"),
        fk("employee_id", "employees"),
        sa.UniqueConstraint("window_id", "employee_id", name="uq_assessment_survey_participation"),
    )
    for name in ("company_id", "window_id", "employee_id"):
        index("assessment_survey_participation", name)

    op.create_table(
        "assessment_survey_actions",
        pk(),
        *ts(),
        company(),
        fk("window_id", "assessment_survey_windows", True),
        fk("team_id", "teams", True),
        col("dimension", sa.String(40), server_default=""),
        col("title", sa.String(240)),
        col("description", sa.String(4000), server_default=""),
        fk("owner_admin_user_id", "admin_users", True),
        col("owner_name", sa.String(240), server_default=""),
        col("due_date", sa.Date(), True),
        col("status", sa.String(16), server_default="open"),
        fk("created_by_admin_user_id", "admin_users"),
        col("revision", sa.Integer(), server_default="1"),
    )
    index("assessment_survey_actions", "company_id")
    index("assessment_survey_actions", "window_id")

    op.create_table(
        "assessment_capture_pauses",
        pk(),
        company(),
        fk("employee_id", "employees"),
        col("reason", sa.String(16)),
        col("expires_at", sa.DateTime(timezone=True)),
    )
    for name in ("company_id", "employee_id", "expires_at"):
        index("assessment_capture_pauses", name)

    # ---- development criteria and plans ---------------------------------
    op.create_table(
        "assessment_dev_criteria",
        pk(),
        *ts(),
        company(),
        fk("team_id", "teams", ondelete="CASCADE"),
        col("version", sa.Integer()),
        col("body", sa.Text()),
        col("is_default_reset", sa.Boolean(), server_default=sa.false()),
        fk("author_admin_user_id", "admin_users"),
        sa.UniqueConstraint("company_id", "team_id", "version", name="uq_assessment_dev_criteria"),
    )
    index("assessment_dev_criteria", "company_id")
    index("assessment_dev_criteria", "team_id")

    op.create_table(
        "assessment_dev_plans",
        pk(),
        *ts(),
        company(),
        fk("employee_id", "employees"),
        fk("team_id", "teams", True),
        col("period", sa.Date()),
        col("status", sa.String(16), server_default="generating"),
        col("trigger", sa.String(16)),
        fk("criteria_id", "assessment_dev_criteria", True),
        col("model", sa.String(80), server_default=""),
        col("language", sa.String(4), server_default="en"),
        col("plan", sa.JSON(), True),
        col("leader_note", sa.Text(), server_default=""),
        col("error_code", sa.String(40), True),
        col("generated_at", sa.DateTime(timezone=True), True),
        fk("edited_by_admin_user_id", "admin_users", True),
        col("published_at", sa.DateTime(timezone=True), True),
        fk("published_by_admin_user_id", "admin_users", True),
        col("revision", sa.Integer(), server_default="1"),
    )
    for name in ("company_id", "employee_id", "team_id", "period", "status"):
        index("assessment_dev_plans", name)

    op.create_table(
        "assessment_employee_settings",
        pk(),
        *ts(),
        company(),
        fk("employee_id", "employees"),
        col("plan_language", sa.String(4), server_default="en"),
        sa.UniqueConstraint("company_id", "employee_id", name="uq_assessment_employee_setting"),
        sa.CheckConstraint(
            "plan_language in ('en','ar','both')", name="ck_assessment_plan_language"
        ),
    )
    index("assessment_employee_settings", "company_id")
    index("assessment_employee_settings", "employee_id")

    op.add_column("hci_development_actions", fk("plan_id", "assessment_dev_plans", True))
    op.add_column("hci_development_actions", col("item_kind", sa.String(16), True))
    op.add_column("hci_development_actions", col("payload", sa.JSON(), True))
    op.add_column("hci_development_actions", col("sort_order", sa.Integer(), server_default="0"))
    index("hci_development_actions", "plan_id")

    # ---- retention: no automatic purge for this feature ------------------
    op.alter_column(
        "hci_campaigns", "purge_after", existing_type=sa.DateTime(timezone=True), nullable=True
    )
    op.alter_column("hci_campaigns", "retention_days", existing_type=sa.Integer(), nullable=True)


def downgrade():
    # Restoring NOT NULL would fail once spec 013 rows exist; refuse clearly.
    bind = op.get_bind()
    blocked = bind.execute(
        sa.text(
            "select (select count(*) from hci_assignments where campaign_id is null)"
            " + (select count(*) from hci_campaigns where purge_after is null"
            " or retention_days is null)"
        )
    ).scalar()
    if blocked:
        raise RuntimeError(
            "Spec 013 exam attempts or unpurged campaigns exist; downgrade would lose them."
        )
    op.alter_column("hci_campaigns", "retention_days", existing_type=sa.Integer(), nullable=False)
    op.alter_column(
        "hci_campaigns", "purge_after", existing_type=sa.DateTime(timezone=True), nullable=False
    )
    op.drop_index("ix_hci_development_actions_plan_id", table_name="hci_development_actions")
    for name in ("sort_order", "payload", "item_kind", "plan_id"):
        op.drop_column("hci_development_actions", name)
    for table in (
        "assessment_employee_settings",
        "assessment_dev_plans",
        "assessment_dev_criteria",
        "assessment_capture_pauses",
        "assessment_survey_actions",
        "assessment_survey_participation",
        "assessment_survey_responses",
        "assessment_survey_windows",
        "assessment_attempt_resets",
        "assessment_exam_station_sessions",
    ):
        op.drop_table(table)
    op.drop_index("uq_hci_assignment_live_exam_attempt", table_name="hci_assignments")
    op.drop_index("ix_hci_assignments_exam_request_id", table_name="hci_assignments")
    op.drop_index("ix_hci_assignments_version_id", table_name="hci_assignments")
    for name in (
        "reset_at",
        "marked_at",
        "marked_by_admin_user_id",
        "result_released_at",
        "passed",
        "score_total",
        "attempt_number",
        "exam_device_id",
        "exam_request_id",
        "version_id",
        "track",
    ):
        op.drop_column("hci_assignments", name)
    op.alter_column("hci_assignments", "campaign_id", existing_type=sa.Uuid(), nullable=False)
    op.drop_table("assessment_exam_codes")
    op.drop_table("assessment_exam_requests")
    op.drop_table("assessment_exam_devices")
    op.drop_table("assessment_team_papers")
    op.drop_constraint("ck_hci_instrument_pass_mark", "hci_instruments", type_="check")
    op.drop_constraint("ck_hci_instrument_level", "hci_instruments", type_="check")
    op.drop_index("ix_hci_instruments_author_admin_user_id", table_name="hci_instruments")
    op.drop_index("ix_hci_instruments_subject_id", table_name="hci_instruments")
    for name in (
        "copied_from_instrument_id",
        "author_admin_user_id",
        "marker_admin_user_id",
        "marker_mode",
        "languages",
        "time_limit_minutes",
        "assessment_kind",
        "track",
        "pass_mark",
        "level",
        "subject_id",
    ):
        op.drop_column("hci_instruments", name)
    op.drop_table("assessment_subjects")
