"""What a manager's account may see of the bids on a task (contract-m3.md, "A bidder who can read bids").

A dashboard account may belong to a person who bids. ``admin.employee_id`` says who that is, and the
role follows the person, not the account:

* ``bidder``: they bid on this task in some round. Their own bid is all they ever get.
* ``may_bid``: they still may. The bids stay sealed until they choose to read them.
* ``reader``: everyone else who runs the house.

Reading is final. Whoever was shown someone's bid is written in ``task_bid_readers`` and is in no
audience of the task from then on, whatever team or house they join later.
"""

from collections.abc import Collection, Iterable, Mapping, Sequence
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.lots import SPLIT, worth
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionInvite,
    AuctionPart,
    Employee,
    HouseBid,
    HouseBidFile,
    HouseBidPart,
    Task,
    TaskAuction,
    TaskAward,
    TaskBidReader,
)
from app.services import auction_houses, auction_lot_views, auction_settings
from app.services.auction_files import BID_FILES, private_file
from app.services.auction_lots import cut_from
from app.services.auction_round_common import (
    CLOSED,
    LIVE_STATES,
    OPEN,
    audience,
    in_utc,
    invited,
    latest_round,
    shown_state,
)
from app.services.auction_scope import get_managed_task, house_members, managed_house
from app.services.auction_task_awards import open_counts
from app.services.auction_task_common import log, number, task_values

READER, MAY_BID, BIDDER = "reader", "may_bid", "bidder"
SENT, WITHDRAWN, WON = "sent", "withdrawn", "won"
SHOW_COUNT = "auction.show_bidder_count"


# ---- who is reading ------------------------------------------------------------------


def latest(db: Session, task: Task) -> TaskAuction:
    round_ = latest_round(db, task.id)
    if round_ is None:
        raise ApiError("AUCTION_NOT_FOUND", "This task has not been published for bids.", 404)
    return round_


def _bid_on(db: Session, admin: AdminUser, task_ids: Collection[UUID]) -> set[UUID]:
    """The tasks among these that this account's person bid on, in any round, withdrawn or not."""
    if admin.employee_id is None or not task_ids:
        return set()
    return set(
        db.scalars(
            select(HouseBid.task_id).where(
                HouseBid.employee_id == admin.employee_id, HouseBid.task_id.in_(task_ids)
            )
        )
    )


def roles(db: Session, admin: AdminUser, rounds: Iterable[TaskAuction]) -> dict[UUID, str]:
    """The role of this account in each round, by round id. No query for an account of nobody."""
    rounds = list(rounds)
    found = {round_.id: READER for round_ in rounds}
    person = db.get(Employee, admin.employee_id) if admin.employee_id and rounds else None
    if person is None:
        return found
    bid_on = _bid_on(db, admin, {round_.task_id for round_ in rounds})
    # In every state: a closed round can be reopened and a cancelled one published again.
    may_bid = (
        set(
            db.scalars(
                select(TaskAuction.id)
                .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
                .where(TaskAuction.id.in_(list(found)), invited(db, person))
            )
        )
        if person.status == "active"
        else set()
    )
    for round_ in rounds:
        if round_.task_id in bid_on:
            found[round_.id] = BIDDER
        elif round_.id in may_bid:
            found[round_.id] = MAY_BID
    return found


def role_on(db: Session, admin: AdminUser, task: Task) -> str:
    """The same for one task, by its latest round. A task never published has no bids to hide."""
    round_ = latest_round(db, task.id) if admin.employee_id else None
    return roles(db, admin, [round_])[round_.id] if round_ is not None else READER


def refuse_bidder(db: Session, admin: AdminUser, task: Task) -> None:
    """Whoever bid on a task decides nothing about its auction. The caller holds the task lock."""
    if _bid_on(db, admin, [task.id]):
        raise ApiError(
            "OWN_BID",
            "You bid on this task yourself, so another manager has to do this.",
            409,
        )


def refuse_sealed(db: Session, admin: AdminUser, round_: TaskAuction) -> None:
    """Nobody chooses a winner among bids they have not opened."""
    if roles(db, admin, [round_])[round_.id] == MAY_BID:
        raise ApiError(
            "BIDS_SEALED",
            "Read the bids before choosing a winner. After that you can no longer bid on this task.",
            409,
        )


