"""The one link between the tracker and auction houses: which house task a session names (spec 023).

Nothing here starts, ends or times a session.
"""

from datetime import UTC, datetime
from typing import Any, cast
from uuid import UUID

from sqlalchemy import CursorResult, and_, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses import board
from app.models import (
    AdminUser,
    AuctionHouse,
    Device,
    Employee,
    Task,
    TaskNotification,
    WorkFocusRequest,
    WorkSession,
)
from app.schemas.auction_houses import NoticesSeen
from app.services.auction_bans import STRIKE_NOTICES
from app.services.auction_labels import house_name
from app.services.auction_paging import before_mark, page_mark
from app.services.auction_request_common import open_or_named, workable
from app.services.auction_scope import REQUESTED, get_held_task, works_on
from app.services.session_tracking import ACTIVE_SESSION_STATUSES, utc
from app.services.task_records import notification_arabic
from app.services.task_time import employee_task_time_totals

# The tracker knows only these stage names.
TRACKER_STAGE = {board.HELD: "assigned", board.WORKING: "in_progress"}
NOTICES_ON_A_PAGE = 30


def _selectable(employee: Employee):
    """Work this person holds or helps with, while it is being done."""
    return (
        select(Task, AuctionHouse)
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(
            AuctionHouse.company_id == employee.company_id,
            works_on(employee),
            Task.stage.in_(list(board.SELECTABLE)),
        )
    )


def selectable_task(
    db: Session, employee: Employee, task_id: UUID, *, lock: bool = False
) -> tuple[Task, AuctionHouse] | None:
    row = db.execute(_selectable(employee).where(Task.id == task_id)).unique().one_or_none()
    if row:
        return (row[0], row[1])
    # Work they asked for and that is not agreed yet, where the house lets them start.
    asked = workable(db, employee, task_id, lock=lock)
    return asked[0] if asked else None


def _tracker_fields(task: Task) -> dict[str, Any]:
    """The names installed trackers read. Those of the old projects stay, empty."""
    return {
        "id": str(task.id),
        "company_id": str(task.company_id),
        "project_id": None,
        "assignee_employee_id": str(task.assignee_employee_id)
        if task.assignee_employee_id
        else None,
        "created_by_employee_id": str(task.created_by_employee_id)
        if task.created_by_employee_id
        else None,
        "collaborator_employee_ids": [],
        "team_id": None,
        "name": task.name,
        "description": task.description,
        "status": task.status,
        "reward_points": None,
        "delivery_mode": None,
        "auction_state": None,
        "position": task.position,
        "completed_at": task.completed_at.isoformat() if task.completed_at else None,
        "start_date": task.start_date.isoformat() if task.start_date else None,
        "deadline": task.deadline.isoformat() if task.deadline else None,
        "estimated_minutes": task.estimated_minutes,
        "labels": task.labels or [],
        "recurrence_rule": None,
        "priority": task.priority,
        "blocked_reason": task.blocked_reason,
        "blocked_at": task.blocked_at.isoformat() if task.blocked_at else None,
        "block_resolution_note": task.block_resolution_note,
        "review_note": None,
        "completion_note": None,
        "is_system_default": False,
        "checklist": [
            {
                "id": str(item.id),
                "title": item.title,
                "completed": item.completed,
                "position": item.position,
                "assignee_employee_id": str(item.assignee_employee_id)
                if item.assignee_employee_id
                else None,
            }
            for item in task.checklist_items
        ],
        "created_at": task.created_at.isoformat(),
        "updated_at": task.updated_at.isoformat(),
    }


def tracker_tasks(db: Session, employee: Employee) -> list[dict[str, Any]]:
    """House work this person does, in the shape the tracker already reads."""
    held = db.execute(_selectable(employee).order_by(Task.name, Task.id)).unique().all()
    asked = workable(db, employee)
    rows = [*((task, house) for task, house in held), *asked]
    totals = employee_task_time_totals(
        db,
        company_id=employee.company_id,
        employee_id=employee.id,
        task_ids=[task.id for task, _house in rows],
    )
    return [
        {
            **_tracker_fields(task),
            "stage": TRACKER_STAGE[task.stage],
            "project_name": house_name(house),
            "team_name": None,
            "house_id": str(house.id),
            # Its stage and checklist change on the house screens, under the house's rules.
            "can_update_stage": False,
            # A request that nobody agreed to yet. It has no points.
            "requested": task.status == REQUESTED,
            **totals.get(task.id, {"active_seconds": 0, "idle_seconds": 0, "tracked_seconds": 0}),
        }
        for task, house in rows
    ]


