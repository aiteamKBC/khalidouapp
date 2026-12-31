"""Work that did not work out and comes back to the manager (contract-m6.md).

Nobody gets points and nobody gets a strike by it. The time already tracked is not touched. Why it
came back is for the person who had it and for the managers, never for another employee.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import AUCTION, column_for
from app.domain.auction_houses.lots import worth
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    HouseBid,
    HouseBidPart,
    Task,
    TaskAuction,
    TaskAward,
)
from app.schemas.auction_houses import FailTask
from app.services import auction_delivery, auction_houses, auction_shares, auction_viewers
from app.services.auction_bans import ENABLED, banned, strike_counts
from app.services.auction_lots import lot_of, was_cut
from app.services.auction_round_common import LIVE_STATES, in_utc
from app.services.auction_scope import get_managed_task, house_members
from app.services.auction_strike_notices import with_reason
from app.services.auction_task_awards import active_award, open_counts, place
from app.services.auction_task_common import (
    Actor,
    lock_task,
    log,
    number,
    person,
    require_unfinished,
    task_values,
)
from app.services.auction_task_notices import admins_for, tell_many

RETURNED = "house_work_returned"


def came_back(db: Session, task: Task) -> TaskAward | None:
    """The last award, when it failed and nobody has the work now."""
    if task.assignee_employee_id is not None:
        return None
    last = db.scalar(
        select(TaskAward)
        .where(TaskAward.task_id == task.id, TaskAward.company_id == task.company_id)
        .order_by(TaskAward.created_at.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    )
    if last is None or last.failed_at is None or was_cut(db, task.id):
        return None
    return last


# ---- taking it back ------------------------------------------------------------------


def fail(db: Session, admin: AdminUser, task_id: UUID, body: FailTask) -> None:
    task, house = lock_task(db, admin, task_id)
    award = active_award(db, task.id)
    if auction_shares.own_work(db, admin, award):
        raise ApiError(
            "OWN_WORK", "You are part of this work, so another manager has to take it back.", 403
        )
    auction_viewers.refuse_bidder(db, admin, task)
    auction_viewers.refuse_veiled(db, admin, task)
    require_unfinished(task)
    if award is None:
        raise ApiError("NO_HOLDER", "Nobody has this work, so there is nothing to take back.", 409)
    values = task_values(db, task)
    if values["failure.reason_required"] and not body.reason:
        raise ApiError(
            "FIELD_REQUIRED", "Write why. The person reads it.", 422, {"field": "reason"}
        )
    now = datetime.now(UTC)
    award.state, award.ended_at, award.ended_by_admin_id = "ended", now, admin.id
    award.failed_at, award.fail_reason = now, body.reason or None
    task.assignee_employee_id = None
    db.flush()
    auction_delivery.end_live(db, award)
    helpers = set(auction_shares.end_all(db, award))
    place(db, task, column_for(values["board.columns"], AUCTION, None))
    log(
        db, admin, task, "work_failed",
        {"employee_id": str(award.employee_id), "reason": award.fail_reason},
    )
    _tell(db, admin, task, house, award, helpers, values["notifications.returned"])
    open_earlier(db, admin, task.id)
    db.flush()


def _tell(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    award: TaskAward,
    helpers: set[UUID],
    roles: list[str],
) -> None:
    key = str(award.id)
    if "holder" in roles:
        tell_many(
            db, task, kind=RETURNED, key=key,
            title=("Work taken back", "استُرجع العمل"),
            message=with_reason(
                (
                    f"“{task.name}” is no longer with you, and no points were added for it.",
                    f"لم تعد «{task.name}» لديك، ولم تُضف نقاط عنها.",
                ),
                award.fail_reason,
            ),
            employee_ids={award.employee_id} - {admin.employee_id},
        )
    if "helpers" in roles:
        # How somebody else's work ended is not theirs to read.
        tell_many(
            db, task, kind=RETURNED, key=key,
            title=("Your share ended", "انتهت حصتك"),
            message=(
                f"Your share of “{task.name}” ended, and no points were added for it.",
                f"انتهت حصتك في «{task.name}»، ولم تُضف نقاط عنها.",
            ),
            employee_ids=helpers - {award.employee_id, admin.employee_id},
        )
    holder = db.get(Employee, award.employee_id)
    name = holder.name if holder is not None else ""
    tell_many(
        db, task, kind=RETURNED, key=key,
        title=("Work came back", "عاد العمل"),
        message=(
            f"{admin.name} took “{task.name}” back from {name}. It waits for a decision.",
            f"استُرجعت «{task.name}» من {name} بواسطة {admin.name}، وهي بانتظار قرار.",
        ),
        admin_ids=admins_for(db, house, admin, roles),
    )


# ---- who bid before ------------------------------------------------------------------


@dataclass(frozen=True)
class _Earlier:
    bid: HouseBid
    points: Decimal  # for this work, not for the whole it was cut from
    deadline: date | None


def _sources(db: Session, admin: AdminUser, task: Task) -> list[Task]:
    """The tasks whose bids say something about this one and are open to this account: its own, and
    what it was cut from."""

    def open_to(one: Task) -> bool:
        view = auction_viewers.standing_on(db, admin, one)
        return view.role == auction_viewers.READER and not view.veiled

    if not open_to(task):
        return []
    lot = lot_of(db, task.id)
    if lot is None or lot.from_task_id is None:
        return [task]
    whole = db.scalar(
        select(Task).where(Task.id == lot.from_task_id, Task.company_id == task.company_id)
    )
    return [task, whole] if whole is not None and open_to(whole) else [task]


def open_earlier(db: Session, actor: Actor, task_id: UUID) -> bool:
    """Remember that this person is shown the earlier bids, so they can never bid on this work.
    True when something was written. The caller commits, and only then are the bids shown."""
    if not isinstance(actor, AdminUser) or actor.employee_id is None:
        return False
    task, _house = get_managed_task(db, actor, task_id)
    if came_back(db, task) is None:
        return False
    unread = [
        one
        for one in _sources(db, actor, task)
        if not auction_viewers.has_read(db, actor, one.id)
        and db.scalar(select(exists().where(HouseBid.task_id == one.id)))
    ]
    for one in unread:
        auction_viewers.remember_reader(db, one, actor.employee_id)
    return bool(unread)


def _own_rounds(db: Session, task: Task) -> list[_Earlier]:
    """Bids for the whole of this task in rounds that are over. One for some of its parts is not a
    price for the task."""
    in_parts = exists().where(HouseBidPart.bid_id == HouseBid.id).correlate(HouseBid)
    return [
        _Earlier(bid, bid.points, bid.proposed_deadline)
        for bid in db.scalars(
            select(HouseBid)
            .join(TaskAuction, TaskAuction.id == HouseBid.auction_id)
            .where(
                HouseBid.task_id == task.id,
                HouseBid.company_id == task.company_id,
                HouseBid.state != auction_viewers.WITHDRAWN,
                TaskAuction.state.not_in(LIVE_STATES),
                ~in_parts,
            )
        )
    ]


def _of_the_whole(db: Session, task: Task, whole: Task) -> list[_Earlier]:
    """What people asked for this part, or for one unit, when it was still in the larger task."""
    lot = lot_of(db, task.id)
    if lot is None:
        return []
    stood = (
        HouseBid.task_id == whole.id,
        HouseBid.company_id == task.company_id,
        HouseBid.state != auction_viewers.WITHDRAWN,
    )
    if lot.part_id is not None:
        return [
            _Earlier(bid, line.points, line.proposed_deadline)
            for bid, line in db.execute(
                select(HouseBid, HouseBidPart)
                .join(HouseBidPart, HouseBidPart.bid_id == HouseBid.id)
                .where(*stood, HouseBidPart.part_id == lot.part_id)
            )
        ]
    return [
        _Earlier(
            bid,
            worth(lot.units, bid.unit_points)
            if lot.units and bid.unit_points is not None
            else bid.points,
            bid.proposed_deadline,
        )
        for bid in db.scalars(select(HouseBid).where(*stood, HouseBid.unit_points.is_not(None)))
    ]


def _earlier(
    db: Session, admin: AdminUser, task: Task, house: AuctionHouse, values: Mapping[str, Any]
) -> list[dict[str, Any]]:
    sources = [
        one
        for one in _sources(db, admin, task)
        if admin.employee_id is None or auction_viewers.has_read(db, admin, one.id)
    ]
    found = [
        line
        for one in sources
        for line in (_own_rounds(db, one) if one.id == task.id else _of_the_whole(db, task, one))
    ]
    # One line a person: the last thing they asked for.
    last: dict[UUID, _Earlier] = {}
    for line in sorted(found, key=lambda line: in_utc(line.bid.sent_at)):
        last[line.bid.employee_id] = line
    if not last:
        return []
    failed = set(
        db.scalars(
            select(TaskAward.employee_id).where(
                TaskAward.task_id == task.id, TaskAward.failed_at.is_not(None)
            )
        )
    )
    members = set(
        db.scalars(select(Employee.id).where(Employee.id.in_(list(last)), house_members(house)))
    )
    people = auction_houses.people(db, task.company_id, employee_ids=last)
    out = banned(db, last.keys())
    held = open_counts(db, house.id, except_task=task.id)
    limit = values["work.max_open_tasks"]
    return [
        {
            "person": person(people[("employee", person_id)]),
            "points": number(line.points),
            "units": line.bid.units,
            "unit_points": number(line.bid.unit_points),
            "deadline": line.deadline.isoformat() if line.deadline else None,
            "had_it": person_id in failed,
            "banned": person_id in out,
            "still_member": person_id in members,
            "open_tasks": held.get(person_id, 0) if values["award.show_open_tasks"] else None,
            "at_limit": limit is not None and held.get(person_id, 0) >= limit,
        }
        for person_id, line in sorted(
            last.items(), key=lambda one: (one[1].points, in_utc(one[1].bid.sent_at))
        )
        if ("employee", person_id) in people
    ]


def returned(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    values: Mapping[str, Any],
    award: TaskAward,
) -> dict[str, Any]:
    """``Returned``, for managers. ``award`` is ``came_back``."""
    people = auction_houses.people(
        db,
        task.company_id,
        employee_ids=[award.employee_id],
        admin_ids=[award.ended_by_admin_id] if award.ended_by_admin_id else [],
    )
    counts = strike_counts(db, task.company_id, [award.employee_id])
    by = people.get(("admin", award.ended_by_admin_id)) if award.ended_by_admin_id else None
    assert award.failed_at is not None
    return {
        "person": person(people.get(("employee", award.employee_id))),
        "reason": award.fail_reason,
        "at": in_utc(award.failed_at).isoformat(),
        "by": by["name"] if by else "",
        "strikes": counts.get(award.employee_id, 0) if values[ENABLED] else None,
        "banned": bool(banned(db, [award.employee_id])),
        "earlier": _earlier(db, admin, task, house, values),
    }
