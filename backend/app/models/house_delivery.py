"""Spec 023 M3: helpers' shares, handing in, acceptance and tickets.

Everything here hangs on one award: when the work goes to someone else a new award starts clean,
and what happened under the old one stays as history.
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy import Boolean, false
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin

IN_FORCE = text("state = 'accepted'")
OFFERED = text("state IN ('waiting','approval','declined')")
IN_REVIEW = text("state = 'review'")


class TaskAwardShare(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One offer of a part of the points. A helper has at most one share in force and one offer
    beside it, so an accepted share stays valid until the helper accepts the next one."""

    __tablename__ = "task_award_shares"
    __table_args__ = (
        # 0 is only ever offered to a helper with a share in force: it asks them to leave the task.
        CheckConstraint("percent BETWEEN 0 AND 99", name="ck_task_share_percent"),
        CheckConstraint(
            "state IN ('waiting','approval','accepted','declined','ended')",
            name="ck_task_share_state",
        ),
        Index(
            "uq_task_share_in_force", "award_id", "employee_id",
            unique=True, postgresql_where=IN_FORCE, sqlite_where=IN_FORCE,
        ),
        Index(
            "uq_task_share_offered", "award_id", "employee_id",
            unique=True, postgresql_where=OFFERED, sqlite_where=OFFERED,
        ),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    award_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_awards.id", ondelete="CASCADE"), index=True
    )
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    percent: Mapped[int] = mapped_column(Integer)
    job: Mapped[str | None] = mapped_column(String(500), nullable=True)
    state: Mapped[str] = mapped_column(String(12), default="waiting")
    # Why it was declined or refused, or why a manager changed it.
    reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decided_by_admin_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )


class TaskSubmission(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The work handed in once. Handing in again after tickets adds the next revision."""

    __tablename__ = "task_submissions"
    __table_args__ = (
        UniqueConstraint("award_id", "revision", name="uq_task_submission_revision"),
        CheckConstraint(
            "state IN ('review','returned','accepted','ended')", name="ck_task_submission_state"
        ),
        Index(
            "uq_task_submission_live", "task_id",
            unique=True, postgresql_where=IN_REVIEW, sqlite_where=IN_REVIEW,
        ),
    )

    test_required: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    house_id: Mapped[UUID] = mapped_column(ForeignKey("auction_houses.id"), index=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    award_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_awards.id", ondelete="CASCADE"), index=True
    )
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"))
    revision: Mapped[int] = mapped_column(Integer)
    note: Mapped[str | None] = mapped_column(String(8000), nullable=True)
    creativity: Mapped[str | None] = mapped_column(String(4000), nullable=True)
    state: Mapped[str] = mapped_column(String(12), default="review")
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class TaskSubmissionFile(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "task_submission_files"

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    submission_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_submissions.id", ondelete="CASCADE"), index=True
    )
    file_name: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str | None] = mapped_column(String(150), nullable=True)
    size_bytes: Mapped[int] = mapped_column(Integer)
    storage_path: Mapped[str] = mapped_column(String(1000))


class TaskAcceptanceStep(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Who accepts, in order, as it was when the work was first handed in. The first step still
    ``waiting`` is the present one. The last step names nobody: any manager of the house."""

    __tablename__ = "task_acceptance_steps"
    __table_args__ = (
        UniqueConstraint("award_id", "position", name="uq_task_step_position"),
        CheckConstraint(
            "employee_id IS NULL OR admin_user_id IS NULL", name="ck_task_step_person"
        ),
        CheckConstraint("state IN ('waiting','accepted','skipped')", name="ck_task_step_state"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    award_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_awards.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    employee_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("employees.id"), nullable=True, index=True
    )
    admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True, index=True
    )
    state: Mapped[str] = mapped_column(String(12), default="waiting")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # The manager who accepted the last step or skipped a named one.
    decided_by_admin_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    skip_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)


class TaskTicket(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "task_tickets"
    __table_args__ = (
        UniqueConstraint("award_id", "number", name="uq_task_ticket_number"),
        CheckConstraint("state IN ('open','fixed','closed')", name="ck_task_ticket_state"),
        CheckConstraint(
            "(opener_employee_id IS NULL) <> (opener_admin_id IS NULL)",
            name="ck_task_ticket_opener",
        ),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    award_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_awards.id", ondelete="CASCADE"), index=True
    )
    number: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(200))
    state: Mapped[str] = mapped_column(String(10), default="open")
    # Whoever may close it. This changes only when a manager takes over from someone who cannot.
    opener_employee_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("employees.id"), nullable=True
    )
    opener_admin_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    fixed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class TaskTicketMessage(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "task_ticket_messages"
    __table_args__ = (
        CheckConstraint(
            "(employee_id IS NULL) <> (admin_user_id IS NULL)",
            name="ck_task_ticket_message_author",
        ),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    ticket_id: Mapped[UUID] = mapped_column(
        ForeignKey("task_tickets.id", ondelete="CASCADE"), index=True
    )
    employee_id: Mapped[UUID | None] = mapped_column(ForeignKey("employees.id"), nullable=True)
    admin_user_id: Mapped[UUID | None] = mapped_column(ForeignKey("admin_users.id"), nullable=True)
    body: Mapped[str] = mapped_column(String(4000))


class TaskBidReader(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A manager who may bid chose to read the bids on this task instead, so they never may bid."""

    __tablename__ = "task_bid_readers"
    __table_args__ = (UniqueConstraint("task_id", "employee_id", name="uq_task_bid_reader"),)

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"))
