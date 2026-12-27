"""Spec 023: "working on this now" between the portal and the tracker, and the tracker's house notices."""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import DeviceAuthContext, get_current_device, get_current_employee
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.database.session import get_db
from app.models import Employee
from app.schemas.auction_houses import FocusChoice
from app.services import auction_tracking
from app.services.auction_scope import require_enabled

router = APIRouter(tags=["auction-houses"], dependencies=[Depends(require_enabled)])
DB = Annotated[Session, Depends(get_db)]


def device_employee(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)], db: DB
) -> Employee:
    employee = db.get(Employee, context.device.employee_id)
    if employee is None:
        raise ApiError("UNAUTHORIZED", "Employee account is not active.", 401)
    return employee


Portal = Annotated[Employee, Depends(get_current_employee)]
Tracker = Annotated[Employee, Depends(device_employee)]


@router.get("/employee-portal/auction-houses/focus")
def portal_focus(employee: Portal, db: DB):
    return success_response(data=auction_tracking.focus(db, employee))


@router.put("/employee-portal/auction-houses/focus")
def choose_focus(payload: FocusChoice, employee: Portal, db: DB):
    data = auction_tracking.request_focus(db, employee, payload.task_id)
    db.commit()
    return success_response(data=data)


@router.get("/agent/auction-houses/focus")
def tracker_focus(employee: Tracker, db: DB):
    return success_response(data=auction_tracking.focus(db, employee))


@router.get("/agent/auction-houses/notices")
def tracker_notices(employee: Tracker, db: DB):
    return success_response(data=auction_tracking.notices(db, employee))
