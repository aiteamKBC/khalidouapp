from uuid import UUID

from datetime import date, datetime

from sqlalchemy import Boolean, true, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class Employee(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "employees"
    __table_args__ = (
        UniqueConstraint("company_id", "email", name="uq_employees_company_email"),
        UniqueConstraint("company_id", "employee_code", name="uq_employees_company_code"),
    )

    capture_allowed: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true(), nullable=False)
    capture_revision: Mapped[str | None] = mapped_column(String(36))
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(320), nullable=False, index=True)
    employee_code: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    job_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Canonical professional metadata, shared by HR and assessment consumers.
    primary_team_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("teams.id", ondelete="SET NULL"), nullable=True, index=True
    )
    professional_specialization: Mapped[str | None] = mapped_column(String(40), nullable=True)
    professional_seniority: Mapped[str | None] = mapped_column(String(20), nullable=True)
    professional_stack: Mapped[str | None] = mapped_column(String(120), nullable=True)
    professional_revision: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    professional_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Khaliduo's workspace is operated in Egypt by default.  Employees can
    # still choose another IANA timezone from their profile when needed.
    timezone: Mapped[str] = mapped_column(String(80), nullable=False, default="Africa/Cairo")
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="active")
    weekly_capacity_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=2400)
    portal_password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    portal_last_login_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    portal_last_login_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    portal_last_user_agent: Mapped[str | None] = mapped_column(String(512), nullable=True)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status_before_archive: Mapped[str | None] = mapped_column(String(50), nullable=True)
    # Offboarding details for fired/resigned employees. ``last_working_day`` is
    # inclusive: payroll and attendance never count a day after it.
    archive_reason: Mapped[str | None] = mapped_column(String(20), nullable=True)
    last_working_day: Mapped[date | None] = mapped_column(Date, nullable=True)
    archived_by_admin_user_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    annual_leave_days: Mapped[int] = mapped_column(Integer, nullable=False, default=21)
    # Spec 022: the employee's own short text on his Profile (max 1,000 chars), visible to HR.
    about_me: Mapped[str | None] = mapped_column(Text, nullable=True)
    about_me_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    company = relationship("Company", back_populates="employees")
    devices = relationship("Device", back_populates="employee")
    work_profile = relationship(
        "EmployeeWorkProfile",
        back_populates="employee",
        uselist=False,
        cascade="all, delete-orphan",
    )
