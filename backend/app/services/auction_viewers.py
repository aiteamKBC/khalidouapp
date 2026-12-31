"""What a manager's account may see of the bids on a task (contract-m3.md, "A bidder who can read bids").

A dashboard account may belong to a person who bids. ``admin.employee_id`` says who that is, and the
role follows the person, not the account:

* ``bidder``: they bid on this task in some round. Their own bid is all they ever get.
* ``may_bid``: they still may. The bids stay sealed until they choose to read them.
* ``reader``: everyone else who runs the house.

Reading is final. Whoever was shown someone's bid is written in ``task_bid_readers`` and is in no
audience of the task from then on, whatever team or house they join later.

What earlier winners got is sealed too, while the same person may still bid on the same work: see
``veiled`` (contract-m5.md, "Earlier winners' points").
"""

from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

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
    TaskLot,
)
from app.services import auction_houses, auction_lot_views, auction_settings
from app.services.auction_bans import banned, set_aside
from app.services.auction_families import families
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
    reads_bids,
    shown_state,
)
from app.services.auction_returned_work import may_bid_again
from app.services.auction_scope import get_managed_task, house_members, managed_house
from app.services.auction_task_awards import open_counts
from app.services.auction_task_common import Actor, log, number, task_values

READER, MAY_BID, BIDDER = "reader", "may_bid", "bidder"
SENT, WITHDRAWN, WON = "sent", "withdrawn", "won"
SHOW_COUNT = "auction.show_bidder_count"


# ---- who is reading ------------------------------------------------------------------


def latest(db: Session, task: Task) -> TaskAuction:
    round_ = latest_round(db, task.id)
    if round_ is None:
        raise ApiError("AUCTION_NOT_FOUND", "This task has not been published for bids.", 404)
    return round_


def _person_id(actor: Actor) -> UUID | None:
    return actor.id if isinstance(actor, Employee) else actor.employee_id


def _bid_on(db: Session, actor: Actor, task_ids: Collection[UUID]) -> set[UUID]:
    """The tasks among these that this account's person bid on, in any round, withdrawn or not."""
    person_id = _person_id(actor)
    if person_id is None or not task_ids:
        return set()
    return set(
        db.scalars(
            select(HouseBid.task_id).where(
                HouseBid.employee_id == person_id, HouseBid.task_id.in_(task_ids)
            )
        )
    )


def roles(db: Session, actor: Actor, rounds: Iterable[Any]) -> dict[UUID, str]:
    """The role of this account in each round, by round id. No query for an account of nobody.

    A round is a TaskAuction or a row with its ``id`` and ``task_id``.
    """
    rounds = list(rounds)
    found = {round_.id: READER for round_ in rounds}
    person_id = _person_id(actor)
    person = db.get(Employee, person_id) if person_id and rounds else None
    if person is None:
        return found
    bid_on = _bid_on(db, actor, {round_.task_id for round_ in rounds})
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


# ---- the veil over earlier winners' points -------------------------------------------


def _undecided_rounds(db: Session, actor: Actor, task_ids: Collection[UUID]) -> Sequence[Any]:
    """Rounds that managers may bid on, live or with something left to give out, in the houses of
    these tasks. Whether this person may bid on them is asked next."""
    piece, later, seen = aliased(TaskLot), aliased(TaskAuction), aliased(Task)
    something_left = and_(
        TaskLot.settled_at.is_(None),
        exists().where(piece.from_task_id == TaskAuction.task_id).correlate(TaskAuction),
        ~exists()
        .where(later.task_id == TaskAuction.task_id, later.opens_at > TaskAuction.opens_at)
        .correlate(TaskAuction),
    )
    query = (
        select(TaskAuction.id, TaskAuction.task_id)
        .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
        .join(Task, Task.id == TaskAuction.task_id)
        .outerjoin(TaskLot, TaskLot.task_id == TaskAuction.task_id)
        .where(
            TaskAuction.company_id == actor.company_id,
            TaskAuction.house_id.in_(
                select(seen.house_id).where(
                    seen.id.in_(task_ids), seen.company_id == actor.company_id
                )
            ),
            TaskAuction.managers_may_bid.is_(True),
            Task.status == "active",
            or_(TaskAuction.state.in_(LIVE_STATES), something_left),
        )
    )
    if isinstance(actor, Employee):  # The same person in the portal. Only managers are veiled.
        query = query.where(reads_bids(db, actor))
    return db.execute(query).all()


