"""A review-only MB20 snapshot. No employment or attendance relationship."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, String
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


class TerminalRosterPerson(Base):
    __tablename__ = "terminal_roster_people"

    roster_id: Mapped[UUID] = mapped_column(ForeignKey("terminal_rosters.id"), primary_key=True)
    number: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
