"""Bulk and split tasks as the screens read them: the line on a card, the parts, the manager's lot.

An employee's answer never says how many units or parts are left, who has them, nor which task theirs
was cut from beyond its title. Nothing here reads a bid.
"""

from collections.abc import Collection, Mapping
from datetime import date
from typing import Any
from uuid import UUID

from sqlalchemy import and_, case, func, select
from sqlalchemy.orm import Session, aliased

from app.domain.auction_houses.board import DONE
from app.domain.auction_houses.lots import BULK, SINGLE, SPLIT
from app.models import AuctionPart, Task, TaskAuction, TaskAward, TaskLot
from app.services import auction_houses
from app.services.auction_lots import left_of, lot_of, undecided
from app.services.auction_round_common import latest_round
from app.services.auction_task_common import number
from app.services.auction_task_rules import POINT_STEPS

GIVEN, IN_AUCTION, DROPPED = "given", "auction", "dropped"


def _unit(lot: TaskLot) -> dict[str, str] | None:
    if not lot.unit_en and not lot.unit_ar:
        return None
    return {"en": lot.unit_en or "", "ar": lot.unit_ar or ""}


# ---- cards ---------------------------------------------------------------------------


def _part_counts(db: Session, auction_ids: Collection[UUID]) -> dict[UUID, tuple[int, int]]:
    """How many parts each round has, and how many of them are undecided."""
    if not auction_ids:
        return {}
    return {
        auction_id: (total, int(left or 0))
        for auction_id, total, left in db.execute(
            select(
                AuctionPart.auction_id, func.count(), func.sum(case((undecided(), 1), else_=0))
            )
            .where(AuctionPart.auction_id.in_(auction_ids))
            .group_by(AuctionPart.auction_id)
        )
    }


def card_lots(
    db: Session, task_ids: Collection[UUID], *, manager: bool
) -> dict[UUID, dict[str, Any]]:
    """``CardLot`` by task id, in at most four queries however many cards there are.

    Ordinary tasks are left out. The caller has checked that the reader may see these tasks.
    """
    if not task_ids:
        return {}
    source, source_lot = aliased(Task), aliased(TaskLot)
    rows = db.execute(
        select(
            TaskLot,
            Task.assignee_employee_id.label("holder_id"),
            source.name.label("title"),
            source_lot.units.label("units"),
            AuctionPart.position,
            AuctionPart.auction_id,
        )
        .join(Task, Task.id == TaskLot.task_id)
        .outerjoin(source, source.id == TaskLot.from_task_id)
        .outerjoin(source_lot, source_lot.task_id == TaskLot.from_task_id)
        .outerjoin(AuctionPart, AuctionPart.id == TaskLot.part_id)
        .where(TaskLot.task_id.in_(task_ids))
    ).all()
    split = [row.TaskLot.task_id for row in rows if row.TaskLot.kind == SPLIT]
    # Oldest first, so the latest round of each task is the one kept.
    rounds: dict[UUID, UUID] = {}
    if split:
        for task_id, auction_id in db.execute(
            select(TaskAuction.task_id, TaskAuction.id)
            .where(TaskAuction.task_id.in_(split))
            .order_by(TaskAuction.opens_at)
        ):
            rounds[task_id] = auction_id
    counts = _part_counts(
        db, {*rounds.values(), *(row.auction_id for row in rows if row.auction_id)}
    )
    bulk = [row.TaskLot.task_id for row in rows if row.TaskLot.kind == BULK]
    taken: dict[UUID | None, int] = {}
    if bulk and manager:
        for task_id, units in db.execute(
            select(TaskLot.from_task_id, func.sum(TaskLot.units))
            .where(TaskLot.from_task_id.in_(bulk))
            .group_by(TaskLot.from_task_id)
        ):
            taken[task_id] = int(units or 0)

    found = {}
    for row in rows:
        lot = row.TaskLot
        if lot.kind == SINGLE and lot.from_task_id is None:
            continue
        auction_id = rounds.get(lot.task_id)
        parts, undecided_count = counts.get(auction_id, (0, 0)) if auction_id else (0, 0)
        left = None
        if manager and lot.kind != SINGLE:
            if row.holder_id is not None:  # one person won the whole task
                left = 0
            elif lot.kind == BULK:
                left = max(0, (lot.units or 0) - lot.dropped_units - taken.get(lot.task_id, 0))
            else:
                left = undecided_count
        found[lot.task_id] = {
            "kind": lot.kind,
            "units": lot.units,
            "unit": _unit(lot),
            "left": left,
            "parts": parts if lot.kind == SPLIT else None,
            "from": {
                "task_id": str(lot.from_task_id) if manager else None,
                "title": row.title,
                "n": row.position,
                "of": counts[row.auction_id][0] if row.auction_id else None,
                "units": row.units,
            }
            if lot.from_task_id is not None
            else None,
        }
    return found


