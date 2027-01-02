from datetime import datetime
from uuid import UUID

from decimal import Decimal

from sqlalchemy import (
    SmallInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class HciInstrument(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_instruments"
    __table_args__ = (
        UniqueConstraint("company_id", "code", name="uq_hci_instrument_code"),
        CheckConstraint("level is null or level between 1 and 6", name="ck_hci_instrument_level"),
        CheckConstraint("pass_mark >= 0 and pass_mark <= 10", name="ck_hci_instrument_pass_mark"),
        CheckConstraint(
            "approval_mode in ('none','leader','hr','leader_then_hr')",
            name="ck_hci_instrument_approval_mode",
        ),
        CheckConstraint(
            "result_release in ('automatic','hr_review')", name="ck_hci_instrument_result_release"
        ),
        CheckConstraint(
            "family is null or family in ('company','person')", name="ck_hci_instrument_family"
        ),
        CheckConstraint(
            "family_group is null or family_group in ('profile','checkin')",
            name="ck_hci_instrument_family_group",
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    code: Mapped[str] = mapped_column(String(40))
    title: Mapped[str] = mapped_column(String(240))
    module: Mapped[str] = mapped_column(String(2))
    classification: Mapped[str] = mapped_column(String(24))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    # Spec 013 authoring metadata. NULL subject/level = an unlevelled paper.
    subject_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_subjects.id"), nullable=True, index=True
    )
    level: Mapped[int | None] = mapped_column(Integer, nullable=True)
    pass_mark: Mapped[Decimal] = mapped_column(Numeric(3, 1), default=Decimal("8.0"))
    # exam = registered exam device only; open = employee's own device.
    track: Mapped[str] = mapped_column(String(8), default="open")
    # exam | reasoning | conduct | questionnaire | staff_survey | checkin | wellbeing
    assessment_kind: Mapped[str] = mapped_column(String(20), default="questionnaire")
    time_limit_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    languages: Mapped[list] = mapped_column(JSON, default=lambda: ["en"])
    marker_mode: Mapped[str] = mapped_column(String(8), default="auto")  # auto | mixed | human
    marker_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    # The writer. A leader may edit only his own tests and is never assigned them.
    author_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True, index=True
    )
    copied_from_instrument_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_instruments.id"), nullable=True
    )
    # Owner request 13 Dec (part C4), per test. approval_mode:
    # none | leader | hr | leader_then_hr (a team with no leader skips the leader).
    approval_mode: Mapped[str] = mapped_column(String(16), default="leader_then_hr")
    level_order: Mapped[bool] = mapped_column(Boolean, default=True)
    max_attempts: Mapped[int | None] = mapped_column(Integer, nullable=True)
    retake_wait_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    prerequisite_instrument_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_instruments.id", name="fk_hci_instruments_prerequisite_instrument_id"),
        nullable=True,
    )
    result_release: Mapped[str] = mapped_column(String(12), default="automatic")  # | hr_review
    # Spec 020: whether the person answering sees section names. On by default
    # for exam, reasoning and conduct; off for the questionnaire kinds.
    show_sections: Mapped[bool] = mapped_column(Boolean, default=False)
    # Spec 021: exits from the exam page allowed before the exam is submitted
    # automatically (1 to 10). None = count only, never submit.
    exam_exit_limit: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    # Spec 024: which family a questionnaire belongs to, set by HR per test.
    # company = about the company; person = about the person. NULL = not a questionnaire.
    family: Mapped[str | None] = mapped_column(String(8), nullable=True)
    # Inside the person family: profile | checkin.
    family_group: Mapped[str | None] = mapped_column(String(8), nullable=True)
    # Never sent to the AI or commented on (well-being, turnover intention).
    ai_excluded: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    # {direction, line, topics}: what a high score means in the monthly report
    # (app.domain.assessments.report_figures). NULL = the defaults of its family.
    report_settings: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class HciContentVersion(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_content_versions"
    __table_args__ = (
        UniqueConstraint("instrument_id", "sequence", name="uq_hci_content_sequence"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    instrument_id: Mapped[UUID] = mapped_column(ForeignKey("hci_instruments.id"), index=True)
    sequence: Mapped[int] = mapped_column(Integer)
    label: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(20), default="draft")
    source_metadata: Mapped[dict] = mapped_column(JSON, default=dict)
    items: Mapped[list] = mapped_column(JSON, default=list, deferred=True, deferred_raiseload=True)
    item_count: Mapped[int] = mapped_column(Integer, default=0)
    assessor_ready: Mapped[bool] = mapped_column(Boolean, default=False)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    reviewed_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    approval_reference: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    review_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    content_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class HciAssessorMaterial(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_assessor_materials"
    __table_args__ = (UniqueConstraint("version_id", name="uq_hci_assessor_version"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    version_id: Mapped[UUID] = mapped_column(ForeignKey("hci_content_versions.id"), index=True)
    encrypted_payload: Mapped[str] = mapped_column(Text, deferred=True, deferred_raiseload=True)
    updated_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))


class HciContentAsset(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_content_assets"
    __table_args__ = (
        UniqueConstraint("company_id", "instrument_id", "sha256", name="uq_hci_asset_content"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    instrument_id: Mapped[UUID] = mapped_column(ForeignKey("hci_instruments.id"), index=True)
    storage_key: Mapped[str] = mapped_column(String(240), unique=True)
    original_name: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(40))
    byte_size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
