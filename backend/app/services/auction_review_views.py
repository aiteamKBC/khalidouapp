"""What an acceptor sees: their queue, one delivery in full, its time, pictures and files.

Every function here starts from ``get_turn`` or ``my_turn``, so all of it closes with the turn.
"""

from collections.abc import Collection, Mapping
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, case, func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Screenshot,
    Task,
    TaskAttachment,
    TaskAward,
    TaskChecklistItem,
    TaskSubmission,
    TaskSubmissionFile,
)
from app.services import (
    auction_houses,
    auction_share_views,
    auction_shares,
    auction_task_awards,
    auction_tickets,
    auction_viewers,
)
from app.services.auction_delivery import blocking_tickets, file_view, history, is_last
from app.services.auction_files import DELIVERY_FILES, TASK_FILES, private_file
from app.services.auction_paging import before_mark, page_mark
from app.services.auction_reviews import Turn, get_turn, in_acceptance, my_turn
from app.services.auction_round_common import in_utc
from app.services.auction_scope import get_managed_task, get_own_work
from app.services.auction_task_common import Actor, number, task_values
from app.services.auction_task_views import badge, metric_scores
from app.services.auction_tickets import IN_REVIEW
from app.services.screenshots import available_screenshot_preview_path
from app.services.task_time import employee_task_time_totals
from app.storage.local import LocalScreenshotStorage

SHOTS_ON_A_PAGE = 24
MAX_QUEUE = 200
MAX_FILES_SHOWN = 200


# ---- the queue -----------------------------------------------------------------------


def _item(
    submission: TaskSubmission,
    award: TaskAward,
    task: Task,
    *,
    house: Mapping[str, Any],
    by: Mapping[str, Any] | None,
    open_tickets: int,
    veiled: bool,
) -> dict[str, Any]:
    return {
        "task_id": str(task.id),
        "title": task.name,
        "house": badge(house),
        "by": by,
        "points": None if veiled else number(award.agreed_points),
        "revision": submission.revision,
        "submitted_at": in_utc(submission.submitted_at).isoformat(),
        "state": submission.state,
        "open_tickets": open_tickets,
    }


def queue(db: Session, actor: Actor) -> dict[str, Any]:
    """Oldest first, and after it the work that is back with its holder."""
    rows = (
        db.execute(
            in_acceptance(actor, TaskSubmission, TaskAward, Task, AuctionHouse)
            .where(my_turn(actor))
            .order_by(
                case((TaskSubmission.state == IN_REVIEW, 0), else_=1),
                TaskSubmission.submitted_at,
                TaskSubmission.id,
            )
            .limit(MAX_QUEUE)
        )
        .unique()
        .all()
    )
    badges = auction_houses.badges(db, list({row[3].id: row[3] for row in rows}.values()))
    people = auction_houses.people(
        db, actor.company_id, employee_ids={award.employee_id for _, award, _, _ in rows}
    )
    unclosed = auction_tickets.unclosed_counts(db, [award.id for _, award, _, _ in rows])
    veiled = auction_viewers.veiled(db, actor, [task.id for _, _, task, _ in rows])
    waiting = [award for submission, award, _, _ in rows if submission.state == IN_REVIEW]
    return {
        "waiting": len(waiting),
        # A sum over the visible ones would look complete and is not.
        "points_pending": None
        if any(award.task_id in veiled for award in waiting)
        else number(sum((award.agreed_points for award in waiting), Decimal(0))),
        "items": [
            _item(
                submission,
                award,
                task,
                house=badges[house.id],
                by=people.get(("employee", award.employee_id)),
                open_tickets=unclosed.get(award.id, 0),
                veiled=task.id in veiled,
            )
            for submission, award, task, house in rows
        ],
    }


# ---- one delivery --------------------------------------------------------------------


def _workers(db: Session, award: TaskAward) -> list[UUID]:
    """The holder first, then the helpers with a share in force."""
    return [award.employee_id, *auction_shares.in_force(db, award.id)]


