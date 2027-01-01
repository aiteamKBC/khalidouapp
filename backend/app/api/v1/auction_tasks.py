"""Spec 023: house boards and tasks (contract-m1.md).

Dashboard routes are under ``/auction-houses``. Employee routes are built once by
``employee_routes`` and mounted for the portal and for the tracker, so the two cannot differ.
Rules, scope and what each person may see live in ``app.services.auction_tasks``.
"""

from collections.abc import Callable
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Path, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.assessment_deps import Database
from app.api.auction_deps import LinkedAdmin, linked_admin
from app.api.deps import DeviceAuthContext, get_current_device, get_current_employee
from app.api.hci_cache import no_store
from app.api.multipart import read_json, uploads
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.domain.auction_houses.column_list import Wanted
from app.models import Employee
from app.schemas.auction_houses import (
    ArchiveTask,
    Assignment,
    BlockTask,
    ChecklistAdd,
    ChecklistChange,
    CommentAdd,
    DependencyAdd,
    FailTask,
    HouseTaskCreate,
    HouseTaskUpdate,
    TaskDictation,
    TaskBatchCreate,
    MoveTask,
    AskExtension, CommentEdit, ResolveExtension, WorkQuestion,
    UnblockTask,
)
from app.services import auction_planning, auction_dictation, auction_deadlines, auction_conversation
from app.services import auction_columns, auction_failure, auction_task_form, auction_tasks
from app.services import auction_task_parts as parts
from app.services.auction_files import written_files
from app.services.auction_scope import require_enabled
from app.services.auction_task_common import Actor
from app.services.auction_task_views import detail
from app.services.task_attachments import MAX_TASK_ATTACHMENT_BYTES

ENABLED = [Depends(require_enabled), Depends(no_store)]


def column_wanted(
    q: Annotated[str, Query(max_length=200)] = "",
    holder: Annotated[UUID | Literal["none"] | None, Query()] = None,
    label: Annotated[str | None, Query(max_length=40)] = None,
    priority: Annotated[Literal["low", "medium", "high", "urgent"] | None, Query()] = None,
    due: Annotated[Literal["overdue", "week"] | None, Query()] = None,
    blocked: Annotated[bool, Query()] = False,
    kind: Annotated[Literal["single", "bulk", "part", "routine"] | None, Query()] = None,
    sort: Annotated[
        Literal["task", "holder", "points", "deadline", "priority", "labels", "kind", "status"]
        | None,
        Query(),
    ] = None,
    descending: Annotated[bool, Query()] = False,
) -> Wanted:
    return Wanted(
        text=q,
        holder=None if holder is None else str(holder),
        label=label,
        priority=priority,
        due=due,
        blocked=blocked,
        kind=kind,
        sort=sort,
        descending=descending,
    )


ColumnWanted = Annotated[Wanted, Depends(column_wanted)]
ColumnId = Annotated[str, Path(max_length=40)]
Start = Annotated[int, Query(ge=0, le=100_000)]


def _saved(db: Session, actor: Actor, task_id: UUID) -> dict[str, Any]:
    db.commit()
    return success_response(detail(db, actor, task_id))


