"""Acceptance: whose turn it is, and what that person may do with the work (spec 023, M3).

One implementation for a named employee and for a dashboard account. "Not found" is the only answer
to anyone whose turn it is not, so nothing can be probed.
"""

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, Select, and_, exists, false, func, or_, select
from sqlalchemy.orm import Session, aliased

from app.core.exceptions import ApiError
from app.domain.auction_houses import points as exact
from app.domain.auction_houses.board import DONE, REVIEW, column_for
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAcceptanceStep,
    TaskAward,
    TaskAwardShare,
    TaskSubmission,
    TaskTicket,
)
from app.schemas.auction_houses import AcceptWork, OpenTicket, SkipStep, TicketReply
from app.services import (
    auction_houses,
    auction_lots,
    auction_points,
    auction_shares,
    auction_task_awards,
    auction_tickets,
)
from app.services.auction_delivery import (
    ACCEPTED,
    LIVE,
    SKIPPED,
    WAITING,
    blocking_tickets,
    crew,
    is_last,
    live_submission,
    present,
    steps,
    waiting_admins,
)
from app.services.auction_scope import managed_house
from app.services.work_permissions import allowed_sql, manages_sql
from app.services.auction_task_common import Actor, lock_task, log, number, task_values
from app.services.auction_task_notices import tell_accepted, tell_review_waiting, tell_ticket
from app.services.auction_tickets import IN_REVIEW, RETURNED
from app.services.auction_viewers import refuse_veiled


@dataclass(frozen=True)
class Turn:
    """Work whose present step is this person's."""

    submission: TaskSubmission
    award: TaskAward
    task: Task
    house: AuctionHouse
    step: TaskAcceptanceStep
    manages: bool


# ---- whose turn ----------------------------------------------------------------------


def in_acceptance(actor: Actor, *columns: Any) -> Select[Any]:
    """Every delivery of the actor's company that is being checked, joined to its present step."""
    later = aliased(TaskSubmission)
    earlier = aliased(TaskAcceptanceStep)
    return (
        select(*columns)
        .select_from(TaskSubmission)
        .join(TaskAward, TaskAward.id == TaskSubmission.award_id)
        .join(Task, Task.id == TaskAward.task_id)
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .join(TaskAcceptanceStep, TaskAcceptanceStep.award_id == TaskAward.id)
        .where(
            Task.company_id == actor.company_id,
            AuctionHouse.company_id == actor.company_id,
            Task.status == "active",
            TaskAward.state == "active",
            TaskAward.posted_at.is_(None),
            TaskSubmission.state.in_(LIVE),
            ~exists()
            .where(
                later.award_id == TaskSubmission.award_id, later.revision > TaskSubmission.revision
            )
            .correlate(TaskSubmission),
            TaskAcceptanceStep.state == WAITING,
            ~exists()
            .where(
                earlier.award_id == TaskAcceptanceStep.award_id,
                earlier.state == WAITING,
                earlier.position < TaskAcceptanceStep.position,
            )
            .correlate(TaskAcceptanceStep),
        )
    )


def _manages(actor: Actor) -> ColumnElement[bool]:
    return managed_house(actor) if isinstance(actor, AdminUser) else false()


def _named(actor: Actor) -> ColumnElement[bool]:
    """SQL condition: the present step names the actor, or names nobody and they run the house."""
    if isinstance(actor, Employee):
        return TaskAcceptanceStep.employee_id == actor.id
    return or_(
        TaskAcceptanceStep.admin_user_id == actor.id,
        and_(
            TaskAcceptanceStep.employee_id.is_(None),
            TaskAcceptanceStep.admin_user_id.is_(None),
            manages_sql(actor, "approve"),
        ),
    )


def _own_work(actor: Actor) -> ColumnElement[bool]:
    """SQL condition: the actor holds this work or helps with it, under either of their accounts."""
    person_id = actor.id if isinstance(actor, Employee) else actor.employee_id
    if person_id is None:
        return false()
    own = or_(
        TaskAward.employee_id == person_id,
        exists()
        .where(
            TaskAwardShare.award_id == TaskAward.id,
            TaskAwardShare.employee_id == person_id,
            TaskAwardShare.state == "accepted",
        )
        .correlate(TaskAward),
    )


    if isinstance(actor, Employee):
        return own
    return and_(own, ~and_(AuctionHouse.restricted_review.is_(True),
        TaskAcceptanceStep.employee_id.is_(None), TaskAcceptanceStep.admin_user_id.is_(None),
        manages_sql(actor,"approve"), allowed_sql(actor,"approve_self")))


