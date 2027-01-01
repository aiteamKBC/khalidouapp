from uuid import UUID

from sqlalchemy import JSON, Uuid, Boolean, ForeignKey, String, false
from sqlalchemy.orm import Mapped, mapped_column, query_expression

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class TaskComment(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "task_comments"

    reply_to: Mapped[UUID | None] = mapped_column(Uuid(), nullable=True)
    mention: Mapped[str | None] = mapped_column(String(40), nullable=True)
    revisions: Mapped[list | None] = mapped_column(JSON, nullable=True, deferred=True)
    revision_count: Mapped[int | None] = query_expression()
    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    admin_user_id: Mapped[UUID | None] = mapped_column(ForeignKey("admin_users.id"), nullable=True)
    employee_id: Mapped[UUID | None] = mapped_column(ForeignKey("employees.id"), nullable=True)
    body: Mapped[str] = mapped_column(String(4000), nullable=False)
    # Spec 023: a manager's note that would otherwise stay among managers is for the person doing the
    # work too. The old projects never set it.
    for_worker: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
