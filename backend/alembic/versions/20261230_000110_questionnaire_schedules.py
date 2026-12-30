"""Spec 024 phase 1: named questionnaire schedules, test families, well-being care details."""

import sqlalchemy as sa
from alembic import op

revision = "20261230_000110"
down_revision = "20261220_000093"
branch_labels = None
depends_on = None

instruments = sa.table(
    "hci_instruments",
    sa.column("code", sa.String),
    sa.column("assessment_kind", sa.String),
    sa.column("family", sa.String),
    sa.column("family_group", sa.String),
    sa.column("ai_excluded", sa.Boolean),
)
# Exams, reasoning and conduct papers never have a family, whatever their code.
questionnaire = instruments.c.assessment_kind.not_in(("exam", "reasoning", "conduct"))


def upgrade() -> None:
    # Wait at most 5 seconds for a busy table, then fail and roll back; never hang the API.
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.create_table(
        "assessment_schedules",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("audience", sa.JSON(), nullable=False),
        sa.Column("open_day", sa.Integer(), nullable=False),
        sa.Column("open_days", sa.Integer(), nullable=False),
        sa.Column("repeat", sa.String(length=16), nullable=False),
        sa.Column("repeat_months", sa.Integer(), nullable=True),
        sa.Column("first_month", sa.Date(), nullable=False),
        sa.Column("last_month", sa.Date(), nullable=True),
        sa.Column("remind_days_before", sa.Integer(), nullable=True),
        sa.Column("remind_overdue", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("request_key", sa.String(length=80), nullable=False),
        sa.Column("created_by_admin_user_id", sa.Uuid(), nullable=False),
        sa.Column("updated_by_admin_user_id", sa.Uuid(), nullable=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "repeat in ('once','every_months')", name="ck_assessment_schedule_repeat"
        ),
        sa.CheckConstraint(
            "status in ('active','paused','ended')", name="ck_assessment_schedule_status"
        ),
        sa.CheckConstraint("open_day between 1 and 28", name="ck_assessment_schedule_open_day"),
        sa.CheckConstraint("open_days between 1 and 27", name="ck_assessment_schedule_open_days"),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_user_id"],
            ["admin_users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_admin_user_id"],
            ["admin_users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("company_id", "request_key", name="uq_assessment_schedule_request"),
    )
    op.create_index(
        "ix_assessment_schedules_company_id", "assessment_schedules", ["company_id"], unique=False
    )
    op.add_column("assessment_assignment_rules", sa.Column("schedule_id", sa.Uuid(), nullable=True))
    op.add_column(
        "assessment_assignment_rules", sa.Column("title", sa.String(length=240), nullable=True)
    )
    op.create_index(
        "ix_assessment_assignment_rules_schedule_id",
        "assessment_assignment_rules",
        ["schedule_id"],
        unique=False,
    )
    op.create_foreign_key(
        "fk_assessment_assignment_rules_schedule_id",
        "assessment_assignment_rules",
        "assessment_schedules",
        ["schedule_id"],
        ["id"],
    )
    op.add_column(
        "assessment_company_settings",
        sa.Column(
            "care_support_contact", sa.String(length=1000), server_default="", nullable=False
        ),
    )
    op.add_column(
        "assessment_company_settings",
        sa.Column(
            "care_protocol_reference", sa.String(length=1000), server_default="", nullable=False
        ),
    )
    op.add_column("hci_instruments", sa.Column("family", sa.String(length=8), nullable=True))
    op.add_column("hci_instruments", sa.Column("family_group", sa.String(length=8), nullable=True))
    op.add_column(
        "hci_instruments",
        sa.Column("ai_excluded", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.create_check_constraint(
        "ck_hci_instrument_family",
        "hci_instruments",
        "family is null or family in ('company','person')",
    )
    op.create_check_constraint(
        "ck_hci_instrument_family_group",
        "hci_instruments",
        "family_group is null or family_group in ('profile','checkin')",
    )
    # One-time move of the existing tests to their family. After this the setting decides, not the code.
    for codes, family, group in (
        (("JS", "TI", "OJ", "SS", "HRE", "PEOU", "PU"), "company", None),
        (("BFT", "RIA30", "RIA", "ASP", "PCO"), "person", "profile"),
        (("PSY", "RCL", "CPC", "WELLBEING", "MWB"), "person", "checkin"),
    ):
        op.execute(
            instruments.update()
            .where(sa.func.upper(instruments.c.code).in_(codes), questionnaire)
            .values(family=family, family_group=group)
        )
    op.execute(
        instruments.update()
        .where(
            instruments.c.family.is_(None),
            instruments.c.assessment_kind.in_(("checkin", "wellbeing")),
        )
        .values(family="person", family_group="checkin")
    )
    op.execute(
        instruments.update()
        .where(
            questionnaire,
            sa.or_(
                sa.func.upper(instruments.c.code).in_(("TI", "WELLBEING", "MWB")),
                instruments.c.assessment_kind == "wellbeing",
            ),
        )
        .values(ai_excluded=True)
    )


def downgrade() -> None:
    # Wait at most 5 seconds for a busy table, then fail and roll back; never hang the API.
    if op.get_context().dialect.name == "postgresql":
        op.execute("set local lock_timeout = '5s'")
    op.drop_constraint("ck_hci_instrument_family_group", "hci_instruments", type_="check")
    op.drop_constraint("ck_hci_instrument_family", "hci_instruments", type_="check")
    op.drop_column("hci_instruments", "ai_excluded")
    op.drop_column("hci_instruments", "family_group")
    op.drop_column("hci_instruments", "family")
    op.drop_column("assessment_company_settings", "care_protocol_reference")
    op.drop_column("assessment_company_settings", "care_support_contact")
    op.drop_constraint(
        "fk_assessment_assignment_rules_schedule_id",
        "assessment_assignment_rules",
        type_="foreignkey",
    )
    op.drop_index(
        "ix_assessment_assignment_rules_schedule_id", table_name="assessment_assignment_rules"
    )
    op.drop_column("assessment_assignment_rules", "title")
    op.drop_column("assessment_assignment_rules", "schedule_id")
    op.drop_index("ix_assessment_schedules_company_id", table_name="assessment_schedules")
    op.drop_table("assessment_schedules")
