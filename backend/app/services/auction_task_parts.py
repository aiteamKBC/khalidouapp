"""The pieces of one house task: checklist, comments, files, blocking and dependencies.

Managers and the people doing the work use the same functions; ``permissions`` decides.
Everything flushes and leaves the commit to the route.
"""

from collections.abc import Collection, Iterable
from pathlib import Path
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import OWN_MOVES
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAttachment,
    TaskChecklistItem,
    TaskComment,
    TaskDependency,
    TaskLot,
)
from app.schemas.auction_houses import ChecklistChange
from app.services import auction_shares
from app.services.auction_files import TASK_FILES, private_file
from app.services.auction_lots import refuse_settled
from app.services.auction_scope import managed_house
from app.services.auction_task_awards import active_award
from app.services.auction_task_common import (
    Actor,
    is_waiting,
    lock_task,
    log,
    permissions,
    read_task,
    require,
    require_unfinished,
    task_values,
)
from app.services.auction_task_notices import tell, tell_many
from app.services.auction_task_rules import field_hidden
from app.services.task_attachments import stage_task_attachment
from app.services.task_records import mark_task_blocked


def _open(db: Session, actor: Actor, task_id: UUID, *, finished: bool = False):
    """The locked task, its house, its rules and what this person may do with it."""
    task, house = lock_task(db, actor, task_id)
    if not finished:
        require_unfinished(task)
        refuse_settled(db, task)
        if isinstance(actor, Employee) and task.stage not in OWN_MOVES:
            raise ApiError(
                "WORK_HANDED_IN",
                "This work was handed in, so it cannot change while it is being reviewed.",
                409,
            )
    values = task_values(db, task)
    can = permissions(actor, task, values, waiting=is_waiting(db, task, values))
    return task, house, values, can


# ---- checklist -----------------------------------------------------------------------


def _items(db: Session, task: Task) -> list[TaskChecklistItem]:
    return list(
        db.scalars(
            select(TaskChecklistItem)
            .where(TaskChecklistItem.task_id == task.id)
            .order_by(TaskChecklistItem.position, TaskChecklistItem.created_at)
        )
    )


def _item(items: list[TaskChecklistItem], item_id: UUID) -> TaskChecklistItem:
    found = next((item for item in items if item.id == item_id), None)
    if found is None:
        raise ApiError("CHECKLIST_ITEM_NOT_FOUND", "This checklist item was not found.", 404)
    return found


def _may_edit_checklist(can: dict[str, bool]) -> None:
    require(
        can["edit_checklist"],
        "CHECKLIST_LOCKED",
        "You can tick items here, but only a house manager can change the list.",
    )


def _may_change_item(actor: Actor, can: dict[str, bool], item: TaskChecklistItem) -> None:
    """The holder adds steps and changes those; a manager's steps are the manager's."""
    _may_edit_checklist(can)
    require(
        isinstance(actor, AdminUser) or item.created_by_employee_id == actor.id,
        "CHECKLIST_ITEM_LOCKED",
        "You can tick this step, but only a house manager can change or delete it.",
    )


def add_item(db: Session, actor: Actor, task_id: UUID, title: str) -> None:
    task, _house, values, can = _open(db, actor, task_id)
    _may_edit_checklist(can)
    if values["task_form.checklist"] == "off":
        raise field_hidden("checklist", "task_form.checklist")
    items = _items(db, task)
    position = max((item.position for item in items), default=-1) + 1
    db.add(
        TaskChecklistItem(
            task_id=task.id,
            title=title,
            completed=False,
            position=position,
            created_by_employee_id=None if isinstance(actor, AdminUser) else actor.id,
        )
    )
    log(db, actor, task, "checklist_added", {"title": title})
    db.flush()


def change_item(
    db: Session, actor: Actor, task_id: UUID, item_id: UUID, change: ChecklistChange
) -> None:
    task, _house, _values, can = _open(db, actor, task_id)
    items = _items(db, task)
    item = _item(items, item_id)
    if change.title is not None or change.position is not None:
        _may_change_item(actor, can, item)
    changes = []
    if change.completed is not None and change.completed != item.completed:
        item.completed = change.completed
        changes.append("ticked" if change.completed else "unticked")
    if change.title is not None and change.title != item.title:
        item.title = change.title
        changes.append("renamed")
    if change.position is not None and change.position != items.index(item):
        changes.append("reordered")
        items.remove(item)
        items.insert(change.position, item)
        for position, row in enumerate(items):
            row.position = position
    for done in changes:
        log(db, actor, task, "checklist_changed", {"title": item.title, "change": done})
    db.flush()


def remove_item(db: Session, actor: Actor, task_id: UUID, item_id: UUID) -> None:
    task, _house, _values, can = _open(db, actor, task_id)
    items = _items(db, task)
    item = _item(items, item_id)
    _may_change_item(actor, can, item)
    if task.deliverable == "checklist" and len(items) == 1:
        raise ApiError("CHECKLIST_REQUIRED", "Keep the last required item.", 409)
    items.remove(item)
    for position, row in enumerate(items):  # no gaps, so a position is always a place in the list
        row.position = position
    db.delete(item)
    log(db, actor, task, "checklist_removed", {"title": item.title})
    db.flush()


