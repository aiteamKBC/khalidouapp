"""Giving a house task to a person, directly or from a bid: the open-task limit, the award row
and the card's place. Callers hold the task lock and the house lock."""

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import OPEN_WORK
from app.models import AdminUser, AuctionHouse, Employee, Task, TaskAward, Team
from app.schemas.auction_houses import Assignment, AssignRest
from app.services.auction_accounts import refuse_unlinked_people
from app.services.auction_scope import house_members


def open_counts(
    db: Session, house_id: UUID, *, except_task: UUID | None = None, employee_id: UUID | None = None
) -> dict[UUID, int]:
    """Unfinished tasks each person holds in this house."""
    statement = select(Task.assignee_employee_id, func.count()).where(
        Task.house_id == house_id,
        Task.status == "active",
        Task.stage.in_(OPEN_WORK),
        Task.assignee_employee_id.is_not(None),
    )
    if except_task is not None:
        statement = statement.where(Task.id != except_task)
    if employee_id is not None:
        statement = statement.where(Task.assignee_employee_id == employee_id)
    return {
        holder_id: count
        for holder_id, count in db.execute(statement.group_by(Task.assignee_employee_id))
    }


def active_award(db: Session, task_id: UUID) -> TaskAward | None:
    """The one award everything of M3 hangs on. Read after the task is locked when writing."""
    return db.scalar(
        select(TaskAward)
        .where(TaskAward.task_id == task_id, TaskAward.state == "active")
        .execution_options(populate_existing=True)
    )


def place(db: Session, task: Task, column: Mapping[str, Any]) -> None:
    """Put the card at the end of a column."""
    last = db.scalar(
        select(func.max(Task.position)).where(Task.house_id == task.house_id, Task.id != task.id)
    )
    task.stage = column["meaning"]
    task.house_column_id = column["id"]
    task.position = 0 if last is None else last + 1


def check_house(house: AuctionHouse) -> None:
    if house.status != "active":
        raise ApiError(
            "HOUSE_ARCHIVED", "This house is archived. Restore it before giving out work.", 409
        )


def refuse_own(db, admin: AdminUser, house, employee_id: UUID) -> None:
    from app.services.work_permissions import allowed
    if admin.employee_id == employee_id and allowed(db, admin, house, "assign_self"):
        return
    if admin.employee_id is not None and admin.employee_id == employee_id:
        raise ApiError(
            "OWN_ASSIGNMENT",
            "You cannot give work to yourself. Ask another manager or an admin to do it.",
            403,
        )


def check_direct(values: Mapping[str, Any]) -> None:
    if not values["assignment.direct"]:
        raise ApiError(
            "DIRECT_ASSIGNMENT_OFF",
            "This house does not allow giving work directly. Change it in the house settings.",
            409,
        )


def member(db: Session, house: AuctionHouse, employee_id: UUID) -> Employee | None:
    return db.scalar(select(Employee).where(Employee.id == employee_id, house_members(house)))


def at_limit(
    db: Session, house: AuctionHouse, task: Task, employee_id: UUID, values: Mapping[str, Any]
) -> dict[str, int] | None:
    """How many tasks they hold and how many are allowed, when one more would pass the limit."""
    limit = values["work.max_open_tasks"]
    if limit is None:
        return None
    held = open_counts(db, house.id, except_task=task.id, employee_id=employee_id)
    open_tasks = held.get(employee_id, 0)
    return {"open_tasks": open_tasks, "limit": limit} if open_tasks >= limit else None


def pieces_over(
    db: Session,
    house: AuctionHouse,
    task: Task,
    people: Sequence[UUID],
    values: Mapping[str, Any],
) -> list[bool]:
    """``at_limit`` for an award of several pieces, one person for each in the order they are given.

    The pieces before this one in the same award count as open tasks too.
    """
    limit = values["work.max_open_tasks"]
    if limit is None:
        return [False] * len(people)
    held = open_counts(db, house.id, except_task=task.id)
    over = []
    for employee_id in people:
        over.append(held.get(employee_id, 0) >= limit)
        held[employee_id] = held.get(employee_id, 0) + 1
    return over


def limit_refusal(
    details: Mapping[str, Any] | None, reason: str | None, values: Mapping[str, Any]
) -> ApiError | None:
    if details is None:
        return None
    if values["work.limit_action"] == "block":
        return ApiError(
            "OPEN_TASK_LIMIT",
            "This person already holds as many open tasks as this house allows. "
            "Choose someone else, or wait until they finish one.",
            409,
            dict(details),
        )
    if not reason:
        return ApiError(
            "LIMIT_REASON_REQUIRED",
            "This person is at the open-task limit. Write a reason to give them more work.",
            409,
            dict(details),
        )
    return None


def check_person(
    db: Session,
    house: AuctionHouse,
    task: Task,
    body: Assignment | AssignRest,
    values: Mapping[str, Any],
) -> tuple[Employee, str | None]:
    """The person who will hold the work, and the reason to keep when they are at the limit."""
    employee = member(db, house, body.employee_id)
    if employee is None:
        raise ApiError(
            "NOT_IN_HOUSE", "This person does not take part in this house. Choose a member.", 422
        )
    refuse_unlinked_people(db, house, [employee.id])
    full = at_limit(db, house, task, employee.id, values)
    refused = limit_refusal(full, body.over_limit_reason, values)
    if refused is not None:
        raise refused
    return employee, body.over_limit_reason if full else None


def award(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    *,
    employee_id: UUID,
    points: Decimal,
    reason: str | None,
    bid_id: UUID | None = None,
    choice_reason: str | None = None,
) -> TaskAward:
    """End the present award and start a new one. The assignee always equals the active award.

    What hangs on the old one (shares, deliveries, steps, tickets) is the caller's to end or move.
    """
    for old in db.scalars(
        select(TaskAward).where(TaskAward.task_id == task.id, TaskAward.state == "active")
    ):
        old.state = "ended"
        old.ended_at = datetime.now(UTC)
        old.ended_by_admin_id = admin.id
    # Before the insert: one person can have only one active award on a task.
    db.flush()
    # Single-team houses own their work. Never guess a team from a multi-team employee.
    team_label = None
    if task.execution_mode and not house.everyone and len(house.team_links) == 1:
        team_label = db.scalar(select(Team.name).where(
            Team.company_id == house.company_id, Team.id == house.team_links[0].team_id
        ))
    row = TaskAward(
        team_label=team_label,
        company_id=task.company_id,
        house_id=house.id,
        task_id=task.id,
        employee_id=employee_id,
        agreed_points=points,
        source="bid" if bid_id else "direct",
        state="active",
        over_limit_reason=reason,
        bid_id=bid_id,
        choice_reason=choice_reason,
        awarded_by_admin_id=admin.id,
    )
    db.add(row)
    if task.assignee_employee_id != employee_id:
        task.waiting_on = task.extension = task.reminded = None
    task.assignee_employee_id = employee_id
    db.flush()
    return row
