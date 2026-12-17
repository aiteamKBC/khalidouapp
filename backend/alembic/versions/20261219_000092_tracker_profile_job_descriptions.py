"""Spec 022: own-device exams from the tracker, availability windows, profile
corrections and job descriptions.

Part 1-3 (no-code exams on the employee's assigned tracking computer):
1. ``assessment_device_tickets``: single-use tickets (60 s) issued to a
   tracker for its own employee and device. Only hashes are stored: the
   ticket and the tracker window key never are.
2. ``assessment_exam_station_sessions``: ``access`` (code | own_device),
   ``tracker_device_id`` and ``window_key_hash`` (an own-device session is
   accepted only with the tracker window's key on every request).
3. ``assessment_exam_requests``: optional ``available_from`` /
   ``available_until``. Existing rows have no window.
4. ``assessment_exam_exits.tracker_window``: the exit overlapped a tracker
   window the server knows about; recorded but not counted.
5. ``assessment_tracker_focus_events``: when a tracker showed a window that
   can take focus during an exam.
6. ``assessment_company_settings``: "Allow exams without a code on the
   employee's assigned device" (default ON; a missing row means ON).

Part 4 (profile):
7. ``employees.about_me`` and ``about_me_updated_at``.
8. ``employee_profile_corrections``: "Request a correction" for HR.

Part 5 (job descriptions):
9. ``job_descriptions`` (one per employee; employee_id NULL = Unassigned),
   ``job_description_versions`` (numbered, structured content + sha256),
   ``job_description_requests`` (change and edit requests) and
   ``job_description_events`` (timeline). Content is never written to logs.
"""

import sqlalchemy as sa
from alembic import op

revision = "20261219_000092"
down_revision = "20261218_000091"
branch_labels = None
depends_on = None

TS = sa.DateTime(timezone=True)


def _id() -> sa.Column:
    return sa.Column("id", sa.Uuid(), primary_key=True)


def _company() -> sa.Column:
    return sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False)


