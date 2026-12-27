"""Tickets: a problem an acceptor found and the talk about it, until its opener closes it.

Everything is read by the award, so work given to someone else starts without old tickets. The
callers hold the task lock and the house lock.
"""

from collections.abc import Collection, Iterator, Mapping, Sequence
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session, selectinload

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import WORKING, column_for
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAward,
    TaskSubmission,
    TaskTicket,
    TaskTicketMessage,
)
from app.schemas.auction_houses import TicketReply
from app.services import auction_task_awards
from app.services.auction_round_common import in_utc
from app.services.auction_scope import get_held_task, is_house_admin
from app.services.auction_task_common import Actor, log

OPEN, FIXED, CLOSED = "open", "fixed", "closed"
IN_REVIEW, RETURNED = "review", "returned"
Who = tuple[str, UUID]  # ("employee" | "admin", id), the key ``auction_houses.people`` uses


@contextmanager
def saving_text(db: Session) -> Iterator[None]:
    """A database error carries the values being saved, and an unexpected error is logged whole.
    What people wrote stays out of the log, so ``from None`` drops it here."""
    try:
        with db.begin_nested():
            yield
            db.flush()
    except DBAPIError:
        raise ApiError("NOT_SAVED", "Nothing was saved. Please try again.", 503) from None


# ---- reading -------------------------------------------------------------------------


def of_award(db: Session, award_id: UUID) -> Sequence[TaskTicket]:
    return db.scalars(
        select(TaskTicket)
        .where(TaskTicket.award_id == award_id)
        .order_by(TaskTicket.number)
        .execution_options(populate_existing=True)
    ).all()


def unclosed_counts(db: Session, award_ids: Collection[UUID]) -> dict[UUID, int]:
    if not award_ids:
        return {}
    return {
        award_id: count
        for award_id, count in db.execute(
            select(TaskTicket.award_id, func.count())
            .where(TaskTicket.award_id.in_(award_ids), TaskTicket.state != CLOSED)
            .group_by(TaskTicket.award_id)
        )
    }


def any_open(db: Session, award_id: UUID) -> bool:
    """A ticket the holder has not marked as fixed yet."""
    return (
        db.scalar(
            select(TaskTicket.id)
            .where(TaskTicket.award_id == award_id, TaskTicket.state == OPEN)
            .limit(1)
        )
        is not None
    )


def messages(db: Session, tickets: Sequence[TaskTicket]) -> dict[UUID, list[TaskTicketMessage]]:
    found: dict[UUID, list[TaskTicketMessage]] = {ticket.id: [] for ticket in tickets}
    if found:
        for row in db.scalars(
            select(TaskTicketMessage)
            .where(TaskTicketMessage.ticket_id.in_(list(found)))
            .order_by(TaskTicketMessage.created_at, TaskTicketMessage.id)
        ):
            found[row.ticket_id].append(row)
    return found


def opener(ticket: TaskTicket) -> Who:
    if ticket.opener_employee_id is not None:
        return "employee", ticket.opener_employee_id
    assert ticket.opener_admin_id is not None  # ck_task_ticket_opener: always one of the two
    return "admin", ticket.opener_admin_id


def author(message: TaskTicketMessage) -> Who:
    if message.employee_id is not None:
        return "employee", message.employee_id
    assert message.admin_user_id is not None  # ck_task_ticket_message_author: one of the two
    return "admin", message.admin_user_id


def who(actor: Actor) -> Who:
    return ("employee" if isinstance(actor, Employee) else "admin"), actor.id


def ownerless(
    db: Session,
    house: AuctionHouse,
    tickets: Sequence[TaskTicket],
    *,
    crew: Collection[UUID],
    named_admins: Collection[UUID],
) -> set[UUID]:
    """Tickets whose opener can no longer close them, so a manager of the house may.

    Their account is off, they now do the work themselves, or they no longer have a step here.
    """
    openers = {ticket.id: opener(ticket) for ticket in tickets if ticket.state != CLOSED}
    employee_ids = {one for kind, one in openers.values() if kind == "employee"}
    admin_ids = {one for kind, one in openers.values() if kind == "admin"}
    able: set[Who] = set()
    if employee_ids:
        able.update(
            ("employee", one)
            for one in db.scalars(
                select(Employee.id).where(
                    Employee.company_id == house.company_id,
                    Employee.status == "active",
                    Employee.id.in_(employee_ids),
                    Employee.id.not_in(crew),
                )
            )
        )
    if admin_ids:
        managers = {link.admin_user_id for link in house.manager_links}
        able.update(
            ("admin", account.id)
            for account in db.scalars(
                select(AdminUser)
                .options(selectinload(AdminUser.permission_overrides))
                .where(
                    AdminUser.company_id == house.company_id,
                    AdminUser.status == "active",
                    AdminUser.id.in_(admin_ids),
                )
            )
            if account.employee_id not in crew
            and (account.id in managers or account.id in named_admins or is_house_admin(account))
        )
    return {ticket_id for ticket_id, one in openers.items() if one not in able}


