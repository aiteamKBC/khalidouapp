"""Spec 023 M4: bulk tasks, split tasks and the pieces cut from them (contract-m4.md)."""

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    false,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class TaskLot(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """What makes a house task bulk, split or a piece of either. An ordinary task has no row.

    A piece is a task like any other: it has its own holder, delivery, acceptance and points.
    ``settled_at`` means every unit or part was decided, so the pieces carry the work and this task
    leaves the board. A split task won whole is never settled: it is held as one card.
    """

    __tablename__ = "task_lots"
    __table_args__ = (
        UniqueConstraint("task_id", name="uq_task_lot_task"),
        # A part is given out once: to a person, or as a new auction of its own.
        UniqueConstraint("part_id", name="uq_task_lot_part"),
        CheckConstraint("kind IN ('single','bulk','split')", name="ck_task_lot_kind"),
        CheckConstraint("units IS NULL OR units > 0", name="ck_task_lot_units"),
        CheckConstraint("kind <> 'bulk' OR units IS NOT NULL", name="ck_task_lot_bulk"),
        CheckConstraint(
            "dropped_units >= 0 AND dropped_units <= COALESCE(units, 0)", name="ck_task_lot_dropped"
        ),
        CheckConstraint("from_task_id IS NULL OR from_task_id <> task_id", name="ck_task_lot_from"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(10), default="single")
    # On offer (bulk), or this person's quantity (a single piece of a bulk task).
    units: Mapped[int | None] = mapped_column(Integer, nullable=True)
    unit_en: Mapped[str | None] = mapped_column(String(60), nullable=True)
    unit_ar: Mapped[str | None] = mapped_column(String(60), nullable=True)
    dropped_units: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    from_task_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), nullable=True, index=True
    )
    part_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("auction_parts.id", ondelete="SET NULL"), nullable=True
    )
    settled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AuctionPart(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One part of a split task, as published in one round. Fixed like the round's other terms."""

    __tablename__ = "auction_parts"
    __table_args__ = (
        UniqueConstraint("auction_id", "position", name="uq_auction_part_position"),
        CheckConstraint("min_points IS NULL OR min_points > 0", name="ck_auction_part_minimum"),
        CheckConstraint(
            "max_points IS NULL OR max_points >= COALESCE(min_points, 0.01)",
            name="ck_auction_part_maximum",
        ),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    auction_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_auctions.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)  # from 1
    title: Mapped[str] = mapped_column(String(255))
    # None means the task's own.
    description: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    deadline: Mapped[date | None] = mapped_column(Date, nullable=True)
    min_points: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    max_points: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    dropped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class HouseBidPart(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One priced part of a sealed bid, as secret as the bid. A bid on the whole task has none."""

    __tablename__ = "house_bid_parts"
    __table_args__ = (
        UniqueConstraint("bid_id", "part_id", name="uq_house_bid_part"),
        CheckConstraint("points > 0", name="ck_house_bid_part_points"),
        Index(
            "uq_house_bid_part_won", "part_id", unique=True,
            postgresql_where=text("won"), sqlite_where=text("won"),
        ),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    bid_id: Mapped[UUID] = mapped_column(ForeignKey("house_bids.id", ondelete="CASCADE"))
    part_id: Mapped[UUID] = mapped_column(
        ForeignKey("auction_parts.id", ondelete="CASCADE"), index=True
    )
    points: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    proposed_deadline: Mapped[date | None] = mapped_column(Date, nullable=True)
    won: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
