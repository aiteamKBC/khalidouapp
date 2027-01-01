"""Spec 023 M2: sealed auctions for house tasks. Separate from the old ``task_bids``."""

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

LIVE = text("state IN ('open','closed')")


class TaskAuction(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One round of bidding on one task. The terms are fixed when it is published.

    ``closes_at`` decides whether bids are accepted, not ``state``: the minute job that turns
    ``open`` into ``closed`` and tells the managers may run a little late.
    """

    __tablename__ = "task_auctions"
    __table_args__ = (
        CheckConstraint("state IN ('open','closed','awarded','cancelled')", name="ck_task_auction_state"),
        CheckConstraint("audience IN ('house','teams','people')", name="ck_task_auction_audience"),
        CheckConstraint("kind IN ('single','bulk','split')", name="ck_task_auction_kind"),
        CheckConstraint("min_points IS NULL OR min_points > 0", name="ck_task_auction_minimum"),
        CheckConstraint(
            "max_points IS NULL OR max_points >= COALESCE(min_points, 0.01)",
            name="ck_task_auction_maximum",
        ),
        CheckConstraint("closes_at > opens_at", name="ck_task_auction_times"),
        # One round at a time: the next starts after an award or a cancellation.
        Index(
            "uq_task_auction_live", "task_id", unique=True, postgresql_where=LIVE, sqlite_where=LIVE
        ),
        Index("ix_task_auctions_due", "state", "closes_at"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    house_id: Mapped[UUID] = mapped_column(ForeignKey("auction_houses.id"), index=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    state: Mapped[str] = mapped_column(String(12), default="open")
    kind: Mapped[str] = mapped_column(String(10), default="single", server_default="single")
    # For one unit in a bulk round. A split round has none here: each part has its own.
    min_points: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    max_points: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    # Bulk only: how many are on offer and how many one person may take. No most means all of them.
    units: Mapped[int | None] = mapped_column(Integer, nullable=True)
    least_units: Mapped[int | None] = mapped_column(Integer, nullable=True)
    most_units: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Split only: one total for every part is accepted as a bid.
    whole_bids: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    negotiable: Mapped[bool] = mapped_column(Boolean, default=False)
    # The deadline bidders were shown. An award may move the task's own deadline to the winner's
    # date, which nobody else may learn.
    deadline: Mapped[date | None] = mapped_column(Date, nullable=True)
    audience: Mapped[str] = mapped_column(String(10), default="house")
    # Off: people who can read this house's bids are not among the bidders.
    managers_may_bid: Mapped[bool] = mapped_column(Boolean, default=False)
    opens_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    closes_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # Set once by the minute job, so a reminder is never sent twice. Cleared when time is added.
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_by_admin_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    ended_by_admin_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancel_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)


class AuctionInvite(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A team or person chosen when the audience is narrower than the house."""

    __tablename__ = "auction_invites"
    __table_args__ = (
        CheckConstraint("(team_id IS NULL) <> (employee_id IS NULL)", name="ck_auction_invite_one"),
        UniqueConstraint("auction_id", "team_id", name="uq_auction_invite_team"),
        UniqueConstraint("auction_id", "employee_id", name="uq_auction_invite_employee"),
    )

    auction_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_auctions.id", ondelete="CASCADE"), index=True
    )
    team_id: Mapped[UUID | None] = mapped_column(ForeignKey("teams.id"), nullable=True)
    employee_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("employees.id"), nullable=True, index=True
    )


class HouseBid(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A sealed bid. Only its owner and the house's managers and admins may ever read it."""

    __tablename__ = "house_bids"
    lead_job: Mapped[str | None] = mapped_column(String(500), nullable=True)
    __table_args__ = (
        # One bid, final: a withdrawn bid keeps its row and so its place.
        UniqueConstraint("auction_id", "employee_id", name="uq_house_bid_person"),
        CheckConstraint("points > 0", name="ck_house_bid_points"),
        CheckConstraint("state IN ('sent','withdrawn','won','lost')", name="ck_house_bid_state"),
        CheckConstraint(
            "(units IS NULL AND unit_points IS NULL AND won_units IS NULL)"
            " OR (units > 0 AND unit_points > 0 AND COALESCE(won_units, 1) BETWEEN 1 AND units)",
            name="ck_house_bid_units",
        ),
        Index("ix_house_bids_task_person", "task_id", "employee_id"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    auction_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_auctions.id", ondelete="CASCADE"), index=True
    )
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    # The total: units times their price, all chosen parts together, or the whole task.
    points: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    units: Mapped[int | None] = mapped_column(Integer, nullable=True)
    unit_points: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    # They agreed to the same price for fewer units. None when the house did not ask.
    take_fewer: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    won_units: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # For a single task, a quantity or the whole task. Chosen parts each have their own.
    proposed_deadline: Mapped[date | None] = mapped_column(Date, nullable=True)
    deadline_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    proposal: Mapped[str | None] = mapped_column(String(4000), nullable=True)
    link: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    state: Mapped[str] = mapped_column(String(12), default="sent")
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class HouseBidFile(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Kept apart from task attachments, so no task query can ever list a bidder's file."""

    __tablename__ = "house_bid_files"

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    bid_id: Mapped[UUID] = mapped_column(ForeignKey("house_bids.id", ondelete="CASCADE"), index=True)
    file_name: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str | None] = mapped_column(String(150), nullable=True)
    size_bytes: Mapped[int] = mapped_column(Integer)
    storage_path: Mapped[str] = mapped_column(String(1000))


class BidParticipant(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The immutable share a bidder proposed. A reply is scoped to this bid only."""

    __tablename__ = "house_bid_participants"
    __table_args__ = (
        UniqueConstraint("bid_id", "employee_id", name="uq_bid_participant"),
        CheckConstraint("percent BETWEEN 1 AND 99", name="ck_bid_participant_share"),
        CheckConstraint("state IN ('waiting','accepted','declined')", name="ck_bid_answer"),
        Index("ix_bid_participant_inbox", "employee_id", "state", "bid_id"),
    )
    released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    bid_id: Mapped[UUID] = mapped_column(ForeignKey("house_bids.id", ondelete="CASCADE"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"))
    percent: Mapped[int] = mapped_column(Integer)
    job: Mapped[str] = mapped_column(String(500))
    state: Mapped[str] = mapped_column(String(10), default="waiting")
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class TaskDraftSlot(Base):
    """One paid request reservation, no dictation, roster or provider response."""
    __tablename__ = "task_draft_slots"
    __table_args__ = (
        UniqueConstraint("month", "slot", name="uq_task_draft_month_slot"),
        CheckConstraint("slot BETWEEN 1 AND 800", name="ck_task_draft_slot"),
    )

    request_id: Mapped[UUID] = mapped_column(primary_key=True)
    month: Mapped[str] = mapped_column(String(7))
    slot: Mapped[int] = mapped_column(Integer)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    cost_micros: Mapped[int | None] = mapped_column(Integer, nullable=True)


class TaskWeeklyBrief(Base):
    """One frozen house snapshot per closed Cairo week. No personal data."""
    __tablename__ = "task_weekly_briefs"

    house_id: Mapped[UUID] = mapped_column(
        ForeignKey("auction_houses.id", ondelete="CASCADE"), primary_key=True
    )
    week_end: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    completed: Mapped[int] = mapped_column(Integer)
    changes: Mapped[int] = mapped_column(Integer)
    handed_in: Mapped[int] = mapped_column(Integer)
    advice: Mapped[str | None] = mapped_column(String(20), nullable=True)