def view(
    ticket: TaskTicket,
    said: Sequence[TaskTicketMessage],
    people: Mapping[Who, Mapping[str, Any]],
    *,
    viewer: Actor,
    fixes: bool,
    decides: bool,
) -> dict[str, Any]:
    """``fixes``: the viewer does the work. ``decides``: it is their turn and this one is theirs."""
    live = ticket.state != CLOSED
    me = who(viewer)
    return {
        "id": str(ticket.id),
        "number": ticket.number,
        "title": ticket.title,
        "state": ticket.state,
        "opened_by": people.get(opener(ticket)),
        "opened_at": in_utc(ticket.created_at).isoformat(),
        "messages": [
            {
                "id": str(row.id),
                "author": people.get(author(row)),
                "mine": author(row) == me,
                "body": row.body,
                "created_at": in_utc(row.created_at).isoformat(),
            }
            for row in said
        ],
        "can": {
            "reply": live and (fixes or decides),
            "mark_fixed": fixes and ticket.state == OPEN,
            "close": live and decides,
            "reopen": decides and ticket.state == FIXED,
        },
    }


# ---- changing ------------------------------------------------------------------------


def _by(actor: Actor) -> dict[str, UUID | None]:
    by_employee = isinstance(actor, Employee)
    return {
        "employee_id": actor.id if by_employee else None,
        "admin_user_id": None if by_employee else actor.id,
    }


def say(db: Session, actor: Actor, ticket: TaskTicket, body: str | None) -> None:
    if body:
        with saving_text(db):
            db.add(
                TaskTicketMessage(
                    company_id=ticket.company_id, ticket_id=ticket.id, body=body, **_by(actor)
                )
            )


def add(
    db: Session, actor: Actor, task: Task, award: TaskAward, *, title: str, body: str
) -> TaskTicket:
    by_employee = isinstance(actor, Employee)
    last = db.scalar(select(func.max(TaskTicket.number)).where(TaskTicket.award_id == award.id))
    ticket = TaskTicket(
        company_id=task.company_id,
        task_id=task.id,
        award_id=award.id,
        number=(last or 0) + 1,
        title=title,
        state=OPEN,
        opener_employee_id=actor.id if by_employee else None,
        opener_admin_id=None if by_employee else actor.id,
    )
    with saving_text(db):
        db.add(ticket)
    say(db, actor, ticket, body)
    note(db, actor, task, "ticket_opened", ticket)
    return ticket


def note(db: Session, actor: Actor, task: Task, action: str, ticket: TaskTicket) -> None:
    log(db, actor, task, action, {"number": ticket.number, "title": ticket.title})


def find(db: Session, award_id: UUID, ticket_id: UUID) -> TaskTicket:
    """A ticket somebody may still write on."""
    ticket = db.scalar(
        select(TaskTicket)
        .where(TaskTicket.id == ticket_id, TaskTicket.award_id == award_id)
        .execution_options(populate_existing=True)
    )
    if ticket is None:
        raise ApiError("TICKET_NOT_FOUND", "This ticket was not found.", 404)
    if ticket.state == CLOSED:
        raise ApiError("TICKET_CLOSED", "This ticket is closed, so nothing can be added.", 409)
    return ticket


def send_back(
    db: Session, task: Task, submission: TaskSubmission, values: Mapping[str, Any]
) -> None:
    """The work returns to the person doing it. Nothing moves when they already have it."""
    if submission.state != IN_REVIEW:
        return
    submission.state, submission.decided_at = RETURNED, datetime.now(UTC)
    auction_task_awards.place(db, task, column_for(values["board.columns"], WORKING, None))


def pass_on(db: Session, award_id: UUID, old: Who, admin: AdminUser) -> None:
    """The tickets a skipped person left behind now belong to the manager who skipped them."""
    kind, person_id = old
    column = TaskTicket.opener_employee_id if kind == "employee" else TaskTicket.opener_admin_id
    db.execute(
        update(TaskTicket)
        .where(TaskTicket.award_id == award_id, TaskTicket.state != CLOSED, column == person_id)
        .values(opener_employee_id=None, opener_admin_id=admin.id)
    )


def not_yours() -> ApiError:
    return ApiError(
        "NOT_YOUR_TICKET", "Only the person who opened this ticket can close or reopen it.", 403
    )


def holder_reply(
    db: Session, employee: Employee, task_id: UUID, ticket_id: UUID, body: TicketReply
) -> None:
    """The person doing the work answers, or says that it is fixed."""
    task, _house = get_held_task(db, employee, task_id, lock=True)
    award = auction_task_awards.active_award(db, task.id)
    if award is None or award.employee_id != employee.id:
        raise ApiError("TASK_NOT_FOUND", "This task was not found.", 404)
    ticket = find(db, award.id, ticket_id)
    if body.action in ("close", "reopen"):
        raise not_yours()
    say(db, employee, ticket, body.body)
    # A second press on "fixed" changes nothing.
    if body.action == "fixed" and ticket.state == OPEN:
        ticket.state, ticket.fixed_at = FIXED, datetime.now(UTC)
        note(db, employee, task, "ticket_fixed", ticket)
    db.flush()
