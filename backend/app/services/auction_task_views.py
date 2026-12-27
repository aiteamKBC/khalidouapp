"""House tasks as the screens read them: cards and the task panel.

The employee's panel is written out field by field and loads only what it shows. It is never
made by taking fields away from the manager's.
"""

from collections.abc import Collection, Iterable, Mapping, Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, case, exists, func, or_, select
from sqlalchemy.orm import Session

from app.domain.auction_houses.board import DONE, column_for
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskActivity,
    TaskAttachment,
    TaskAuction,
    TaskAward,
    TaskChecklistItem,
    TaskComment,
    TaskDependency,
    TaskMetricScore,
    WorkSession,
)
from app.services import auction_houses, auction_rounds
from app.services.auction_scope import get_held_task, get_managed_task
from app.services.auction_task_common import (
    Actor,
    can_move,
    is_waiting,
    number,
    permissions,
    task_values,
)
from app.services.task_time import employee_task_time_totals

MAX_ENTRIES = 200  # the same reading limit as the old task workspace
MAX_ACTIVITY = 100

# What the holder may read in the history of the work, and which details of each entry.
EMPLOYEE_ACTIVITY: dict[str, tuple[str, ...]] = {
    "created": (),
    "assigned": (),
    "updated": ("fields",),
    "moved": ("from", "to"),
    "checklist_added": ("title",),
    "checklist_changed": ("title", "change"),
    "checklist_removed": ("title",),
    "comment_added": (),
    "attachment_added": ("file_name",),
    "blocked": ("reason",),
    "unblocked": ("note",),
    "dependency_added": (),
    "dependency_removed": (),
}


def badge(value: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "id": value["id"],
        "name": value["name"],
        "everyone": value["everyone"],
        "teams": [
            {
                "id": team["id"],
                "name": team["name"],
                "arms": team["arms"],
                "member_count": team["member_count"],
            }
            for team in value["teams"]
        ],
    }


def person(value: Mapping[str, Any] | None) -> dict[str, Any] | None:
    if value is None:
        return None
    return {
        "id": value["id"],
        "kind": value["kind"],
        "name": value["name"],
        "avatar_url": value["avatar_url"],
        "team_id": value["team_id"],
        "arms": value["arms"],
    }


def own_person(db: Session, employee: Employee) -> dict[str, Any] | None:
    found = auction_houses.people(db, employee.company_id, employee_ids=[employee.id])
    return person(found.get(("employee", employee.id)))


# ---- cards ---------------------------------------------------------------------------


def _own_award() -> ColumnElement[bool]:
    return and_(
        TaskAward.task_id == Task.id,
        TaskAward.employee_id == Task.assignee_employee_id,
        TaskAward.state == "active",
    )


def card_rows(db: Session, *scope: ColumnElement[bool], by_deadline: bool = False) -> Sequence[Any]:
    """Only the columns a card shows, so a long board stays light. ``scope`` is the caller's."""
    order = (Task.position, Task.created_at)
    if by_deadline:  # positions mean nothing across houses
        order = (Task.deadline.is_(None), Task.deadline, *order)
    return db.execute(
        select(
            Task.id,
            Task.house_id,
            Task.name,
            Task.stage,
            Task.house_column_id,
            Task.position,
            Task.priority,
            Task.labels,
            Task.blocked_reason,
            Task.deadline,
            Task.assignee_employee_id,
            TaskAward.agreed_points,
        )
        .outerjoin(TaskAward, _own_award())
        .where(Task.house_id.is_not(None), Task.status == "active", *scope)
        .order_by(*order)
    ).all()


def checklist_counts(db: Session, task_ids: Collection[UUID]) -> dict[UUID, dict[str, int]]:
    if not task_ids:
        return {}
    return {
        task_id: {"done": int(done or 0), "total": total}
        for task_id, total, done in db.execute(
            select(
                TaskChecklistItem.task_id,
                func.count(),
                func.sum(case((TaskChecklistItem.completed.is_(True), 1), else_=0)),
            )
            .where(TaskChecklistItem.task_id.in_(task_ids))
            .group_by(TaskChecklistItem.task_id)
        )
    }


