"""Append-only point entries, separate from attendance."""

from decimal import Decimal
from uuid import UUID

from sqlalchemy import (
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class TaskPointEntry(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "task_point_entries"
    __table_args__ = (
        UniqueConstraint("task_id", "employee_id", "entry_key", name="uq_task_point_entry_key"),
        Index("ix_task_point_entries_house_employee", "house_id", "employee_id"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    # The auction house that gave these points (spec 023).
    house_id: Mapped[UUID | None] = mapped_column(ForeignKey("auction_houses.id"), nullable=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    entry_key: Mapped[str] = mapped_column(String(120))
    reason: Mapped[str] = mapped_column(String(2000))
    admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
