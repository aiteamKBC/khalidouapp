"""Spec 024: questionnaire schedules, monthly snapshots and AI analyses.

Contract: specs/024-questionnaires/contracts.md.

Anonymity-ready split: ``AssessmentPeriodScore`` is the only table that ties a
person to a month's scores (sealed). ``AssessmentPeriodFigure`` and
``AssessmentPeriodParticipation`` hold company and team aggregates with no
person reference, so they survive when a test stops being answered by name.
"""

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


# ---- phase 1: schedules --------------------------------------------------------------


class AssessmentSchedule(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A named monthly schedule. Its tests are assignment rules (``schedule_id``).

    The schedule owns the audience, window and months; the rule engine delivers.
    """

    __tablename__ = "assessment_schedules"
    __table_args__ = (
        UniqueConstraint("company_id", "request_key", name="uq_assessment_schedule_request"),
        CheckConstraint("open_day between 1 and 28", name="ck_assessment_schedule_open_day"),
        CheckConstraint("open_days between 1 and 27", name="ck_assessment_schedule_open_days"),
        CheckConstraint("repeat in ('once','every_months')", name="ck_assessment_schedule_repeat"),
        CheckConstraint(
            "status in ('active','paused','ended')", name="ck_assessment_schedule_status"
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    audience: Mapped[dict] = mapped_column(JSON)
    open_day: Mapped[int] = mapped_column(Integer)
    open_days: Mapped[int] = mapped_column(Integer)
    repeat: Mapped[str] = mapped_column(String(16), default="once")
    repeat_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # First day of the month, in the company timezone.
    first_month: Mapped[date] = mapped_column(Date)
    last_month: Mapped[date | None] = mapped_column(Date, nullable=True)
    remind_days_before: Mapped[int | None] = mapped_column(Integer, nullable=True)
    remind_overdue: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(10), default="active")
    request_key: Mapped[str] = mapped_column(String(80))
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    updated_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    revision: Mapped[int] = mapped_column(Integer, default=1)


# ---- phase 2: monthly snapshots --------------------------------------------------------


class AssessmentPeriod(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One calendar month (company timezone). ``frozen_at`` set = figures are final."""

    __tablename__ = "assessment_periods"
    __table_args__ = (UniqueConstraint("company_id", "period", name="uq_assessment_period"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    period: Mapped[date] = mapped_column(Date)
    computed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # A submission whose snapshot could not be written asks the worker to recompute.
    needs_recompute: Mapped[bool] = mapped_column(Boolean, default=False)
    frozen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AssessmentPeriodScore(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The latest submitted attempt of one person, test and month.

    ``encrypted_scores`` is sealed (``app.core.hci_private.seal``, purpose
    ``period_scores``, record = this row's id):
    ``{"dimensions": {name: {"score", "scale_min", "scale_max"}}}``. Never answers.
    """

    __tablename__ = "assessment_period_scores"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "period",
            "instrument_id",
            "employee_id",
            name="uq_assessment_period_score",
        ),
        Index("ix_assessment_period_scores_person", "employee_id", "period"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    period: Mapped[date] = mapped_column(Date)
    instrument_id: Mapped[UUID] = mapped_column(ForeignKey("hci_instruments.id"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    attempt_id: Mapped[UUID] = mapped_column(
        ForeignKey("hci_assignments.id", ondelete="CASCADE"), index=True
    )
    # The team at the time of answering; None = "No team".
    team_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("teams.id", ondelete="SET NULL"), nullable=True
    )
    team_name: Mapped[str] = mapped_column(String(240), default="")
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # Subset of ["too_fast", "same_answer"]; empty = no concern.
    quality_flags: Mapped[list] = mapped_column(JSON, default=list)
    encrypted_scores: Mapped[str] = mapped_column(Text)


class AssessmentPeriodFigure(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Aggregate of one dimension for the company or one team. Holds no person."""

    __tablename__ = "assessment_period_figures"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "period",
            "instrument_id",
            "scope_key",
            "dimension",
            "variant",
            name="uq_assessment_period_figure",
        ),
        CheckConstraint("variant in ('all','clean')", name="ck_assessment_period_figure_variant"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    period: Mapped[date] = mapped_column(Date)
    instrument_id: Mapped[UUID] = mapped_column(ForeignKey("hci_instruments.id"))
    # "company" | "no_team" | the team's id as text (unique even where team_id is NULL).
    scope_key: Mapped[str] = mapped_column(String(36))
    team_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("teams.id", ondelete="SET NULL"), nullable=True
    )
    team_name: Mapped[str] = mapped_column(String(240), default="")
    dimension: Mapped[str] = mapped_column(String(160))
    # all = every answer; clean = without answers that carry a quality flag.
    variant: Mapped[str] = mapped_column(String(8))
    mean: Mapped[Decimal | None] = mapped_column(Numeric(6, 3), nullable=True)
    answer_count: Mapped[int] = mapped_column(Integer, default=0)
    low_count: Mapped[int] = mapped_column(Integer, default=0)
    middle_count: Mapped[int] = mapped_column(Integer, default=0)
    high_count: Mapped[int] = mapped_column(Integer, default=0)
    scale_min: Mapped[Decimal] = mapped_column(Numeric(5, 1), default=Decimal("1"))
    scale_max: Mapped[Decimal] = mapped_column(Numeric(5, 1), default=Decimal("10"))


class AssessmentPeriodParticipation(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Counts per test and team (or company) for a month. Never who."""

    __tablename__ = "assessment_period_participation"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "period",
            "instrument_id",
            "scope_key",
            name="uq_assessment_period_participation",
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    period: Mapped[date] = mapped_column(Date)
    instrument_id: Mapped[UUID] = mapped_column(ForeignKey("hci_instruments.id"))
    scope_key: Mapped[str] = mapped_column(String(36))
    team_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("teams.id", ondelete="SET NULL"), nullable=True
    )
    team_name: Mapped[str] = mapped_column(String(240), default="")
    assigned_count: Mapped[int] = mapped_column(Integer, default=0)
    submitted_count: Mapped[int] = mapped_column(Integer, default=0)
    flagged_count: Mapped[int] = mapped_column(Integer, default=0)


# ---- phases 3 and 5: AI readings of aggregates ---------------------------------------------


class AssessmentPeriodReading(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """An AI reading of aggregate figures only (company month, team month, team mix)."""

    __tablename__ = "assessment_period_readings"
    __table_args__ = (
        Index("ix_assessment_period_readings_lookup", "company_id", "period", "kind", "scope_key"),
        CheckConstraint(
            "kind in ('company_month','team_month','team_mix')",
            name="ck_assessment_period_reading_kind",
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    period: Mapped[date] = mapped_column(Date)
    compare_period: Mapped[date | None] = mapped_column(Date, nullable=True)
    kind: Mapped[str] = mapped_column(String(16))
    scope_key: Mapped[str] = mapped_column(String(36))
    team_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("teams.id", ondelete="SET NULL"), nullable=True
    )
    language: Mapped[str] = mapped_column(String(2), default="en")
    # queued | working | ready | error | not_configured
    state: Mapped[str] = mapped_column(String(16), default="queued")
    trigger: Mapped[str] = mapped_column(String(12), default="auto")  # auto | manual
    fingerprint: Mapped[str] = mapped_column(String(64), default="")
    criteria_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    model: Mapped[str] = mapped_column(String(80), default="")
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    generated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    requested_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )


# ---- phase 4: personal analysis and HR-editable criteria --------------------------------------


class AssessmentAiCriteria(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Versioned criteria HR edits: ``personal`` (phase 4) and ``team`` (phase 5)."""

    __tablename__ = "assessment_ai_criteria"
    __table_args__ = (
        UniqueConstraint("company_id", "kind", "version", name="uq_assessment_ai_criteria"),
        CheckConstraint("kind in ('personal','team')", name="ck_assessment_ai_criteria_kind"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    version: Mapped[int] = mapped_column(Integer)
    body: Mapped[str] = mapped_column(Text)
    is_default_reset: Mapped[bool] = mapped_column(Boolean, default=False)
    author_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))


class AssessmentPersonalAnalysis(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The AI analysis the person, HR and General Admin all read. Same text.

    ``encrypted_result`` is sealed (purpose ``personal_analysis``, record = this
    row's id): ``{"bodies": {"en"|"ar": body}}``. Prompts and replies are never
    stored or logged raw. ``error_code`` is a short safe code.
    """

    __tablename__ = "assessment_personal_analyses"
    __table_args__ = (
        Index("ix_assessment_personal_analyses_person", "employee_id", "created_at"),
        Index(
            "uq_assessment_personal_analysis_waiting",
            "employee_id",
            unique=True,
            postgresql_where=text("state = 'queued'"),
            sqlite_where=text("state = 'queued'"),
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    period: Mapped[date] = mapped_column(Date)
    # queued | working | ready | error | not_configured
    state: Mapped[str] = mapped_column(String(16), default="queued")
    trigger: Mapped[str] = mapped_column(String(12), default="submit")  # submit | hr
    language: Mapped[str] = mapped_column(String(4), default="en")  # en | ar | both
    criteria_version: Mapped[int] = mapped_column(Integer, default=0)  # 0 = shipped default
    fingerprint: Mapped[str] = mapped_column(String(64), default="")
    model: Mapped[str] = mapped_column(String(80), default="")
    encrypted_result: Mapped[str | None] = mapped_column(Text, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    generated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    requested_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