def _may_still_bid(
    db: Session, actor: Actor, task_ids: Collection[UUID]
) -> dict[UUID, set[UUID]]:
    """For each of these tasks, what this person may still bid on in its family: everything cut
    from the same task at the top, and every version of the same routine. Without the tasks whose
    family holds nothing for them."""
    task_ids = set(task_ids)
    if _person_id(actor) is None or not task_ids:
        return {}
    rounds = _undecided_rounds(db, actor, task_ids)
    role = roles(db, actor, rounds)
    open_ids = {round_.task_id for round_ in rounds if role[round_.id] == MAY_BID}
    open_ids |= may_bid_again(db, actor, task_ids)
    if not open_ids:
        return {}
    family = families(db, actor.company_id, task_ids | open_ids)
    by_family: dict[UUID, set[UUID]] = {}
    for open_id in open_ids:
        by_family.setdefault(family[open_id], set()).add(open_id)
    return {
        task_id: by_family[family[task_id]] for task_id in task_ids if family[task_id] in by_family
    }


def veiled(db: Session, actor: Actor, task_ids: Collection[UUID]) -> set[UUID]:
    """The tasks among these whose price is hidden from this account, on every screen.

    No query for an account of nobody. One for a house where no such round is undecided.
    """
    return set(_may_still_bid(db, actor, task_ids))


def veiled_accounts(db: Session, task: Task, admin_ids: Collection[UUID]) -> set[UUID]:
    """The accounts among these whose notice about this task leaves the points out.

    A notice stays readable. Where managers may bid, the same work can go out for bids again later,
    as its next version or as what is left of it, so there every manager who could bid is told
    without the points and reads them on the task while they may."""
    if not admin_ids:
        return set()
    accounts = db.scalars(
        select(AdminUser).where(
            AdminUser.company_id == task.company_id,
            AdminUser.id.in_(admin_ids),
            AdminUser.employee_id.is_not(None),
        )
    ).all()
    if accounts and task_values(db, task)["auction.managers_may_bid"]:
        return {account.id for account in accounts}
    return {account.id for account in accounts if veiled(db, account, [task.id])}


def refuse_veiled(db: Session, actor: Actor, task: Task) -> None:
    """Whoever may still bid on this work decides nothing about its price. The caller holds the
    task lock."""
    if veiled(db, actor, [task.id]):
        raise ApiError(
            "POINTS_SEALED",
            "You may still bid on this work, so its points are sealed for you. "
            "Another manager has to do this.",
            409,
        )


@dataclass(frozen=True)
class Standing:
    """What one account may see of a task: its bids by ``role``, its price unless ``veiled``."""

    role: str
    veiled: bool


def has_read(db: Session, admin: AdminUser, task_id: UUID) -> bool:
    return bool(
        db.scalar(
            select(
                exists().where(
                    TaskBidReader.task_id == task_id,
                    TaskBidReader.employee_id == admin.employee_id,
                )
            )
        )
    )


def standing(
    db: Session, admin: AdminUser, task_id: UUID, round_: TaskAuction | None
) -> Standing:
    """``round_`` is the latest one, or None for a task never published: it has no bids to hide.

    Bids are prices too, so they are sealed under the veil. Only a live round whose bids this
    person chose to read stays open to them.
    """
    hidden = bool(veiled(db, admin, [task_id]))
    role = roles(db, admin, [round_])[round_.id] if round_ is not None else READER
    if (
        hidden
        and role == READER
        and not (
            round_ is not None
            and round_.state in LIVE_STATES
            and has_read(db, admin, task_id)
        )
    ):
        role = MAY_BID
    return Standing(role, hidden)


def standing_on(db: Session, admin: AdminUser, task: Task) -> Standing:
    return standing(db, admin, task.id, latest_round(db, task.id) if admin.employee_id else None)


def visible_details(details: Mapping[str, Any] | None, action: str) -> dict[str, Any]:
    """The details of a history entry for a veiled reader: amounts are null. The reason for other
    points is left out, because it may name them."""
    return {
        key: None if key in ("points", "total") else value
        for key, value in (details or {}).items()
        if not (key == "reason" and action == "points_changed")
    }


