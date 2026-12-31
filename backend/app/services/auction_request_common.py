"""Requests for work: what other services read, and which of them may be worked on while they wait
(contract-requests.md). Writing a request is in ``auction_requests``.

A request's task has the status "requested" and nobody holds it, so no board, limit, statistic or
"my work" list finds it by itself.
"""

from collections.abc import Mapping, Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, func, or_, select, update
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    HouseTaskRequest,
    MeetingRecord,
    Screenshot,
    Task,
    TaskAward,
    WorkSession,
)
from app.services import auction_settings
from app.services.auction_bans import banned
from app.services.auction_scope import REQUESTED, managed_house, member_house
from app.services.auction_task_common import Actor

WAITING, OFFERED, AGREED = "waiting", "offered", "agreed"
DECLINED, REFUSED, WITHDRAWN = "declined", "refused", "withdrawn"
OPEN = (WAITING, OFFERED)
CLOSED = (AGREED, DECLINED, REFUSED, WITHDRAWN)
ALLOWED = "requests.allowed"
CONFIRM = "requests.employee_accepts"
TRACK = "requests.track_while_waiting"
MAX_WAITING = "requests.max_waiting"
BANNED_MAY = "requests.banned_may_request"
# Notices that open the request. The one that says "agreed" opens the task instead.
NOTICES = (
    "house_requested",
    "house_request_offered",
    "house_request_declined",
    "house_request_refused",
    "house_request_withdrawn",
)


def from_request() -> ColumnElement[bool]:
    """SQL condition on ``Task``: agreed between its first holder and a manager, without an auction."""
    return (
        exists()
        .where(HouseTaskRequest.task_id == Task.id, HouseTaskRequest.state == AGREED)
        .correlate(Task)
    )


def won_by_request() -> ColumnElement[bool]:
    """SQL condition on ``TaskAward``: the person asked for this work. Somebody who got it later, after
    it was taken back, did not."""
    return (
        exists()
        .where(
            HouseTaskRequest.task_id == TaskAward.task_id,
            HouseTaskRequest.employee_id == TaskAward.employee_id,
            HouseTaskRequest.state == AGREED,
        )
        .correlate(TaskAward)
    )


def visible(actor: Actor) -> ColumnElement[bool]:
    """SQL condition on ``HouseTaskRequest`` joined to ``AuctionHouse``: a person's own requests, or
    those of the houses a manager runs."""
    if isinstance(actor, Employee):
        return and_(
            HouseTaskRequest.company_id == actor.company_id,
            HouseTaskRequest.employee_id == actor.id,
        )
    return and_(HouseTaskRequest.company_id == actor.company_id, managed_house(actor))


def own_request(admin: AdminUser, request: HouseTaskRequest) -> bool:
    return admin.employee_id is not None and admin.employee_id == request.employee_id


def waiting_count(db: Session, actor: Actor) -> int:
    """What waits for this reader: a manager's answer, or the employee's yes or no to changes."""
    query = (
        select(func.count())
        .select_from(HouseTaskRequest)
        .join(AuctionHouse, AuctionHouse.id == HouseTaskRequest.house_id)
        .where(visible(actor))
    )
    if isinstance(actor, Employee):
        query = query.where(HouseTaskRequest.state == OFFERED)
    else:
        query = query.where(HouseTaskRequest.state == WAITING, AuctionHouse.status == "active")
        if actor.employee_id is not None:  # somebody else decides about their own
            query = query.where(HouseTaskRequest.employee_id != actor.employee_id)
    return db.scalar(query) or 0


def houses_to_ask(
    db: Session, employee: Employee
) -> list[tuple[AuctionHouse, dict[str, Any]]]:
    """The houses this person takes part in that accept requests, each with its rules."""
    houses = db.scalars(select(AuctionHouse).where(member_house(employee))).unique().all()
    values = auction_settings.values_for_houses(
        db, employee.company_id, [house.id for house in houses]
    )
    return [(house, values[house.id]) for house in houses if values[house.id][ALLOWED]]


def why_not_ask(
    db: Session, employee: Employee, houses: Sequence[tuple[AuctionHouse, Mapping[str, Any]]]
) -> dict[UUID, dict[str, Any]]:
    """The houses that take requests, but not from this person now, each with the reason.

    A ban comes first: taking a request back would not help there.
    """
    limits = {house.id: values[MAX_WAITING] for house, values in houses if values[MAX_WAITING]}
    waiting: dict[UUID, int] = {}
    if limits:
        waiting = {
            house_id: count
            for house_id, count in db.execute(
                select(HouseTaskRequest.house_id, func.count())
                .where(
                    HouseTaskRequest.company_id == employee.company_id,
                    HouseTaskRequest.employee_id == employee.id,
                    HouseTaskRequest.house_id.in_(limits),
                    HouseTaskRequest.state == WAITING,
                )
                .group_by(HouseTaskRequest.house_id)
            )
        }
    refuses_banned = [house.id for house, values in houses if not values[BANNED_MAY]]
    is_banned = bool(refuses_banned) and bool(banned(db, [employee.id]))
    found: dict[UUID, dict[str, Any]] = {
        house_id: {"reason": "limit", "waiting": waiting.get(house_id, 0), "limit": limit}
        for house_id, limit in limits.items()
        if waiting.get(house_id, 0) >= limit
    }
    if is_banned:
        found.update({house_id: {"reason": "banned"} for house_id in refuses_banned})
    return found