def review(db: Session, actor: Actor, task_id: UUID) -> dict[str, Any]:
    turn = get_turn(db, actor, task_id)
    task, award, submission = turn.task, turn.award, turn.submission
    values = task_values(db, task)
    veiled = bool(auction_viewers.veiled(db, actor, [task.id]))
    from app.models.work_flow import WorkCheck
    test = None
    if submission.test_required:
        test = db.execute(
            select(WorkCheck.note, Employee.name)
            .join(Employee, Employee.id == WorkCheck.employee_id)
            .where(
                WorkCheck.submission_id == submission.id,
                WorkCheck.house_id == task.house_id,
                WorkCheck.company_id == actor.company_id,
                Employee.company_id == actor.company_id,
                WorkCheck.state == "passed",
            )
            .limit(1)
        ).first()
    passed = not submission.test_required or test is not None
    limited = turn.house.restricted_review and isinstance(actor, Employee)
    shares = [] if limited else auction_share_views.shares(db, task, award, viewer=None)
    workers = _workers(db, award)
    past = history(db, task, award, workers, viewer=actor, manages=turn.manages)
    tickets = auction_tickets.of_award(db, award.id)
    steps = db.execute(
        select(TaskChecklistItem.title, TaskChecklistItem.completed)
        .where(TaskChecklistItem.task_id == task.id)
        .order_by(TaskChecklistItem.position, TaskChecklistItem.created_at)
    ).all()
    files = db.scalars(
        select(TaskAttachment)
        .where(TaskAttachment.task_id == task.id, TaskAttachment.company_id == task.company_id)
        .order_by(TaskAttachment.created_at.desc())
        .limit(MAX_FILES_SHOWN)
    ).all()
    return {
        **_item(
            submission,
            award,
            task,
            house=auction_houses.badges(db, [turn.house])[turn.house.id],
            by=past.people.get(("employee", award.employee_id)),
            open_tickets=sum(ticket.state != auction_tickets.CLOSED for ticket in tickets),
            veiled=veiled,
        ),
        **({"awaiting_test": True} if not passed else {}),
        **({"test_result": {"reviewer": test.name, "note": test.note}}
           if test and isinstance(actor, AdminUser) and turn.manages and not veiled else {}),
        "description": task.description,
        "deadline": task.deadline.isoformat() if task.deadline else None,
        "metrics": metric_scores(db, task, values),
        "checklist": [{"title": title, "completed": completed} for title, completed in steps],
        "attachments": [file_view(file) for file in files],
        "submissions": past.submissions[:1] if limited else past.submissions,
        "chain": past.chain,
        "tickets": past.tickets,
        "shares": auction_share_views.without_points(shares) if veiled else shares,
        "time": _time(db, task, workers, past.people) if not limited and values["acceptance.show_time"] else None,
        "screenshots": db.scalar(
            select(func.count()).select_from(Screenshot).where(*_shots(db, task, award, workers))
        )
        if not limited and _sees_shots(actor, values)
        else None,
        "bonus": {
            "max_percent": values["bonus.max_percent"],
            "reason_required": values["bonus.reason_required"],
        }
        if is_last(turn.step) and values["bonus.enabled"]
        else None,
        "creativity": values["creativity.mode"],
        "can": {
            "accept": submission.state == IN_REVIEW and (passed or not is_last(turn.step))
            and not veiled
            and not blocking_tickets(tickets, turn.step, actor),
            "open_ticket": values["tickets.enabled"],
        },
    }


def _time(
    db: Session,
    task: Task,
    workers: Collection[UUID],
    people: Mapping[auction_tickets.Who, Mapping[str, Any]],
) -> dict[str, Any]:
    """Seconds on this task as the shared read model counts them. Nothing is counted here."""
    seconds = {
        person_id: employee_task_time_totals(
            db, company_id=task.company_id, employee_id=person_id, task_ids=[task.id]
        )
        .get(task.id, {})
        .get("tracked_seconds", 0)
        for person_id in workers
    }
    return {
        "total_seconds": sum(seconds.values()),
        "people": [
            {"person": people.get(("employee", person_id)), "seconds": one}
            for person_id, one in seconds.items()
        ],
    }


# ---- pictures ------------------------------------------------------------------------


def _sees_shots(actor: Actor, values: Mapping[str, Any]) -> bool:
    """The count, the list and each picture all ask this."""
    if isinstance(actor, Employee):
        return values["acceptance.employee_screenshots"]
    return values["acceptance.show_screenshots"]


def _since(db: Session, award: TaskAward) -> datetime:
    """When this person was given the work. Other agreed points add an award row, not new work."""
    since = award.created_at
    for employee_id, created_at in db.execute(
        select(TaskAward.employee_id, TaskAward.created_at)
        .where(TaskAward.task_id == award.task_id, TaskAward.created_at <= award.created_at)
        .order_by(TaskAward.created_at.desc())
    ):
        if employee_id != award.employee_id:
            break
        since = created_at
    return since


def _shots(
    db: Session, task: Task, award: TaskAward, workers: Collection[UUID]
) -> list[ColumnElement[bool]]:
    """The only pictures an acceptor may open: taken on this task, by the people doing it, since
    the award. The count, the list and each picture all use this."""
    return [
        Screenshot.company_id == task.company_id,
        Screenshot.task_id == task.id,
        Screenshot.employee_id.in_(workers),
        Screenshot.captured_at >= _since(db, award),
        Screenshot.deleted_at.is_(None),
        Screenshot.status.in_(("uploaded", "completed")),
    ]


