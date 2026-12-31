"""Work that came back and can go out for bids again: who might bid on it then.

Until its next auction starts there is no round to look at, so the question is whether the house
lets managers bid and this person takes part in it. What the work cost before is sealed for them in
the meantime, as in a live auction (``auction_viewers.veiled``).
"""

from collections.abc import Collection
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, select
from sqlalchemy.orm import Session, aliased

from app.domain.auction_houses.board import DONE
from app.models import AuctionHouse, Employee, Task, TaskAuction, TaskAward, TaskBidReader, TaskLot
from app.services.auction_round_common import LIVE_STATES, reads_bids
from app.services.auction_scope import member_house
from app.services.auction_settings import values_for_tasks
from app.services.auction_task_common import Actor


def _came_back() -> ColumnElement[bool]:
    """SQL condition on ``Task``, the same as ``auction_failure.came_back``."""
    failed, later, piece = aliased(TaskAward), aliased(TaskAward), aliased(TaskLot)
    return and_(
        Task.assignee_employee_id.is_(None),
        exists()
        .where(
            failed.task_id == Task.id,
            failed.failed_at.is_not(None),
            ~exists()
            .where(later.task_id == Task.id, later.created_at > failed.created_at)
            .correlate(Task, failed),
        )
        .correlate(Task),
        ~exists().where(piece.from_task_id == Task.id).correlate(Task),
    )


def may_bid_again(db: Session, actor: Actor, task_ids: Collection[UUID]) -> set[UUID]:
    """The returned tasks in the houses of these ones that this person may bid on once they are
    published again. Whoever read their bids gave that up."""
    if isinstance(actor, Employee):
        person: Employee | None = actor
    else:
        person = db.get(Employee, actor.employee_id) if actor.employee_id is not None else None
    if person is None or person.status != "active" or not task_ids:
        return set()
    seen = aliased(Task)
    query = (
        select(Task.id, Task.house_id)
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(
            Task.company_id == actor.company_id,
            Task.house_id.in_(
                select(seen.house_id).where(
                    seen.id.in_(list(task_ids)), seen.company_id == actor.company_id
                )
            ),
            Task.status == "active",
            Task.stage != DONE,
            _came_back(),
            member_house(person),
            # In a live round the round itself says who may bid.
            ~exists()
            .where(TaskAuction.task_id == Task.id, TaskAuction.state.in_(LIVE_STATES))
            .correlate(Task),
            ~exists()
            .where(TaskBidReader.task_id == Task.id, TaskBidReader.employee_id == person.id)
            .correlate(Task),
        )
    )
    if isinstance(actor, Employee):  # The same person in the portal. Only managers are veiled.
        query = query.where(reads_bids(db, actor))
    house_of = {task_id: house_id for task_id, house_id in db.execute(query)}
    rules = values_for_tasks(db, actor.company_id, house_of)
    return {task_id for task_id, own in rules.items() if own["auction.managers_may_bid"]}
