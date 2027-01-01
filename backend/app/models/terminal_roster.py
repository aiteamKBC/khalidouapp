"""One roster per company with explicit one-to-one employee links."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, Index, String, UniqueConstraint, false, true
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import UUIDPrimaryKeyMixin


class TerminalRoster(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "terminal_rosters"

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), unique=True)
    issued_by: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    grant_digest: Mapped[str] = mapped_column(String(128), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    imported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    request_id: Mapped[UUID | None]
    count: Mapped[int] = mapped_column(default=0)
    terminal_tag: Mapped[str | None] = mapped_column(String(64))


class TerminalRosterPerson(Base):
    __tablename__ = "terminal_roster_people"

    roster_id: Mapped[UUID] = mapped_column(ForeignKey("terminal_rosters.id"), primary_key=True)
    number: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    employee_id: Mapped[UUID | None] = mapped_column(ForeignKey("employees.id"), unique=True)
    present: Mapped[bool] = mapped_column(server_default=true())
    label: Mapped[str | None] = mapped_column(String(32))
    previous_name: Mapped[str | None] = mapped_column(String(100))
    change_kind: Mapped[str | None] = mapped_column(String(16))
    change_token: Mapped[UUID | None]
    changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    eligible_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=False))


class TerminalProfileLabel(Base):
    __tablename__ = "terminal_profile_labels"
    employee_id: Mapped[UUID] = mapped_column(
        ForeignKey("employees.id", ondelete="CASCADE"), primary_key=True
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    label: Mapped[str] = mapped_column(String(32))


class TerminalPair(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "terminal_pairs"
    __table_args__ = (UniqueConstraint("company_id", "active"),)

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    terminal_tag: Mapped[str] = mapped_column(String(64))
    token_digest: Mapped[str] = mapped_column(String(128), unique=True)
    code_digest: Mapped[str | None] = mapped_column(String(128), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    active: Mapped[bool | None]
    # Only the primary has active=True. A linked standby is neither a
    # pending code nor a second primary (the existing unique key stays intact).
    backup_for: Mapped[UUID | None] = mapped_column(index=True)
    supports_lease: Mapped[bool] = mapped_column(server_default=false())
    reader_id: Mapped[UUID | None]
    lease_id: Mapped[UUID | None]
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    priority_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_by: Mapped[UUID | None] = mapped_column(ForeignKey("admin_users.id"))
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_delivery_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_device_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=False))
    directory_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    refresh_directory: Mapped[bool] = mapped_column(server_default=true())
    mode: Mapped[str] = mapped_column(String(20), default="waiting")


class TerminalEvent(Base):
    """Raw device time in Cairo. Never updates a work session or payroll."""

    __tablename__ = "terminal_events"
    __table_args__ = (
        Index("ix_terminal_event_dates", "roster_id", "occurred_at"),
        Index("ix_terminal_event_owner", "roster_id", "employee_id", "occurred_at"),
    )
    employee_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("employees.id", ondelete="SET NULL")
    )
    origin: Mapped[str] = mapped_column(String(16), server_default="terminal")
    is_repeat: Mapped[bool] = mapped_column(server_default=false())
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    roster_id: Mapped[UUID] = mapped_column(ForeignKey("terminal_rosters.id"), primary_key=True)
    number: Mapped[str] = mapped_column(String(32), primary_key=True)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=False), primary_key=True)
    kind: Mapped[int] = mapped_column(primary_key=True)
