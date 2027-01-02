"""Spec 023 M7: the leaderboard and the statistics (contract-m7.md). Everything here only reads.

Employee routes are built once by ``employee_routes`` and mounted for the portal and for the
tracker, so the two cannot differ. A person's own points are in ``auction_shares``.
"""

from collections.abc import Callable
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.assessment_deps import Database
from app.api.auction_deps import LinkedAdmin
from app.api.deps import get_current_employee
from app.api.v1.auction_tasks import ENABLED, device_employee
from app.core.responses import success_response
from app.models import Employee
from app.services import auction_brief, auction_leaderboard, auction_statistics, auction_work_history

# ---- dashboard -----------------------------------------------------------------------

router = APIRouter(prefix="/auction-houses", tags=["auction-houses"], dependencies=ENABLED)


@router.get("/task-balance/{employee_id}")
def task_balance(employee_id: UUID, db: Database, admin: LinkedAdmin):
    return success_response(auction_work_history.balance(db, admin, employee_id))


@router.get("/task-brief")
def brief(db: Database, admin: LinkedAdmin, offset: Annotated[int, Query(ge=0, le=100000)] = 0):
    return success_response(auction_brief.read(db, admin, offset))


@router.get("/task-history")
def tasks(db: Database, admin: LinkedAdmin, offset: Annotated[int, Query(ge=0, le=100000)] = 0,
          employee_id: UUID | None = None, house_id: UUID | None = None, period: str = "all",
          team: Annotated[str | None, Query(max_length=255)] = None):
    return success_response(auction_work_history.page(db, admin, offset, employee_id=employee_id,
                            house_id=house_id, period=period, team=team))


@router.get("/leaderboard")
def leaderboard(
    db: Database, admin: LinkedAdmin, period: str | None = None, house_id: UUID | None = None
):
    return success_response(auction_leaderboard.leaderboard(db, admin, period, house_id))


@router.get("/statistics")
def statistics(
    db: Database, admin: LinkedAdmin, period: str | None = None, house_id: UUID | None = None
):
    return success_response(
        auction_statistics.statistics(db, admin, period, house_id, everyone=True)
    )


@router.get("/statistics/{employee_id}")
def person_statistics(
    employee_id: UUID,
    db: Database,
    admin: LinkedAdmin,
    period: str | None = None,
    house_id: UUID | None = None,
):
    return success_response(
        auction_statistics.person_statistics(db, admin, employee_id, period, house_id)
    )


# ---- employee portal and tracker -----------------------------------------------------


def employee_routes(dependency: Callable[..., Any]) -> APIRouter:
    routes = APIRouter(dependencies=ENABLED)

    @routes.get("/task-balance")
    def own_balance(db: Database, employee: Annotated[Employee, Depends(dependency)]):
        return success_response(auction_work_history.balance(db, employee, employee.id))

    @routes.get("/task-history")
    def own_history(db: Database, employee: Annotated[Employee, Depends(dependency)],
                    offset: Annotated[int, Query(ge=0, le=100000)] = 0, period: str = "all"):
        return success_response(auction_work_history.page(db, employee, offset, period=period))

    @routes.get("/leaderboard")
    def leaderboard(
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
        period: str | None = None,
        house_id: UUID | None = None,
    ):
        return success_response(auction_leaderboard.leaderboard(db, employee, period, house_id))

    @routes.get("/statistics")
    def statistics(
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
        period: str | None = None,
        house_id: UUID | None = None,
        everyone: bool = False,
    ):
        return success_response(
            auction_statistics.statistics(db, employee, period, house_id, everyone=everyone)
        )

    @routes.get("/statistics/{employee_id}")
    def person_statistics(
        employee_id: UUID,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
        period: str | None = None,
        house_id: UUID | None = None,
    ):
        return success_response(
            auction_statistics.person_statistics(db, employee, employee_id, period, house_id)
        )

    return routes


portal_router = APIRouter(prefix="/employee-portal/auction-houses", tags=["employee-portal"])
portal_router.include_router(employee_routes(get_current_employee))
agent_router = APIRouter(prefix="/agent/auction-houses", tags=["desktop-agent"])
agent_router.include_router(employee_routes(device_employee))