def shows_requests(db: Session, employee: Employee) -> bool:
    """Whether the screen is there at all: they may ask somewhere, or they asked before."""
    asked = db.scalar(
        select(HouseTaskRequest.id).where(HouseTaskRequest.employee_id == employee.id).limit(1)
    )
    return asked is not None or bool(houses_to_ask(db, employee))


def own_unagreed(db: Session, employee: Employee, task_id: UUID) -> bool:
    """This person asked for the task and it never became one: it waits, or it was turned down."""
    return (
        db.scalar(
            select(HouseTaskRequest.id).where(
                HouseTaskRequest.task_id == task_id,
                visible(employee),
                HouseTaskRequest.state != AGREED,
            )
        )
        is not None
    )


# ---- working on it while it waits ----------------------------------------------------


def workable(
    db: Session, employee: Employee, task_id: UUID | None = None, *, lock: bool = False
) -> list[tuple[Task, AuctionHouse]]:
    """This person's open requests that their time may be linked to.

    ``lock`` keeps the request open until the caller commits, so a session cannot be linked to it in
    the same moment as a manager declines it. Whoever closes a request locks it first too.
    """
    query = (
        select(HouseTaskRequest.id)
        .where(
            HouseTaskRequest.company_id == employee.company_id,
            HouseTaskRequest.employee_id == employee.id,
            HouseTaskRequest.state.in_(OPEN),
        )
    )
    if task_id is not None:
        query = query.where(HouseTaskRequest.task_id == task_id)
    ids = db.scalars(query.with_for_update(read=True) if lock else query).all()
    if not ids:
        return []
    rows = (
        db.execute(
            select(Task, AuctionHouse)
            .join(HouseTaskRequest, HouseTaskRequest.task_id == Task.id)
            .join(AuctionHouse, AuctionHouse.id == Task.house_id)
            .where(HouseTaskRequest.id.in_(ids), Task.status == REQUESTED)
            .order_by(Task.name, Task.id)
        )
        .unique()
        .all()
    )
    values: Mapping[UUID, Mapping[str, Any]] = auction_settings.values_for_houses(
        db, employee.company_id, {house.id for _task, house in rows}
    )
    return [(task, house) for task, house in rows if values[house.id][TRACK]]


def unlink_time(db: Session, task: Task) -> None:
    """The request ended without an agreement: its time, screenshots and meetings belong to no task.

    Only the link goes. Nothing is deleted, and no time, state or date of a row changes: not even
    ``updated_at``, which attendance reads to see whether a session's own figures moved.
    """
    for model in (WorkSession, Screenshot, MeetingRecord):
        kept = {"updated_at": model.updated_at} if hasattr(model, "updated_at") else {}
        db.execute(
            update(model)
            .where(model.company_id == task.company_id, model.task_id == task.id)
            .values(task_id=None, **kept)
            .execution_options(synchronize_session=False)
        )


# ---- one request ---------------------------------------------------------------------


def not_found() -> ApiError:
    return ApiError("REQUEST_NOT_FOUND", "This request was not found.", 404)


def read_request(
    db: Session, actor: Actor, task_id: UUID, *, lock: bool = False
) -> tuple[HouseTaskRequest, Task, AuctionHouse]:
    """A request by its task, for the person who asked or a manager of its house.

    ``lock`` takes the request, then the task, then the house: the order everywhere.
    """
    if lock:
        db.execute(
            select(HouseTaskRequest.id)
            .where(
                HouseTaskRequest.task_id == task_id,
                HouseTaskRequest.company_id == actor.company_id,
            )
            .with_for_update()
        )
        db.execute(
            select(Task.id)
            .where(Task.id == task_id, Task.company_id == actor.company_id)
            .with_for_update()
        )
    row = (
        db.execute(
            select(HouseTaskRequest, Task, AuctionHouse)
            .join(Task, Task.id == HouseTaskRequest.task_id)
            .join(AuctionHouse, AuctionHouse.id == HouseTaskRequest.house_id)
            .where(HouseTaskRequest.task_id == task_id, visible(actor))
            .execution_options(populate_existing=lock)
        )
        .unique()
        .one_or_none()
    )
    if row is None:
        raise not_found()
    request, task, house = row
    if lock:
        db.execute(select(AuctionHouse.id).where(AuctionHouse.id == house.id).with_for_update())
    return request, task, house


def open_or_named(task_status: Any, kind: Any) -> ColumnElement[bool]:
    """SQL condition for the notice lists: a request's own notices stay while its task is on no board."""
    return or_(task_status == "active", kind.in_(NOTICES))