def _shown_shots(
    db: Session, actor: Actor, task_id: UUID
) -> tuple[Turn, list[UUID], list[ColumnElement[bool]]]:
    turn = get_turn(db, actor, task_id)
    if (turn.house.restricted_review and isinstance(actor, Employee)) or not _sees_shots(actor, task_values(db, turn.task)):
        raise _no_picture()
    workers = _workers(db, turn.award)
    return turn, workers, _shots(db, turn.task, turn.award, workers)


def _no_picture() -> ApiError:
    return ApiError("SCREENSHOT_NOT_FOUND", "This picture was not found.", 404)


def shots(db: Session, actor: Actor, task_id: UUID, before: str | None) -> dict[str, Any]:
    turn, workers, scope = _shown_shots(db, actor, task_id)
    if before:
        scope.append(before_mark(before, Screenshot.captured_at, Screenshot.id))
    rows = db.execute(
        select(Screenshot.id, Screenshot.employee_id, Screenshot.captured_at)
        .where(*scope)
        .order_by(Screenshot.captured_at.desc(), Screenshot.id.desc())
        .limit(SHOTS_ON_A_PAGE + 1)
    ).all()
    page = rows[:SHOTS_ON_A_PAGE]
    people = auction_houses.people(db, turn.task.company_id, employee_ids=workers)
    return {
        "items": [
            {
                "id": str(row.id),
                "person": people.get(("employee", row.employee_id)),
                "captured_at": in_utc(row.captured_at).isoformat(),
            }
            for row in page
        ],
        "next": page_mark(page[-1].captured_at, page[-1].id)
        if len(rows) > SHOTS_ON_A_PAGE
        else None,
    }


def shot_file(
    db: Session, actor: Actor, task_id: UUID, shot_id: UUID, *, thumbnail: bool
) -> tuple[Path, str]:
    """The stored picture and its type, read the way the screenshot routes read it."""
    _turn, _workers_, scope = _shown_shots(db, actor, task_id)
    shot = db.scalar(select(Screenshot).where(Screenshot.id == shot_id, *scope))
    if shot is None:
        raise _no_picture()
    storage = LocalScreenshotStorage()
    try:
        full = storage.resolve(shot.storage_path)
    except ValueError:
        raise _no_picture() from None
    path = available_screenshot_preview_path(storage, shot) if thumbnail else full
    if path is None or not path.is_file():
        raise _no_picture()
    # Previews are always saved as JPEG.
    return path, shot.mime_type if path == full else "image/jpeg"


# ---- files ---------------------------------------------------------------------------


def _file_missing() -> ApiError:
    return ApiError("ATTACHMENT_NOT_FOUND", "This file was not found.", 404)


def task_file(
    db: Session, actor: Actor, task_id: UUID, file_id: UUID
) -> tuple[Path, TaskAttachment]:
    turn = get_turn(db, actor, task_id)
    row = db.scalar(
        select(TaskAttachment).where(
            TaskAttachment.id == file_id,
            TaskAttachment.task_id == turn.task.id,
            TaskAttachment.company_id == turn.task.company_id,
        )
    )
    if row is None:
        raise _file_missing()
    return private_file(TASK_FILES, row.storage_path), row


def _delivered(
    db: Session, award_id: UUID, submission_id: UUID, file_id: UUID
) -> tuple[Path, TaskSubmissionFile]:
    row = db.scalar(
        select(TaskSubmissionFile)
        .join(TaskSubmission, TaskSubmission.id == TaskSubmissionFile.submission_id)
        .where(
            TaskSubmissionFile.id == file_id,
            TaskSubmission.id == submission_id,
            TaskSubmission.award_id == award_id,
        )
    )
    if row is None:
        raise _file_missing()
    return private_file(DELIVERY_FILES, row.storage_path), row


def delivered_file(
    db: Session, actor: Actor, task_id: UUID, submission_id: UUID, file_id: UUID
) -> tuple[Path, TaskSubmissionFile]:
    turn = get_turn(db, actor, task_id)
    if turn.house.restricted_review and isinstance(actor, Employee) and submission_id != turn.submission.id:
        raise _file_missing()
    return _delivered(db, turn.award.id, submission_id, file_id)


def own_delivered_file(
    db: Session, actor: Actor, task_id: UUID, submission_id: UUID, file_id: UUID
) -> tuple[Path, TaskSubmissionFile]:
    """The same file for the people doing the work and the managers of the house."""
    if isinstance(actor, Employee):
        task, _house = get_own_work(db, actor, task_id)
    else:
        task, _house = get_managed_task(db, actor, task_id)
    award = auction_task_awards.active_award(db, task.id)
    if award is None:
        raise _file_missing()
    return _delivered(db, award.id, submission_id, file_id)
