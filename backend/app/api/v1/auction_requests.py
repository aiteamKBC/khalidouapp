"""Spec 023: work employees ask for (contract-requests.md). A request is named by its task's id."""

from collections.abc import Callable
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.assessment_deps import Database
from app.api.auction_deps import LinkedAdmin
from app.api.deps import get_current_employee
from app.api.hci_cache import no_store
from app.api.multipart import read_json, uploads
from app.api.v1.auction_tasks import device_employee
from app.core.responses import success_response
from app.models import Employee
from app.schemas.auction_houses import (
    AcceptTerms,
    AnswerRequest,
    AskForTask,
    DeclineRequest,
    RefuseTerms,
)
from app.services import auction_request_views as views
from app.services import auction_requests
from app.services.auction_files import written_files
from app.services.auction_scope import require_enabled
from app.services.auction_task_common import Actor

ENABLED = [Depends(require_enabled), Depends(no_store)]
Before = Annotated[str | None, Query(max_length=100)]


def _saved(db: Session, actor: Actor, task_id: UUID) -> dict[str, Any]:
    db.commit()
    return success_response(views.detail(db, actor, task_id))


def _file(db: Session, actor: Actor, task_id: UUID, file_id: UUID) -> FileResponse:
    target, attachment = auction_requests.file(db, actor, task_id, file_id)
    return FileResponse(target, filename=attachment.file_name, media_type=attachment.content_type)


router = APIRouter(prefix="/auction-houses", tags=["auction-houses"], dependencies=ENABLED)


@router.get("/requests")
def listed(
    db: Database,
    admin: LinkedAdmin,
    state: views.Tab = "waiting",
    house_id: Annotated[UUID | None, Query()] = None,
    before: Before = None,
):
    return success_response(views.listed(db, admin, state, house_id, before))


@router.get("/requests/{task_id}")
def read(task_id: UUID, db: Database, admin: LinkedAdmin):
    return success_response(views.detail(db, admin, task_id))


@router.post("/requests/{task_id}/answer")
def answer(task_id: UUID, body: AnswerRequest, db: Database, admin: LinkedAdmin):
    auction_requests.answer(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.post("/requests/{task_id}/decline")
def decline(task_id: UUID, body: DeclineRequest, db: Database, admin: LinkedAdmin):
    auction_requests.decline(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.get("/requests/{task_id}/files/{file_id}")
def file(task_id: UUID, file_id: UUID, db: Database, admin: LinkedAdmin):
    return _file(db, admin, task_id, file_id)


def employee_routes(dependency: Callable[..., Any]) -> APIRouter:
    routes = APIRouter(dependencies=ENABLED)
    Me = Annotated[Employee, Depends(dependency)]

    @routes.get("/requests")
    def mine(db: Database, employee: Me, before: Before = None):  # type: ignore[valid-type]
        return success_response(views.mine(db, employee, before))

    @routes.get("/requests/form")
    def form(db: Database, employee: Me):  # type: ignore[valid-type]
        return success_response(views.form(db, employee))

    @routes.post("/requests", status_code=201)
    def ask(
        db: Database,
        employee: Me,  # type: ignore[valid-type]
        request: Annotated[str, Form()],
        files: Annotated[list[UploadFile] | None, File()] = None,
    ):
        body = read_json(AskForTask, request)
        with written_files() as written:
            task_id = auction_requests.ask(db, employee, body, uploads(files), written)
        return _saved(db, employee, task_id)

    @routes.get("/requests/{task_id}")
    def read_own(task_id: UUID, db: Database, employee: Me):  # type: ignore[valid-type]
        return success_response(views.detail(db, employee, task_id))

    @routes.post("/requests/{task_id}/withdraw")
    def withdraw(task_id: UUID, db: Database, employee: Me):  # type: ignore[valid-type]
        auction_requests.withdraw(db, employee, task_id)
        return _saved(db, employee, task_id)

    @routes.post("/requests/{task_id}/accept")
    def accept(task_id: UUID, body: AcceptTerms, db: Database, employee: Me):  # type: ignore[valid-type]
        auction_requests.accept(db, employee, task_id, body)
        return _saved(db, employee, task_id)

    @routes.post("/requests/{task_id}/refuse")
    def refuse(task_id: UUID, body: RefuseTerms, db: Database, employee: Me):  # type: ignore[valid-type]
        auction_requests.refuse(db, employee, task_id, body)
        return _saved(db, employee, task_id)

    @routes.get("/requests/{task_id}/files/{file_id}")
    def own_file(task_id: UUID, file_id: UUID, db: Database, employee: Me):  # type: ignore[valid-type]
        return _file(db, employee, task_id, file_id)

    return routes


portal_router = APIRouter(prefix="/employee-portal/auction-houses", tags=["employee-portal"])
portal_router.include_router(employee_routes(get_current_employee))
agent_router = APIRouter(prefix="/agent/auction-houses", tags=["desktop-agent"])
agent_router.include_router(employee_routes(device_employee))