# ---- parts ---------------------------------------------------------------------------


def _parts_of(db: Session, round_: TaskAuction) -> list[AuctionPart]:
    return list(
        db.scalars(
            select(AuctionPart)
            .where(AuctionPart.auction_id == round_.id)
            .order_by(AuctionPart.position)
        )
    )


def _part(part: AuctionPart, deadline: date | None) -> dict[str, Any]:
    """``deadline`` is the task's, for a part without its own."""
    due = part.deadline or deadline
    return {
        "id": str(part.id),
        "n": part.position,
        "title": part.title,
        "description": part.description,
        "deadline": due.isoformat() if due else None,
    }


def task_parts(db: Session, task: Task) -> list[dict[str, Any]]:
    """``LotPart`` for everyone on a split task, without the ranges bidders were given."""
    round_ = latest_round(db, task.id)
    return [_part(part, task.deadline) for part in _parts_of(db, round_)] if round_ else []


# ---- the manager's lot ---------------------------------------------------------------


def _state(status: str, stage: str, holder_id: UUID | None) -> str:
    if status != "active":
        return "archived"
    if stage == DONE:
        return "done"
    return "held" if holder_id is not None else IN_AUCTION


def _pieces(db: Session, task: Task, *, with_points: bool) -> list[dict[str, Any]]:
    """The tasks cut directly from this one, in the order they were cut."""
    rows = db.execute(
        select(
            TaskLot.task_id,
            TaskLot.part_id,
            TaskLot.units,
            Task.status,
            Task.stage,
            Task.assignee_employee_id,
            TaskAward.agreed_points,
        )
        .join(Task, Task.id == TaskLot.task_id)
        .outerjoin(
            TaskAward,
            and_(
                TaskAward.task_id == Task.id,
                TaskAward.employee_id == Task.assignee_employee_id,
                TaskAward.state == "active",
            ),
        )
        .where(TaskLot.from_task_id == task.id, Task.company_id == task.company_id)
        .order_by(TaskLot.created_at, TaskLot.id)
    ).all()
    people = auction_houses.people(
        db,
        task.company_id,
        employee_ids={row.assignee_employee_id for row in rows if row.assignee_employee_id},
    )
    return [
        {
            "task_id": str(row.task_id),
            "part_id": str(row.part_id) if row.part_id else None,
            "units": row.units,
            "person": people.get(("employee", row.assignee_employee_id)),
            "points": number(row.agreed_points) if with_points else None,
            "state": _state(row.status, row.stage, row.assignee_employee_id),
        }
        for row in rows
    ]


def _decided(
    part: AuctionPart, piece: Mapping[str, Any] | None, *, held: bool
) -> str | None:
    if held:
        return GIVEN
    if part.dropped_at is not None:
        return DROPPED
    if piece is None:
        return None
    if piece["state"] == IN_AUCTION:
        return IN_AUCTION
    # Back in auction, then archived before anyone took it.
    return DROPPED if piece["state"] == "archived" and piece["person"] is None else GIVEN


def managed_lot(
    db: Session,
    task: Task,
    round_: TaskAuction,
    values: Mapping[str, Any],
    *,
    with_points: bool,
) -> dict[str, Any] | None:
    """``ManagedLot``; None for a single task. ``with_points`` is for a ``reader`` only."""
    lot = lot_of(db, task.id)
    if lot is None or lot.kind == SINGLE:
        return None
    pieces = _pieces(db, task, with_points=with_points)
    by_part = {piece["part_id"]: piece for piece in pieces if piece["part_id"]}
    held = task.assignee_employee_id is not None
    return {
        "kind": lot.kind,
        "units": lot.units,
        "unit": _unit(lot),
        "least_units": round_.least_units,
        "most_units": round_.most_units,
        "left": left_of(db, task, lot),
        "dropped_units": lot.dropped_units,
        "parts": [
            {
                **_part(part, round_.deadline),
                "min_points": number(part.min_points),
                "max_points": number(part.max_points),
                "decided": _decided(part, by_part.get(str(part.id)), held=held),
            }
            for part in (_parts_of(db, round_) if lot.kind == SPLIT else [])
        ],
        "pieces": pieces,
        "whole_bids": round_.whole_bids,
        "min_points": number(round_.min_points),
        "max_points": number(round_.max_points),
        "rules": {
            "award_fewer": values["bulk.award_fewer"],
            "relist_lot": values["bulk.relist_lot"],
            "points_step": number(POINT_STEPS[values["points.precision"]]),
            "assign": values["assignment.direct"],
        },
    }
