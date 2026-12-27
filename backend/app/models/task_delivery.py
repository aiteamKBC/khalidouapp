"""Agreed task rewards and append-only point entries, separate from attendance."""

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class TaskDelivery(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "task_deliveries"
    __table_args__ = (
        UniqueConstraint("task_id", name="uq_task_delivery_task"),
        CheckConstraint("base_points > 0", name="ck_delivery_positive_points"),
        CheckConstraint(
            "mode IN ('direct','selected_auction','team_auction')", name="ck_delivery_mode"
        ),
        CheckConstraint(
            "creativity_mode IN ('none','required','bonus')", name="ck_delivery_creativity"
        ),
        CheckConstraint("bonus_percent BETWEEN 0 AND 20", name="ck_delivery_bonus"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    mode: Mapped[str] = mapped_column(String(30), default="direct")
    base_points: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    agreed_points: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    allocations: Mapped[list] = mapped_column(JSON, default=list)
    eligible_employee_ids: Mapped[list] = mapped_column(JSON, default=list)
    acceptance_criteria: Mapped[str] = mapped_column(String(4000))
    complexity: Mapped[str] = mapped_column(String(20), default="medium")
    creativity_mode: Mapped[str] = mapped_column(String(20), default="none")
    creativity_criteria: Mapped[str | None] = mapped_column(String(2000))
    auction_round: Mapped[int] = mapped_column(Integer, default=1)
    auction_state: Mapped[str] = mapped_column(String(20), default="not_applicable", index=True)
    closes_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    awarded_bid_id: Mapped[UUID | None] = mapped_column(nullable=True)
    selection_note: Mapped[str | None] = mapped_column(String(2000))
    submitted_evidence: Mapped[str | None] = mapped_column(String(6000))
    submission_revision: Mapped[int] = mapped_column(Integer, default=0)
    tested_revision: Mapped[int | None] = mapped_column(Integer)
    tested_by_admin_id: Mapped[UUID | None] = mapped_column(ForeignKey("admin_users.id"))
    test_note: Mapped[str | None] = mapped_column(String(4000))
    creativity_passed: Mapped[bool | None] = mapped_column()
    bonus_percent: Mapped[int] = mapped_column(Integer, default=0)
    bonus_note: Mapped[str | None] = mapped_column(String(2000))
    posted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    configured_by_admin_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))


class TaskBid(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "task_bids"
    __table_args__ = (
        UniqueConstraint("delivery_id", "round", "employee_id", name="uq_task_bid_employee_round"),
        CheckConstraint("points > 0", name="ck_task_bid_positive"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    delivery_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_deliveries.id", ondelete="CASCADE"), index=True
    )
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    round: Mapped[int] = mapped_column(Integer)
    points: Mapped[int] = mapped_column(Integer)
    note: Mapped[str | None] = mapped_column(String(2000))
    active: Mapped[bool] = mapped_column(default=True)
    price_submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class TaskPointEntry(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "task_point_entries"
    __table_args__ = (
        UniqueConstraint("task_id", "employee_id", "entry_key", name="uq_task_point_entry_key"),
        Index("ix_task_point_entries_house_employee", "house_id", "employee_id"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    # The auction house that gave these points (spec 023). Empty for the old project tasks.
    house_id: Mapped[UUID | None] = mapped_column(ForeignKey("auction_houses.id"), nullable=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    entry_key: Mapped[str] = mapped_column(String(120))
    reason: Mapped[str] = mapped_column(String(2000))
    admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
