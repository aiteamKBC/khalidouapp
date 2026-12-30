"""Addresses of the old projects and tasks that trackers installed before M8 still call.

They answer calmly until those computers update: lists are empty, and a change says to update.
Nothing here touches time.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.api.deps import DeviceAuthContext, get_current_device
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.database.session import get_db
from app.services.terminal_attendance import latest_today, tracker_punches

router = APIRouter(prefix="/agent", tags=["agent"])
Context = Annotated[DeviceAuthContext, Depends(get_current_device)]
UPDATE = "Tasks moved to the Work page. Update Khaliduo to use it. Your time is still being recorded."


@router.get("/projects")
def projects(_context: Context):
    return success_response(data=[])


@router.post("/tasks")
@router.patch("/tasks/{task_id}")
@router.post("/tasks/{task_id}/checklist")
@router.patch("/tasks/{task_id}/checklist/{item_id}")
@router.delete("/tasks/{task_id}/checklist/{item_id}")
def retired(_context: Context):
    raise ApiError("UPDATE_REQUIRED", UPDATE, 410)


@router.get("/task-board")
def task_board(_context: Context, page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100)):
    return success_response(
        data={"enabled": False, "items": [], "total": 0, "page": page, "page_size": page_size}
    )


@router.get("/task-notifications")
def task_notifications(
    context: Context,
    db: Annotated[Session, Depends(get_db)],
    response: Response,
    include_punch: bool = False,
    include_punches: bool = False,
):
    """Old task notices are gone; today's fingerprint punches travel on the same address."""
    response.headers["Cache-Control"] = "private, no-store"
    device = context.device
    data: dict = {"enabled": False, "unread_count": 0, "items": []}
    if include_punches:
        data["punches_today"] = tracker_punches(db, device.company_id, device.employee_id)
    elif include_punch:
        data["last_punch"] = latest_today(db, device.company_id, device.employee_id)
    return success_response(data=data)
