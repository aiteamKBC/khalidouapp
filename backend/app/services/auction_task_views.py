"""House tasks as the screens read them: cards and the task panel.

The employee's panel is written out field by field and loads only what it shows. It is never
made by taking fields away from the manager's.
"""

from collections.abc import Collection, Iterable, Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, case, exists, func, not_, or_, select, true
from sqlalchemy.orm import Session, aliased

from app.domain.auction_houses.board import DONE, column_for
from app.domain.auction_houses.column_list import PRIORITY_RANK
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAcceptanceStep,
    TaskActivity,
    TaskAttachment,
    TaskAuction,
    TaskAward,
    TaskAwardShare,
    TaskChecklistItem,
    TaskComment,
    TaskDependency,
    TaskLot,
    TaskMetricScore,
)
from app.services import (
    auction_lead_choice,
    auction_delivery,
    auction_failure,
    auction_houses,
    auction_lot_views,
    auction_routines,
    auction_share_views,
    auction_shares,
    auction_strikes,
    auction_viewers,
)
from app.services.auction_deadlines import stamp
from app.services.auction_conversation import own, targets
from app.services.auction_comments import (
    MAX_ENTRIES,
    comment_line,
    for_worker,
    latest_comments,
    outside_auctions,
)
from app.services.auction_families import routines_of
from app.services.auction_lots import archive_closes, cutting
from app.services.auction_request_common import from_request
from app.services.auction_scope import get_managed_task, get_own_work
from app.services.auction_share_views import Held
from app.services.auction_task_awards import active_award
from app.services.auction_task_common import (
    Actor,
    badge,
    is_waiting,
    number,
    permissions,
    person,
    task_values,
)
from app.services.auction_task_time import tracked_seconds

MAX_ACTIVITY = 100

# What the holder and helpers may read in the history, and which details of each entry.
EMPLOYEE_ACTIVITY: dict[str, tuple[str, ...]] = {
    "created": (),
    "requested": (),
    "request_offered": (),
    "request_accepted": (),
    "request_agreed": (),
    "assigned": (),
    "updated": ("fields", "previous_due", "due"),
    "extension_requested": ("date", "time"),
    "extension_approved": (),
    "extension_declined": (),
    "comment_edited": (),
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
    "handed_in": ("revision",),
    "step_accepted": (),
    "ticket_opened": ("number", "title"),
    "ticket_fixed": ("number", "title"),
    "ticket_reopened": ("number", "title"),
    "ticket_closed": ("number", "title"),
    "shares_changed": (),
    "accepted": ("total", "bonus_percent"),
}


# ---- cards ---------------------------------------------------------------------------


def own_award() -> ColumnElement[bool]:
    return and_(
        TaskAward.task_id == Task.id,
        TaskAward.employee_id == Task.assignee_employee_id,
        TaskAward.state == "active",
    )


def came_back() -> ColumnElement[bool]:
    """SQL condition on ``Task``: ``auction_failure.came_back`` for a list of cards."""
    last, piece = aliased(TaskAward), aliased(TaskLot)
    failed_at = (
        select(last.failed_at)
        .where(last.task_id == Task.id)
        .order_by(last.created_at.desc())
        .limit(1)
        .correlate(Task)
        .scalar_subquery()
    )
    return and_(
        Task.assignee_employee_id.is_(None),
        failed_at.is_not(None),
        ~exists().where(piece.from_task_id == Task.id).correlate(Task),
    )


def still_shown(values: Mapping[UUID, Mapping[str, Any]]) -> ColumnElement[bool]:
    """SQL condition for ``card_rows``: finished work leaves the board after the house's own time."""
    now = datetime.now(UTC)
    left = [
        and_(
            Task.house_id == house_id,
            Task.stage == DONE,
            TaskAward.posted_at.is_not(None),
            TaskAward.posted_at < now - timedelta(days=own["board.done_days"]),
        )
        for house_id, own in values.items()
        if own["board.done_days"] is not None
    ]
    return not_(or_(*left)) if left else true()


def board_order() -> tuple[Any, ...]:
    """Inside a column: the nearest deadline first, then the most pressing."""
    return (
        Task.deadline.is_(None),
        Task.deadline,
        case(PRIORITY_RANK, value=Task.priority, else_=len(PRIORITY_RANK)),
        Task.position,
        Task.created_at,
        Task.id,
    )


