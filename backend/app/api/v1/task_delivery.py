"""Thin authenticated adapters for task delivery use cases."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.api.deps import (
    DeviceAuthContext,
    get_current_admin,
    get_current_device,
    get_current_employee,
)
from app.core.config import settings
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser, Employee
from app.schemas.task_delivery import (
    AuctionDecision,
    AuctionDirectDecision,
    BidInput,
    DeliveryConfig,
    PointAdjustment,
    QualityDecision,
    Submission,
)
from app.services import task_delivery as delivery
from app.services.terminal_attendance import latest_today, tracker_punches

router = APIRouter(tags=["task-delivery"])
DB = Annotated[Session, Depends(get_db)]
Admin = Annotated[AdminUser, Depends(get_current_admin)]
EmployeeAuth = Annotated[Employee, Depends(get_current_employee)]


@router.get("/task-delivery/status")
def admin_status(admin: Admin):
    return success_response(data={"enabled": settings.task_points_enabled})


@router.get("/employee-portal/task-delivery/status")
def employee_status(employee: EmployeeAuth):
    return success_response(data={"enabled": settings.task_points_enabled})


@router.get("/tasks/{task_id}/delivery")
def get_delivery(task_id: UUID, admin: Admin, db: DB):
    task, _ = delivery.admin_task(db, admin, task_id)
    return success_response(
        data=delivery.snapshot(db, task, delivery.agreement(db, task), manager=True)
    )


@router.post("/tasks/{task_id}/delivery")
def configure_delivery(task_id: UUID, payload: DeliveryConfig, admin: Admin, db: DB):
    task, project = delivery.admin_task(db, admin, task_id, "projects.manage", lock=True)
    policy = delivery.configure(db, admin, task, project, payload)
    db.commit()
    return success_response(data=delivery.snapshot(db, task, policy, manager=True))


@router.get("/tasks/{task_id}/bids")
def bids(
    task_id: UUID,
    admin: Admin,
    db: DB,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    task, _ = delivery.admin_task(db, admin, task_id, "tasks.auctions.manage")
    return success_response(data=delivery.manager_bids(db, admin, task, page, page_size))


@router.post("/tasks/{task_id}/auction-award")
def award(task_id: UUID, payload: AuctionDecision, admin: Admin, db: DB):
    result = delivery.select_winner(db, admin, task_id, payload)
    db.commit()
    return success_response(data=result)


@router.post("/tasks/{task_id}/auction-reopen")
def reopen(task_id: UUID, admin: Admin, db: DB):
    result = delivery.reopen_auction(db, admin, task_id)
    db.commit()
    return success_response(data=result)


@router.post("/tasks/{task_id}/auction-direct")
def assign_direct(task_id: UUID, payload: AuctionDirectDecision, admin: Admin, db: DB):
    result = delivery.assign_closed_auction(db, admin, task_id, payload)
    db.commit()
    return success_response(data=result)


@router.post("/tasks/{task_id}/quality-review")
def review_quality(task_id: UUID, payload: QualityDecision, admin: Admin, db: DB):
    result = delivery.quality_review(db, admin, task_id, payload)
    db.commit()
    return success_response(data=result)


@router.post("/tasks/{task_id}/point-adjustments")
def point_adjustment(task_id: UUID, payload: PointAdjustment, admin: Admin, db: DB):
    result = delivery.adjust_points(db, admin, task_id, payload)
    db.commit()
    return success_response(data=result)


@router.get("/employee-portal/task-auctions")
def employee_auctions(
    employee: EmployeeAuth,
    db: DB,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    rows, total = delivery.auction_list(db, employee, page, page_size)
    return success_response(
        data={"items": rows, "total": total, "page": page, "page_size": page_size}
    )


@router.get("/employee-portal/tasks/{task_id}/delivery")
def employee_delivery(task_id: UUID, employee: EmployeeAuth, db: DB, auction: bool = False):
    task, _, policy = delivery.employee_task(db, employee, task_id, bidding=auction)
    return success_response(data=delivery.snapshot(db, task, policy, employee_id=employee.id))


@router.post("/employee-portal/tasks/{task_id}/bid")
def bid(task_id: UUID, payload: BidInput, employee: EmployeeAuth, db: DB):
    result = delivery.place_bid(db, employee, task_id, payload)
    db.commit()
    return success_response(data=result)


@router.delete("/employee-portal/tasks/{task_id}/bid")
def withdraw_bid(task_id: UUID, employee: EmployeeAuth, db: DB):
    result = delivery.place_bid(db, employee, task_id, withdraw=True)
    db.commit()
    return success_response(data=result)


@router.post("/employee-portal/tasks/{task_id}/submit-delivery")
def submit_delivery(task_id: UUID, payload: Submission, employee: EmployeeAuth, db: DB):
    result = delivery.submit(db, employee, task_id, payload.evidence)
    db.commit()
    return success_response(data=result)


@router.post("/employee-portal/tasks/{task_id}/opened")
def task_opened(task_id: UUID, employee: EmployeeAuth, db: DB, auction: bool = False):
    result = delivery.mark_opened(db, employee, task_id, auction)
    db.commit()
    return success_response(data=result)


@router.get("/employee-portal/task-history")
def employee_history(
    employee: EmployeeAuth,
    db: DB,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    return success_response(data=delivery.history(db, employee, page, page_size))


@router.get("/employees/{employee_id}/task-history")
def manager_history(
    employee_id: UUID,
    admin: Admin,
    db: DB,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    return success_response(data=delivery.manager_history(db, admin, employee_id, page, page_size))


@router.get("/agent/task-notifications")
def agent_notifications(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: DB,
    response: Response,
    include_punch: bool = False,
    include_punches: bool = False,
):
    response.headers["Cache-Control"] = "private, no-store"
    device = context.device
    data = delivery.device_notifications(db, device)
    if include_punches:
        data["punches_today"] = tracker_punches(db, device.company_id, device.employee_id)
    elif include_punch:
        data["last_punch"] = latest_today(db, device.company_id, device.employee_id)
    return success_response(data=data)


@router.get("/agent/task-board")
def agent_board(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: DB,
    view: Literal["tasks", "auctions"] = "tasks",
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    return success_response(data=delivery.device_board(db, context.device, view, page, page_size))