def _task_routes(router: APIRouter, dependency: Callable[..., Any]) -> None:
    """The task routes a manager and the person doing the work share."""

    @router.get("/tasks/{task_id}")
    def read(task_id: UUID, db: Database, actor: Annotated[Any, Depends(dependency)]):
        # A manager about to see who bid before is written down as a reader of those bids first.
        if auction_failure.open_earlier(db, actor, task_id):
            db.commit()
        return success_response(detail(db, actor, task_id))

    @router.post("/tasks/{task_id}/checklist")
    def add_item(
        task_id: UUID, body: ChecklistAdd, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        parts.add_item(db, actor, task_id, body.title)
        return _saved(db, actor, task_id)

    @router.patch("/tasks/{task_id}/checklist/{item_id}")
    def change_item(
        task_id: UUID,
        item_id: UUID,
        body: ChecklistChange,
        db: Database,
        actor: Annotated[Any, Depends(dependency)],
    ):
        parts.change_item(db, actor, task_id, item_id, body)
        return _saved(db, actor, task_id)

    @router.delete("/tasks/{task_id}/checklist/{item_id}")
    def remove_item(
        task_id: UUID, item_id: UUID, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        parts.remove_item(db, actor, task_id, item_id)
        return _saved(db, actor, task_id)

    @router.patch("/tasks/{task_id}/comments/{comment_id}")
    def edit_comment(task_id: UUID, comment_id: UUID, body: CommentEdit, db: Database,
                     actor: Annotated[Any, Depends(dependency)]):
        auction_conversation.edit(db, actor, task_id, comment_id, body)
        return _saved(db, actor, task_id)

    @router.get("/tasks/{task_id}/comments/{comment_id}/history")
    def comment_history(task_id: UUID, comment_id: UUID, db: Database,
                        actor: Annotated[Any, Depends(dependency)]):
        return success_response(auction_conversation.history(db, actor, task_id, comment_id))

    @router.post("/tasks/{task_id}/comments")
    def comment(
        task_id: UUID, body: CommentAdd, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        parts.add_comment(db, actor, task_id, body.body, for_worker=body.for_worker,
                          mention=body.mention, reply_to=body.reply_to)
        return _saved(db, actor, task_id)

    @router.post("/tasks/{task_id}/attachments")
    def attach(
        task_id: UUID,
        db: Database,
        actor: Annotated[Any, Depends(dependency)],
        file: Annotated[UploadFile, File()],
    ):
        parts.add_attachment(
            db,
            actor,
            task_id,
            filename=file.filename,
            content_type=file.content_type,
            content=file.file.read(MAX_TASK_ATTACHMENT_BYTES + 1),
        )
        return _saved(db, actor, task_id)

    @router.get("/tasks/{task_id}/attachments/{attachment_id}/file")
    def download(
        task_id: UUID, attachment_id: UUID, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        target, attachment = parts.attachment_file(db, actor, task_id, attachment_id)
        return FileResponse(
            target, filename=attachment.file_name, media_type=attachment.content_type
        )

    @router.post("/tasks/{task_id}/block")
    def block(
        task_id: UUID, body: BlockTask, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        parts.block(db, actor, task_id, body.reason, body.waiting_on)
        return _saved(db, actor, task_id)

    @router.post("/tasks/{task_id}/unblock")
    def unblock(
        task_id: UUID, body: UnblockTask, db: Database, actor: Annotated[Any, Depends(dependency)]
    ):
        parts.unblock(db, actor, task_id, body.note)
        return _saved(db, actor, task_id)


# ---- dashboard -----------------------------------------------------------------------

router = APIRouter(prefix="/auction-houses", tags=["auction-houses"], dependencies=ENABLED)
_task_routes(router, linked_admin)


@router.post("/tasks/{task_id}/extension")
def decide_extension(task_id: UUID, body: ResolveExtension, db: Database, admin: LinkedAdmin):
    auction_deadlines.extension(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.patch("/tasks/{task_id}")
def update(task_id: UUID, body: HouseTaskUpdate, db: Database, admin: LinkedAdmin):
    auction_tasks.update(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.post("/tasks/{task_id}/assign")
def assign(task_id: UUID, body: Assignment, db: Database, admin: LinkedAdmin):
    auction_tasks.assign(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.post("/tasks/{task_id}/fail")
def fail(task_id: UUID, body: FailTask, db: Database, admin: LinkedAdmin):
    auction_failure.fail(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.post("/tasks/{task_id}/archive")
def archive(task_id: UUID, body: ArchiveTask, db: Database, admin: LinkedAdmin):
    auction_tasks.archive(
        db, admin, task_id, body.reason, confirm_closes=body.confirm_closes
    )
    db.commit()
    return success_response({"archived": True})


@router.post("/tasks/{task_id}/dependencies")
def add_dependency(task_id: UUID, body: DependencyAdd, db: Database, admin: LinkedAdmin):
    parts.add_dependency(db, admin, task_id, body.depends_on_task_id)
    return _saved(db, admin, task_id)


@router.delete("/tasks/{task_id}/dependencies/{dependency_id}")
def remove_dependency(task_id: UUID, dependency_id: UUID, db: Database, admin: LinkedAdmin):
    parts.remove_dependency(db, admin, task_id, dependency_id)
    return _saved(db, admin, task_id)


@router.get("/{house_id}/board")
def board(house_id: UUID, db: Database, admin: LinkedAdmin):
    return success_response(auction_tasks.board(db, admin, house_id))


@router.get("/{house_id}/columns/{column_id}")
def column(
    house_id: UUID,
    column_id: ColumnId,
    db: Database,
    admin: LinkedAdmin,
    wanted: ColumnWanted,
    start: Start = 0,
):
    return success_response(
        auction_columns.for_manager(db, admin, house_id, column_id, wanted, start)
    )


@router.get("/{house_id}/workday")
def workday(house_id: UUID, db: Database, admin: LinkedAdmin,
            view: Literal["today", "late", "review", "blocked", "decide", "capacity", "week"] = "today",
            offset: Start = 0):
    return success_response(auction_planning.plan(db, admin, house_id, view, offset))


@router.post("/{house_id}/work-question")
def work_question(house_id: UUID, body: WorkQuestion, db: Database, admin: LinkedAdmin):
    return success_response(auction_dictation.suggest(db, admin, house_id, body))


@router.post("/{house_id}/task-draft")
def suggest_task(house_id: UUID, body: TaskDictation, db: Database, admin: LinkedAdmin):
    return success_response(auction_dictation.suggest(db, admin, house_id, body))


@router.post("/{house_id}/task-batch", status_code=201)
def create_batch(house_id: UUID, body: TaskBatchCreate, db: Database, admin: LinkedAdmin):
    return success_response(auction_tasks.create_batch(db, admin, house_id, body))


@router.get("/{house_id}/form")
def form(house_id: UUID, db: Database, admin: LinkedAdmin, task_id: Annotated[UUID | None, Query()] = None):
    return success_response(auction_task_form.form(db, admin, house_id, task_id))


@router.post("/{house_id}/tasks", status_code=201)
def create(
    house_id: UUID,
    db: Database,
    admin: LinkedAdmin,
    task: Annotated[str, Form()],
    files: Annotated[list[UploadFile] | None, File()] = None,
):
    """The files travel with the task, so a house that requires them never gets a task without."""
    body = read_json(HouseTaskCreate, task)
    with written_files() as written:
        task_id = auction_tasks.create(db, admin, house_id, body, uploads(files), written)
    return _saved(db, admin, task_id)


# ---- employee portal and tracker -----------------------------------------------------


def employee_routes(dependency: Callable[..., Any]) -> APIRouter:
    routes = APIRouter()

    # The one route that answers while the feature is off.
    @routes.get("/status", dependencies=[Depends(no_store)])
    def status(db: Database, employee: Annotated[Employee, Depends(dependency)]):
        return success_response(auction_tasks.employee_status(db, employee))

    enabled = APIRouter(dependencies=ENABLED)

    @enabled.get("/work")
    def work(
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
        house_id: Annotated[UUID | None, Query()] = None,
    ):
        return success_response(auction_tasks.work(db, employee, house_id))

    @enabled.get("/houses/{house_id}/columns/{column_id}")
    def column(
        house_id: UUID,
        column_id: ColumnId,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
        wanted: ColumnWanted,
        start: Start = 0,
    ):
        return success_response(
            auction_tasks.column(db, employee, house_id, column_id, wanted, start)
        )

    @enabled.post("/tasks/{task_id}/extension")
    def ask_extension(task_id: UUID, body: AskExtension, db: Database,
                      employee: Annotated[Employee, Depends(dependency)]):
        auction_deadlines.extension(db, employee, task_id, body)
        return _saved(db, employee, task_id)

    @enabled.post("/tasks/{task_id}/move")
    def move(
        task_id: UUID,
        body: MoveTask,
        db: Database,
        employee: Annotated[Employee, Depends(dependency)],
    ):
        auction_tasks.move(db, employee, task_id, body.column_id)
        return _saved(db, employee, task_id)

    _task_routes(enabled, dependency)
    routes.include_router(enabled)
    return routes


def device_employee(
    db: Database, auth: Annotated[DeviceAuthContext, Depends(get_current_device)]
) -> Employee:
    employee = db.get(Employee, auth.device.employee_id) if auth.device.employee_id else None
    if employee is None or employee.company_id != auth.device.company_id:
        raise ApiError("NOT_FOUND", "Not found.", 404)
    return employee


portal_router = APIRouter(prefix="/employee-portal/auction-houses", tags=["employee-portal"])
portal_router.include_router(employee_routes(get_current_employee))
agent_router = APIRouter(prefix="/agent/auction-houses", tags=["desktop-agent"])
agent_router.include_router(employee_routes(device_employee))
