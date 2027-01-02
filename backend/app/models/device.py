from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    false,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base
from app.models.mixins import UUIDPrimaryKeyMixin, utc_now


class Device(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "devices"
    __table_args__ = (
        UniqueConstraint("company_id", "installation_id", name="uq_devices_company_installation"),
        Index(
            "ix_devices_company_employee_last_seen",
            "company_id",
            "employee_id",
            "last_seen_at",
        ),
        # Spec 022: at most one "Exam device" per employee.
        Index(
            "uq_devices_exam_device_employee",
            "employee_id",
            unique=True,
            postgresql_where=text("exam_device_marked_at IS NOT NULL"),
            sqlite_where=text("exam_device_marked_at IS NOT NULL"),
        ),
    )

    capture_ack: Mapped[str | None] = mapped_column(String(36))
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), nullable=False, index=True)
    employee_id: Mapped[UUID] = mapped_column(
        ForeignKey("employees.id"), nullable=False, index=True
    )
    device_name: Mapped[str] = mapped_column(String(255), nullable=False)
    installation_id: Mapped[str] = mapped_column(String(255), nullable=False)
    operating_system: Mapped[str] = mapped_column(String(255), nullable=False)
    agent_version: Mapped[str] = mapped_column(String(50), nullable=False)
    windows_username: Mapped[str | None] = mapped_column(String(255), nullable=True)
    mac_address: Mapped[str | None] = mapped_column(String(32), nullable=True)
    last_ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    timezone: Mapped[str | None] = mapped_column(String(80), nullable=True)
    reported_timezone: Mapped[str | None] = mapped_column(String(80), nullable=True)
    country_code: Mapped[str | None] = mapped_column(String(2), nullable=True)
    timezone_source: Mapped[str | None] = mapped_column(String(40), nullable=True)
    timezone_checked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="active")
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    registered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Spec 022: HR marked this computer as the employee's exam device.
    exam_device_marked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    exam_device_marked_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", name="fk_devices_exam_device_marked_by", ondelete="SET NULL"),
        nullable=True,
    )
    legacy_token_bootstrap_allowed: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )

    employee = relationship("Employee", back_populates="devices")