# ---- comments and files --------------------------------------------------------------


def add_comment(
    db: Session, actor: Actor, task_id: UUID, body: str, *, for_worker: bool = False,
    reply_to: UUID | None = None, mention: str | None = None,
) -> None:
    task, house, values, _can = _open(db, actor, task_id, finished=True)
    from app.services.auction_conversation import check_reply, notify

    by_admin = isinstance(actor, AdminUser)
    check_reply(db, actor, task, reply_to)
    comment = TaskComment(
        reply_to=reply_to, mention=mention,
        task_id=task.id,
        admin_user_id=actor.id if by_admin else None,
        employee_id=None if by_admin else actor.id,
        body=body,
        for_worker=for_worker and by_admin,
    )
    db.add(comment)
    db.flush()
    log(db, actor, task, "comment_added", {"comment_id": str(comment.id)})
    tell(
        db, task, house, actor, values["notifications.comment"],
        kind="house_comment",
        key=str(comment.id),
        title=("New comment", "تعليق جديد"),
        to_holder=(f"There is a new comment on “{task.name}”.", f"تعليق جديد على «{task.name}»."),
        to_admins=(
            f"{actor.name} commented on “{task.name}”.",
            f"تعليق جديد من {actor.name} على «{task.name}».",
        ),
    )
    db.flush()
    award = active_award(db, task.id) if "helpers" in values["notifications.comment"] else None
    if award is not None:
        own = actor.employee_id if isinstance(actor, AdminUser) else actor.id
        tell_many(
            db, task,
            kind="house_comment",
            key=str(comment.id),
            title=("New comment", "تعليق جديد"),
            message=(
                f"There is a new comment on “{task.name}”.", f"تعليق جديد على «{task.name}»."
            ),
            employee_ids=auction_shares.in_force(db, award.id).keys() - {own},
        )
    db.flush()
    if mention:
        notify(db, task, actor, mention, "house_comment", str(comment.id),
               ("You were mentioned", "تمت الإشارة إليك"))


def add_attachment(
    db: Session,
    actor: Actor,
    task_id: UUID,
    *,
    filename: str | None,
    content_type: str | None,
    content: bytes,
) -> None:
    task, _house, _values, can = _open(db, actor, task_id)
    if not can["attach"]:
        raise field_hidden("attachments", "task_form.attachments")
    attachment = stage_task_attachment(
        db, task, uploader=actor, filename=filename, content_type=content_type, content=content
    )
    log(db, actor, task, "attachment_added", {"file_name": attachment.file_name})
    db.flush()


def attachment_file(
    db: Session, actor: Actor, task_id: UUID, attachment_id: UUID
) -> tuple[Path, TaskAttachment]:
    task, _house = read_task(db, actor, task_id)
    attachment = db.scalar(
        select(TaskAttachment).where(
            TaskAttachment.id == attachment_id,
            TaskAttachment.task_id == task.id,
            TaskAttachment.company_id == task.company_id,
        )
    )
    if attachment is None:
        raise ApiError("ATTACHMENT_NOT_FOUND", "This file was not found.", 404)
    return private_file(TASK_FILES, attachment.storage_path), attachment


# ---- blocked -------------------------------------------------------------------------


def _may_block(can: dict[str, bool]) -> None:
    require(
        can["block"],
        "BLOCK_NOT_ALLOWED",
        "You cannot mark this work as blocked or unblocked. Ask the house manager.",
    )


def block(db: Session, actor: Actor, task_id: UUID, reason: str, waiting_on: str | None = None) -> None:
    from app.services.auction_conversation import notify

    key = str(uuid4())
    task, house, values, can = _open(db, actor, task_id)
    _may_block(can)
    if isinstance(actor, AdminUser):
        mark_task_blocked(task, reason, admin=actor)
    else:
        mark_task_blocked(task, reason, employee=actor)
    task.waiting_on = waiting_on
    log(db, actor, task, "blocked", {"reason": reason, **({"waiting_on": waiting_on} if waiting_on else {})})
    tell(
        db, task, house, actor, values["notifications.blocked"],
        kind="house_blocked",
        key=key,
        title=("Work blocked", "توقف العمل"),
        to_holder=(
            f"“{task.name}” was marked as blocked. Open it to read why.",
            f"وُضعت على «{task.name}» علامة متوقفة. افتحها لقراءة السبب.",
        ),
        to_admins=(
            f"{actor.name} marked “{task.name}” as blocked. Open it to read why.",
            f"بلاغ توقف من {actor.name} على «{task.name}». افتحها لقراءة السبب.",
        ),
    )
    db.flush()
    if waiting_on:
        notify(db, task, actor, waiting_on, "house_blocked", key,
               ("Your help is needed", "المهمة في انتظارك"))


