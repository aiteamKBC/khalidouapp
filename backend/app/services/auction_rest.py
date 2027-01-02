"""What nobody took of a bulk or split task: back in auction, to a person, or no longer needed.

Open whenever no round is live and something is left (contract-m4.md, "What nobody took"). Everything
here is a manager's decision about the task itself, so no bid is read.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import HELD, column_for
from app.domain.auction_houses.lots import BULK, MAX_TOTAL, SINGLE, cut, worth
from app.models import AdminUser, AuctionHouse, AuctionPart, Task, TaskAuction, TaskLot
from app.schemas.auction_houses import AssignRest, AuctionTerms, DropRest, RelistRest, RestOf
from app.services.auction_lot_terms import too_large
from app.services.auction_lots import (
    cut_piece,
    finish_ancestors,
    lock_family,
    lot_of,
    settle,
    source_of,
    undecided_parts,
    units_left,
    was_cut,
)
from app.services.auction_round_common import LIVE_STATES
from app.services.auction_rounds import open_round
from app.services.auction_task_awards import (
    award as give,
    check_direct,
    check_house,
    check_person,
    place,
    refuse_own,
)
from app.services.auction_task_common import lock_task, log, require_unfinished, task_values
from app.services.auction_task_rules import check_points
from app.services.auction_tasks import tell_assigned
from app.services.auction_viewers import latest, refuse_bidder, refuse_veiled

MAX_LOTS = 50  # Each lot is a task and an auction of its own; one request may not start more.


@dataclass(frozen=True)
class Rest:
    """What is decided about, with everything locked: one part, or units."""

    task: Task
    house: AuctionHouse
    round_: TaskAuction  # the round before
    lot: TaskLot
    values: Mapping[str, Any]
    part: AuctionPart | None
    left: int

    def named(self, units: int | None = None) -> dict[str, Any]:
        """For the activity: the units or the part, never a price."""
        return {"part": self.part.title} if self.part else {"units": units or self.left}


def _changed() -> ApiError:
    return ApiError(
        "REST_CHANGED",
        "What is left has changed since you opened it. Refresh and decide again.",
        409,
    )


def _rest(db: Session, admin: AdminUser, task_id: UUID, body: RestOf) -> Rest:
    lock_family(db, task_id, cutting=True)
    task, house = lock_task(db, admin, task_id)
    refuse_bidder(db, admin, task)
    refuse_veiled(db, admin, task)
    require_unfinished(task)
    check_house(house)
    if task.assignee_employee_id is not None:
        raise ApiError("TASK_HAS_HOLDER", "Someone already has this work, so nothing is left.", 409)
    round_ = latest(db, task)
    if round_.state in LIVE_STATES:
        raise ApiError(
            "AUCTION_LIVE",
            "This task is open for bids. Cancel the auction or choose from the bids first.",
            409,
        )
    lot = lot_of(db, task.id)
    if lot is None:
        raise _changed()
    part, left = None, 0
    if body.part_id is not None:
        part = next((one for one in undecided_parts(db, round_) if one.id == body.part_id), None)
        if part is None:
            raise _changed()
    else:
        left = units_left(db, lot) if lot.kind == BULK else 0
        if left != body.left:
            raise _changed()
    return Rest(task, house, round_, lot, task_values(db, task), part, left)


def relist(db: Session, admin: AdminUser, task_id: UUID, body: RelistRest) -> None:
    """A new auction for a part, or one for each lot. People who bid before may bid again."""
    rest = _rest(db, admin, task_id, body)
    task, round_ = rest.task, rest.round_
    sizes: list[int | None] = [None]
    if rest.part is None:
        sizes = [*cut(rest.left, body.lot_size or rest.left)]
    if len(sizes) > MAX_LOTS:
        raise ApiError(
            "TOO_MANY_LOTS",
            f"This would make {len(sizes)} auctions. Choose larger lots, at most {MAX_LOTS}.",
            422,
            {"field": "lot_size", "limit": MAX_LOTS},
        )
    terms = AuctionTerms(
        min_points=body.min_points, max_points=body.max_points, length_hours=body.length_hours
    )
    source = source_of(db, task)
    values: Mapping[str, Any] | None = None
    for number, size in enumerate(sizes):
        piece = cut_piece(
            db, admin, task, rest.house,
            kind=BULK if size else SINGLE, units=size, part=rest.part, source=source,
        )
        # Every lot has the same rules: the task's own, without those about cutting it.
        values = values or task_values(db, piece)
        open_round(
            db, admin, piece, rest.house, terms, values,
            bulk=(
                size,
                min(round_.least_units or 1, size),
                min(round_.most_units, size) if round_.most_units else None,
            )
            if size
            else None,
            after=round_,
            lots=len(sizes),
            tell=number == 0,
        )
    settle(db, task)
    log(db, admin, task, "rest_relisted", {**rest.named(), "lots": len(sizes)})
    db.flush()


def assign(db: Session, admin: AdminUser, task_id: UUID, body: AssignRest) -> None:
    """Straight to a person. The range and quantities of the auction do not bind a manager."""
    rest = _rest(db, admin, task_id, body)
    task, house, values = rest.task, rest.house, rest.values
    refuse_own(db, admin, house, body.employee_id)
    check_direct(values)
    if rest.part is not None:
        points = body.points
        if points is not None:
            check_points(points, values)
    else:
        points = worth(body.units or 0, body.unit_points) if body.unit_points else None
        if points is not None and points > MAX_TOTAL:
            raise too_large("unit_points")
    assert points is not None  # the request is refused without a price
    employee, reason = check_person(db, house, task, body, values)
    piece = cut_piece(db, admin, task, house, kind=SINGLE, units=body.units, part=rest.part)
    award = give(
        db, admin, piece, house, employee_id=employee.id, points=points, reason=reason
    )
    place(db, piece, column_for(values["board.columns"], HELD, None))
    settle(db, task)
    log(db, admin, task, "rest_assigned", rest.named(body.units))
    tell_assigned(db, admin, piece, house, award, employee, values)
    db.flush()


def drop(db: Session, admin: AdminUser, task_id: UUID, body: DropRest) -> None:
    """No longer needed. Work already given out stays."""
    rest = _rest(db, admin, task_id, body)
    task = rest.task
    if rest.part is not None:
        rest.part.dropped_at = datetime.now(UTC)
    else:
        rest.lot.dropped_units += rest.left
    log(db, admin, task, "rest_dropped", rest.named())
    db.flush()
    nothing_left = rest.part is None or not undecided_parts(db, rest.round_)
    if nothing_left and not was_cut(db, task.id):
        task.status = "archived"
        finish_ancestors(db, task)
    else:
        settle(db, task)
    db.flush()
