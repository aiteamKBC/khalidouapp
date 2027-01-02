"""Handing in finished work, who accepts it, and both as the screens read them (spec 023, M3).

Everything hangs on the active award: work given to someone else starts clean.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses import points as exact
from app.domain.auction_houses.board import OWN_MOVES, REVIEW, SUBMITTED, column_for
from app.domain.auction_houses.catalogue import BY_KEY
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAcceptanceStep,
    TaskAward,
    TaskSubmission,
    TaskSubmissionFile,
    TaskTicket,
)
from app.schemas.auction_houses import HandIn
from app.services import (
    auction_houses,
    auction_points,
    auction_shares,
    auction_task_awards,
    auction_tickets,
)
from app.services.auction_files import (
    DELIVERY_FILES,
    MAX_FILE_MB,
    StoredFile,
    Upload,
    store_private_file,
)
from app.services.auction_round_common import in_utc
from app.services.auction_scope import get_held_task, in_use
from app.services.auction_task_common import Actor, is_waiting, log, number, task_values
from app.services.auction_task_notices import tell_review_waiting
from app.services.auction_tickets import IN_REVIEW, RETURNED, Who, saving_text

ACCEPTED, ENDED = "accepted", "ended"
LIVE = (IN_REVIEW, RETURNED)
WAITING, SKIPPED = "waiting", "skipped"

REFUSALS = {
    "blocked": ("TASK_BLOCKED", "This task is blocked. Unblock it, then hand it in."),
    "dependencies": (
        "WAITING_FOR_DEPENDENCIES",
        "This task waits for other tasks. Hand it in when they are done.",
    ),
    "tickets": (
        "TICKETS_OPEN", "Some tickets are still open. Mark each one as fixed, then hand it in."
    ),
    "shares": (
        "SHARES_NOT_SETTLED",
        "A share is still waiting for an answer. Settle it or take it back, then hand it in.",
    ),
}


# ---- who and where -------------------------------------------------------------------


def crew(db: Session, award: TaskAward) -> set[UUID]:
    """Everyone doing this work now: the holder and the helpers with a share in force."""
    return {award.employee_id, *auction_shares.in_force(db, award.id)}


def steps(db: Session, award_id: UUID) -> Sequence[TaskAcceptanceStep]:
    return db.scalars(
        select(TaskAcceptanceStep)
        .where(TaskAcceptanceStep.award_id == award_id)
        .order_by(TaskAcceptanceStep.position)
        .execution_options(populate_existing=True)
    ).all()


def present(chain: Sequence[TaskAcceptanceStep]) -> TaskAcceptanceStep | None:
    return next((step for step in chain if step.state == WAITING), None)


def is_last(step: TaskAcceptanceStep) -> bool:
    """The last step names nobody: any manager of the house or company admin."""
    return step.employee_id is None and step.admin_user_id is None


def may_act(
    step: TaskAcceptanceStep, actor: Actor, team: Collection[UUID], *, manages: bool
) -> bool:
    """Whether this step is the actor's. Nobody accepts their own work, under any account."""
    if isinstance(actor, Employee):
        return actor.id not in team and step.employee_id == actor.id
    if actor.employee_id in team:
        return False
    return step.admin_user_id == actor.id or (is_last(step) and manages)