def my_turn(actor: Actor) -> ColumnElement[bool]:
    return and_(_named(actor), ~_own_work(actor))


def waiting_count(db: Session, actor: Actor) -> int:
    """Work this person can accept now. What is back with its holder does not wait for them."""
    return (
        db.scalar(
            in_acceptance(actor, func.count(TaskSubmission.id)).where(
                my_turn(actor), TaskSubmission.state == IN_REVIEW
            )
        )
        or 0
    )


def may_review(db: Session, actor: Actor, task_id: UUID) -> bool:
    return (
        db.scalar(
            in_acceptance(actor, TaskSubmission.id)
            .where(my_turn(actor), Task.id == task_id)
            .limit(1)
        )
        is not None
    )


def own_work_refusal() -> ApiError:
    return ApiError(
        "OWN_WORK", "You worked on this task, so someone else has to accept it.", 403
    )


def get_turn(db: Session, actor: Actor, task_id: UUID) -> Turn:
    own = _own_work(actor)
    row = (
        db.execute(
            in_acceptance(
                actor,
                TaskSubmission,
                TaskAward,
                Task,
                AuctionHouse,
                TaskAcceptanceStep,
                _manages(actor).label("manages"),
                own.label("own"),
            )
            .where(Task.id == task_id, or_(_named(actor), own))
            .execution_options(populate_existing=True)
        )
        .unique()
        .first()
    )
    if row is None:
        raise ApiError("REVIEW_NOT_FOUND", "This work is not waiting for your review.", 404)
    submission, award, task, house, step, manages, is_own = row
    if is_own:  # they know about this work already, so saying why gives nothing away
        raise own_work_refusal()
    return Turn(submission, award, task, house, step, bool(manages))


def _changed() -> ApiError:
    return ApiError(
        "DELIVERY_CHANGED", "This work has changed since you opened it. Look at it again.", 409
    )


def _lock_turn(db: Session, actor: Actor, task_id: UUID, *, accepting: bool = False) -> Turn:
    """The turn with the task row locked, then the house row, read again after both.

    Accepting may also finish the tasks this one was cut from, so they are locked first.
    """
    seen = get_turn(db, actor, task_id)
    award_id = seen.award.id
    if accepting:
        auction_lots.lock_family(db, task_id)
    db.execute(
        select(Task.id)
        .where(Task.id == task_id, Task.company_id == actor.company_id)
        .with_for_update()
    )
    db.execute(
        select(AuctionHouse.id).where(AuctionHouse.id == seen.house.id).with_for_update()
    )
    try:
        return get_turn(db, actor, task_id)
    except ApiError:
        if db.scalar(select(TaskAward.posted_at).where(TaskAward.id == award_id)) is not None:
            raise ApiError(
                "POINTS_POSTED", "This work was already accepted and its points are posted.", 409
            ) from None
        raise


# ---- accepting -----------------------------------------------------------------------


def _check_named_step(body: AcceptWork) -> None:
    if body.quality_stars is not None:
        raise ApiError("NOT_LAST_STEP", "Only the final reviewer can rate delivery.", 422)
    if body.bonus_percent or body.bonus_reason or body.creative:
        raise ApiError(
            "NOT_LAST_STEP",
            "Only the last person to accept gives a bonus. Remove it and accept again.",
            422,
        )


def _check_last_step(body: AcceptWork, values: Mapping[str, Any]) -> None:
    most = values["bonus.max_percent"] if values["bonus.enabled"] else 0
    if body.bonus_percent > most:
        raise ApiError(
            "BONUS_TOO_LARGE",
            f"The bonus here can be up to {most}%. Choose a smaller one."
            if most
            else "This house does not give a bonus. Remove it and accept again.",
            422,
            {"field": "bonus_percent", "most": most},
        )
    if body.bonus_percent and values["bonus.reason_required"] and not body.bonus_reason:
        raise ApiError(
            "BONUS_REASON_REQUIRED", "Write why this work earns a bonus.", 422,
            {"field": "bonus_reason"},
        )
    mode = values["creativity.mode"]
    if mode == "required" and not body.creative:
        raise ApiError(
            "CREATIVITY_REQUIRED",
            "This work has to be creative to be accepted. If it is not, open a ticket.",
            409,
        )
    if mode == "off" and body.creative:
        raise ApiError(
            "FIELD_HIDDEN", "This house does not use creativity. Remove it and accept again.", 422,
            {"field": "creative"},
        )


