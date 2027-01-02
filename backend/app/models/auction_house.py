"""Spec 023: auction houses, their settings, and direct assignment (M1)."""

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy import false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class AuctionHouse(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "auction_houses"
    __table_args__ = (
        CheckConstraint("name_en IS NOT NULL OR name_ar IS NOT NULL", name="ck_auction_house_name"),
        CheckConstraint("status IN ('active','archived')", name="ck_auction_house_status"),
    )

    restricted_review: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    test_required: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    # One language is enough; readers fall back to the other one.
    name_en: Mapped[str | None] = mapped_column(String(120), nullable=True)
    name_ar: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # Open to every active employee, including teams created later.
    everyone: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active", index=True)
    created_by_admin_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))

    team_links = relationship("AuctionHouseTeam", cascade="all, delete-orphan", lazy="selectin")
    manager_links = relationship("AuctionHouseManager", cascade="all, delete-orphan", lazy="selectin")


class AuctionHouseTeam(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "auction_house_teams"
    __table_args__ = (UniqueConstraint("house_id", "team_id", name="uq_auction_house_team"),)

    house_id: Mapped[UUID] = mapped_column(
        ForeignKey("auction_houses.id", ondelete="CASCADE"), index=True
    )
    team_id: Mapped[UUID] = mapped_column(ForeignKey("teams.id"), index=True)


class AuctionHouseManager(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "auction_house_managers"
    __table_args__ = (UniqueConstraint("house_id", "admin_user_id", name="uq_auction_house_manager"),)

    house_id: Mapped[UUID] = mapped_column(
        ForeignKey("auction_houses.id", ondelete="CASCADE"), index=True
    )
    admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"), index=True)


class TeamArms(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The colour and shape an admin chose for a team. Teams without a row use a default."""

    __tablename__ = "team_arms"
    __table_args__ = (
        UniqueConstraint("team_id", name="uq_team_arms_team"),
        UniqueConstraint("company_id", "color", "shape", name="uq_team_arms_pair"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    team_id: Mapped[UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"))
    color: Mapped[str] = mapped_column(String(20))
    shape: Mapped[str] = mapped_column(String(20))


class AuctionSettingValue(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One rule changed at one level. ``owner_id`` is the company, house or task id."""

    __tablename__ = "auction_setting_values"
    __table_args__ = (
        UniqueConstraint("company_id", "level", "owner_id", "key", name="uq_auction_setting_value"),
        CheckConstraint("level IN ('company','house','task')", name="ck_auction_setting_level"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    level: Mapped[str] = mapped_column(String(10))
    owner_id: Mapped[UUID] = mapped_column(index=True)
    key: Mapped[str] = mapped_column(String(80))
    # A JSON null is a real value ("no limit"); a missing row means "inherit".
    value: Mapped[Any] = mapped_column(JSON(none_as_null=False), nullable=False)
    updated_by_admin_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))


class AuctionSettingChange(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Append-only history of rule changes. ``before``/``after`` hold {"value": x} or {} (inherit)."""

    __tablename__ = "auction_setting_changes"
    __table_args__ = (
        Index("ix_auction_setting_changes_recent", "company_id", "level", "owner_id", "created_at"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    level: Mapped[str] = mapped_column(String(10))
    owner_id: Mapped[UUID] = mapped_column()
    key: Mapped[str] = mapped_column(String(80))
    before: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    after: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))


class TaskMetricScore(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "task_metric_scores"
    __table_args__ = (
        UniqueConstraint("task_id", "metric_id", name="uq_task_metric_score"),
        CheckConstraint("score BETWEEN 0 AND 10", name="ck_task_metric_score"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    metric_id: Mapped[str] = mapped_column(String(40))
    score: Mapped[int] = mapped_column(Integer)


class TaskAward(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Who holds a house task and for how many points. ``bid_id`` and ``choice_reason`` belong to an award made from a bid."""

    __tablename__ = "task_awards"
    quality_stars: Mapped[int | None] = mapped_column(Integer, nullable=True)
    team_label: Mapped[str | None] = mapped_column(String(255), nullable=True)
    lead_confirmed: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    lead_job: Mapped[str | None] = mapped_column(String(500), nullable=True)
    __table_args__ = (
        CheckConstraint("agreed_points > 0", name="ck_task_award_points"),
        CheckConstraint("source IN ('direct','bid')", name="ck_task_award_source"),
        CheckConstraint("state IN ('active','ended')", name="ck_task_award_state"),
        Index(
            "uq_task_award_active_person",
            "task_id",
            "employee_id",
            unique=True,
            postgresql_where=text("state = 'active'"),
            sqlite_where=text("state = 'active'"),
        ),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    house_id: Mapped[UUID] = mapped_column(ForeignKey("auction_houses.id"), index=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    agreed_points: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    source: Mapped[str] = mapped_column(String(10), default="direct")
    state: Mapped[str] = mapped_column(String(10), default="active", index=True)
    # Written when the person was already at the house's open-task limit. Managers only.
    over_limit_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    bid_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("house_bids.id", ondelete="SET NULL"), nullable=True
    )
    # Why this bid won when it was not the lowest. Managers only.
    choice_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    awarded_by_admin_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_by_admin_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    # Set when the work was taken back because it did not work out. Nobody gets points then.
    failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    fail_reason: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    # Written once, when the last person accepted the work and its points were posted.
    bonus_percent: Mapped[int | None] = mapped_column(Integer, nullable=True)
    bonus_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    creative: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    posted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    posted_by_admin_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )


class WorkFocusRequest(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The "working on this now" choice made in the portal and applied by the employee's own tracker.

    Only the tracker switches a session's task, so choosing here never touches time.
    """

    __tablename__ = "work_focus_requests"
    __table_args__ = (UniqueConstraint("employee_id", name="uq_work_focus_employee"),)

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    task_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), nullable=True
    )
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
