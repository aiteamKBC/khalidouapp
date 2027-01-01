"""Bulk and split tasks and what was cut from them (contract-m4.md, "The model").

A piece is an ordinary house task; its ``task_lots`` row says which task it came from. Only this file
knows how many units or parts are left and when a task that was given out in pieces is finished.

Writers call ``lock_family`` before they lock the task, and read what is left after it.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import CTE, ColumnElement, Integer, and_, exists, func, literal_column, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import AUCTION, DONE, column_for
from app.domain.auction_houses.catalogue import TASK
from app.domain.auction_houses.lots import BULK, SINGLE
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionPart,
    AuctionSettingValue,
    Task,
    TaskAttachment,
    TaskAuction,
    TaskBidReader,
    TaskChecklistItem,
    TaskDependency,
    TaskLot,
    TaskMetricScore,
)
from app.services.auction_round_common import latest_round
from app.services.auction_task_awards import place
from app.services.auction_task_common import Cutting, log, task_values

# How a task is cut is its own rule; a piece follows the house again.
OWN_RULES = ("bulk.", "split.")


# ---- reading -------------------------------------------------------------------------


def lot_of(db: Session, task_id: UUID) -> TaskLot | None:
    """None for an ordinary task."""
    return db.scalar(
        select(TaskLot)
        .where(TaskLot.task_id == task_id)
        .execution_options(populate_existing=True)
    )


def not_settled() -> ColumnElement[bool]:
    """SQL condition on ``Task``: its pieces do not carry all of its work yet."""
    return ~(
        exists()
        .where(TaskLot.task_id == Task.id, TaskLot.settled_at.is_not(None))
        .correlate(Task)
    )


def was_cut(db: Session, task_id: UUID) -> bool:
    return bool(db.scalar(select(exists().where(TaskLot.from_task_id == task_id))))


def units_left(db: Session, lot: TaskLot) -> int:
    """An archived piece was decided too, so its units do not come back."""
    taken = db.scalar(
        select(func.coalesce(func.sum(TaskLot.units), 0)).where(
            TaskLot.from_task_id == lot.task_id
        )
    )
    return max(0, (lot.units or 0) - lot.dropped_units - int(taken or 0))


def undecided() -> ColumnElement[bool]:
    """SQL condition on ``AuctionPart``: neither given out, relisted nor dropped."""
    return and_(
        AuctionPart.dropped_at.is_(None),
        ~exists().where(TaskLot.part_id == AuctionPart.id).correlate(AuctionPart),
    )


def undecided_parts(db: Session, round_: TaskAuction) -> list[AuctionPart]:
    return list(
        db.scalars(
            select(AuctionPart)
            .where(AuctionPart.auction_id == round_.id, undecided())
            .order_by(AuctionPart.position)
            .execution_options(populate_existing=True)
        )
    )


def left_of(db: Session, task: Task, lot: TaskLot | None) -> int:
    """Units, or parts, that still have to be decided. 0 also when one person holds the whole task."""
    if lot is None or lot.kind == SINGLE or task.assignee_employee_id is not None:
        return 0
    if lot.kind == BULK:
        return units_left(db, lot)
    round_ = latest_round(db, task.id)
    return len(undecided_parts(db, round_)) if round_ is not None else 0


def cutting(db: Session, task: Task) -> Cutting | None:
    """What ``permissions`` needs to know about a bulk or split task. None for any other."""
    lot = lot_of(db, task.id)
    if lot is None or lot.kind == SINGLE:
        return None
    return Cutting(
        cut=was_cut(db, task.id),
        left=left_of(db, task, lot),
        settled=lot.settled_at is not None,
    )


def archive_closes(db: Session, task: Task) -> dict[str, Any] | None:
    """What nobody took and who waits for it, which archiving also ends. None unless some of the
    task was given out and something is left."""
    lot = lot_of(db, task.id)
    if lot is None or lot.kind == SINGLE or lot.settled_at is not None or not was_cut(db, task.id):
        return None
    left = left_of(db, task, lot)
    if not left:
        return None
    waiting = db.execute(
        select(Task.id, Task.name)
        .join(TaskDependency, TaskDependency.task_id == Task.id)
        .where(
            TaskDependency.depends_on_task_id == task.id,
            Task.company_id == task.company_id,
            Task.house_id == task.house_id,
            Task.status == "active",
            Task.stage != DONE,
        )
        .order_by(Task.name, Task.id)
    ).all()
    return {
        "units": left if lot.kind == BULK else None,
        "parts": 0 if lot.kind == BULK else left,
        "waiting": [{"id": str(waiting_id), "title": title} for waiting_id, title in waiting],
    }


def refuse_settled(db: Session, task: Task) -> None:
    lot = lot_of(db, task.id)
    if lot is not None and lot.settled_at is not None:
        raise ApiError(
            "TASK_SETTLED",
            "All of this task was given out in pieces. Open a piece to change it.",
            409,
        )


# ---- the family ----------------------------------------------------------------------


def ancestors(db: Session, task_id: UUID) -> list[UUID]:
    """The tasks this one was cut from, top down. They never change after the cut."""
    chain = (
        select(TaskLot.from_task_id.label("task_id"), literal_column("1", Integer).label("steps"))
        .where(TaskLot.task_id == task_id, TaskLot.from_task_id.is_not(None))
        .cte("chain", recursive=True)
    )
    chain = chain.union_all(
        select(TaskLot.from_task_id, chain.c.steps + 1).where(
            TaskLot.task_id == chain.c.task_id, TaskLot.from_task_id.is_not(None)
        )
    )
    return list(db.scalars(select(chain.c.task_id).order_by(chain.c.steps.desc())))


def _below(task_id: UUID) -> CTE:
    """Everything cut from this task, and from its pieces."""
    pieces = (
        select(TaskLot.task_id).where(TaskLot.from_task_id == task_id).cte("pieces", recursive=True)
    )
    return pieces.union_all(
        select(TaskLot.task_id).where(TaskLot.from_task_id == pieces.c.task_id)
    )


def cut_from(db: Session, task_id: UUID) -> list[UUID]:
    """The ids of every piece, on all levels."""
    pieces = _below(task_id)
    return list(db.scalars(select(pieces.c.task_id)))


def lock_family(db: Session, task_id: UUID, *, cutting: bool = False) -> None:
    """Lock this task and those it was cut from, before the caller locks the house.

    ``cutting`` adds the tasks it waits for: every piece gets the same dependencies, and saving one
    locks the needed row. All in one statement and in the order of ``lock_tasks``, so two writers
    that lock several tasks never wait for each other in a circle.
    """
    family = {task_id, *ancestors(db, task_id)}
    if cutting:
        family.update(
            db.scalars(
                select(TaskDependency.depends_on_task_id).where(TaskDependency.task_id == task_id)
            )
        )
    db.execute(
        select(Task.id).where(Task.id.in_(family)).order_by(Task.id).with_for_update()
    ).all()


def _finish(db: Session, task: Task) -> bool:
    """Close a settled task once no piece below it is unfinished. True when it is done."""
    lot = lot_of(db, task.id)
    if lot is None or lot.settled_at is None or task.status != "active":
        return False
    if task.stage == DONE:
        return True
    pieces = _below(task.id)
    unfinished = db.scalar(
        select(Task.id)
        .where(
            Task.id.in_(select(pieces.c.task_id)), Task.status == "active", Task.stage != DONE
        )
        .limit(1)
    )
    if unfinished is not None:
        return False
    place(db, task, column_for(task_values(db, task)["board.columns"], DONE, None))
    db.flush()
    return True


def finish_ancestors(db: Session, task: Task) -> None:
    """After a piece was accepted or archived. ``lock_family`` holds the rows this may change."""
    db.flush()
    for above in reversed(ancestors(db, task.id)):
        parent = db.scalar(
            select(Task).where(Task.id == above).execution_options(populate_existing=True)
        )
        if parent is not None:
            _finish(db, parent)


def settle(db: Session, task: Task) -> None:
    """Take the task off the board when nothing of it is left to decide."""
    db.flush()
    lot = lot_of(db, task.id)
    if lot is None or lot.settled_at is not None or left_of(db, task, lot):
        return
    lot.settled_at = datetime.now(UTC)
    db.flush()
    if _finish(db, task):
        finish_ancestors(db, task)


# ---- cutting a piece -----------------------------------------------------------------


@dataclass(frozen=True)
class Source:
    """What every piece of a task gets a copy of."""

    lot: TaskLot | None
    metrics: Sequence[TaskMetricScore]
    steps: Sequence[TaskChecklistItem]
    needed: Sequence[UUID]
    rules: Sequence[AuctionSettingValue]
    files: Sequence[TaskAttachment]
    readers: Sequence[UUID]


def source_of(db: Session, task: Task) -> Source:
    rules = db.scalars(
        select(AuctionSettingValue).where(
            AuctionSettingValue.company_id == task.company_id,
            AuctionSettingValue.level == TASK,
            AuctionSettingValue.owner_id == task.id,
        )
    )
    return Source(
        lot=lot_of(db, task.id),
        metrics=db.scalars(
            select(TaskMetricScore).where(TaskMetricScore.task_id == task.id)
        ).all(),
        steps=db.scalars(
            select(TaskChecklistItem)
            .where(
                TaskChecklistItem.task_id == task.id,
                TaskChecklistItem.created_by_employee_id.is_(None),
                TaskChecklistItem.completed.is_(False),
            )
            .order_by(TaskChecklistItem.position, TaskChecklistItem.created_at)
        ).all(),
        needed=db.scalars(
            select(TaskDependency.depends_on_task_id).where(TaskDependency.task_id == task.id)
        ).all(),
        rules=[rule for rule in rules if not rule.key.startswith(OWN_RULES)],
        files=db.scalars(
            select(TaskAttachment).where(
                TaskAttachment.task_id == task.id,
                TaskAttachment.company_id == task.company_id,
                TaskAttachment.uploader_admin_user_id.is_not(None),
            )
        ).all(),
        readers=db.scalars(
            select(TaskBidReader.employee_id).where(TaskBidReader.task_id == task.id)
        ).all(),
    )


def cut_piece(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    *,
    kind: str,
    units: int | None = None,
    part: AuctionPart | None = None,
    deadline: date | None = None,
    source: Source | None = None,
) -> Task:
    """A new task with a share of this one's work. Nobody holds it yet and it is in no auction.

    The caller holds ``lock_family(cutting=True)`` and has checked that the units or the part are
    left. ``deadline`` is the date a bidder proposed. ``source`` saves reading the same rows again
    when several pieces are cut at once.
    """
    source = source or source_of(db, task)
    piece = Task(
        id=uuid4(),
        company_id=task.company_id,
        house_id=house.id,
        name=part.title if part else task.name,
        description=(part.description if part else None) or task.description,
        status="active",
        stage=AUCTION,
        start_date=task.start_date,
        deadline=deadline or (part.deadline if part else None) or task.deadline,
        deadline_time=task.deadline_time,
        deliverable=task.deliverable,
        labels=list(task.labels or []),
        priority=task.priority,
    )
    db.add(piece)
    db.flush()  # Everything below points at it.
    lot = source.lot if units else None
    db.add(
        TaskLot(
            company_id=task.company_id,
            task_id=piece.id,
            kind=kind,
            units=units,
            unit_en=lot.unit_en if lot else None,
            unit_ar=lot.unit_ar if lot else None,
            from_task_id=task.id,
            part_id=part.id if part else None,
        )
    )
    db.add_all(
        TaskMetricScore(
            company_id=task.company_id, task_id=piece.id, metric_id=row.metric_id, score=row.score
        )
        for row in source.metrics
    )
    db.add_all(
        TaskChecklistItem(task_id=piece.id, title=row.title, completed=False, position=position)
        for position, row in enumerate(source.steps)
    )
    db.add_all(
        TaskDependency(task_id=piece.id, depends_on_task_id=needed_id)
        for needed_id in source.needed
    )
    db.add_all(
        AuctionSettingValue(
            company_id=task.company_id, level=TASK, owner_id=piece.id, key=row.key,
            value=row.value, updated_by_admin_id=row.updated_by_admin_id,
        )
        for row in source.rules
    )
    db.add_all(
        TaskAttachment(
            company_id=task.company_id,
            task_id=piece.id,
            uploader_admin_user_id=row.uploader_admin_user_id,
            file_name=row.file_name,
            content_type=row.content_type,
            size_bytes=row.size_bytes,
            storage_path=row.storage_path,
            created_at=row.created_at,  # keeps their order
        )
        for row in source.files
    )
    db.add_all(
        TaskBidReader(company_id=task.company_id, task_id=piece.id, employee_id=employee_id)
        for employee_id in source.readers
    )
    log(db, admin, piece, "created")
    db.flush()
    return piece
