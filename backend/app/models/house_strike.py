"""Spec 023 M6: strikes given by hand and the ban they lead to (contract-m6.md)."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class HouseStrike(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One strike. It counts in every house while ``active``. ``cancelled``: it was a mistake.
    ``reset``: a ban was lifted. Rows are never deleted."""

    __tablename__ = "house_strikes"
    __table_args__ = (
        CheckConstraint("state IN ('active','cancelled','reset')", name="ck_house_strike_state"),
        Index("ix_house_strikes_company_state", "company_id", "state"),
        Index("ix_house_strikes_employee_state", "employee_id", "state"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"))
    # The house whose manager gave it. The strike counts everywhere.
    house_id: Mapped[UUID] = mapped_column(ForeignKey("auction_houses.id"), index=True)
    task_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True
    )
    reason: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    state: Mapped[str] = mapped_column(String(10), default="active")
    given_by_admin_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_by_admin_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    end_reason: Mapped[str | None] = mapped_column(String(2000), nullable=True)


class BiddingBan(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Written with the strike that reached the limit. Only an admin ends it."""

    __tablename__ = "bidding_bans"
    __table_args__ = (
        CheckConstraint("strikes > 0", name="ck_bidding_ban_strikes"),
        Index(
            "uq_bidding_ban_active",
            "employee_id",
            unique=True,
            postgresql_where=text("lifted_at IS NULL"),
            sqlite_where=text("lifted_at IS NULL"),
        ),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"))
    strikes: Mapped[int] = mapped_column(Integer)
    lifted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lifted_by_admin_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    lift_note: Mapped[str | None] = mapped_column(String(2000), nullable=True)
