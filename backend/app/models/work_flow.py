"""House-scoped capabilities and revision-bound work intake."""

from datetime import datetime
from uuid import UUID
from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class WorkspaceRole(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Reusable limited administrator permissions, scoped to one organization."""
    __tablename__ = "workspace_roles"
    __table_args__ = (UniqueConstraint("company_id", "slug", name="uq_workspace_role_name"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    name: Mapped[str] = mapped_column(String(70))
    slug: Mapped[str] = mapped_column(String(210))
    propose: Mapped[bool] = mapped_column(Boolean)
    test: Mapped[bool] = mapped_column(Boolean)
    notices: Mapped[bool] = mapped_column(Boolean)


class WorkGrant(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "work_grants"
    __table_args__ = (
        UniqueConstraint("house_id", "employee_id", name="uq_work_grant"),
        Index("ix_work_person", "company_id", "employee_id", "house_id"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    house_id: Mapped[UUID] = mapped_column(ForeignKey("auction_houses.id", ondelete="CASCADE"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    role: Mapped[str] = mapped_column(String(70))
    workspace_role_id: Mapped[UUID | None] = mapped_column(ForeignKey("workspace_roles.id"), index=True)
    propose: Mapped[bool] = mapped_column(Boolean, default=False)
    test: Mapped[bool] = mapped_column(Boolean, default=False)
    triage: Mapped[bool] = mapped_column(Boolean, default=False)
    assign_self: Mapped[bool] = mapped_column(Boolean, default=False)
    approve: Mapped[bool] = mapped_column(Boolean, default=False)
    approve_self: Mapped[bool] = mapped_column(Boolean, default=False)


class WorkRequest(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "work_requests"
    __table_args__ = (
        UniqueConstraint("company_id", "source", "source_key", name="uq_work_request_source"),
        Index("ix_work_inbox", "company_id", "house_id", "state", "created_at"),
        Index("ix_work_mine", "company_id", "employee_id", "created_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    house_id: Mapped[UUID] = mapped_column(ForeignKey("auction_houses.id"))
    employee_id: Mapped[UUID | None] = mapped_column(ForeignKey("employees.id"))
    source: Mapped[str] = mapped_column(String(16))
    source_key: Mapped[str] = mapped_column(String(100))
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    state: Mapped[str] = mapped_column(String(30), default="new")
    reason: Mapped[str | None] = mapped_column(String(1500))
    task_id: Mapped[UUID | None] = mapped_column(ForeignKey("tasks.id"), unique=True)
    decided_by: Mapped[UUID | None] = mapped_column(ForeignKey("admin_users.id"))
    retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(default=0)


class WorkCheck(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "work_checks"
    __table_args__ = (
        Index("ix_work_test_queue", "company_id", "employee_id", "state"),
        Index("ix_work_test_version", "submission_id", "state"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    house_id: Mapped[UUID] = mapped_column(ForeignKey("auction_houses.id"))
    submission_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_submissions.id", ondelete="CASCADE")
    )
    assigned_by: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"))
    state: Mapped[str] = mapped_column(String(20), default="waiting")
    note: Mapped[str | None] = mapped_column(String(1500))