def results_sealed(db: Session, admin: AdminUser, task_ids: Collection[UUID]) -> set[UUID]:
    """The tasks among these whose "awarded" entry, with the winner's points, is not for this
    account: they bid on the task, or may still bid on it. No query for an account of nobody."""
    if admin.employee_id is None or not task_ids:
        return set()
    last = {
        round_.task_id: round_
        for round_ in db.execute(
            select(TaskAuction.id, TaskAuction.task_id)
            .where(TaskAuction.company_id == admin.company_id, TaskAuction.task_id.in_(task_ids))
            .order_by(TaskAuction.opens_at)
        )
    }
    role = roles(db, admin, last.values())
    return {task_id for task_id, round_ in last.items() if role[round_.id] != READER}


# ---- refusals ------------------------------------------------------------------------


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
    if standing(db, admin, round_.task_id, round_).role == MAY_BID:
        raise ApiError(
            "BIDS_SEALED",
            "Read the bids before choosing a winner. After that you can no longer bid on this task.",
            409,
        )


def remember_reader(db: Session, task: Task, employee_id: UUID) -> None:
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
    """Open the bids and give up bidding. Locked, so it can never cross this person's own bid.

    Under the veil only a live round this person may bid on can be opened, and that round alone.
    What an earlier version or piece cost stays sealed while they may still bid on another one.
    """
    task, _house = get_managed_task(db, admin, task_id, lock=True)
    # Work that came back may never have been published: then there are no bids, only its old price.
    again = bool(may_bid_again(db, admin, [task.id]) & {task.id})
    round_ = latest_round(db, task.id) if again else latest(db, task)
    role = roles(db, admin, [round_])[round_.id] if round_ is not None else MAY_BID
    if again and role == READER:
        role = MAY_BID
    if role == BIDDER:
        raise ApiError(
            "OWN_BID", "You bid on this task yourself, so you can read only your own bid.", 409
        )
    others = _may_still_bid(db, admin, [task.id]).get(task.id, set()) - {
        task.id, *cut_from(db, task.id)
    }
    live = again or (round_ is not None and round_.state in LIVE_STATES)
    if others and not (live and (role == MAY_BID or has_read(db, admin, task.id))):
        raise ApiError(
            "BIDS_SEALED",
            "You may still bid on the same work in another auction, so these bids stay sealed.",
            409,
        )
    if role == MAY_BID and admin.employee_id is not None:
        remember_reader(db, task, admin.employee_id)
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
    from app.services.auction_plans import teams

    participants = teams(db, [bid.id for bid in rows if bid.lead_job])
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
    out = banned(db, bidder_ids)
    # Only a round that still waits for a decision has bids to set aside.
    aside = (
        set_aside(db, [bid for bid in rows if bid.state == SENT], values)
        if round_.state in LIVE_STATES
        else set()
    )
    aside = aside.union(
        key for key, members in participants.items()
        if not members or any(p["state"] != "accepted" for p in members)
    )
    lowest = min(
        (
            _price(bid)
            for bid in rows
            if bid.state != WITHDRAWN and bid.id not in parts and bid.id not in aside
        ),
        default=None,
    )
    return [
        {
            "id": str(bid.id),
            "state": bid.state,
            "person": people.get(("employee", bid.employee_id)),
            **({"lead_job": bid.lead_job, "participants": participants[bid.id]}
               if bid.lead_job else {}),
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
            and bid.id not in aside
            and _price(bid) == lowest,
            "room": None if limit is None else max(0, limit - held.get(bid.employee_id, 0)),
            "open_tasks": held.get(bid.employee_id, 0)
            if values["award.show_open_tasks"]
            else None,
            "at_limit": limit is not None and held.get(bid.employee_id, 0) >= limit,
            "still_member": bid.employee_id in members,
            "banned": bid.employee_id in out,
            "set_aside": bid.id in aside,
            "choice_reason": choice_reasons.get(bid.id),
            "over_limit_reason": limit_reasons.get(bid.id),
        }
        for bid in rows
    ]


def comparison(db: Session, admin: AdminUser, task_id: UUID) -> dict[str, Any]:
    """The bids this account may see. The caller commits: having been shown them is remembered."""
    task, house = get_managed_task(db, admin, task_id)
    round_ = latest(db, task)
    view = standing(db, admin, task.id, round_)
    role = view.role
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
        remember_reader(db, task, admin.employee_id)
    runs = role != BIDDER
    lot = auction_lot_views.managed_lot(
        db, task, round_, values, with_points=role == READER and not view.veiled
    )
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
            and any(bid["state"] == SENT and not bid["set_aside"] for bid in bids),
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
    role = standing_on(db, admin, task).role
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
