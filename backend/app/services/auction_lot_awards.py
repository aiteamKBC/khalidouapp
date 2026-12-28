"""Awarding a bulk task by quantity and a split task by parts (contract-m4.md, "Awarding").

Every accepted quantity or part becomes a task of its own, held by its bidder. The sums are those of
``domain/auction_houses/lots``. The whole of a split task is awarded by ``auction_rounds.award``.
What was won and for how much goes to the winner alone.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import HELD, column_for
from app.domain.auction_houses.lots import (
    BULK,
    SINGLE,
    SPLIT,
    Offer,
    lowest_by_part,
    measure,
    parts_need_reason,
    passed_over,
    worth,
)
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionPart,
    Employee,
    HouseBid,
    Task,
    TaskAuction,
)
from app.schemas.auction_houses import AwardParts, AwardUnits
from app.services.auction_accounts import refuse_unlinked_people
from app.services.auction_bans import set_aside
from app.services.auction_lots import (
    cut_piece,
    lock_family,
    lot_of,
    settle,
    source_of,
    undecided_parts,
    units_left,
)
from app.services.auction_round_common import LIVE_STATES, OPEN, shown_state
from app.services.auction_rounds import end_round, refuse_banned, standing_bids
from app.services.auction_scope import house_members
from app.services.auction_task_awards import (
    award as give,
    check_house,
    limit_refusal,
    open_counts,
    pieces_over,
    place,
)
from app.services.auction_task_common import lock_task, log, number, require_unfinished, task_values
from app.services.auction_task_notices import Say, admins_for, named, tell_many
from app.services.auction_viewers import bid_parts, latest, refuse_bidder, refuse_sealed


@dataclass(frozen=True)
class Round:
    """A closed round with everything locked."""

    task: Task
    house: AuctionHouse
    auction: TaskAuction
    values: Mapping[str, Any]
    bids: Mapping[UUID, HouseBid]  # those that can still be chosen
    members: Mapping[UUID, Employee]  # the bidders who still take part in the house
    aside: Collection[UUID]  # bids of banned people: no choice, and no comparison either


@dataclass(frozen=True)
class Win:
    """One accepted quantity or part."""

    bid: HouseBid
    points: Decimal
    units: int | None = None
    part: AuctionPart | None = None
    deadline: date | None = None


# ---- checks --------------------------------------------------------------------------


def _other_kind() -> ApiError:
    return ApiError(
        "BID_KIND",
        "This bid cannot be accepted this way. Refresh and choose again.",
        409,
    )


def _closed_round(db: Session, admin: AdminUser, task_id: UUID, kind: str) -> Round:
    """The same guards, in the same order, as awarding a single task."""
    lock_family(db, task_id, cutting=True)
    task, house = lock_task(db, admin, task_id)
    refuse_bidder(db, admin, task)
    require_unfinished(task)
    auction = latest(db, task)
    if auction.state not in LIVE_STATES:
        raise ApiError(
            "AUCTION_ENDED", "This auction has already ended. Refresh to see the result.", 409
        )
    refuse_sealed(db, admin, auction)
    check_house(house)
    if shown_state(auction, datetime.now(UTC)) == OPEN:
        raise ApiError(
            "AUCTION_STILL_OPEN", "Bidding is still open. Close it before choosing a winner.", 409
        )
    if auction.kind != kind:
        raise _other_kind()
    bids = {bid.id: bid for bid in standing_bids(db, auction)}
    members = {
        employee.id: employee
        for employee in db.scalars(
            select(Employee).where(
                Employee.id.in_({bid.employee_id for bid in bids.values()}), house_members(house)
            )
        )
    }
    values = task_values(db, task)
    aside = set_aside(db, bids.values(), values)
    return Round(task, house, auction, values, bids, members, aside)


def _check_chosen(db: Session, ready: Round, bid_ids: Collection[UUID]) -> None:
    if any(bid_id not in ready.bids for bid_id in bid_ids):
        raise ApiError(
            "BID_NOT_AVAILABLE", "This bid can no longer be chosen. Refresh and choose another.", 409
        )
    if any(bid_id in ready.aside for bid_id in bid_ids):
        raise refuse_banned()
    if any(ready.bids[bid_id].employee_id not in ready.members for bid_id in bid_ids):
        raise ApiError(
            "NOT_IN_HOUSE", "This person no longer takes part in this house. Choose another bid.", 409
        )
    refuse_unlinked_people(db, ready.house, {ready.bids[one].employee_id for one in bid_ids})


def _check_reasons(
    body: AwardUnits | AwardParts,
    values: Mapping[str, Any],
    *,
    needs_reason: bool,
    people_over: Collection[UUID],
) -> None:
    refused = None
    if people_over:
        refused = limit_refusal(
            {
                "limit": values["work.max_open_tasks"],
                "people": [str(one) for one in dict.fromkeys(people_over)],
            },
            body.over_limit_reason,
            values,
        )
    # No reason helps when the house blocks, so that answer comes before asking for one.
    if refused is not None and refused.code == "OPEN_TASK_LIMIT":
        raise refused
    if needs_reason and values["award.reason_for_non_lowest"] and not body.choice_reason:
        raise ApiError(
            "CHOICE_REASON_REQUIRED",
            "A lower bid is available. Write why you chose these.",
            409,
            {"also_needs": refused.code, **refused.details} if refused is not None else {},
        )
    if refused is not None:
        raise refused


# ---- giving --------------------------------------------------------------------------


def _give_all(
    db: Session,
    admin: AdminUser,
    ready: Round,
    wins: Sequence[Win],
    body: AwardUnits | AwardParts,
    *,
    needs_reason: bool,
) -> None:
    """Cut and hand over every piece, end the round and tell everyone. All or nothing."""
    task, house, values = ready.task, ready.house, ready.values
    over = pieces_over(db, house, task, [win.bid.employee_id for win in wins], values)
    _check_reasons(
        body,
        values,
        needs_reason=needs_reason,
        people_over=[win.bid.employee_id for win, full in zip(wins, over, strict=True) if full],
    )
    held = column_for(values["board.columns"], HELD, None)
    source = source_of(db, task)
    first: dict[UUID, Task] = {}
    for win, full in zip(wins, over, strict=True):
        piece = cut_piece(
            db, admin, task, house,
            kind=SINGLE, units=win.units, part=win.part, deadline=win.deadline, source=source,
        )
        give(
            db, admin, piece, house,
            employee_id=win.bid.employee_id,
            points=win.points,
            reason=body.over_limit_reason if full else None,
            bid_id=win.bid.id,
            choice_reason=(body.choice_reason or None) if needs_reason else None,
        )
        place(db, piece, held)
        first.setdefault(win.bid.employee_id, piece)
    chosen = {win.bid.id for win in wins}
    for bid in ready.bids.values():
        bid.state = "won" if bid.id in chosen else "lost"
    end_round(db, admin, ready.auction, datetime.now(UTC))
    settle(db, task)
    _tell(db, admin, ready, wins, first)


def award_units(db: Session, admin: AdminUser, task_id: UUID, body: AwardUnits) -> None:
    ready = _closed_round(db, admin, task_id, BULK)
    order = [pick.bid_id for pick in body.picks]
    _check_chosen(db, ready, order)
    offers = {
        bid.id: Offer(bid.units, bid.unit_points, bool(bid.take_fewer))
        for bid in ready.bids.values()
        if bid.units is not None and bid.unit_points is not None
    }
    if any(bid_id not in offers for bid_id in order):
        raise _other_kind()
    lot = lot_of(db, ready.task.id)
    given = measure(
        units_left(db, lot) if lot is not None else 0,
        offers,
        order,
        ready.values["bulk.award_fewer"],
    )
    if any(not given[pick.bid_id] or given[pick.bid_id] != pick.units for pick in body.picks):
        raise ApiError(
            "AWARD_CHANGED",
            "The quantities no longer add up as your screen showed them. Refresh and choose again.",
            409,
        )
    # A bid that could not be accepted anyway is not passed over.
    limit = ready.values["work.max_open_tasks"]
    blocks = limit is not None and ready.values["work.limit_action"] == "block"
    counts = open_counts(db, ready.house.id, except_task=ready.task.id) if blocks else {}
    prices = {
        bid_id: offer.price
        for bid_id, offer in offers.items()
        if (person_id := ready.bids[bid_id].employee_id) in ready.members
        and bid_id not in ready.aside
        and not (blocks and counts.get(person_id, 0) >= limit)
    }
    prices.update({bid_id: offers[bid_id].price for bid_id in order})
    wins = [
        Win(
            bid=ready.bids[bid_id],
            points=worth(given[bid_id], offers[bid_id].price),
            units=given[bid_id],
            deadline=ready.bids[bid_id].proposed_deadline,
        )
        for bid_id in order
    ]
    for win in wins:
        win.bid.won_units = win.units
    _give_all(db, admin, ready, wins, body, needs_reason=bool(passed_over(prices, order)))
    log(
        db, admin, ready.task, "units_awarded",
        {"units": sum(given.values()), "people": len(wins)},
    )
    db.flush()


def award_parts(db: Session, admin: AdminUser, task_id: UUID, body: AwardParts) -> None:
    ready = _closed_round(db, admin, task_id, SPLIT)
    parts = {part.id: part for part in undecided_parts(db, ready.auction)}
    if any(pick.part_id not in parts for pick in body.picks):
        raise ApiError("UNKNOWN_PART", "This part is not in this auction. Refresh.", 422)
    _check_chosen(db, ready, {pick.bid_id for pick in body.picks})
    lines = bid_parts(db, list(ready.bids))
    priced = {(line.bid_id, line.part_id): line for own in lines.values() for line in own}
    if any((pick.bid_id, pick.part_id) not in priced for pick in body.picks):
        raise _other_kind()
    chosen = [priced[pick.bid_id, pick.part_id] for pick in body.picks]
    needs_reason = parts_need_reason(
        {line.part_id: line.points for line in chosen},
        parts,
        lowest_by_part(
            (line.part_id, line.points)
            for (bid_id, _part_id), line in priced.items()
            if bid_id not in ready.aside
        ),
        [
            bid.points
            for bid in ready.bids.values()
            if bid.id not in lines and bid.id not in ready.aside
        ],
    )
    for line in chosen:
        line.won = True
    wins = [
        Win(
            bid=ready.bids[line.bid_id],
            points=line.points,
            part=parts[line.part_id],
            deadline=line.proposed_deadline,
        )
        for line in chosen
    ]
    _give_all(db, admin, ready, wins, body, needs_reason=needs_reason)
    log(
        db, admin, ready.task, "parts_awarded",
        {"parts": len(wins), "people": len({win.bid.employee_id for win in wins})},
    )
    db.flush()


# ---- notices -------------------------------------------------------------------------


def _won(db: Session, task: Task, wins: Sequence[Win]) -> Say:
    """What one person won."""
    if wins[0].units is not None:
        lot = lot_of(db, task.id)
        unit_en = (lot.unit_en or lot.unit_ar or "") if lot else ""
        unit_ar = (lot.unit_ar or lot.unit_en or "") if lot else ""
        units = sum(win.units or 0 for win in wins)
        return f"{units} {unit_en} of “{task.name}”", f"{units} {unit_ar} من «{task.name}»"
    if len(wins) == 1 and wins[0].part is not None:
        title = wins[0].part.title
        return f"“{title}” of “{task.name}”", f"«{title}» من «{task.name}»"
    return (
        f"{len(wins)} parts of “{task.name}”",
        f"أجزاء من «{task.name}» (العدد: {len(wins)})",
    )


def _tell(
    db: Session,
    admin: AdminUser,
    ready: Round,
    wins: Sequence[Win],
    first: Mapping[UUID, Task],
) -> None:
    """A loser hears only that the auction ended without them: not who won, nor for how much."""
    task, house = ready.task, ready.house
    roles, key = ready.values["notifications.result"], str(ready.auction.id)
    house_en, house_ar = named(house)
    losers = {bid.employee_id for bid in ready.bids.values()} - set(first)
    if "entrants" in roles:
        for person_id, piece in first.items():
            own = [win for win in wins if win.bid.employee_id == person_id]
            what_en, what_ar = _won(db, task, own)
            points = number(sum((win.points for win in own), Decimal(0)))
            tell_many(
                db, piece, kind="house_bid_won", key=key,
                title=("Your bid won", "فاز عرضك"),
                message=(
                    f"You won {what_en} in {house_en}, for {points} points in all.",
                    f"فزت بـ {what_ar} في {house_ar}. مجموع النقاط: {points}.",
                ),
                employee_ids={person_id} - {admin.employee_id},
            )
        tell_many(
            db, task, kind="house_bid_lost", key=key,
            title=("Auction ended", "انتهى المزاد"),
            message=(
                f"The auction for “{task.name}” ended and your bid was not chosen.",
                f"انتهى مزاد «{task.name}» ولم يُختر عرضك.",
            ),
            employee_ids=losers - {admin.employee_id},
        )
    # A manager who lost has the bidder's notice, and that one does not say who won.
    lost_accounts = db.scalars(select(AdminUser.id).where(AdminUser.employee_id.in_(losers)))
    tell_many(
        db, task, kind="house_bid_won", key=key,
        title=("Winners chosen", "اختير الفائزون"),
        message=(
            f"{admin.name} awarded “{task.name}” in {house_en}. People chosen: {len(first)}.",
            f"أُرسيت «{task.name}» في {house_ar} بواسطة {admin.name}. عدد الفائزين: {len(first)}.",
        ),
        admin_ids=admins_for(db, house, admin, roles) - set(lost_accounts),
    )