def session_context(db: Session, device: Device, task_id: UUID) -> dict[str, Any] | None:
    """What a session's event records about a house task, or None when it is not one to select."""
    employee = db.get(Employee, device.employee_id)
    found = selectable_task(db, employee, task_id, lock=True) if employee else None
    if found is None:
        return None
    task, house = found
    return {
        "task_id": str(task.id),
        "task_name": task.name,
        "project_id": None,
        "project_name": house_name(house),
        "team_id": None,
        "team_name": None,
        "house_id": str(house.id),
    }


def carried_task(db: Session, device: Device, task_id: UUID | None) -> UUID | None:
    """The task a restarted session keeps: the same one while it can still be selected, else none."""
    if task_id is None or session_context(db, device, task_id) is None:
        return None
    return task_id


def holds(db: Session, employee: Employee, task_id: UUID) -> bool:
    """Whether a meeting may name this task: they hold it or help with it."""
    if db.scalar(select(Task.id).where(Task.id == task_id, works_on(employee))) is not None:
        return True
    return bool(workable(db, employee, task_id, lock=True))


def _pending(db: Session, employee: Employee) -> WorkFocusRequest | None:
    return db.scalar(
        select(WorkFocusRequest).where(
            WorkFocusRequest.employee_id == employee.id, WorkFocusRequest.applied_at.is_(None)
        )
    )


def task_selected(db: Session, employee: Employee, task_id: UUID | None) -> None:
    """After the tracker switched: the portal's choice is spent, and a held card may start."""
    pending = _pending(db, employee)
    if pending is not None:
        pending.applied_at = datetime.now(UTC)
        db.flush()
    found = selectable_task(db, employee, task_id) if task_id else None
    if found is None or found[0].stage != board.HELD:
        return
    if found[0].assignee_employee_id != employee.id:
        return  # A helper's choice never moves the holder's card.
    from app.services.auction_settings import values_for
    from app.services.auction_tasks import start_if_held

    task, house = found
    values = values_for(db, employee.company_id, house_id=house.id, task_id=task.id)
    if not values["board.follow_working_on"]:
        return
    try:
        task, _house = get_held_task(db, employee, task.id, lock=True)
    except ApiError:  # Given to someone else a moment ago; the switch itself already succeeded.
        return
    start_if_held(db, employee, task)


def last_task(db: Session, employee: Employee) -> dict[str, Any] | None:
    """The task to offer with one click after a restart or on a new day, while it is still theirs.

    It is only ever offered: nothing selects it without the person asking.
    """
    task_id = db.scalar(
        select(WorkSession.task_id)
        .where(
            WorkSession.company_id == employee.company_id,
            WorkSession.employee_id == employee.id,
            WorkSession.task_id.is_not(None),
        )
        .order_by(WorkSession.started_at.desc())
        .limit(1)
    )
    if task_id is None:
        return None
    found = selectable_task(db, employee, task_id)
    if found is None:
        return None
    task, house = found
    return {
        "id": str(task.id),
        "title": task.name,
        "house": {"en": house.name_en or house.name_ar, "ar": house.name_ar or house.name_en},
    }


def focus(db: Session, employee: Employee) -> dict[str, Any]:
    session = db.scalar(
        select(WorkSession)
        .where(
            WorkSession.company_id == employee.company_id,
            WorkSession.employee_id == employee.id,
            WorkSession.ended_at.is_(None),
            WorkSession.status.in_(list(ACTIVE_SESSION_STATUSES)),
        )
        .order_by(WorkSession.started_at.desc())
        .limit(1)
    )
    current = None
    if session is not None and session.task_id is not None:
        current = db.scalar(
            select(Task.id).where(Task.id == session.task_id, Task.house_id.is_not(None))
        )
    pending = _pending(db, employee)
    # A choice that can no longer be made is not offered, or the tracker would retry it for ever.
    if pending and pending.task_id and selectable_task(db, employee, pending.task_id) is None:
        pending = None
    return {
        "current_task_id": str(current) if current else None,
        # Read by trackers installed before M8: work outside the houses no longer exists.
        "other_work": False,
        "tracker_running": session is not None,
        "last_task": last_task(db, employee)
        if pending is None and (session is None or session.task_id is None)
        else None,
        "pending": {
            "task_id": str(pending.task_id) if pending.task_id else None,
            "requested_at": utc(pending.requested_at).isoformat(),
        }
        if pending
        else None,
    }