def card(
    task: Any,
    *,
    columns: Sequence[Mapping[str, Any]],
    points: Any,
    checklist: Mapping[str, int] | None,
    holder: Mapping[str, Any] | None,
    movable: bool,
    auction: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """``task`` is a Task or a row from ``card_rows``. ``auction`` is for managers only."""
    return {
        "id": str(task.id),
        "house_id": str(task.house_id),
        "title": task.name,
        "meaning": task.stage,
        "column_id": column_for(columns, task.stage, task.house_column_id)["id"],
        "position": task.position,
        # The column is never null in the database; house work with no priority holds "".
        "priority": task.priority or None,
        "labels": task.labels or [],
        "blocked": task.blocked_reason is not None,
        "deadline": task.deadline.isoformat() if task.deadline else None,
        "points": number(points),
        "checklist": dict(checklist or {"done": 0, "total": 0}),
        "holder": person(holder),
        "can_move": movable,
        "auction": dict(auction) if auction else None,
    }


def cards(
    db: Session,
    rows: Iterable[Any],
    *,
    values: Mapping[UUID, Mapping[str, Any]],
    holders: Mapping[tuple[str, UUID], Mapping[str, Any]],
    movable: Collection[UUID] = (),
    auctions: Mapping[UUID, Mapping[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """``auctions`` comes from ``auction_rounds.card_auctions``, for managers only."""
    rows = list(rows)
    counts = checklist_counts(db, [row.id for row in rows])
    return [
        card(
            row,
            columns=values[row.house_id]["board.columns"],
            points=row.agreed_points,
            checklist=counts.get(row.id),
            holder=holders.get(("employee", row.assignee_employee_id)),
            movable=row.id in movable,
            auction=(auctions or {}).get(row.id),
        )
        for row in rows
    ]


# ---- one task ------------------------------------------------------------------------


def metric_scores(db: Session, task: Task, values: Mapping[str, Any]) -> list[dict[str, Any]]:
    scores = {
        metric_id: score
        for metric_id, score in db.execute(
            select(TaskMetricScore.metric_id, TaskMetricScore.score).where(
                TaskMetricScore.task_id == task.id
            )
        )
    }
    listed = [
        {"id": metric["id"], "name": metric["name"], "score": scores.pop(metric["id"])}
        for metric in values["metrics.list"]
        if metric["id"] in scores
    ]
    # A metric deleted from the list has no name left. Its score is still shown.
    return listed + [
        {"id": metric_id, "name": {"en": metric_id, "ar": metric_id}, "score": score}
        for metric_id, score in sorted(scores.items())
    ]


def _tracked_seconds(db: Session, task: Task, employee_id: UUID | None = None) -> int:
    """The old task workspace's count: session totals, or the shared read model when there was idle."""
    statement = select(
        WorkSession.employee_id,
        func.coalesce(func.sum(WorkSession.active_seconds), 0),
        func.coalesce(func.sum(WorkSession.idle_seconds), 0),
        func.coalesce(func.sum(WorkSession.deducted_seconds), 0),
    ).where(WorkSession.company_id == task.company_id, WorkSession.task_id == task.id)
    if employee_id is not None:
        statement = statement.where(WorkSession.employee_id == employee_id)
    total = 0
    for worker_id, active, idle, deducted in db.execute(
        statement.group_by(WorkSession.employee_id)
    ).all():
        if int(idle) > 0:
            totals = employee_task_time_totals(
                db, company_id=task.company_id, employee_id=worker_id, task_ids=[task.id]
            )
            total += totals.get(task.id, {}).get("tracked_seconds", 0)
        else:
            total += max(0, int(active) - int(deducted))
    return total


def _shared_parts(
    db: Session,
    task: Task,
    house: AuctionHouse,
    values: Mapping[str, Any],
    *,
    holder: Mapping[str, Any] | None,
    movable: bool,
    can: Mapping[str, bool],
    viewer: Employee | None = None,
    auction: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """The facts of the task itself, the same for everyone who may open it."""
    items = db.scalars(
        select(TaskChecklistItem)
        .where(TaskChecklistItem.task_id == task.id)
        .order_by(TaskChecklistItem.position, TaskChecklistItem.created_at)
    ).all()
    files = db.scalars(
        select(TaskAttachment)
        .where(TaskAttachment.task_id == task.id, TaskAttachment.company_id == task.company_id)
        .order_by(TaskAttachment.created_at.desc())
        .limit(MAX_ENTRIES)
    ).all()
    needed = db.execute(
        select(TaskDependency.id, Task.id, Task.name, Task.stage)
        .join(Task, Task.id == TaskDependency.depends_on_task_id)
        .where(
            TaskDependency.task_id == task.id,
            Task.house_id == task.house_id,
            Task.status == "active",
        )
        .order_by(Task.name)
    ).all()
    points = db.scalar(
        select(TaskAward.agreed_points).where(
            TaskAward.task_id == task.id,
            TaskAward.employee_id == task.assignee_employee_id,
            TaskAward.state == "active",
        )
    )
    return {
        **card(
            task,
            columns=values["board.columns"],
            points=points,
            checklist={"done": sum(item.completed for item in items), "total": len(items)},
            holder=holder,
            movable=movable,
            auction=auction,
        ),
        "house": badge(auction_houses.badges(db, [house])[house.id]),
        "columns": values["board.columns"],
        "description": task.description,
        "start_date": task.start_date.isoformat() if task.start_date else None,
        "estimated_minutes": task.estimated_minutes,
        "blocked_reason": task.blocked_reason,
        "metrics": metric_scores(db, task, values),
        "checklist_items": [
            {
                "id": str(item.id),
                "title": item.title,
                "completed": item.completed,
                "position": item.position,
                "can_change": can["edit_checklist"]
                and (viewer is None or item.created_by_employee_id == viewer.id),
            }
            for item in items
        ],
        "attachments": [
            {
                "id": str(file.id),
                "file_name": file.file_name,
                "content_type": file.content_type,
                "size_bytes": file.size_bytes,
                "created_at": file.created_at.isoformat(),
            }
            for file in files
        ],
        "dependencies": [
            {
                "id": str(dependency_id),
                "task_id": str(needed_id),
                "title": title,
                "done": stage == DONE,
            }
            for dependency_id, needed_id, title, stage in needed
        ],
    }


def _comments(
    db: Session, task: Task, *where: ColumnElement[bool]
) -> list[TaskComment]:
    """The latest ones, oldest first."""
    rows = db.scalars(
        select(TaskComment)
        .where(TaskComment.task_id == task.id, *where)
        .order_by(TaskComment.created_at.desc())
        .limit(MAX_ENTRIES)
    ).all()
    return list(reversed(rows))


def _outside_auctions(task: Task) -> ColumnElement[bool]:
    """Managers may discuss the bids while an auction runs. The winner must not read that later."""
    return ~(
        exists()
        .where(
            TaskAuction.task_id == task.id,
            TaskComment.created_at >= TaskAuction.opens_at,
            or_(TaskAuction.ended_at.is_(None), TaskComment.created_at <= TaskAuction.ended_at),
        )
        .correlate(TaskComment)
    )


def _comment(row: TaskComment, author: Mapping[str, Any] | None) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "body": row.body,
        "author": person(author),
        "created_at": row.created_at.isoformat(),
    }


def employee_detail(db: Session, employee: Employee, task_id: UUID) -> dict[str, Any]:
    task, house = get_held_task(db, employee, task_id)
    values = task_values(db, task)
    waiting = is_waiting(db, task, values)
    can = permissions(employee, task, values, waiting=waiting)
    me = own_person(db, employee)
    # The history starts with this person's own time on the work, not with a holder before them.
    since = db.scalar(
        select(func.min(TaskAward.created_at)).where(
            TaskAward.task_id == task.id, TaskAward.employee_id == employee.id
        )
    )
    readable = TaskActivity.employee_id == employee.id
    if since is not None:
        readable = or_(
            readable,
            and_(TaskActivity.admin_user_id.is_not(None), TaskActivity.created_at >= since),
        )
    history = db.scalars(
        select(TaskActivity)
        .where(
            TaskActivity.company_id == employee.company_id,
            TaskActivity.task_id == task.id,
            TaskActivity.action.in_(EMPLOYEE_ACTIVITY),
            readable,
        )
        .order_by(TaskActivity.created_at.desc())
        .limit(MAX_ACTIVITY)
    ).all()
    comments = _comments(db, task, _outside_auctions(task))
    managers = auction_houses.people(
        db,
        employee.company_id,
        admin_ids={row.admin_user_id for row in [*comments, *history] if row.admin_user_id},
    )

    def signed(row: TaskComment | TaskActivity) -> Mapping[str, Any] | None:
        """Managers and the reader sign what they wrote. A colleague who held it before does not."""
        if row.admin_user_id:
            return managers.get(("admin", row.admin_user_id))
        return me if row.employee_id == employee.id else None

    return {
        **_shared_parts(
            db, task, house, values,
            holder=me, movable=can_move(task, waiting=waiting), can=can, viewer=employee,
        ),
        "tracked_seconds": _tracked_seconds(db, task, employee.id),
        "comments": [_comment(row, signed(row)) for row in comments],
        "activity": [
            {
                "id": str(row.id),
                "action": row.action,
                "actor": (signed(row) or {}).get("name"),
                "created_at": row.created_at.isoformat(),
                "details": {
                    key: row.details[key]
                    for key in EMPLOYEE_ACTIVITY[row.action]
                    if key in (row.details or {})
                },
            }
            for row in history
        ],
        "can": can,
    }


def manager_detail(db: Session, admin: AdminUser, task_id: UUID) -> dict[str, Any]:
    task, house = get_managed_task(db, admin, task_id)
    values = task_values(db, task)
    auction = auction_rounds.card_auctions(db, admin, TaskAuction.task_id == task.id).get(task.id)
    can = permissions(admin, task, values, waiting=False, round_live=auction is not None)
    comments = _comments(db, task)
    history = db.scalars(
        select(TaskActivity)
        .where(TaskActivity.company_id == admin.company_id, TaskActivity.task_id == task.id)
        .order_by(TaskActivity.created_at.desc())
        .limit(MAX_ACTIVITY)
    ).all()
    named = {
        row.id: UUID(row.details["employee_id"])
        for row in history
        if (row.details or {}).get("employee_id")
    }
    entries = [*comments, *history]
    people = auction_houses.people(
        db,
        admin.company_id,
        employee_ids={
            *(row.employee_id for row in entries if row.employee_id),
            *named.values(),
            *([task.assignee_employee_id] if task.assignee_employee_id else []),
        },
        admin_ids={row.admin_user_id for row in entries if row.admin_user_id},
    )

    def author(row: TaskComment | TaskActivity) -> Mapping[str, Any] | None:
        if row.employee_id:
            return people.get(("employee", row.employee_id))
        return people.get(("admin", row.admin_user_id)) if row.admin_user_id else None

    def details(row: TaskActivity) -> dict[str, Any]:
        shown = {key: value for key, value in (row.details or {}).items() if key != "employee_id"}
        if row.id in named:
            shown["employee"] = (people.get(("employee", named[row.id])) or {}).get("name")
        return shown

    return {
        **_shared_parts(
            db,
            task,
            house,
            values,
            holder=people.get(("employee", task.assignee_employee_id))
            if task.assignee_employee_id
            else None,
            movable=False,
            can=can,
            auction=auction,
        ),
        "tracked_seconds": _tracked_seconds(db, task),
        "comments": [_comment(row, author(row)) for row in comments],
        "activity": [
            {
                "id": str(row.id),
                "action": row.action,
                "actor": (author(row) or {}).get("name"),
                "created_at": row.created_at.isoformat(),
                "details": details(row),
            }
            for row in history
        ],
        "can": can,
    }


def detail(db: Session, actor: Actor, task_id: UUID) -> dict[str, Any]:
    if isinstance(actor, Employee):
        return employee_detail(db, actor, task_id)
    return manager_detail(db, actor, task_id)
