"""Spec 023 M5: a routine task is an umbrella over numbered versions (contract-m5.md)."""

from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Date
from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class RoutineTask(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The umbrella. It has a name and a house, and no work of its own."""

    __tablename__ = "routine_tasks"
    __table_args__ = (
        CheckConstraint("name_en IS NOT NULL OR name_ar IS NOT NULL", name="ck_routine_task_name"),
    )

    schedule: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    next_run: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    house_id: Mapped[UUID] = mapped_column(ForeignKey("auction_houses.id"), index=True)
    name_en: Mapped[str | None] = mapped_column(String(120), nullable=True)
    name_ar: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # Stopped routines publish no new version until they are started again. Nothing is deleted.
    stopped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_admin_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))


class RoutineVersion(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One version: an ordinary house task. Pieces cut from it have no row and count with it."""

    __tablename__ = "routine_versions"
    __table_args__ = (
        UniqueConstraint("task_id", name="uq_routine_version_task"),
        UniqueConstraint("routine_id", "number", name="uq_routine_version_number"),
        CheckConstraint("number > 0", name="ck_routine_version_number"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    routine_id: Mapped[UUID] = mapped_column(
        ForeignKey("routine_tasks.id", ondelete="CASCADE"), index=True
    )
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    number: Mapped[int] = mapped_column(Integer)
    # What was published, as it was then, so "what changed" survives later edits of the task.
    terms: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