def unblock(db: Session, actor: Actor, task_id: UUID, note: str | None) -> None:
    task, house, values, can = _open(db, actor, task_id)
    _may_block(can)
    if task.blocked_reason is None:
        raise ApiError("NOT_BLOCKED", "This task is not blocked.", 409)
    task.blocked_reason = None
    task.waiting_on = None
    task.block_resolution_note = note or None
    log(db, actor, task, "unblocked", {"note": note} if note else None)
    tell(
        db, task, house, actor, values["notifications.blocked"],
        kind="house_blocked",
        key=str(uuid4()),
        title=("Work can continue", "يمكن استئناف العمل"),
        to_holder=(
            f"“{task.name}” is no longer blocked.", f"زال التوقف عن «{task.name}»."
        ),
        to_admins=(
            f"{actor.name} unblocked “{task.name}”.",
            f"رفع {actor.name} التوقف عن «{task.name}».",
        ),
    )
    db.flush()


# ---- dependencies --------------------------------------------------------------------


def house_edges(db: Session, house_id: UUID) -> list[tuple[UUID, UUID]]:
    """(task, the task it needs) for the house's live work.

    A task given out in pieces is done when they are, so it needs each of them.
    """
    links = (
        select(TaskDependency.task_id, TaskDependency.depends_on_task_id).join(
            Task, Task.id == TaskDependency.task_id
        ),
        select(TaskLot.from_task_id, TaskLot.task_id).join(Task, Task.id == TaskLot.from_task_id),
    )
    return [
        (row[0], row[1])
        for link in links
        for row in db.execute(link.where(Task.house_id == house_id, Task.status == "active"))
    ]


def reachable(edges: Iterable[tuple[UUID, UUID]], start: UUID) -> set[UUID]:
    """Everything that can be reached from ``start``, itself included."""
    following: dict[UUID, list[UUID]] = {}
    for source, target in edges:
        following.setdefault(source, []).append(target)
    seen, queue = {start}, [start]
    while queue:
        for target in following.get(queue.pop(), ()):
            if target not in seen:
                seen.add(target)
                queue.append(target)
    return seen


def lock_tasks(db: Session, admin: AdminUser, task_ids: Collection[UUID]) -> None:
    """Lock several task rows in one fixed order, before any house row.

    Saving a dependency makes PostgreSQL lock the needed task's row too. Taking it only then,
    with the house already locked, could deadlock with someone changing that task.
    """
    if task_ids:
        db.execute(
            select(Task.id)
            .where(
                Task.id.in_(task_ids),
                Task.company_id == admin.company_id,
                Task.house_id.in_(select(AuctionHouse.id).where(managed_house(admin))),
            )
            .order_by(Task.id)
            .with_for_update(of=Task)
        ).all()


def link_dependencies(
    db: Session, task: Task, house: AuctionHouse, needed_ids: Collection[UUID]
) -> None:
    """Rows locked with ``lock_tasks`` first. Refuses other houses and loops of any length."""
    found = set(
        db.scalars(
            select(Task.id).where(
                Task.id.in_(needed_ids),
                Task.company_id == house.company_id,
                Task.house_id == house.id,
                Task.status == "active",
            )
        )
    )
    if found != set(needed_ids):
        raise ApiError(
            "DEPENDENCY_NOT_IN_HOUSE", "Choose tasks that belong to this house and are not archived.", 422
        )
    edges = house_edges(db, house.id)
    for needed_id in needed_ids:
        if (task.id, needed_id) in edges:
            continue
        if task.id in reachable(edges, needed_id):
            raise ApiError(
                "DEPENDENCY_CYCLE",
                "That task already waits for this one, directly or through others. Choose another.",
                409,
            )
        db.add(TaskDependency(task_id=task.id, depends_on_task_id=needed_id))
        edges.append((task.id, needed_id))
    db.flush()


def add_dependency(db: Session, admin: AdminUser, task_id: UUID, needed_id: UUID) -> None:
    lock_tasks(db, admin, {task_id, needed_id})
    task, house, values, _can = _open(db, admin, task_id)
    if values["task_form.dependencies"] == "off":
        raise field_hidden("depends_on", "task_form.dependencies")
    link_dependencies(db, task, house, [needed_id])
    log(db, admin, task, "dependency_added", {"task_id": str(needed_id)})
    db.flush()


def remove_dependency(db: Session, admin: AdminUser, task_id: UUID, dependency_id: UUID) -> None:
    task, _house, _values, _can = _open(db, admin, task_id)
    dependency = db.scalar(
        select(TaskDependency).where(
            TaskDependency.id == dependency_id, TaskDependency.task_id == task.id
        )
    )
    if dependency is None:
        raise ApiError("DEPENDENCY_NOT_FOUND", "This dependency was not found.", 404)
    log(db, admin, task, "dependency_removed", {"task_id": str(dependency.depends_on_task_id)})
    db.delete(dependency)
    db.flush()