def live_submission(db: Session, award_id: UUID) -> TaskSubmission | None:
    """The newest delivery while it is being checked or fixed. Older revisions are history."""
    newest = db.scalar(
        select(TaskSubmission)
        .where(TaskSubmission.award_id == award_id)
        .order_by(TaskSubmission.revision.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    )
    return newest if newest is not None and newest.state in LIVE else None


def blocking_tickets(
    tickets: Sequence[TaskTicket], step: TaskAcceptanceStep, actor: Actor
) -> bool:
    """Tickets that stop this person from accepting.

    The last step needs every ticket closed. A named step needs its own closed: when a delivery
    starts again from the first acceptor, a later one closes theirs when their turn comes.
    """
    return any(
        ticket.state != auction_tickets.CLOSED
        and (is_last(step) or auction_tickets.opener(ticket) == auction_tickets.who(actor))
        for ticket in tickets
    )


def end_live(db: Session, award: TaskAward) -> None:
    """The work went to someone else, so nobody checks this delivery any more."""
    submission = live_submission(db, award.id)
    if submission is not None:
        submission.state, submission.decided_at = ENDED, datetime.now(UTC)
        db.flush()


def move_to_award(db: Session, old: TaskAward, new: TaskAward) -> None:
    """Other agreed points for the same person: what they handed in stays theirs."""
    for model in (TaskSubmission, TaskAcceptanceStep, TaskTicket):
        db.execute(update(model).where(model.award_id == old.id).values(award_id=new.id))


# ---- handing in ----------------------------------------------------------------------


def waiting_for(
    db: Session, task: Task, award: TaskAward, values: Mapping[str, Any]
) -> list[str]:
    """What must be settled before the work can be handed in, most pressing first."""
    found = {
        "blocked": task.blocked_reason is not None,
        "dependencies": is_waiting(db, task, values),
        "tickets": auction_tickets.any_open(db, award.id),
        "shares": (
            task.execution_mode == "either" and award.source == "direct" and not award.lead_confirmed
        ) or auction_shares.unsettled(db, award.id),
    }
    return [reason for reason, holds in found.items() if holds]


def _check_field(filled: bool, field: str, rule: str, key: str) -> None:
    label = BY_KEY[key].label.en
    if filled and rule == "off":
        raise ApiError(
            "FIELD_HIDDEN",
            f"This house does not ask for “{label}”. Remove it and send again.",
            422,
            {"field": field},
        )
    if not filled and rule == "required":
        raise ApiError(
            "FIELD_REQUIRED", f"Fill in “{label}” before handing in.", 422, {"field": field}
        )


def _check(
    db: Session,
    employee: Employee,
    task_id: UUID,
    body: HandIn,
    file_count: int,
    *,
    lock: bool = False,
) -> tuple[Task, AuctionHouse, TaskAward, dict[str, Any]]:
    task, house = get_held_task(db, employee, task_id, lock=lock)
    award = auction_task_awards.active_award(db, task.id)
    if award is None or award.employee_id != employee.id:
        raise ApiError("TASK_NOT_FOUND", "This task was not found.", 404)
    if task.stage not in OWN_MOVES:
        raise ApiError(
            "ALREADY_HANDED_IN", "This work is already handed in. Refresh to see where it is.", 409
        )
    values = task_values(db, task)
    for reason in waiting_for(db, task, award, values):
        code, message = REFUSALS[reason]
        raise ApiError(code, message, 409)
    from app.services.auction_deadlines import require_evidence

    require_evidence(task, body.note, file_count)
    key = "acceptance.documentation"
    _check_field(bool(body.note) or file_count > 0, "documentation", values[key], key)
    _check_field(
        bool(body.creativity), "creativity", values["creativity.mode"], "creativity.mode"
    )
    limit = values["acceptance.max_files"]
    if file_count > limit:
        raise ApiError(
            "TOO_MANY_FILES", f"You can hand in up to {limit} files. Remove some.", 422,
            {"field": "files", "limit": limit},
        )
    return task, house, award, values


def hand_in(
    db: Session,
    employee: Employee,
    task_id: UUID,
    body: HandIn,
    uploads: Sequence[Upload],
    written: list[Path],
) -> None:
    """The next revision with its files. ``written`` collects the files to remove if this fails.

    Checked twice: first without a lock, so the files can be written while nobody waits, then again
    with the task locked, which is the check that counts.
    """
    task, _house, _award, values = _check(db, employee, task_id, body, len(uploads))
    stored = [
        store_private_file(
            DELIVERY_FILES,
            employee.company_id,
            task.id,
            upload,
            max_mb=values["acceptance.max_file_mb"],
            written=written,
        )
        for upload in uploads
    ]
    task, house, award, values = _check(db, employee, task_id, body, len(uploads), lock=True)
    team = crew(db, award)
    submission = _save(db, employee, task, house, award, body, stored)
    chain = _set_steps(db, task, award, values, team)
    begun = any(step.state == ACCEPTED for step in chain)
    auction_task_awards.place(
        db, task, column_for(values["board.columns"], REVIEW if begun else SUBMITTED, None)
    )
    log(db, employee, task, "handed_in", {"revision": submission.revision})
    if award.lead_job:
        from app.services.auction_task_notices import tell_many

        tell_many(
            db, task, kind="house_share_changed", key=str(submission.id),
            employee_ids=set(team) - {employee.id},
            title=("Team work submitted", "تم تسليم مهمة الفريق"),
            message=(f"“{task.name}” is waiting for review.", f"«{task.name}» بانتظار المراجعة."),
        )
    step = present(chain)
    if submission.test_required:
        from app.services.work_permissions import recipients
        from app.services.auction_task_notices import tell_many
        tell_many(db,task,kind="house_work_testing",key=str(submission.id),
            title=("Choose a tester","اختيار مختبر"),message=(task.name,task.name),
            admin_ids=recipients(db,house,"triage"))
    if step is not None and not (submission.test_required and is_last(step)):
        tell_review_waiting(
            db, task, house, employee,
            submission=submission, step=step, crew=team,
            roles=values["notifications.review_waiting"],
        )
    db.flush()


def _save(
    db: Session,
    employee: Employee,
    task: Task,
    house: AuctionHouse,
    award: TaskAward,
    body: HandIn,
    stored: Sequence[StoredFile],
) -> TaskSubmission:
    last = db.execute(
        select(TaskSubmission.revision, TaskSubmission.test_required)
        .where(TaskSubmission.award_id == award.id)
        .order_by(TaskSubmission.revision.desc())
        .limit(1)
    ).first()
    submission = TaskSubmission(
        company_id=task.company_id,
        house_id=house.id,
        task_id=task.id,
        award_id=award.id,
        employee_id=employee.id,
        revision=(last.revision if last else 0) + 1,
        note=body.note or None,
        creativity=body.creativity or None,
        state=IN_REVIEW,
        test_required=house.test_required or bool(last and last.test_required),
        submitted_at=datetime.now(UTC),
    )
    with saving_text(db):
        db.add(submission)
        db.flush()
        db.add_all(
            TaskSubmissionFile(
                company_id=task.company_id,
                submission_id=submission.id,
                file_name=file.file_name,
                content_type=file.content_type,
                size_bytes=file.size_bytes,
                storage_path=file.storage_path,
            )
            for file in stored
        )
    return submission


def _acceptors(
    db: Session, company_id: UUID, values: Mapping[str, Any], team: Collection[UUID]
) -> list[Who]:
    """The people the house names, in order, without those doing the work or no longer active."""
    chosen = [
        (kind, UUID(person_id))
        for kind, _, person_id in (one.partition(":") for one in values["acceptance.steps"])
    ]
    if not chosen:
        return []
    able: set[Who] = {
        ("employee", one)
        for one in db.scalars(
            select(Employee.id).where(
                Employee.company_id == company_id,
                Employee.status == "active",
                Employee.id.in_([person_id for kind, person_id in chosen if kind == "employee"]),
                Employee.id.not_in(team),
            )
        )
    }
    able.update(
        ("admin", one)
        for one in db.scalars(
            select(AdminUser.id).where(
                AdminUser.company_id == company_id,
                in_use(),
                AdminUser.id.in_([person_id for kind, person_id in chosen if kind == "admin"]),
                or_(AdminUser.employee_id.is_(None), AdminUser.employee_id.not_in(team)),
            )
        )
    )
    return [one for one in chosen if one in able]


def _set_steps(
    db: Session, task: Task, award: TaskAward, values: Mapping[str, Any], team: Collection[UUID]
) -> Sequence[TaskAcceptanceStep]:
    """Written once, at the first hand-in. A later one goes on, or starts again if the rule says so."""
    chain = steps(db, award.id)
    if chain:
        if values["acceptance.after_ticket"] == "restart":
            for step in chain:
                step.state = WAITING
                step.decided_at = step.decided_by_admin_id = step.skip_reason = None
            db.flush()
        return chain
    named: list[Who | None] = [*_acceptors(db, task.company_id, values, team), None]
    db.add_all(
        TaskAcceptanceStep(
            company_id=task.company_id,
            task_id=task.id,
            award_id=award.id,
            position=position,
            employee_id=one[1] if one and one[0] == "employee" else None,
            admin_user_id=one[1] if one and one[0] == "admin" else None,
            state=WAITING,
        )
        for position, one in enumerate(named)
    )
    db.flush()
    return steps(db, award.id)


# ---- answers -------------------------------------------------------------------------


@dataclass(frozen=True)
class History:
    """What happened under one award, ready for the screens."""

    submissions: list[dict[str, Any]]
    chain: list[dict[str, Any]]
    tickets: list[dict[str, Any]]
    # The newest delivery's own state, and everyone named above or doing the work.
    state: str | None
    people: Mapping[Who, Mapping[str, Any]]


def _files(db: Session, submission_ids: Collection[UUID]) -> dict[UUID, list[dict[str, Any]]]:
    found: dict[UUID, list[dict[str, Any]]] = {one: [] for one in submission_ids}
    if found:
        for file in db.scalars(
            select(TaskSubmissionFile)
            .where(TaskSubmissionFile.submission_id.in_(list(found)))
            .order_by(TaskSubmissionFile.created_at, TaskSubmissionFile.id)
        ):
            found[file.submission_id].append(file_view(file))
    return found


def file_view(file: Any) -> dict[str, Any]:
    """``DeliveryFile``, for a delivered file or a file of the task."""
    return {
        "id": str(file.id),
        "file_name": file.file_name,
        "content_type": file.content_type,
        "size_bytes": file.size_bytes,
    }


def _step_person(step: TaskAcceptanceStep) -> Who | None:
    """The person named, or whoever accepted the last step."""
    if step.employee_id is not None:
        return "employee", step.employee_id
    admin_id = step.admin_user_id or (step.decided_by_admin_id if step.state == ACCEPTED else None)
    return ("admin", admin_id) if admin_id is not None else None


def history(
    db: Session,
    task: Task,
    award: TaskAward,
    team: Collection[UUID],
    *,
    viewer: Actor,
    manages: bool,
) -> History:
    """``manages``: the viewer runs this house. Only the active award is read."""
    rows = db.scalars(
        select(TaskSubmission)
        .where(TaskSubmission.award_id == award.id)
        .order_by(TaskSubmission.revision.desc())
        .execution_options(populate_existing=True)
    ).all()
    chain = steps(db, award.id)
    tickets = auction_tickets.of_award(db, award.id)
    said = auction_tickets.messages(db, tickets)
    state = rows[0].state if rows else None
    now = present(chain) if state in LIVE else None
    named = [
        *(_step_person(step) for step in chain),
        *(auction_tickets.opener(ticket) for ticket in tickets),
        *(auction_tickets.author(row) for one in said.values() for row in one),
        *(("employee", row.employee_id) for row in rows),
        *(("employee", person_id) for person_id in team),
    ]
    people = auction_houses.people(
        db,
        task.company_id,
        employee_ids={one[1] for one in named if one and one[0] == "employee"},
        admin_ids={one[1] for one in named if one and one[0] == "admin"},
    )
    files = _files(db, [row.id for row in rows])

    turn = now is not None and may_act(now, viewer, team, manages=manages)
    if now and is_last(now) and isinstance(viewer, AdminUser):
        from app.services.work_permissions import allowed
        access = db.get(AuctionHouse, task.house_id)
        if access and access.restricted_review:
            turn = manages and allowed(db, viewer, access, "approve") and (
                viewer.employee_id not in team or allowed(db, viewer, access, "approve_self")
            )
    mine = {
        ticket.id
        for ticket in tickets
        if auction_tickets.opener(ticket) == auction_tickets.who(viewer)
    }
    if turn and manages and any(ticket.state != auction_tickets.CLOSED for ticket in tickets):
        house = db.get(AuctionHouse, task.house_id)
        if house is not None:
            mine |= auction_tickets.ownerless(
                db, house, tickets, crew=team, named_admins=waiting_admins(chain)
            )
    fixes = isinstance(viewer, Employee) and viewer.id == award.employee_id and state != ACCEPTED

    def step_state(step: TaskAcceptanceStep) -> str:
        if step.state != WAITING:
            return step.state
        return "now" if step is now else "next"

    return History(
        submissions=[
            {
                "id": str(row.id),
                "revision": row.revision,
                "by": people.get(("employee", row.employee_id)),
                "note": row.note,
                "creativity": row.creativity,
                "files": files[row.id],
                "submitted_at": in_utc(row.submitted_at).isoformat(),
                "state": row.state,
            }
            for row in rows
        ],
        chain=[
            {
                "id": str(step.id),
                "person": people.get(person) if (person := _step_person(step)) else None,
                "last": is_last(step),
                "state": step_state(step),
                "decided_at": in_utc(step.decided_at).isoformat() if step.decided_at else None,
            }
            for step in chain
        ],
        tickets=[
            auction_tickets.view(
                ticket, said[ticket.id], people,
                viewer=viewer, fixes=fixes, decides=turn and ticket.id in mine,
            )
            for ticket in tickets
        ],
        state=state,
        people=people,
    )


def waiting_admins(chain: Sequence[TaskAcceptanceStep]) -> set[UUID]:
    """Dashboard accounts that still have a turn of their own."""
    return {
        step.admin_user_id for step in chain if step.admin_user_id and step.state == WAITING
    }


def _coming_chain(
    db: Session, task: Task, values: Mapping[str, Any], team: Collection[UUID]
) -> list[dict[str, Any]]:
    """Before the first hand-in: who will accept, if the work were handed in now."""
    named = _acceptors(db, task.company_id, values, team)
    people = auction_houses.people(
        db,
        task.company_id,
        employee_ids={one for kind, one in named if kind == "employee"},
        admin_ids={one for kind, one in named if kind == "admin"},
    )
    return [
        {"id": None, "person": people.get(one) if one else None, "last": one is None,
         "state": "next", "decided_at": None}
        for one in [*named, None]
    ]


def _posted(
    db: Session,
    award: TaskAward,
    people: Mapping[Who, Mapping[str, Any]],
    values: Mapping[str, Any],
    viewer: Actor,
    veiled: bool,
) -> dict[str, Any] | None:
    if award.posted_at is None:
        return None
    helpers = auction_shares.in_force(db, award.id)
    bonus = award.bonus_percent or 0
    payouts = auction_points.payouts(award, helpers, bonus)
    percents = {**helpers, award.employee_id: exact.kept_percent(helpers)}
    # A house may hide the others' shares from a helper; these figures would show them.
    alone = (
        isinstance(viewer, Employee)
        and viewer.id != award.employee_id
        and not values["helpers.see_all_shares"]
    )
    return {
        "total": None if veiled else number(exact.with_bonus(award.agreed_points, bonus)),
        "bonus_percent": bonus,
        "bonus_reason": award.bonus_reason,
        "creative": bool(award.creative),
        "payouts": [
            {
                "person": people.get(("employee", person_id)),
                "percent": percents[person_id],
                "points": None if veiled else number(points),
            }
            for person_id, points in payouts.items()
            if not alone or person_id == viewer.id
        ],
        "posted_at": in_utc(award.posted_at).isoformat(),
    }


def delivery(
    db: Session,
    task: Task,
    award: TaskAward | None,
    values: Mapping[str, Any],
    *,
    viewer: Actor,
    veiled: bool = False,
) -> dict[str, Any]:
    """``Delivery`` for the holder, a helper or a manager of the house. The caller checked which.
    ``veiled``: a manager who may still bid on this work, so no amount is shown."""
    form = {
        "documentation": values["acceptance.documentation"],
        "creativity": values["creativity.mode"],
        "max_files": values["acceptance.max_files"],
        "max_file_mb": min(values["acceptance.max_file_mb"], MAX_FILE_MB),
    }
    if award is None:  # nobody has the work yet
        return {
            "state": "none",
            "form": form,
            "waiting_for": [],
            "submissions": [],
            "chain": _coming_chain(db, task, values, ()),
            "tickets": [],
            "posted": None,
        }
    team = crew(db, award)
    past = history(db, task, award, team, viewer=viewer, manages=isinstance(viewer, AdminUser))
    return {
        "state": past.state if past.state in (*LIVE, ACCEPTED) else "none",
        "form": form,
        "waiting_for": waiting_for(db, task, award, values) if task.stage in OWN_MOVES else [],
        "submissions": past.submissions,
        "chain": past.chain or _coming_chain(db, task, values, team),
        "tickets": past.tickets,
        "posted": _posted(db, award, past.people, values, viewer, veiled),
    }
