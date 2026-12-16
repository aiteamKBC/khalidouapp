"""Spec 022: job descriptions and profile corrections.

Who can see a job description: the employee himself, HR and general admin.
Never team leaders, teammates or candidates; enforce in the services.
Job description text is never written to logs or the audit log.
See migration 20261219_000092 and specs/022-tracker-profile-jd/contracts.md.
"""

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import UUIDPrimaryKeyMixin

JD_STATES = ("draft", "sent", "approved", "changes_requested", "superseded")


class EmployeeProfileCorrection(UUIDPrimaryKeyMixin, Base):
    """"Request a correction" from the employee's Profile; HR marks it done."""

    __tablename__ = "employee_profile_corrections"
    __table_args__ = (
        CheckConstraint("status IN ('open','done')", name="ck_profile_corrections_status"),
        Index("ix_employee_profile_corrections_queue", "company_id", "status", "created_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    field: Mapped[str] = mapped_column(String(40))
    requested_value: Mapped[str] = mapped_column(Text)
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="open", server_default="open")
    hr_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    handled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    handled_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )


class JobDescription(UUIDPrimaryKeyMixin, Base):
    """One per employee (employee_id NULL = Unassigned, waiting to be attached)."""

    __tablename__ = "job_descriptions"
    __table_args__ = (
        Index(
            "uq_job_descriptions_employee",
            "company_id",
            "employee_id",
            unique=True,
            postgresql_where=text("employee_id IS NOT NULL"),
            sqlite_where=text("employee_id IS NOT NULL"),
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    employee_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("employees.id", ondelete="SET NULL"), nullable=True
    )
    handbook_ref: Mapped[str | None] = mapped_column(String(60), nullable=True)
    source_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    signed_on_paper_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    signed_marked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    signed_marked_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    created_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class JobDescriptionVersion(UUIDPrimaryKeyMixin, Base):
    """A numbered version. ``content`` is structured (see contracts.md);
    ``content_hash`` is sha256 of its canonical JSON. Exactly one version per
    job description is in force: the latest ``approved``."""

    __tablename__ = "job_description_versions"
    __table_args__ = (
        UniqueConstraint("job_description_id", "number", name="uq_job_description_version"),
        CheckConstraint(
            "state IN ('draft','sent','approved','changes_requested','superseded')",
            name="ck_job_description_versions_state",
        ),
        Index("ix_job_description_versions_state", "company_id", "state", "sent_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    job_description_id: Mapped[UUID] = mapped_column(
        ForeignKey("job_descriptions.id", ondelete="CASCADE")
    )
    number: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(20))
    job_title: Mapped[str] = mapped_column(String(200))
    department: Mapped[str] = mapped_column(String(200))
    language: Mapped[str] = mapped_column(String(8), default="en", server_default="en")
    effective_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    content: Mapped[dict] = mapped_column(JSON)
    content_hash: Mapped[str] = mapped_column(String(64))
    update_job_title: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    what_changed: Mapped[str | None] = mapped_column(Text, nullable=True)
    based_on_version_id: Mapped[UUID | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sent_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    viewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reminder_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_content_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    approved_device_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True
    )
    approved_via: Mapped[str | None] = mapped_column(String(12), nullable=True)
    approved_app_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    pdf_storage_key: Mapped[str | None] = mapped_column(String(200), nullable=True)


class JobDescriptionRequest(UUIDPrimaryKeyMixin, Base):
    """The employee's "Request changes" (on a Sent version) or "Request an
    edit" (on the approved one). HR handles it from the queue."""

    __tablename__ = "job_description_requests"
    __table_args__ = (
        CheckConstraint("kind IN ('changes','edit')", name="ck_job_description_requests_kind"),
        CheckConstraint("status IN ('open','done')", name="ck_job_description_requests_status"),
        Index("ix_job_description_requests_queue", "company_id", "status", "created_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    job_description_id: Mapped[UUID] = mapped_column(
        ForeignKey("job_descriptions.id", ondelete="CASCADE")
    )
    version_id: Mapped[UUID] = mapped_column(
        ForeignKey("job_description_versions.id", ondelete="CASCADE")
    )
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(12))
    comment: Mapped[str] = mapped_column(Text)
    section: Mapped[str | None] = mapped_column(String(200), nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="open", server_default="open")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    handled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    handled_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )


class JobDescriptionEvent(UUIDPrimaryKeyMixin, Base):
    """Timeline: created, sent, viewed, approved, changes_requested, edited,
    resent, edit_requested, withdrawn, signed_on_paper, attached, title_updated."""

    __tablename__ = "job_description_events"
    __table_args__ = (Index("ix_job_description_events_jd", "job_description_id", "created_at"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    job_description_id: Mapped[UUID] = mapped_column(
        ForeignKey("job_descriptions.id", ondelete="CASCADE")
    )
    version_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("job_description_versions.id", ondelete="CASCADE"), nullable=True
    )
    event: Mapped[str] = mapped_column(String(30))
    actor_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    actor_employee_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("employees.id", ondelete="SET NULL"), nullable=True
    )
    detail: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
