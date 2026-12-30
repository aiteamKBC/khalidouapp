"""The notice list of a dashboard account."""

from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser, TaskNotification
from app.services.task_records import serialize_notification, shown_notices

router = APIRouter(tags=["notifications"])
Admin = Annotated[AdminUser, Depends(get_current_admin)]
DB = Annotated[Session, Depends(get_db)]


@router.get("/notifications")
def list_admin_notifications(current_admin: Admin, db: DB):
    rows = db.scalars(
        select(TaskNotification)
        .where(TaskNotification.admin_user_id == current_admin.id, shown_notices())
        .order_by(TaskNotification.created_at.desc())
        .limit(100)
    ).all()
    return success_response(data=[serialize_notification(row) for row in rows])


@router.patch("/notifications/{notification_id}/read")
def read_admin_notification(notification_id: UUID, current_admin: Admin, db: DB):
    row = db.scalar(
        select(TaskNotification).where(
            TaskNotification.id == notification_id,
            TaskNotification.admin_user_id == current_admin.id,
        )
    )
    if row is None:
        raise ApiError("NOTIFICATION_NOT_FOUND", "Notification was not found.", 404)
    row.read_at = datetime.now(UTC)
    db.commit()
    return success_response(data=serialize_notification(row))


@router.post("/notifications/read-all")
def read_all_admin_notifications(current_admin: Admin, db: DB):
    rows = db.scalars(
        select(TaskNotification).where(
            TaskNotification.admin_user_id == current_admin.id,
            TaskNotification.read_at.is_(None),
            shown_notices(),
        )
    ).all()
    now = datetime.now(UTC)
    for row in rows:
        row.read_at = now
    db.commit()
    return success_response(data={"updated": len(rows)})