def accept(db: Session, actor: Actor, task_id: UUID, body: AcceptWork) -> dict[str, Any]:
    """Pass the work on, or, on the last step, post its points. ``Accepted``."""
    turn = _lock_turn(db, actor, task_id, accepting=True)
    refuse_veiled(db, actor, turn.task)
    # The next step may be the same person's, and a repeated press must not accept that one too.
    if body.submission_id != turn.submission.id or body.step_id != turn.step.id:
        raise _changed()
    if blocking_tickets(auction_tickets.of_award(db, turn.award.id), turn.step, actor):
        raise ApiError("TICKETS_OPEN", "Close every ticket before you accept this work.", 409)
    if turn.submission.state == RETURNED:
        raise ApiError(
            "WORK_RETURNED",
            "This work is back with the person doing it. Accept it after they hand it in again.",
            409,
        )
    values = task_values(db, turn.task)
    if is_last(turn.step) and isinstance(actor, AdminUser):
        _check_last_step(body, values)
        return {"posted": _post(db, actor, turn, body, values), "next": None}
    _check_named_step(body)
    return {"posted": None, "next": _pass(db, actor, turn, values)}


def _post(
    db: Session, admin: AdminUser, turn: Turn, body: AcceptWork, values: Mapping[str, Any]
) -> dict[str, Any]:
    task, house, award, now = turn.task, turn.house, turn.award, datetime.now(UTC)
    from app.services.work_inbox import ensure_passed, finish
    ensure_passed(db, turn.submission)
    helpers = auction_shares.in_force(db, award.id)
    posted = auction_points.post(
        db, admin, task, house, award,
        bonus_percent=body.bonus_percent,
        bonus_reason=(body.bonus_reason or None) if body.bonus_percent else None,
        creative=body.creative,
    )
    award.quality_stars = body.quality_stars
    turn.step.state, turn.step.decided_at = ACCEPTED, now
    turn.step.decided_by_admin_id = admin.id
    turn.submission.state, turn.submission.decided_at = ACCEPTED, now
    auction_task_awards.place(db, task, column_for(values["board.columns"], DONE, None))
    total = exact.with_bonus(award.agreed_points, body.bonus_percent)
    log(
        db, admin, task, "accepted",
        {"total": number(total), "bonus_percent": body.bonus_percent,
         **({"self_approved":True} if admin.employee_id in crew(db, award) else {})},
    )
    tell_accepted(
        db, task, house, admin,
        award_id=award.id,
        holder_id=award.employee_id,
        payouts=auction_points.payouts(award, helpers, body.bonus_percent),
        total=total,
        roles=values["notifications.accepted"],
    )
    finish(db, task)
    auction_lots.finish_ancestors(db, task)
    return posted


def _pass(
    db: Session, actor: Actor, turn: Turn, values: Mapping[str, Any]
) -> dict[str, Any] | None:
    """The named person is done; the next one is told. None: any manager of the house is next."""
    turn.step.state, turn.step.decided_at = ACCEPTED, datetime.now(UTC)
    db.flush()
    if turn.task.stage != REVIEW:
        auction_task_awards.place(
            db, turn.task, column_for(values["board.columns"], REVIEW, None)
        )
    log(db, actor, turn.task, "step_accepted")
    following = _tell_next(db, actor, turn.task, turn.house, turn.award, turn.submission, values)
    db.flush()
    if following is None or is_last(following):
        return None
    kind, person_id = _waits_for(following)
    found = auction_houses.people(
        db,
        turn.task.company_id,
        employee_ids=[person_id] if kind == "employee" else (),
        admin_ids=[person_id] if kind == "admin" else (),
    )
    return found.get((kind, person_id))


def _waits_for(step: TaskAcceptanceStep) -> auction_tickets.Who:
    """The person a named step waits for."""
    if step.employee_id is not None:
        return "employee", step.employee_id
    assert step.admin_user_id is not None
    return "admin", step.admin_user_id


def _tell_next(
    db: Session,
    actor: Actor,
    task: Task,
    house: AuctionHouse,
    award: TaskAward,
    submission: TaskSubmission,
    values: Mapping[str, Any],
) -> TaskAcceptanceStep | None:
    step = present(steps(db, award.id))
    if step is not None:
        tell_review_waiting(
            db, task, house, actor,
            submission=submission, step=step, crew=crew(db, award),
            roles=values["notifications.review_waiting"],
        )
    return step


