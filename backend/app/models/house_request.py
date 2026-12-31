"""Spec 023: work an employee asked for, without an auction (contract-requests.md)."""

from datetime import datetime
from decimal import Decimal
from typing import Any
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


class HouseTaskRequest(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One request. Its task has the status "requested" until both sides agree, so it is on no board.

    ``waiting``: with the managers. ``offered``: sent back with changes. ``declined``: by a manager.
    ``refused``: the employee did not take the changes. ``withdrawn``: taken back while it waited.
    """

    __tablename__ = "house_task_requests"
    __table_args__ = (
        CheckConstraint(
            "state IN ('waiting','offered','agreed','declined','refused','withdrawn')",
            name="ck_house_task_request_state",
        ),
        CheckConstraint("points IS NULL OR points > 0", name="ck_house_task_request_points"),
        UniqueConstraint("task_id", name="uq_house_task_request_task"),
        Index("ix_house_task_requests_house_state", "house_id", "state"),
        Index("ix_house_task_requests_employee_state", "employee_id", "state"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    house_id: Mapped[UUID] = mapped_column(ForeignKey("auction_houses.id"))
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"))
    state: Mapped[str] = mapped_column(String(10), default="waiting")
    # Goes up with every answer, so nobody agrees to terms they have not seen.
    version: Mapped[int] = mapped_column(Integer, default=1)
    # The terms as the employee sent them. The task itself holds the present ones.
    asked: Mapped[dict[str, Any]] = mapped_column(JSON)
    # The terms at the moment both sides agreed. The task goes on changing after that.
    agreed: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True), nullable=True)
    # The present points: asked for, offered or agreed.
    points: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    # From the manager: about the changes, or why it was declined.
    note: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    # From the employee, when they do not take the changes.
    reply: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    # Managers only, like ``TaskAward.over_limit_reason``.
    over_limit_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    decided_by_admin_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
