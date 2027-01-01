"""Spec 023: helpers' shares and what a person has earned (contract-m3.md).

Employee routes are built once by ``employee_routes`` and mounted for the portal and for the
tracker, so the two cannot differ. The two dashboard routes are a manager's own changes.
"""

from collections.abc import Callable
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.assessment_deps import Database
from app.api.auction_deps import LinkedAdmin
from app.api.deps import get_current_employee
from app.api.v1.auction_tasks import ENABLED, device_employee
from app.core.responses import success_response
from app.models import Employee
from app.schemas.auction_houses import (
    AcceptShare,
    LeadChoice,
    DecideShare,
    DeclineShare,
    SetShares,
    ShareOffers,
)
from app.services import auction_lead_choice, auction_points, auction_share_views, auction_shares
from app.services.auction_task_views import manager_detail

# ---- dashboard -----------------------------------------------------------------------

router = APIRouter(prefix="/auction-houses", tags=["auction-houses"], dependencies=ENABLED)


@router.put("/tasks/{task_id}/shares")
def set_shares(task_id: UUID, body: SetShares, db: Database, admin: LinkedAdmin):
    auction_shares.set_shares(db, admin, task_id, body)
    db.commit()
    return success_response(manager_detail(db, admin, task_id))


@router.post("/tasks/{task_id}/shares/{share_id}/decide")
def decide(task_id: UUID, share_id: UUID, body: DecideShare, db: Database, admin: LinkedAdmin):
    auction_shares.decide(db, admin, task_id, share_id, body)
    db.commit()
    return success_response(manager_detail(db, admin, task_id))


# ---- employee portal and tracker -----------------------------------------------------


def employee_routes(dependency: Callable[..., Any]) -> APIRouter:
    routes = APIRouter(dependencies=ENABLED)

    @routes.get("/shares/{task_id}")
    def board(task_id: UUID, db: Database, employee: Annotated[Employee, Depends(dependency)]):
        return success_response(auction_share_views.board(db, employee, task_id))

    @routes.post("/shares/{task_id}/plan")
    def choose(
        task_id: UUID,
        body: LeadChoice,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        auction_lead_choice.choose(db, employee, task_id, body)
        db.commit()
        return success_response(auction_share_views.board(db, employee, task_id))

    @routes.post("/shares/{task_id}/offers")
    def offer(
        task_id: UUID,
        body: ShareOffers,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        auction_shares.offer(db, employee, task_id, body.offers)
        db.commit()
        return success_response(auction_share_views.board(db, employee, task_id))

    @routes.delete("/shares/{task_id}/offers/{employee_id}")
    def take_back(
        task_id: UUID,
        employee_id: UUID,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        auction_shares.take_back(db, employee, task_id, employee_id)
        db.commit()
        return success_response(auction_share_views.board(db, employee, task_id))

    @routes.get("/offers")
    def offers(db: Database, employee: Annotated[Employee, Depends(dependency)]):
        return success_response(auction_share_views.offers(db, employee))

    @routes.post("/offers/{task_id}/accept")
    def accept(
        task_id: UUID,
        body: AcceptShare,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        auction_shares.accept(db, employee, task_id, body)
        db.commit()
        return success_response(auction_share_views.offers(db, employee))

    @routes.post("/offers/{task_id}/decline")
    def decline(
        task_id: UUID,
        body: DeclineShare,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        auction_shares.decline(db, employee, task_id, body)
        db.commit()
        return success_response(auction_share_views.offers(db, employee))

    @routes.get("/points")
    def points(db: Database, employee: Annotated[Employee, Depends(dependency)]):
        return success_response(auction_points.my_points(db, employee))

    @routes.get("/points/history")
    def history(
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
        before: str | None = None,
    ):
        return success_response(auction_points.history(db, employee, before))

    return routes


portal_router = APIRouter(prefix="/employee-portal/auction-houses", tags=["employee-portal"])
portal_router.include_router(employee_routes(get_current_employee))
agent_router = APIRouter(prefix="/agent/auction-houses", tags=["desktop-agent"])
agent_router.include_router(employee_routes(device_employee))