def card_rows(db: Session, *scope: ColumnElement[bool]) -> Sequence[Any]:
    """Only the columns a card shows, so a long board stays light. ``scope`` is the caller's."""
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
            Task.deadline_time,
            Task.assignee_employee_id,
            TaskAward.id.label("award_id"),
            TaskAward.agreed_points,
            TaskAward.bonus_percent,
            came_back().label("came_back"),
            from_request().label("requested"),
        )
        .outerjoin(TaskAward, own_award())
        .where(Task.house_id.is_not(None), Task.status == "active", *scope)
        .order_by(*board_order())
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
    parts: Mapping[str, Any] | None = None,
    auction: Mapping[str, Any] | None = None,
    lot: Mapping[str, Any] | None = None,
    routine: Mapping[str, Any] | None = None,
    came_back: bool = False,
    requested: bool = False,
    veiled: bool = False,
) -> dict[str, Any]:
    """``task`` is a Task or a row from ``card_rows``. ``parts`` comes from
    ``auction_share_views.card_parts``; work nobody holds has none. ``auction`` is for managers only.
    ``lot`` comes from ``auction_lot_views.card_lots`` and ``routine`` from
    ``auction_families.routines_of``. ``veiled``: a manager who may still bid on this work."""
    parts = parts or {"mine": None, "helpers": 0, "open_tickets": 0}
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
        "deadline_time": getattr(task, "deadline_time", None),
        "points": None if veiled else number(points),
        "mine": None if veiled else parts["mine"],
        "helpers": parts["helpers"],
        "open_tickets": parts["open_tickets"],
        "checklist": dict(checklist or {"done": 0, "total": 0}),
        "holder": person(holder),
        "can_move": movable,
        "auction": dict(auction) if auction else None,
        "lot": dict(lot) if lot else None,
        "routine": dict(routine) if routine else None,
        "came_back": came_back,
        # Its first holder asked for it; there was no auction.
        "requested": requested,
        "points_hidden": veiled,
    }