def _remember_reader(db: Session, task: Task, employee_id: UUID) -> None:
    """For this task and for everything cut from it before they read, which may still be in auction."""
    read = [task.id, *cut_from(db, task.id)]
    known = set(
        db.scalars(
            select(TaskBidReader.task_id).where(
                TaskBidReader.task_id.in_(read), TaskBidReader.employee_id == employee_id
            )
        )
    )
    for task_id in read:
        if task_id in known:
            continue
        try:
            with db.begin_nested():
                db.add(
                    TaskBidReader(
                        company_id=task.company_id, task_id=task_id, employee_id=employee_id
                    )
                )
                db.flush()
        except IntegrityError:  # The same person's other tab was first.
            pass


def read_bids(db: Session, admin: AdminUser, task_id: UUID) -> None:
    """Open the bids and give up bidding. Locked, so it can never cross this person's own bid."""
    task, _house = get_managed_task(db, admin, task_id, lock=True)
    latest(db, task)
    role = role_on(db, admin, task)
    if role == BIDDER:
        raise ApiError(
            "OWN_BID", "You bid on this task yourself, so you can read only your own bid.", 409
        )
    if role == MAY_BID and admin.employee_id is not None:
        _remember_reader(db, task, admin.employee_id)
        log(db, admin, task, "bids_read")
        db.flush()


# ---- cards ---------------------------------------------------------------------------


def card_auctions(
    db: Session, admin: AdminUser, *scope: ColumnElement[bool]
) -> dict[UUID, dict[str, Any]]:
    """``CardAuction`` by task id, for the live rounds in ``scope``. A few queries for a whole board."""
    now = datetime.now(UTC)
    bids = (
        select(func.count(HouseBid.id))
        .where(HouseBid.auction_id == TaskAuction.id, HouseBid.state == SENT)
        .correlate(TaskAuction)
        .scalar_subquery()
    )
    rows = [
        (row[0], row[1])
        for row in db.execute(
            select(TaskAuction, bids)
            .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
            .where(managed_house(admin), TaskAuction.state.in_(LIVE_STATES), *scope)
        )
    ]
    role = roles(db, admin, [round_ for round_, _count in rows])
    # A bidder learns the count only where every bidder does.
    values = auction_settings.values_for_tasks(
        db,
        admin.company_id,
        {round_.task_id: round_.house_id for round_, _count in rows if role[round_.id] != READER},
    )
    return {
        round_.task_id: {
            "state": shown_state(round_, now),
            "opens_at": in_utc(round_.opens_at).isoformat(),
            "closes_at": in_utc(round_.closes_at).isoformat(),
            "bid_count": count
            if role[round_.id] == READER or values[round_.task_id][SHOW_COUNT]
            else None,
        }
        for round_, count in rows
    }


# ---- comparing -----------------------------------------------------------------------


def _bid_files(db: Session, bid_ids: Sequence[UUID]) -> dict[UUID, list[dict[str, Any]]]:
    files: dict[UUID, list[dict[str, Any]]] = {}
    if bid_ids:
        for row in db.scalars(
            select(HouseBidFile)
            .where(HouseBidFile.bid_id.in_(bid_ids))
            .order_by(HouseBidFile.created_at, HouseBidFile.id)
        ):
            files.setdefault(row.bid_id, []).append(
                {
                    "id": str(row.id),
                    "file_name": row.file_name,
                    "content_type": row.content_type,
                    "size_bytes": row.size_bytes,
                }
            )
    return files


def bid_parts(db: Session, bid_ids: Collection[UUID]) -> dict[UUID, list[HouseBidPart]]:
    """The priced parts of these bids. A bid that is not here is for the whole task.

    For managers only. The caller has checked that this account may read the bids.
    """
    found: dict[UUID, list[HouseBidPart]] = {}
    if bid_ids:
        for row in db.scalars(
            select(HouseBidPart)
            .join(AuctionPart, AuctionPart.id == HouseBidPart.part_id)
            .where(HouseBidPart.bid_id.in_(bid_ids))
            .order_by(AuctionPart.position)
        ):
            found.setdefault(row.bid_id, []).append(row)
    return found