def request_focus(db: Session, employee: Employee, task_id: UUID | None) -> dict[str, Any]:
    if task_id is not None and selectable_task(db, employee, task_id) is None:
        raise ApiError("TASK_NOT_FOUND", "This task was not found.", 404)
    now = datetime.now(UTC)
    mine = select(WorkFocusRequest).where(WorkFocusRequest.employee_id == employee.id)
    row = db.scalar(mine.with_for_update())
    if row is None:
        try:
            with db.begin_nested():
                db.add(
                    WorkFocusRequest(
                        company_id=employee.company_id,
                        employee_id=employee.id,
                        task_id=task_id,
                        requested_at=now,
                    )
                )
                db.flush()
        except IntegrityError:  # The same person's other tab saved the first one.
            row = db.scalar(mine.with_for_update())
    if row is not None:
        row.task_id, row.requested_at, row.applied_at = task_id, now, None
        db.flush()
    return focus(db, employee)


def notices(db: Session, employee: Employee) -> dict[str, Any]:
    """Unread house notices, in the shape the tracker already read."""
    query = (
        select(TaskNotification)
        .outerjoin(Task, Task.id == TaskNotification.task_id)
        .where(
            TaskNotification.company_id == employee.company_id,
            TaskNotification.employee_id == employee.id,
            TaskNotification.notification_type.startswith("house_", autoescape=True),
            TaskNotification.read_at.is_(None),
            or_(
                # About the person, with or without a task.
                TaskNotification.notification_type.in_(STRIKE_NOTICES),
                and_(
                    Task.company_id == employee.company_id,
                    Task.house_id.is_not(None),
                    # Archiving a task cancels its auction, and its bidders still hear about that.
                    or_(
                        open_or_named(Task.status, TaskNotification.notification_type),
                        TaskNotification.notification_type == "house_auction_cancelled",
                    ),
                ),
            ),
        )
    )
    rows = db.scalars(
        query.order_by(TaskNotification.created_at.desc(), TaskNotification.id).limit(25)
    ).all()
    return {
        "enabled": True,
        "unread_count": db.scalar(select(func.count()).select_from(query.subquery())) or 0,
        "items": [
            {
                "id": str(row.id),
                "task_id": str(row.task_id) if row.task_id else None,
                "type": row.notification_type,
                "title": row.title,
                "message": row.message,
                **notification_arabic(row),
                "created_at": utc(row.created_at).isoformat(),
            }
            for row in rows
        ],
    }


def _house_notices(reader: Employee | AdminUser):
    return (
        TaskNotification.company_id == reader.company_id,
        TaskNotification.employee_id == reader.id
        if isinstance(reader, Employee)
        else TaskNotification.admin_user_id == reader.id,
        TaskNotification.notification_type.startswith("house_", autoescape=True),
        or_(
            TaskNotification.task_id.is_not(None),
            TaskNotification.notification_type.in_(STRIKE_NOTICES),
        ),
    )


def unread_count(db: Session, reader: Employee | AdminUser) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(TaskNotification)
            .where(*_house_notices(reader), TaskNotification.read_at.is_(None))
        )
        or 0
    )


def notice_list(db: Session, reader: Employee | AdminUser, before: str | None) -> dict[str, Any]:
    """The tracker's own list: newest first, with the ones already read."""
    query = select(TaskNotification).where(*_house_notices(reader))
    if before:
        query = query.where(before_mark(before, TaskNotification.created_at, TaskNotification.id))
    rows = db.scalars(
        query.order_by(TaskNotification.created_at.desc(), TaskNotification.id.desc()).limit(
            NOTICES_ON_A_PAGE + 1
        )
    ).all()
    page = rows[:NOTICES_ON_A_PAGE]
    return {
        "unread_count": unread_count(db, reader),
        "items": [
            {
                "id": str(row.id),
                "task_id": str(row.task_id) if row.task_id else None,
                "type": row.notification_type,
                "title": row.title,
                "message": row.message,
                "title_ar": row.title_ar,
                "message_ar": row.message_ar,
                "created_at": utc(row.created_at).isoformat(),
                "read": row.read_at is not None,
            }
            for row in page
        ],
        "next": page_mark(page[-1].created_at, page[-1].id)
        if len(rows) > NOTICES_ON_A_PAGE
        else None,
    }


def notices_seen(db: Session, reader: Employee | AdminUser, what: NoticesSeen) -> int:
    """Mark this person's own house notices as read. One that is not theirs is simply not counted."""
    query = (
        update(TaskNotification)
        .where(*_house_notices(reader), TaskNotification.read_at.is_(None))
        .values(read_at=datetime.now(UTC))
        .execution_options(synchronize_session=False)
    )
    if what.notice_id is not None:
        query = query.where(TaskNotification.id == what.notice_id)
    elif what.task_id is not None:
        query = query.where(TaskNotification.task_id == what.task_id)
    return cast(CursorResult[Any], db.execute(query)).rowcount
