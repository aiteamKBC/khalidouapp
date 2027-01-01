"""Spec 023: auctions and sealed bids (contract-m2.md).

Managers' routes are under ``/auction-houses``. Employee routes are built once by
``employee_routes`` and mounted for the portal and for the tracker, so the two cannot differ.
Managers' answers come from ``auction_viewers`` and employees' from ``auction_bids``; neither side
ever calls the other's.
"""

from collections.abc import Callable
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.assessment_deps import Database
from app.api.auction_deps import LinkedAdmin
from app.api.deps import get_current_employee
from app.api.multipart import read_json, uploads
from app.api.v1.auction_tasks import ENABLED, device_employee
from app.core.responses import success_response
from app.models import AdminUser, Employee
from fastapi import Query

from app.schemas.auction_houses import (
    InvitationReply,
    ReplaceInvitation,
    AuctionTerms,
    AwardBid,
    CancelAuction,
    ExtendAuction,
    SendBid,
)
from app.services import auction_bids, auction_rounds, auction_viewers
from app.services.auction_files import written_files
from app.services.auction_task_views import manager_detail

# A sealed file must not stay in a shared browser's cache. ``no_store`` does not reach a response
# that the route makes itself.
PRIVATE = {"Cache-Control": "no-store"}


def _file(found: tuple[Any, Any]) -> FileResponse:
    target, row = found
    return FileResponse(
        target, filename=row.file_name, media_type=row.content_type, headers=PRIVATE
    )


# ---- dashboard -----------------------------------------------------------------------

router = APIRouter(prefix="/auction-houses", tags=["auction-houses"], dependencies=ENABLED)


def _comparison(db: Session, admin: AdminUser, task_id: UUID) -> dict[str, Any]:
    """Committed also when only read: whoever was shown the bids may not bid afterwards."""
    answer = auction_viewers.comparison(db, admin, task_id)
    db.commit()
    return success_response(answer)


@router.post("/tasks/{task_id}/publish")
def publish(task_id: UUID, body: AuctionTerms, db: Database, admin: LinkedAdmin):
    auction_rounds.publish(db, admin, task_id, body)
    db.commit()
    return success_response(manager_detail(db, admin, task_id))


@router.get("/tasks/{task_id}/bids")
def comparison(task_id: UUID, db: Database, admin: LinkedAdmin):
    return _comparison(db, admin, task_id)


@router.post("/tasks/{task_id}/bids/read")
def read_bids(task_id: UUID, db: Database, admin: LinkedAdmin):
    auction_viewers.read_bids(db, admin, task_id)
    db.commit()
    return _comparison(db, admin, task_id)


@router.post("/tasks/{task_id}/returned/open")
def open_returned(task_id: UUID, db: Database, admin: LinkedAdmin):
    """Give up bidding on work that came back, and see what it cost and who bid before."""
    auction_viewers.read_bids(db, admin, task_id)
    db.commit()
    return success_response(manager_detail(db, admin, task_id))


@router.get("/tasks/{task_id}/bids/{bid_id}/files/{file_id}")
def bid_file(task_id: UUID, bid_id: UUID, file_id: UUID, db: Database, admin: LinkedAdmin):
    return _file(auction_viewers.bid_file(db, admin, task_id, bid_id, file_id))


@router.post("/tasks/{task_id}/auction/close")
def close(task_id: UUID, db: Database, admin: LinkedAdmin):
    auction_rounds.close(db, admin, task_id)
    db.commit()
    return _comparison(db, admin, task_id)


@router.post("/tasks/{task_id}/auction/extend")
def extend(task_id: UUID, body: ExtendAuction, db: Database, admin: LinkedAdmin):
    auction_rounds.extend(db, admin, task_id, body.closes_at)
    db.commit()
    return _comparison(db, admin, task_id)


@router.post("/tasks/{task_id}/auction/cancel")
def cancel(task_id: UUID, body: CancelAuction, db: Database, admin: LinkedAdmin):
    auction_rounds.cancel(db, admin, task_id, body.reason)
    db.commit()
    return success_response(manager_detail(db, admin, task_id))


@router.post("/tasks/{task_id}/award")
def award(task_id: UUID, body: AwardBid, db: Database, admin: LinkedAdmin):
    auction_rounds.award(db, admin, task_id, body)
    db.commit()
    return success_response(manager_detail(db, admin, task_id))


# ---- employee portal and tracker -----------------------------------------------------


def employee_routes(dependency: Callable[..., Any]) -> APIRouter:
    routes = APIRouter(dependencies=ENABLED)

    @routes.get("/auctions")
    def auctions(db: Database, employee: Annotated[Employee, Depends(dependency)]):
        return success_response(auction_bids.auctions(db, employee))

    @routes.get("/auctions/{task_id}")
    def auction(
        task_id: UUID, db: Database, employee: Annotated[Employee, Depends(dependency)]
    ):
        return success_response(auction_bids.detail(db, employee, task_id))

    @routes.get("/auctions/{task_id}/teammates")
    def teammates(task_id: UUID, db: Database, employee: Annotated[Employee, Depends(dependency)],
                  search: Annotated[str, Query(max_length=80)] = ""):
        return success_response(auction_bids.invitees(db, employee, task_id, search))

    @routes.post("/auctions/{task_id}/invitations/{invitation_id}/replace")
    def replace(
        task_id: UUID,
        invitation_id: UUID,
        body: ReplaceInvitation,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        auction_bids.replace_invitation(db, employee, task_id, invitation_id, body.replacement)
        db.commit()
        return success_response(auction_bids.detail(db, employee, task_id))

    @routes.post("/auctions/{task_id}/invitations/{invitation_id}")
    def reply(task_id: UUID, invitation_id: UUID, body: InvitationReply, db: Database,
              employee: Annotated[Employee, Depends(dependency)]):
        auction_bids.respond(db, employee, task_id, invitation_id, body.accept)
        db.commit()
        return success_response(auction_bids.detail(db, employee, task_id))

    @routes.post("/auctions/{task_id}/bid")
    def send_bid(
        task_id: UUID,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
        bid: Annotated[str, Form()],
        files: Annotated[list[UploadFile] | None, File()] = None,
    ):
        body = read_json(SendBid, bid)
        with written_files() as written:
            auction_bids.send(db, employee, task_id, body, uploads(files), written)
        db.commit()
        return success_response(auction_bids.detail(db, employee, task_id))

    @routes.post("/auctions/{task_id}/withdraw")
    def withdraw(
        task_id: UUID, db: Database, employee: Annotated[Employee, Depends(dependency)]
    ):
        auction_bids.withdraw(db, employee, task_id)
        db.commit()
        return success_response(auction_bids.detail(db, employee, task_id))

    @routes.get("/auctions/{task_id}/attachments/{attachment_id}/file")
    def task_file(
        task_id: UUID,
        attachment_id: UUID,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        return _file(auction_bids.task_file(db, employee, task_id, attachment_id))

    @routes.get("/auctions/{task_id}/bid/files/{file_id}")
    def own_file(
        task_id: UUID,
        file_id: UUID,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        return _file(auction_bids.own_file(db, employee, task_id, file_id))

    @routes.get("/place/{task_id}")
    def place(task_id: UUID, db: Database, employee: Annotated[Employee, Depends(dependency)]):
        return success_response(auction_bids.place(db, employee, task_id))

    return routes


portal_router = APIRouter(prefix="/employee-portal/auction-houses", tags=["employee-portal"])
portal_router.include_router(employee_routes(get_current_employee))
agent_router = APIRouter(prefix="/agent/auction-houses", tags=["desktop-agent"])
agent_router.include_router(employee_routes(device_employee))