def upgrade() -> None:
    # ---- Part 1-3 -------------------------------------------------------
    op.create_table(
        "assessment_device_tickets",
        _id(),
        _company(),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "device_id", sa.Uuid(), sa.ForeignKey("devices.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("ticket_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("window_key_hash", sa.String(64), nullable=False),
        sa.Column("agent_version", sa.String(40), nullable=True),
        sa.Column("issued_at", TS, nullable=False),
        sa.Column("expires_at", TS, nullable=False),
        sa.Column("redeemed_at", TS, nullable=True),
        sa.Column("session_id", sa.Uuid(), nullable=True),
    )
    op.create_index(
        "ix_assessment_device_tickets_employee",
        "assessment_device_tickets",
        ["employee_id", "issued_at"],
    )

    op.add_column(
        "assessment_exam_station_sessions",
        sa.Column("access", sa.String(12), nullable=True),
    )
    op.add_column(
        "assessment_exam_station_sessions",
        sa.Column(
            "tracker_device_id",
            sa.Uuid(),
            sa.ForeignKey("devices.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "assessment_exam_station_sessions",
        sa.Column("window_key_hash", sa.String(64), nullable=True),
    )

    op.add_column("assessment_exam_requests", sa.Column("available_from", TS, nullable=True))
    op.add_column("assessment_exam_requests", sa.Column("available_until", TS, nullable=True))
    op.create_check_constraint(
        "ck_assessment_exam_requests_window",
        "assessment_exam_requests",
        "available_from IS NULL OR available_until IS NULL OR available_from < available_until",
    )

    op.add_column(
        "assessment_exam_exits",
        sa.Column("tracker_window", sa.Boolean(), nullable=False, server_default=sa.false()),
    )

    op.create_table(
        "assessment_tracker_focus_events",
        _id(),
        _company(),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "device_id", sa.Uuid(), sa.ForeignKey("devices.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("client_event_id", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("shown_at", TS, nullable=False),
        sa.Column("hidden_at", TS, nullable=True),
        sa.Column("created_at", TS, nullable=False),
        sa.UniqueConstraint("device_id", "client_event_id", name="uq_tracker_focus_event_client"),
    )
    op.create_index(
        "ix_assessment_tracker_focus_events_employee",
        "assessment_tracker_focus_events",
        ["employee_id", "shown_at"],
    )

    op.create_table(
        "assessment_company_settings",
        _id(),
        sa.Column(
            "company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False, unique=True
        ),
        sa.Column(
            "own_device_exams", sa.Boolean(), nullable=False, server_default=sa.true()
        ),
        sa.Column("updated_at", TS, nullable=True),
        sa.Column(
            "updated_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )

    # ---- Part 4 ---------------------------------------------------------
    op.add_column("employees", sa.Column("about_me", sa.Text(), nullable=True))
    op.add_column("employees", sa.Column("about_me_updated_at", TS, nullable=True))

    op.create_table(
        "employee_profile_corrections",
        _id(),
        _company(),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("field", sa.String(40), nullable=False),
        sa.Column("requested_value", sa.Text(), nullable=False),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("status", sa.String(12), nullable=False, server_default="open"),
        sa.Column("hr_note", sa.Text(), nullable=True),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("handled_at", TS, nullable=True),
        sa.Column(
            "handled_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.CheckConstraint("status IN ('open','done')", name="ck_profile_corrections_status"),
    )
    op.create_index(
        "ix_employee_profile_corrections_queue",
        "employee_profile_corrections",
        ["company_id", "status", "created_at"],
    )

    # ---- Part 5 ---------------------------------------------------------
    op.create_table(
        "job_descriptions",
        _id(),
        _company(),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("handbook_ref", sa.String(60), nullable=True),
        # Unassigned records only: the name as written in the source file.
        sa.Column("source_name", sa.String(200), nullable=True),
        sa.Column("signed_on_paper_on", sa.Date(), nullable=True),
        sa.Column("signed_marked_at", TS, nullable=True),
        sa.Column(
            "signed_marked_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("updated_at", TS, nullable=False),
    )
    op.create_index(
        "uq_job_descriptions_employee",
        "job_descriptions",
        ["company_id", "employee_id"],
        unique=True,
        postgresql_where=sa.text("employee_id IS NOT NULL"),
        sqlite_where=sa.text("employee_id IS NOT NULL"),
    )

    op.create_table(
        "job_description_versions",
        _id(),
        _company(),
        sa.Column(
            "job_description_id",
            sa.Uuid(),
            sa.ForeignKey("job_descriptions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("number", sa.Integer(), nullable=False),
        # draft | sent | approved | changes_requested | superseded
        sa.Column("state", sa.String(20), nullable=False),
        sa.Column("job_title", sa.String(200), nullable=False),
        sa.Column("department", sa.String(200), nullable=False),
        sa.Column("language", sa.String(8), nullable=False, server_default="en"),
        sa.Column("effective_date", sa.Date(), nullable=True),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column(
            "update_job_title", sa.Boolean(), nullable=False, server_default=sa.true()
        ),
        sa.Column("what_changed", sa.Text(), nullable=True),
        sa.Column("based_on_version_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", TS, nullable=False),
        sa.Column(
            "created_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("updated_at", TS, nullable=False),
        sa.Column("sent_at", TS, nullable=True),
        sa.Column(
            "sent_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("viewed_at", TS, nullable=True),
        sa.Column("reminder_sent_at", TS, nullable=True),
        sa.Column("responded_at", TS, nullable=True),
        sa.Column("approved_at", TS, nullable=True),
        sa.Column("approved_content_hash", sa.String(64), nullable=True),
        sa.Column(
            "approved_device_id",
            sa.Uuid(),
            sa.ForeignKey("devices.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("approved_via", sa.String(12), nullable=True),
        sa.Column("approved_app_version", sa.String(80), nullable=True),
        sa.Column("pdf_storage_key", sa.String(200), nullable=True),
        sa.UniqueConstraint("job_description_id", "number", name="uq_job_description_version"),
        sa.CheckConstraint(
            "state IN ('draft','sent','approved','changes_requested','superseded')",
            name="ck_job_description_versions_state",
        ),
    )
    op.create_index(
        "ix_job_description_versions_state",
        "job_description_versions",
        ["company_id", "state", "sent_at"],
    )

    op.create_table(
        "job_description_requests",
        _id(),
        _company(),
        sa.Column(
            "job_description_id",
            sa.Uuid(),
            sa.ForeignKey("job_descriptions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "version_id",
            sa.Uuid(),
            sa.ForeignKey("job_description_versions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # changes (on a Sent version) | edit (on the approved one)
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False),
        sa.Column("section", sa.String(200), nullable=True),
        sa.Column("status", sa.String(12), nullable=False, server_default="open"),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("handled_at", TS, nullable=True),
        sa.Column(
            "handled_by_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.CheckConstraint("kind IN ('changes','edit')", name="ck_job_description_requests_kind"),
        sa.CheckConstraint("status IN ('open','done')", name="ck_job_description_requests_status"),
    )
    op.create_index(
        "ix_job_description_requests_queue",
        "job_description_requests",
        ["company_id", "status", "created_at"],
    )

    op.create_table(
        "job_description_events",
        _id(),
        _company(),
        sa.Column(
            "job_description_id",
            sa.Uuid(),
            sa.ForeignKey("job_descriptions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "version_id",
            sa.Uuid(),
            sa.ForeignKey("job_description_versions.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("event", sa.String(30), nullable=False),
        sa.Column(
            "actor_admin_user_id",
            sa.Uuid(),
            sa.ForeignKey("admin_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "actor_employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("detail", sa.JSON(), nullable=True),
        sa.Column("created_at", TS, nullable=False),
    )
    op.create_index(
        "ix_job_description_events_jd",
        "job_description_events",
        ["job_description_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_job_description_events_jd", table_name="job_description_events")
    op.drop_table("job_description_events")
    op.drop_index("ix_job_description_requests_queue", table_name="job_description_requests")
    op.drop_table("job_description_requests")
    op.drop_index("ix_job_description_versions_state", table_name="job_description_versions")
    op.drop_table("job_description_versions")
    op.drop_index("uq_job_descriptions_employee", table_name="job_descriptions")
    op.drop_table("job_descriptions")
    op.drop_index(
        "ix_employee_profile_corrections_queue", table_name="employee_profile_corrections"
    )
    op.drop_table("employee_profile_corrections")
    op.drop_column("employees", "about_me_updated_at")
    op.drop_column("employees", "about_me")
    op.drop_table("assessment_company_settings")
    op.drop_index(
        "ix_assessment_tracker_focus_events_employee",
        table_name="assessment_tracker_focus_events",
    )
    op.drop_table("assessment_tracker_focus_events")
    op.drop_column("assessment_exam_exits", "tracker_window")
    op.drop_constraint(
        "ck_assessment_exam_requests_window", "assessment_exam_requests", type_="check"
    )
    op.drop_column("assessment_exam_requests", "available_until")
    op.drop_column("assessment_exam_requests", "available_from")
    op.drop_column("assessment_exam_station_sessions", "window_key_hash")
    op.drop_column("assessment_exam_station_sessions", "tracker_device_id")
    op.drop_column("assessment_exam_station_sessions", "access")
    op.drop_index("ix_assessment_device_tickets_employee", table_name="assessment_device_tickets")
    op.drop_table("assessment_device_tickets")