def cards(
    db: Session,
    company_id: UUID,
    rows: Iterable[Any],
    *,
    values: Mapping[UUID, Mapping[str, Any]],
    holders: Mapping[tuple[str, UUID], Mapping[str, Any]],
    movable: Collection[UUID] = (),
    viewer: Employee | None = None,
    auctions: Mapping[UUID, Mapping[str, Any]] | None = None,
    veiled: Collection[UUID] = (),
) -> list[dict[str, Any]]:
    """``viewer`` is the employee whose work it is, and None for managers. ``auctions`` and
    ``veiled`` come from ``auction_viewers``, for managers only."""
    rows = list(rows)
    parts = auction_share_views.card_parts(
        db,
        [
            Held(
                row.id,
                row.award_id,
                row.assignee_employee_id,
                row.agreed_points,
                row.bonus_percent or 0,
            )
            for row in rows
            if row.award_id is not None
        ],
        viewer,
    )
    counts = checklist_counts(db, [row.id for row in rows])
    lots = auction_lot_views.card_lots(db, [row.id for row in rows], manager=viewer is None)
    routines = routines_of(db, company_id, [row.id for row in rows])
    return [
        card(
            row,
            columns=values[row.house_id]["board.columns"],
            points=row.agreed_points,
            checklist=counts.get(row.id),
            holder=holders.get(("employee", row.assignee_employee_id)),
            movable=row.id in movable,
            parts=parts.get(row.id),
            auction=(auctions or {}).get(row.id),
            lot=lots.get(row.id),
            routine=routines.get(row.id),
            came_back=viewer is None and bool(row.came_back),
            requested=bool(row.requested),
            veiled=row.id in veiled,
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


def _shared_parts(
    db: Session,
    task: Task,
    house: AuctionHouse,
    award: TaskAward | None,
    values: Mapping[str, Any],
    *,
    holder: Mapping[str, Any] | None,
    movable: bool,
    can: Mapping[str, bool],
    viewer: Employee | None = None,
    auction: Mapping[str, Any] | None = None,
    came_back: bool = False,
    veiled: bool = False,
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
    parts = (
        auction_share_views.card_parts(
            db,
            [
                Held(
                    task.id,
                    award.id,
                    award.employee_id,
                    award.agreed_points,
                    award.bonus_percent or 0,
                )
            ],
            viewer,
        )
        if award is not None
        else {}
    )
    lot = auction_lot_views.card_lots(db, [task.id], manager=viewer is None).get(task.id)
    return {
        **card(
            task,
            columns=values["board.columns"],
            points=award.agreed_points if award is not None else None,
            checklist={"done": sum(item.completed for item in items), "total": len(items)},
            holder=holder,
            movable=movable,
            parts=parts.get(task.id),
            auction=auction,
            lot=lot,
            routine=routines_of(db, task.company_id, [task.id]).get(task.id),
            came_back=came_back,
            requested=bool(
                db.scalar(select(Task.id).where(Task.id == task.id, from_request()))
            ),
            veiled=veiled,
        ),
        "parts": auction_lot_views.task_parts(db, task) if lot and lot["parts"] else [],
        "house": badge(auction_houses.badges(db, [house])[house.id]),
        "columns": values["board.columns"],
        "description": task.description,
        "start_date": task.start_date.isoformat() if task.start_date else None,
        "estimated_minutes": task.estimated_minutes,
        "blocked_reason": task.blocked_reason,
        "blocked_at": task.blocked_at.isoformat() if task.blocked_at and task.blocked_reason else None,
        "waiting_on": task.waiting_on if task.blocked_reason else None,
        "seen_at": stamp(task).isoformat(),
        "deliverable": task.deliverable,
        "extension": task.extension if task.assignee_employee_id and task.extension and
        task.extension.get("owner") == str(task.assignee_employee_id) and (viewer is None or
        viewer.id == task.assignee_employee_id) and task.stage in ("held", "working") else None,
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


def _colleagues(
    db: Session, task: Task, award: TaskAward | None, shares: Mapping[str, Any]
) -> set[UUID]:
    """Whose names this reader may see: the people on the work and those who accept it.

    ``shares`` is already the reader's own version, so a house that hides helpers from one another
    hides them here too. Someone who held the work before is in neither.
    """
    if award is None:
        return set()
    helpers = {UUID(line["person"]["id"]) for line in shares["helpers"] if line["now"]}
    acceptors = db.scalars(
        select(TaskAcceptanceStep.employee_id).where(
            TaskAcceptanceStep.award_id == award.id, TaskAcceptanceStep.employee_id.is_not(None)
        )
    )
    return {award.employee_id, *helpers, *(one for one in acceptors if one)}


def _since(db: Session, employee: Employee, task: Task, award: TaskAward | None) -> datetime | None:
    """When this person's own time on the work began: its history before that is not theirs."""
    if task.assignee_employee_id == employee.id:
        return db.scalar(
            select(func.min(TaskAward.created_at)).where(
                TaskAward.task_id == task.id, TaskAward.employee_id == employee.id
            )
        )
    if award is None:
        return None
    return db.scalar(
        select(func.min(TaskAwardShare.created_at)).where(
            TaskAwardShare.award_id == award.id,
            TaskAwardShare.employee_id == employee.id,
            # Ended too: a changed share is a new row, and their time began with the first one.
            TaskAwardShare.state.in_(("accepted", "ended")),
        )
    )


def employee_detail(db: Session, employee: Employee, task_id: UUID) -> dict[str, Any]:
    """For the person who holds the work and for the people helping with it."""
    task, house = get_own_work(db, employee, task_id)
    award = active_award(db, task.id)
    values = task_values(db, task)
    waiting = is_waiting(db, task, values)
    fixed = award is not None and auction_shares.handed_in(db, award.id)
    can = permissions(employee, task, values, waiting=waiting, handed_in=fixed)
    if auction_lead_choice.available(task, award, employee, fixed):
        can["share"] = True
        can["choose_plan"] = True
        can["plan_confirmed"] = award.lead_confirmed
    shares = auction_share_views.shares(db, task, award, viewer=employee, values=values)
    known = {employee.id, *_colleagues(db, task, award, shares)}
    since = _since(db, employee, task, award)
    readable = TaskActivity.employee_id == employee.id
    if since is not None:
        readable = or_(
            readable,
            and_(
                TaskActivity.created_at >= since,
                or_(
                    TaskActivity.admin_user_id.is_not(None), TaskActivity.employee_id.in_(known)
                ),
            ),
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
    comments = latest_comments(db, task, for_worker(task))
    entries: list[TaskComment | TaskActivity] = [*(row for row, _ in comments), *history]
    people = auction_houses.people(
        db,
        employee.company_id,
        employee_ids=known,
        admin_ids={row.admin_user_id for row in entries if row.admin_user_id},
    )

    def signed(row: TaskComment | TaskActivity) -> Mapping[str, Any] | None:
        """Managers and the people on the work sign what they wrote. Whoever held it before does not."""
        if row.admin_user_id:
            return people.get(("admin", row.admin_user_id))
        return people.get(("employee", row.employee_id)) if row.employee_id in known else None

    recipients = targets(db, task, employee, known=known)
    visible_keys = {entry["key"] for entry in recipients} | {"e:" + str(employee.id)}
    return {
        **_shared_parts(
            db, task, house, award, values,
            holder=people.get(("employee", task.assignee_employee_id))
            if task.assignee_employee_id
            else None,
            movable=can["move"], can=can, viewer=employee,
        ),
        "returned": None,
        "archive_closes": None,
        "tracked_seconds": tracked_seconds(
            db, task.company_id, [task.id], employee_id=employee.id
        )[task.id],
        "targets": recipients,
        "waiting_on": task.waiting_on if task.blocked_reason and task.waiting_on in visible_keys else None,
        "comments": [{**comment_line(row, private, signed(row)), "mine": own(row, employee),
                      "mention": row.mention if row.mention in visible_keys else None}
                     for row, private in comments],
        "comment_private": False,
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
        "shares": shares,
        "delivery": auction_delivery.delivery(db, task, award, values, viewer=employee),
        "can": can,
    }


def _named_step(delivery: Mapping[str, Any]) -> bool:
    return any(step["state"] == "now" and not step["last"] for step in delivery["chain"])


def manager_detail(db: Session, admin: AdminUser, task_id: UUID) -> dict[str, Any]:
    task, house = get_managed_task(db, admin, task_id)
    award = active_award(db, task.id)
    values = task_values(db, task)
    auction = auction_viewers.card_auctions(db, admin, TaskAuction.task_id == task.id).get(task.id)
    standing = auction_viewers.standing_on(db, admin, task)
    role, veiled = standing.role, standing.veiled
    delivery = auction_delivery.delivery(db, task, award, values, viewer=admin, veiled=veiled)
    failed = auction_failure.came_back(db, task)
    can = permissions(
        admin, task, values,
        waiting=False,
        round_live=auction is not None,
        own_work=auction_shares.own_work(db, admin, award),
        named_step=_named_step(delivery),
        bidder=role == auction_viewers.BIDDER,
        veiled=veiled,
        can_repeat=auction_routines.can_repeat(db, task, house, values),
        came_back=failed is not None,
        can_strike=auction_strikes.can_strike(db, admin, task, house, values),
        cutting=cutting(db, task),
    )
    # While the bids are sealed for this account, so is what colleagues wrote about them and the
    # entry with the winning points.
    sealed = role != auction_viewers.READER
    comments = latest_comments(
        db,
        task,
        *([or_(TaskComment.admin_user_id == admin.id, outside_auctions(task))] if sealed else []),
    )
    history = db.scalars(
        select(TaskActivity)
        .where(
            TaskActivity.company_id == admin.company_id,
            TaskActivity.task_id == task.id,
            *([TaskActivity.action != "awarded"] if sealed else []),
        )
        .order_by(TaskActivity.created_at.desc())
        .limit(MAX_ACTIVITY)
    ).all()
    named = {
        row.id: UUID(row.details["employee_id"])
        for row in history
        if (row.details or {}).get("employee_id")
    }
    entries: list[TaskComment | TaskActivity] = [*(row for row, _ in comments), *history]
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
        said = row.details or {}
        if veiled:
            said = auction_viewers.visible_details(said, row.action)
        shown = {key: value for key, value in said.items() if key != "employee_id"}
        if row.id in named:
            shown["employee"] = (people.get(("employee", named[row.id])) or {}).get("name")
        return shown

    shares = auction_share_views.shares(db, task, award, viewer=None, values=values)
    return {
        **_shared_parts(
            db,
            task,
            house,
            award,
            values,
            holder=people.get(("employee", task.assignee_employee_id))
            if task.assignee_employee_id
            else None,
            movable=False,
            can=can,
            auction=auction,
            came_back=failed is not None,
            veiled=veiled,
        ),
        "returned": {
            **auction_failure.returned(db, admin, task, house, values, failed),
            # They may give up bidding on it, and then see what it cost and who bid before.
            "sealed": veiled and role != auction_viewers.BIDDER,
        }
        if failed is not None
        else None,
        "archive_closes": archive_closes(db, task) if can["archive"] else None,
        "tracked_seconds": tracked_seconds(db, task.company_id, [task.id])[task.id],
        "targets": targets(db, task, admin),
        "comments": [{**comment_line(row, private, author(row)), "mine": own(row, admin)}
                     for row, private in comments],
        # What a manager writes now stays among managers, unless they say otherwise.
        "comment_private": failed is not None or auction is not None,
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
        "shares": auction_share_views.without_points(shares) if veiled else shares,
        "delivery": delivery,
        "can": can,
    }


def detail(db: Session, actor: Actor, task_id: UUID) -> dict[str, Any]:
    if isinstance(actor, Employee):
        return employee_detail(db, actor, task_id)
    return manager_detail(db, actor, task_id)