def _price(bid: HouseBid) -> Decimal:
    """What bids are compared by: one unit in a bulk round, else the total."""
    return bid.points if bid.unit_points is None else bid.unit_points


def _won_points(bid: HouseBid, parts: Sequence[HouseBidPart] | None) -> Decimal | None:
    if bid.state != WON:
        return None
    if bid.won_units is not None and bid.unit_points is not None:
        return worth(bid.won_units, bid.unit_points)
    if parts is not None:
        return sum((part.points for part in parts if part.won), Decimal(0))
    return bid.points


def _bids(
    db: Session,
    task: Task,
    house: AuctionHouse,
    round_: TaskAuction,
    values: Mapping[str, Any],
    *,
    only: UUID | None = None,
) -> list[dict[str, Any]]:
    """``only`` is a bidder: just that person's bid, with nothing that compares it with others."""
    wanted = select(HouseBid).where(HouseBid.auction_id == round_.id)
    if only is not None:
        wanted = wanted.where(HouseBid.employee_id == only)
    rows = sorted(
        db.scalars(wanted),
        key=lambda bid: (bid.state == WITHDRAWN, _price(bid), in_utc(bid.sent_at)),
    )
    bidder_ids = [bid.employee_id for bid in rows]
    people = auction_houses.people(db, task.company_id, employee_ids=bidder_ids)
    members = set(
        db.scalars(select(Employee.id).where(Employee.id.in_(bidder_ids), house_members(house)))
    )
    bid_ids = [bid.id for bid in rows]
    files = _bid_files(db, bid_ids)
    parts = bid_parts(db, bid_ids) if round_.kind == SPLIT else {}
    held = open_counts(db, house.id, except_task=task.id)
    limit = values["work.max_open_tasks"]
    # By bid, because the pieces of one bid are tasks of their own.
    choice_reasons: dict[UUID, str] = {}
    limit_reasons: dict[UUID, str] = {}
    if only is None:  # why a dearer bid won tells its owner that a lower one was sent
        for bid_id, choice, over_limit in db.execute(
            select(TaskAward.bid_id, TaskAward.choice_reason, TaskAward.over_limit_reason).where(
                TaskAward.bid_id.in_(bid_ids)
            )
        ):
            if choice:
                choice_reasons[bid_id] = choice
            if over_limit:
                limit_reasons[bid_id] = over_limit
    # In a split round only the bids on the whole task can be compared as one figure.
    lowest = min(
        (_price(bid) for bid in rows if bid.state != WITHDRAWN and bid.id not in parts),
        default=None,
    )
    return [
        {
            "id": str(bid.id),
            "state": bid.state,
            "person": people.get(("employee", bid.employee_id)),
            "points": number(bid.points),
            "units": bid.units,
            "unit_points": number(bid.unit_points),
            "take_fewer": bid.take_fewer,
            "won_units": bid.won_units,
            "won_points": number(_won_points(bid, parts.get(bid.id))),
            "parts": [
                {
                    "part_id": str(part.part_id),
                    "points": number(part.points),
                    "proposed_deadline": part.proposed_deadline.isoformat()
                    if part.proposed_deadline
                    else None,
                    "won": part.won,
                }
                for part in parts[bid.id]
            ]
            if bid.id in parts
            else None,
            "proposed_deadline": bid.proposed_deadline.isoformat()
            if bid.proposed_deadline
            else None,
            "deadline_reason": bid.deadline_reason,
            "proposal": bid.proposal,
            "link": bid.link,
            "files": files.get(bid.id, []),
            "sent_at": in_utc(bid.sent_at).isoformat(),
            "withdrawn_at": in_utc(bid.withdrawn_at).isoformat() if bid.withdrawn_at else None,
            "lowest": only is None
            and bid.state != WITHDRAWN
            and bid.id not in parts
            and _price(bid) == lowest,
            "room": None if limit is None else max(0, limit - held.get(bid.employee_id, 0)),
            "open_tasks": held.get(bid.employee_id, 0)
            if values["award.show_open_tasks"]
            else None,
            "at_limit": limit is not None and held.get(bid.employee_id, 0) >= limit,
            "still_member": bid.employee_id in members,
            "choice_reason": choice_reasons.get(bid.id),
            "over_limit_reason": limit_reasons.get(bid.id),
        }
        for bid in rows
    ]


