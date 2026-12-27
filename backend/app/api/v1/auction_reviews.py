"""Spec 023: handing in, acceptance and tickets (contract-m3.md).

``_review_routes`` is mounted for the dashboard, the portal and the tracker, so an acceptor gets the
same answers on each. Whose turn it is, and what they may see, live in ``app.services``.

Include ``router`` before the other ``/auction-houses`` routers: theirs end in ``/{house_id}``.
"""

from collections.abc import Callable
from pathlib import Path
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import FileResponse

from app.api.assessment_deps import Admin, Database
from app.api.deps import get_current_admin, get_current_employee
from app.api.multipart import read_json, uploads
from app.api.v1.auction_tasks import ENABLED, device_employee
from app.core.responses import success_response
from app.models import Employee
from app.schemas.auction_houses import AcceptWork, HandIn, OpenTicket, SkipStep, TicketReply
from app.services import (
    auction_delivery,
    auction_review_views,
    auction_reviews,
    auction_tickets,
)
from app.services.auction_files import written_files
from app.services.auction_task_views import detail

# A delivered file must not stay in a shared browser's cache. ``no_store`` does not reach a response
# that the route makes itself.
PRIVATE = {"Cache-Control": "no-store"}
# The same headers as the screenshot routes.
PICTURE = {"Cache-Control": "private, max-age=1800", "Vary": "Authorization"}


def _file(found: tuple[Path, Any]) -> FileResponse:
    target, row = found
    return FileResponse(
        target, filename=row.file_name, media_type=row.content_type, headers=PRIVATE
    )


def _picture(found: tuple[Path, str]) -> FileResponse:
    path, media_type = found
    return FileResponse(path, media_type=media_type, headers=PICTURE)


def _review_routes(router: APIRouter, dependency: Callable[..., Any]) -> None:
    @router.get("/reviews")
    def queue(db: Database, actor: Annotated[Any, Depends(dependency)]):
        return success_response(auction_review_views.queue(db, actor))

    @router.get("/reviews/{task_id}")
    def review(task_id: UUID, db: Database, actor: Annotated[Any, Depends(dependency)]):
        return success_response(auction_review_views.review(db, actor, task_id))

    @router.post("/reviews/{task_id}/accept")
    def accept(
        task_id: UUID, body: AcceptWork, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        data = auction_reviews.accept(db, actor, task_id, body)
        db.commit()
        return success_response(data)

    @router.post("/reviews/{task_id}/tickets")
    def open_ticket(
        task_id: UUID, body: OpenTicket, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        auction_reviews.open_ticket(db, actor, task_id, body)
        db.commit()
        return success_response(auction_review_views.review(db, actor, task_id))

    @router.post("/reviews/{task_id}/tickets/{ticket_id}/reply")
    def reply(
        task_id: UUID,
        ticket_id: UUID,
        body: TicketReply,
        db: Database,
        actor: Annotated[Any, Depends(dependency)],
    ):
        auction_reviews.reply(db, actor, task_id, ticket_id, body)
        db.commit()
        return success_response(auction_review_views.review(db, actor, task_id))

    @router.get("/reviews/{task_id}/screenshots")
    def shots(
        task_id: UUID,
        db: Database,
        actor: Annotated[Any, Depends(dependency)],
        before: Annotated[str | None, Query(max_length=100)] = None,
    ):
        return success_response(auction_review_views.shots(db, actor, task_id, before))

    @router.get("/reviews/{task_id}/screenshots/{shot_id}/thumbnail")
    def thumbnail(
        task_id: UUID, shot_id: UUID, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        return _picture(
            auction_review_views.shot_file(db, actor, task_id, shot_id, thumbnail=True)
        )

    @router.get("/reviews/{task_id}/screenshots/{shot_id}/file")
    def picture(
        task_id: UUID, shot_id: UUID, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        return _picture(
            auction_review_views.shot_file(db, actor, task_id, shot_id, thumbnail=False)
        )

    @router.get("/reviews/{task_id}/files/{file_id}")
    def task_file(
        task_id: UUID, file_id: UUID, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        return _file(auction_review_views.task_file(db, actor, task_id, file_id))

    @router.get("/reviews/{task_id}/submissions/{submission_id}/files/{file_id}")
    def delivered_file(
        task_id: UUID,
        submission_id: UUID,
        file_id: UUID,
        db: Database,
        actor: Annotated[Any, Depends(dependency)],
    ):
        return _file(
            auction_review_views.delivered_file(db, actor, task_id, submission_id, file_id)
        )

    @router.get("/tasks/{task_id}/submissions/{submission_id}/files/{file_id}")
    def own_delivered_file(
        task_id: UUID,
        submission_id: UUID,
        file_id: UUID,
        db: Database,
        actor: Annotated[Any, Depends(dependency)],
    ):
        return _file(
            auction_review_views.own_delivered_file(db, actor, task_id, submission_id, file_id)
        )


# ---- dashboard -----------------------------------------------------------------------

router = APIRouter(prefix="/auction-houses", tags=["auction-houses"], dependencies=ENABLED)
_review_routes(router, get_current_admin)


@router.post("/tasks/{task_id}/skip-step")
def skip_step(task_id: UUID, body: SkipStep, db: Database, admin: Admin):
    auction_reviews.skip_step(db, admin, task_id, body.reason)
    db.commit()
    return success_response(detail(db, admin, task_id))


# ---- employee portal and tracker -----------------------------------------------------


def employee_routes(dependency: Callable[..., Any]) -> APIRouter:
    routes = APIRouter(dependencies=ENABLED)
    _review_routes(routes, dependency)

    @routes.post("/tasks/{task_id}/hand-in")
    def hand_in(
        task_id: UUID,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
        delivery: Annotated[str, Form()],
        files: Annotated[list[UploadFile] | None, File()] = None,
    ):
        body = read_json(HandIn, delivery)
        with written_files() as written:
            auction_delivery.hand_in(db, employee, task_id, body, uploads(files), written)
        db.commit()
        return success_response(detail(db, employee, task_id))

    @routes.post("/tasks/{task_id}/tickets/{ticket_id}/reply")
    def holder_reply(
        task_id: UUID,
        ticket_id: UUID,
        body: TicketReply,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        auction_tickets.holder_reply(db, employee, task_id, ticket_id, body)
        db.commit()
        return success_response(detail(db, employee, task_id))

    return routes


portal_router = APIRouter(prefix="/employee-portal/auction-houses", tags=["employee-portal"])
portal_router.include_router(employee_routes(get_current_employee))
agent_router = APIRouter(prefix="/agent/auction-houses", tags=["desktop-agent"])
agent_router.include_router(employee_routes(device_employee))
