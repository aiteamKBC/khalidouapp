"""What is written about a task beside the task itself: its history, its notices and its block."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.models import AdminUser, Employee, Task, TaskActivity, TaskNotification


def record_task_activity(
    db: Session,
    task: Task,
    action: str,
    *,
    admin: AdminUser | None = None,
    employee: Employee | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    db.add(
        TaskActivity(
            company_id=task.company_id,
            task_id=task.id,
            admin_user_id=admin.id if admin else None,
            employee_id=employee.id if employee else None,
            action=action,
            details=details or {},
        )
    )


def create_notification(
    db: Session,
    *,
    company_id: UUID,
    notification_type: str,
    title: str,
    message: str,
    dedupe_key: str,
    task_id: UUID | None = None,
    employee_id: UUID | None = None,
    admin_user_id: UUID | None = None,
    title_ar: str | None = None,
    message_ar: str | None = None,
) -> None:
    if db.scalar(select(TaskNotification.id).where(TaskNotification.dedupe_key == dedupe_key)):
        return
    db.add(
        TaskNotification(
            company_id=company_id,
            employee_id=employee_id,
            admin_user_id=admin_user_id,
            task_id=task_id,
            notification_type=notification_type,
            title=title,
            message=message,
            title_ar=title_ar,
            message_ar=message_ar,
            dedupe_key=dedupe_key,
        )
    )


def mark_task_blocked(
    task: Task,
    reason: str,
    *,
    employee: Employee | None = None,
    admin: AdminUser | None = None,
) -> None:
    clean_reason = reason.strip()
    if not clean_reason:
        raise ApiError("BLOCK_REASON_REQUIRED", "Explain why the task is blocked.", 400)
    task.blocked_reason = clean_reason
    task.blocked_at = datetime.now(UTC)
    task.blocked_by_employee_id = employee.id if employee else None
    task.blocked_by_admin_user_id = admin.id if admin else None
    task.block_resolution_note = None


def notification_arabic(row: TaskNotification) -> dict[str, str]:
    """The Arabic words, only on a notification that has them."""
    if not row.title_ar or not row.message_ar:
        return {}
    return {"title_ar": row.title_ar, "message_ar": row.message_ar}


def shown_notices() -> ColumnElement[bool]:
    """SQL condition on ``TaskNotification`` for the notice lists. A notice that leads nowhere is not
    in them: one about a task of the old projects, or a house notice while houses are switched off."""
    house_task = select(Task.id).where(
        Task.id == TaskNotification.task_id, Task.house_id.is_not(None)
    )
    about_something = or_(TaskNotification.task_id.is_(None), house_task.exists())
    if settings.auction_houses_enabled:
        return about_something
    return and_(
        about_something,
        ~TaskNotification.notification_type.startswith("house_", autoescape=True),
    )


def serialize_notification(row: TaskNotification) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "task_id": str(row.task_id) if row.task_id else None,
        "type": row.notification_type,
        "title": row.title,
        "message": row.message,
        **notification_arabic(row),
        "read_at": row.read_at.isoformat() if row.read_at else None,
        "created_at": row.created_at.isoformat(),
    }