def comparison(db: Session, admin: AdminUser, task_id: UUID) -> dict[str, Any]:
    """The bids this account may see. The caller commits: having been shown them is remembered."""
    task, house = get_managed_task(db, admin, task_id)
    round_ = latest(db, task)
    role = roles(db, admin, [round_])[round_.id]
    values = task_values(db, task)
    now = datetime.now(UTC)
    state = shown_state(round_, now)
    live = state in LIVE_STATES
    bids = (
        []
        if role == MAY_BID
        else _bids(
            db, task, house, round_, values, only=admin.employee_id if role == BIDDER else None
        )
    )
    if role == READER and bids and admin.employee_id is not None:
        _remember_reader(db, task, admin.employee_id)
    runs = role != BIDDER
    lot = auction_lot_views.managed_lot(db, task, round_, values, with_points=role == READER)
    invites = db.scalars(select(AuctionInvite).where(AuctionInvite.auction_id == round_.id)).all()
    team_ids = {invite.team_id for invite in invites if invite.team_id}
    chosen = auction_houses.people(
        db,
        admin.company_id,
        employee_ids={invite.employee_id for invite in invites if invite.employee_id},
    )
    return {
        "viewer": role,
        "bid_count": db.scalar(
            select(func.count(HouseBid.id)).where(
                HouseBid.auction_id == round_.id, HouseBid.state != WITHDRAWN
            )
        )
        if role != READER and values[SHOW_COUNT]
        else None,
        "task": {
            "id": str(task.id),
            "title": task.name,
            # The one bidders were shown, so a proposed date is compared with the right one.
            "deadline": round_.deadline.isoformat() if round_.deadline else None,
        },
        "house": auction_houses.badges(db, [house])[house.id],
        "lot": lot,
        "auction": {
            "id": str(round_.id),
            "state": state,
            "opens_at": in_utc(round_.opens_at).isoformat(),
            "closes_at": in_utc(round_.closes_at).isoformat(),
            "closing_soon_hours": values["auction.closing_soon_hours"],
            "min_points": number(round_.min_points),
            "max_points": number(round_.max_points),
            "negotiable": round_.negotiable,
            "audience": round_.audience,
            "teams": auction_houses.teams_by_name(db, admin.company_id, team_ids),
            "people": sorted(chosen.values(), key=lambda one: (one["name"].casefold(), one["id"])),
            "invited_count": db.scalar(
                select(func.count()).select_from(Employee).where(audience(db, house, round_))
            ),
            "cancel_reason": round_.cancel_reason,
        },
        "rules": {
            "reason_for_non_lowest": values["award.reason_for_non_lowest"],
            "limit_action": values["work.limit_action"],
            "max_open_tasks": values["work.max_open_tasks"],
        },
        "bids": bids,
        "can": {
            "close": runs and state == OPEN,
            "extend": runs and live and house.status == "active",
            "cancel": runs and live,
            "award": role == READER
            and state == CLOSED
            and house.status == "active"
            and any(bid["state"] == SENT for bid in bids),
            "rest": runs
            and not live
            and task.status == "active"
            and house.status == "active"
            and lot is not None
            and lot["left"] > 0,
        },
        "server_time": now.isoformat(),
    }


def bid_file(
    db: Session, admin: AdminUser, task_id: UUID, bid_id: UUID, file_id: UUID
) -> tuple[Path, HouseBidFile]:
    task, _house = get_managed_task(db, admin, task_id)
    role = role_on(db, admin, task)
    wanted = (
        select(HouseBidFile)
        .join(HouseBid, HouseBid.id == HouseBidFile.bid_id)
        .where(
            HouseBidFile.id == file_id, HouseBidFile.bid_id == bid_id, HouseBid.task_id == task.id
        )
    )
    if role == BIDDER:
        wanted = wanted.where(HouseBid.employee_id == admin.employee_id)
    # The same answer for a sealed file as for none, so nothing can be probed.
    row = db.scalar(wanted) if role != MAY_BID else None
    if row is None:
        raise ApiError("ATTACHMENT_NOT_FOUND", "This file was not found.", 404)
    return private_file(BID_FILES, row.storage_path), row