# ---- skipping ------------------------------------------------------------------------


def skip_step(db: Session, admin: AdminUser, task_id: UUID, body: SkipStep) -> None:
    """Pass over a named person who cannot answer. The last step is never skipped."""
    task, house = lock_task(db, admin, task_id)
    award = auction_task_awards.active_award(db, task.id)
    submission = live_submission(db, award.id) if award is not None else None
    step = present(steps(db, award.id)) if award is not None else None
    if award is None or submission is None or step is None:
        raise ApiError("NOT_IN_REVIEW", "This work is not waiting for anyone's review.", 409)
    if admin.employee_id in crew(db, award):
        raise own_work_refusal()
    if step.id != body.step_id:  # a repeated press must not skip the next person too
        raise _changed()
    if is_last(step):
        raise ApiError(
            "LAST_STEP", "The last step cannot be skipped. Accept the work or open a ticket.", 409
        )
    auction_tickets.pass_on(db, award.id, _waits_for(step), admin)
    step.state, step.decided_at = SKIPPED, datetime.now(UTC)
    step.decided_by_admin_id, step.skip_reason = admin.id, body.reason
    db.flush()
    log(db, admin, task, "step_skipped", {"reason": body.reason})
    if submission.state == IN_REVIEW:
        _tell_next(db, admin, task, house, award, submission, task_values(db, task))
    db.flush()


# ---- tickets on the reader's own step ------------------------------------------------


def _ticket_news(
    db: Session, actor: Actor, turn: Turn, ticket: TaskTicket, news: str,
    values: Mapping[str, Any], team: Collection[UUID],
) -> None:
    tell_ticket(
        db, turn.task, turn.house, actor,
        ticket=ticket,
        news=news,
        holder_id=turn.award.employee_id,
        step=turn.step,
        crew=team,
        roles=values["notifications.ticket"],
    )


def open_ticket(db: Session, actor: Actor, task_id: UUID, body: OpenTicket) -> None:
    """The first ticket returns the work. More may follow while it is being fixed."""
    turn = _lock_turn(db, actor, task_id)
    if body.submission_id != turn.submission.id:
        raise _changed()
    values = task_values(db, turn.task)
    if not values["tickets.enabled"]:
        raise ApiError("TICKETS_OFF", "This house does not use tickets.", 409)
    ticket = auction_tickets.add(
        db, actor, turn.task, turn.award, title=body.title, body=body.body
    )
    auction_tickets.send_back(db, turn.task, turn.submission, values)
    _ticket_news(db, actor, turn, ticket, "opened", values, crew(db, turn.award))
    db.flush()


def reply(
    db: Session, actor: Actor, task_id: UUID, ticket_id: UUID, body: TicketReply
) -> None:
    """The opener answers, closes or reopens their ticket."""
    turn = _lock_turn(db, actor, task_id)
    ticket = auction_tickets.find(db, turn.award.id, ticket_id)
    team = crew(db, turn.award)
    if auction_tickets.opener(ticket) != auction_tickets.who(actor):
        left = turn.manages and auction_tickets.ownerless(
            db, turn.house, [ticket],
            crew=team, named_admins=waiting_admins(steps(db, turn.award.id)),
        )
        if not left:
            raise auction_tickets.not_yours()
        ticket.opener_employee_id, ticket.opener_admin_id = None, actor.id
    if body.action == "fixed":
        raise ApiError(
            "NOT_YOUR_TICKET", "Only the person doing the work can mark a ticket as fixed.", 403
        )
    auction_tickets.say(db, actor, ticket, body.body)
    values = task_values(db, turn.task)
    if body.action == "close":
        ticket.state, ticket.closed_at = auction_tickets.CLOSED, datetime.now(UTC)
        auction_tickets.note(db, actor, turn.task, "ticket_closed", ticket)
        _ticket_news(db, actor, turn, ticket, "closed", values, team)
    # Reopening one that is open already changes nothing.
    elif body.action == "reopen" and ticket.state == auction_tickets.FIXED:
        ticket.state, ticket.fixed_at = auction_tickets.OPEN, None
        auction_tickets.note(db, actor, turn.task, "ticket_reopened", ticket)
        auction_tickets.send_back(db, turn.task, turn.submission, values)
        _ticket_news(db, actor, turn, ticket, "reopened", values, team)
    db.flush()
