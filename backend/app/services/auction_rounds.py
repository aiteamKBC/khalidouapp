"""Auctions as managers run them: publish, compare bids, close, add time, cancel, award (spec 023, M2).

Bids are sealed. Besides ``auction_bids``, which serves a bidder's own bid, this is the only module
that reads ``house_bids``; everything here is for the house's managers and admins, or the minute job.
What a bid says never goes into the activity, the audit log, a notification or a log line.

Functions flush and the route commits once. Writers lock the task row, then the house row, so a
bid can never cross a close or an award.
"""

import logging
from collections.abc import Collection, Mapping, Sequence
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, func, or_, select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.auction_houses.board import AUCTION, HELD, column_for
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseTeam,
    AuctionInvite,
    Employee,
    HouseBid,
    HouseBidFile,
    Task,
    TaskAuction,
    TaskAward,
    Team,
)
from app.schemas.auction_houses import AuctionTerms, AwardBid
from app.services import auction_houses, auction_settings
from app.services.auction_files import BID_FILES, private_file
from app.services.auction_round_common import (
    AWARDED,
    CANCELLED,
    CLOSED,
    LIVE_STATES,
    OPEN,
    audience,
    in_utc,
    latest_round,
    live_round,
    shown_state,
)
from app.services.auction_scope import get_managed_task, house_members, managed_house
from app.services.auction_task_awards import (
    at_limit,
    award as give,
    check_house,
    limit_refusal,
    member,
    open_counts,
    place,
)
from app.services.auction_task_common import (
    Actor,
    lock_task,
    log,
    number,
    require_unfinished,
    task_values,
)
from app.services.auction_task_notices import Say, admins_for, named, tell_many
from app.services.auction_task_rules import (
    check_points,
    check_saved_form,
    field_hidden,
    field_required,
)
from app.services.task_workflow import record_task_activity

logger = logging.getLogger(__name__)

MAX_HOURS_AHEAD = 720
CLOSINGS_PER_RUN = 100
SENT, WITHDRAWN, WON, LOST = "sent", "withdrawn", "won", "lost"


# ---- which round ---------------------------------------------------------------------


def _latest(db: Session, task: Task) -> TaskAuction:
    round_ = latest_round(db, task.id)
    if round_ is None:
        raise ApiError("AUCTION_NOT_FOUND", "This task has not been published for bids.", 404)
    return round_


def _live(db: Session, task: Task) -> TaskAuction:
    round_ = _latest(db, task)
    if round_.state not in LIVE_STATES:
        raise ApiError(
            "AUCTION_ENDED", "This auction has already ended. Refresh to see the result.", 409
        )
    return round_


def card_auctions(
    db: Session, admin: AdminUser, *scope: ColumnElement[bool]
) -> dict[UUID, dict[str, Any]]:
    """``CardAuction`` by task id, for the live rounds in ``scope``. One query for a whole board."""
    now = datetime.now(UTC)
    bids = (
        select(func.count(HouseBid.id))
        .where(HouseBid.auction_id == TaskAuction.id, HouseBid.state == SENT)
        .correlate(TaskAuction)
        .scalar_subquery()
    )
    rows = db.execute(
        select(TaskAuction, bids)
        .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
        .where(managed_house(admin), TaskAuction.state.in_(LIVE_STATES), *scope)
    )
    return {
        round_.task_id: {
            "state": shown_state(round_, now),
            "opens_at": in_utc(round_.opens_at).isoformat(),
            "closes_at": in_utc(round_.closes_at).isoformat(),
            "bid_count": count,
        }
        for round_, count in rows
    }


# ---- publishing ----------------------------------------------------------------------


def _limit(
    points: Decimal | None, field: str, key: str, values: Mapping[str, Any]
) -> Decimal | None:
    if points is None:
        if values[key]:
            raise field_required(field, key)
        return None
    if not values[key]:
        raise field_hidden(field, key)
    check_points(points, values, field)
    return points


def _invites(
    db: Session, house: AuctionHouse, chosen: str, terms: AuctionTerms
) -> list[dict[str, UUID]]:
    if chosen == "house":
        return []
    if chosen == "teams":
        wanted = terms.team_ids
        query = select(Team.id).where(
            Team.id.in_(wanted), Team.company_id == house.company_id, Team.status == "active"
        )
        if not house.everyone:
            query = query.where(
                Team.id.in_(
                    select(AuctionHouseTeam.team_id).where(AuctionHouseTeam.house_id == house.id)
                )
            )
    else:
        wanted = terms.employee_ids
        query = select(Employee.id).where(Employee.id.in_(wanted), house_members(house))
    if not wanted or set(db.scalars(query)) != set(wanted):
        raise ApiError(
            "AUDIENCE_NOT_IN_HOUSE",
            "Choose at least one team, all from this house."
            if chosen == "teams"
            else "Choose at least one person, all from this house.",
            422,
            {"field": "team_ids" if chosen == "teams" else "employee_ids"},
        )
    column = "team_id" if chosen == "teams" else "employee_id"
    return [{column: one} for one in wanted]


def open_round(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    terms: AuctionTerms,
    values: Mapping[str, Any],
) -> None:
    """Start bidding on a locked task that nobody holds. The caller has checked the form."""
    minimum = _limit(terms.min_points, "min_points", "points.use_minimum", values)
    maximum = _limit(terms.max_points, "max_points", "points.use_maximum", values)
    chosen = terms.audience or values["auction.audience"]
    invites = _invites(db, house, chosen, terms)
    negotiable = (
        values["deadline.negotiable"] if terms.negotiable is None else terms.negotiable
    )
    now = datetime.now(UTC)
    round_ = TaskAuction(
        company_id=task.company_id,
        house_id=house.id,
        task_id=task.id,
        state=OPEN,
        min_points=minimum,
        max_points=maximum,
        negotiable=negotiable and task.deadline is not None,
        deadline=task.deadline,
        audience=chosen,
        managers_may_bid=values["auction.managers_may_bid"],
        opens_at=now,
        closes_at=now + timedelta(hours=terms.length_hours or values["auction.length_hours"]),
        published_by_admin_id=admin.id,
    )
    db.add(round_)
    db.flush()
    db.add_all(AuctionInvite(auction_id=round_.id, **invite) for invite in invites)
    place(db, task, column_for(values["board.columns"], AUCTION, None))
    db.flush()
    log(
        db, admin, task, "published",
        {
            "closes_at": round_.closes_at.isoformat(),
            "min_points": number(minimum),
            "max_points": number(maximum),
            "audience": chosen,
        },
    )
    house_en, house_ar = named(house)
    _tell_round(
        db, task, house, round_, admin, values["notifications.auction_opened"],
        kind="house_auction_opened",
        title=("New auction", "مزاد جديد"),
        to_bidders=(
            f"“{task.name}” in {house_en} is open for bids.",
            f"«{task.name}» في {house_ar} مفتوحة الآن لتقديم العروض.",
        ),
        to_managers=(
            f"{admin.name} published “{task.name}” in {house_en}.",
            f"نُشرت «{task.name}» في {house_ar} بواسطة {admin.name}.",
        ),
    )
    db.flush()


def publish(db: Session, admin: AdminUser, task_id: UUID, terms: AuctionTerms) -> None:
    task, house = lock_task(db, admin, task_id)
    require_unfinished(task)
    check_house(house)
    if task.assignee_employee_id is not None:
        raise ApiError(
            "TASK_HAS_HOLDER", "Someone already has this work, so it cannot be published.", 409
        )
    if live_round(db, task.id) is not None:
        raise ApiError("AUCTION_LIVE", "This task is already published for bids.", 409)
    values = task_values(db, task)
    check_saved_form(db, task, values)
    open_round(db, admin, task, house, terms, values)


# ---- notices -------------------------------------------------------------------------


def _may_still_bid(
    db: Session, house: AuctionHouse, round_: TaskAuction
) -> ColumnElement[bool]:
    """SQL condition on ``Employee``: in the audience, no bid yet and never withdrew on this task."""
    spent = (
        exists()
        .where(
            HouseBid.employee_id == Employee.id,
            HouseBid.task_id == round_.task_id,
            or_(HouseBid.auction_id == round_.id, HouseBid.state == WITHDRAWN),
        )
        .correlate(Employee)
    )
    return and_(audience(db, house, round_), ~spent)


def _tell_round(
    db: Session,
    task: Task,
    house: AuctionHouse,
    round_: TaskAuction,
    actor: Actor | None,
    roles: Collection[str],
    *,
    kind: str,
    title: Say,
    to_bidders: Say | None,
    to_managers: Say,
) -> None:
    """News about the round itself, for people who can still bid and for managers."""
    # The closing time keeps a round that got more time from being taken for one already told.
    key = f"{round_.id}:{int(in_utc(round_.closes_at).timestamp())}"
    if to_bidders is not None and "bidders" in roles:
        bidders = select(Employee.id).where(_may_still_bid(db, house, round_))
        if isinstance(actor, AdminUser) and actor.employee_id is not None:
            bidders = bidders.where(Employee.id != actor.employee_id)
        tell_many(
            db, task, kind=kind, key=key, title=title, message=to_bidders,
            employee_ids=db.scalars(bidders),
        )
    tell_many(
        db, task, kind=kind, key=key, title=title, message=to_managers,
        admin_ids=admins_for(db, house, actor, roles),
    )


def _tell_closed(
    db: Session,
    task: Task,
    house: AuctionHouse,
    round_: TaskAuction,
    actor: AdminUser | None,
    values: Mapping[str, Any],
) -> None:
    house_en, house_ar = named(house)
    _tell_round(
        db, task, house, round_, actor, values["notifications.auction_closed"],
        kind="house_auction_closed",
        title=("Auction closed", "أُغلق المزاد"),
        to_bidders=None,
        to_managers=(
            f"Bidding on “{task.name}” in {house_en} has closed. Open it to decide.",
            f"انتهى تقديم العروض على «{task.name}» في {house_ar}. افتحها لاتخاذ القرار.",
        ),
    )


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


def _bids(
    db: Session, task: Task, house: AuctionHouse, round_: TaskAuction, values: Mapping[str, Any]
) -> list[dict[str, Any]]:
    rows = sorted(
        db.scalars(select(HouseBid).where(HouseBid.auction_id == round_.id)),
        key=lambda bid: (bid.state == WITHDRAWN, bid.points, in_utc(bid.sent_at)),
    )
    bidder_ids = [bid.employee_id for bid in rows]
    people = auction_houses.people(db, task.company_id, employee_ids=bidder_ids)
    members = set(
        db.scalars(select(Employee.id).where(Employee.id.in_(bidder_ids), house_members(house)))
    )
    files = _bid_files(db, [bid.id for bid in rows])
    held = open_counts(db, house.id, except_task=task.id)
    limit = values["work.max_open_tasks"]
    reasons = {
        bid_id: (choice, over_limit)
        for bid_id, choice, over_limit in db.execute(
            select(TaskAward.bid_id, TaskAward.choice_reason, TaskAward.over_limit_reason).where(
                TaskAward.task_id == task.id, TaskAward.bid_id.is_not(None)
            )
        )
    }
    lowest = min((bid.points for bid in rows if bid.state != WITHDRAWN), default=None)
    return [
        {
            "id": str(bid.id),
            "state": bid.state,
            "person": people.get(("employee", bid.employee_id)),
            "points": number(bid.points),
            "proposed_deadline": bid.proposed_deadline.isoformat()
            if bid.proposed_deadline
            else None,
            "deadline_reason": bid.deadline_reason,
            "proposal": bid.proposal,
            "link": bid.link,
            "files": files.get(bid.id, []),
            "sent_at": in_utc(bid.sent_at).isoformat(),
            "withdrawn_at": in_utc(bid.withdrawn_at).isoformat() if bid.withdrawn_at else None,
            "lowest": bid.state != WITHDRAWN and bid.points == lowest,
            "open_tasks": held.get(bid.employee_id, 0)
            if values["award.show_open_tasks"]
            else None,
            "at_limit": limit is not None and held.get(bid.employee_id, 0) >= limit,
            "still_member": bid.employee_id in members,
            "choice_reason": reasons.get(bid.id, (None, None))[0],
            "over_limit_reason": reasons.get(bid.id, (None, None))[1],
        }
        for bid in rows
    ]


def comparison(db: Session, admin: AdminUser, task_id: UUID) -> dict[str, Any]:
    task, house = get_managed_task(db, admin, task_id)
    round_ = _latest(db, task)
    values = task_values(db, task)
    now = datetime.now(UTC)
    state = shown_state(round_, now)
    live = state in LIVE_STATES
    bids = _bids(db, task, house, round_, values)
    invites = db.scalars(select(AuctionInvite).where(AuctionInvite.auction_id == round_.id)).all()
    team_ids = {invite.team_id for invite in invites if invite.team_id}
    chosen = auction_houses.people(
        db,
        admin.company_id,
        employee_ids={invite.employee_id for invite in invites if invite.employee_id},
    )
    return {
        "task": {
            "id": str(task.id),
            "title": task.name,
            # The one bidders were shown, so a proposed date is compared with the right one.
            "deadline": round_.deadline.isoformat() if round_.deadline else None,
        },
        "house": auction_houses.badges(db, [house])[house.id],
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
            "close": state == OPEN,
            "extend": live and house.status == "active",
            "cancel": live,
            "award": state == CLOSED
            and house.status == "active"
            and any(bid["state"] == SENT for bid in bids),
        },
        "server_time": now.isoformat(),
    }


def bid_file(
    db: Session, admin: AdminUser, task_id: UUID, bid_id: UUID, file_id: UUID
) -> tuple[Path, HouseBidFile]:
    task, _house = get_managed_task(db, admin, task_id)
    row = db.scalar(
        select(HouseBidFile)
        .join(HouseBid, HouseBid.id == HouseBidFile.bid_id)
        .where(
            HouseBidFile.id == file_id, HouseBidFile.bid_id == bid_id, HouseBid.task_id == task.id
        )
    )
    if row is None:
        raise ApiError("ATTACHMENT_NOT_FOUND", "This file was not found.", 404)
    return private_file(BID_FILES, row.storage_path), row


# ---- closing, more time, cancelling --------------------------------------------------


def close(db: Session, admin: AdminUser, task_id: UUID) -> None:
    """End bidding now, before its time."""
    task, house = lock_task(db, admin, task_id)
    round_ = _live(db, task)
    now = datetime.now(UTC)
    if shown_state(round_, now) != OPEN:
        raise ApiError("AUCTION_CLOSED", "Bidding on this task has already closed.", 409)
    round_.state, round_.closes_at = CLOSED, now
    log(db, admin, task, "auction_closed")
    _tell_closed(db, task, house, round_, admin, task_values(db, task))
    db.flush()


def extend(db: Session, admin: AdminUser, task_id: UUID, closes_at: datetime) -> None:
    """A later closing time. A closed round takes bids again."""
    task, house = lock_task(db, admin, task_id)
    round_ = _live(db, task)
    check_house(house)
    now = datetime.now(UTC)
    closes_at = in_utc(closes_at)
    if closes_at <= max(now, in_utc(round_.closes_at)) or closes_at > now + timedelta(
        hours=MAX_HOURS_AHEAD
    ):
        raise ApiError(
            "CLOSING_TIME",
            "Choose a time later than the present closing time, and at most 30 days from now.",
            422,
            {"field": "closes_at"},
        )
    round_.state, round_.closes_at, round_.reminded_at = OPEN, closes_at, None
    log(db, admin, task, "auction_extended", {"closes_at": closes_at.isoformat()})
    db.flush()


def _cancel(
    db: Session, admin: AdminUser, task: Task, round_: TaskAuction, reason: str
) -> None:
    round_.state = CANCELLED
    round_.ended_at = datetime.now(UTC)
    round_.ended_by_admin_id = admin.id
    round_.cancel_reason = reason
    log(db, admin, task, "auction_cancelled", {"reason": reason})
    if "entrants" in task_values(db, task)["notifications.result"]:
        tell_many(
            db, task,
            kind="house_auction_cancelled",
            key=str(round_.id),
            title=("Auction cancelled", "أُلغي المزاد"),
            message=(
                f"The auction for “{task.name}” was cancelled. No bid was chosen.",
                f"أُلغي مزاد «{task.name}» ولم يُختر أي عرض.",
            ),
            employee_ids=db.scalars(
                select(HouseBid.employee_id).where(
                    HouseBid.auction_id == round_.id, HouseBid.state == SENT
                )
            ),
        )
    db.flush()


def cancel(db: Session, admin: AdminUser, task_id: UUID, reason: str) -> None:
    """The task waits in the auction column until it is published again, assigned or archived."""
    task, _house = lock_task(db, admin, task_id)
    _cancel(db, admin, task, _live(db, task), reason)


def follow_deadline(db: Session, task: Task) -> None:
    """A manager changed the deadline: bidders see the new one while the round is live."""
    round_ = live_round(db, task.id)
    if round_ is not None:
        round_.deadline = task.deadline


def cancel_for_archive(db: Session, admin: AdminUser, task: Task, reason: str) -> None:
    """The caller holds the task lock and is archiving the task."""
    round_ = live_round(db, task.id)
    if round_ is not None:
        _cancel(db, admin, task, round_, reason)


# ---- choosing the winner -------------------------------------------------------------


def _reasons(
    db: Session,
    house: AuctionHouse,
    task: Task,
    bid: HouseBid,
    body: AwardBid,
    values: Mapping[str, Any],
) -> tuple[str | None, str | None]:
    """Why this bid, and why this person at the limit: what to keep, or the refusal."""
    lower_exists = bool(
        db.scalar(
            select(
                exists().where(
                    HouseBid.auction_id == bid.auction_id,
                    HouseBid.state == SENT,
                    HouseBid.points < bid.points,
                )
            )
        )
    )
    full = at_limit(db, house, task, bid.employee_id, values)
    refused = limit_refusal(full, body.over_limit_reason, values)
    # No reason helps when the house blocks, so that answer comes before asking for one.
    if refused is not None and refused.code == "OPEN_TASK_LIMIT":
        raise refused
    if lower_exists and values["award.reason_for_non_lowest"] and not body.choice_reason:
        raise ApiError(
            "CHOICE_REASON_REQUIRED",
            "A lower bid is available. Write why you chose this one.",
            409,
            {"also_needs": refused.code, **refused.details} if refused is not None else {},
        )
    if refused is not None:
        raise refused
    return (
        (body.choice_reason or None) if lower_exists else None,
        body.over_limit_reason if full else None,
    )


def award(db: Session, admin: AdminUser, task_id: UUID, body: AwardBid) -> None:
    task, house = lock_task(db, admin, task_id)
    require_unfinished(task)
    round_ = _live(db, task)
    check_house(house)
    now = datetime.now(UTC)
    if shown_state(round_, now) == OPEN:
        raise ApiError(
            "AUCTION_STILL_OPEN", "Bidding is still open. Close it before choosing a winner.", 409
        )
    bid = db.scalar(
        select(HouseBid)
        .where(HouseBid.id == body.bid_id, HouseBid.auction_id == round_.id)
        .execution_options(populate_existing=True)
    )
    if bid is None or bid.state != SENT:
        raise ApiError(
            "BID_NOT_AVAILABLE", "This bid can no longer be chosen. Refresh and choose another.", 409
        )
    winner = member(db, house, bid.employee_id)
    if winner is None:
        raise ApiError(
            "NOT_IN_HOUSE", "This person no longer takes part in this house. Choose another bid.", 409
        )
    values = task_values(db, task)
    choice_reason, limit_reason = _reasons(db, house, task, bid, body, values)
    others = db.scalars(
        select(HouseBid.employee_id).where(
            HouseBid.auction_id == round_.id, HouseBid.state == SENT, HouseBid.id != bid.id
        )
    ).all()
    db.execute(
        update(HouseBid)
        .where(HouseBid.auction_id == round_.id, HouseBid.state == SENT, HouseBid.id != bid.id)
        .values(state=LOST)
    )
    bid.state = WON
    round_.state, round_.ended_at, round_.ended_by_admin_id = AWARDED, now, admin.id
    if bid.proposed_deadline is not None:
        task.deadline = bid.proposed_deadline
    give(
        db, admin, task, house,
        employee_id=winner.id,
        points=bid.points,
        reason=limit_reason,
        bid_id=bid.id,
        choice_reason=choice_reason,
    )
    place(db, task, column_for(values["board.columns"], HELD, None))
    log(
        db, admin, task, "awarded",
        {"employee_id": str(winner.id), "points": number(bid.points)},
    )
    _tell_result(db, admin, task, house, round_, winner, others, values["notifications.result"])
    db.flush()


def _tell_result(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    round_: TaskAuction,
    winner: Employee,
    others: Collection[UUID],
    roles: Collection[str],
) -> None:
    """A loser hears only that the auction ended without them: not who won, nor for how much."""
    key = str(round_.id)
    house_en, house_ar = named(house)
    if "entrants" in roles:
        tell_many(
            db, task, kind="house_bid_won", key=key,
            title=("Your bid won", "فاز عرضك"),
            message=(
                f"“{task.name}” in {house_en} is now yours. You can start.",
                f"أصبحت «{task.name}» في {house_ar} لديك. يمكنك البدء.",
            ),
            employee_ids={winner.id} - {admin.employee_id},
        )
        tell_many(
            db, task, kind="house_bid_lost", key=key,
            title=("Auction ended", "انتهى المزاد"),
            message=(
                f"The auction for “{task.name}” ended and your bid was not chosen.",
                f"انتهى مزاد «{task.name}» ولم يُختر عرضك.",
            ),
            employee_ids=set(others) - {admin.employee_id},
        )
    tell_many(
        db, task, kind="house_bid_won", key=key,
        title=("Winner chosen", "اختير الفائز"),
        message=(
            f"{admin.name} gave “{task.name}” to {winner.name}.",
            f"أُرسيت «{task.name}» على {winner.name} بواسطة {admin.name}.",
        ),
        admin_ids=admins_for(db, house, admin, roles),
    )


# ---- the minute job ------------------------------------------------------------------


def _due_reminders(db: Session, now: datetime) -> list[tuple[UUID, UUID]]:
    """(round, task) for open rounds inside their house's reminder time."""
    rows = db.execute(
        select(
            TaskAuction.id,
            TaskAuction.task_id,
            TaskAuction.company_id,
            TaskAuction.house_id,
            TaskAuction.closes_at,
        )
        .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
        .where(
            TaskAuction.state == OPEN,
            TaskAuction.closes_at > now,
            TaskAuction.reminded_at.is_(None),
            AuctionHouse.status == "active",
        )
        .order_by(TaskAuction.closes_at)
    ).all()
    houses: dict[UUID, set[UUID]] = {}
    for row in rows:
        houses.setdefault(row.company_id, set()).add(row.house_id)
    hours = {
        house_id: values["auction.close_reminder_hours"]
        for company_id, house_ids in houses.items()
        for house_id, values in auction_settings.values_for_houses(
            db, company_id, house_ids
        ).items()
    }
    return [
        (row.id, row.task_id)
        for row in rows
        if hours[row.house_id] is not None
        and in_utc(row.closes_at) <= now + timedelta(hours=hours[row.house_id])
    ]


def _claim(
    db: Session, round_id: UUID, task_id: UUID
) -> tuple[Task, AuctionHouse, TaskAuction] | None:
    """Lock one round for the job. None when a manager or another process has it right now."""
    if (
        db.scalar(select(Task.id).where(Task.id == task_id).with_for_update(skip_locked=True))
        is None
    ):
        return None
    round_ = db.scalar(
        select(TaskAuction)
        .where(TaskAuction.id == round_id, TaskAuction.state == OPEN)
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)
    )
    if round_ is None:
        return None
    task = db.get(Task, task_id, populate_existing=True)
    house = db.get(AuctionHouse, round_.house_id, populate_existing=True)
    return (task, house, round_) if task is not None and house is not None else None


def _close_due(db: Session, round_id: UUID, task_id: UUID) -> bool:
    claimed = _claim(db, round_id, task_id)
    if claimed is None:
        return False
    task, house, round_ = claimed
    if in_utc(round_.closes_at) > datetime.now(UTC):  # given more time a moment ago
        return False
    round_.state = CLOSED
    # Nobody did this, so there is an entry in the task's history but none in the audit log.
    record_task_activity(db, task, "auction_closed")
    _tell_closed(db, task, house, round_, None, task_values(db, task))
    return True


def _remind(db: Session, round_id: UUID, task_id: UUID) -> bool:
    claimed = _claim(db, round_id, task_id)
    if claimed is None:
        return False
    task, house, round_ = claimed
    now = datetime.now(UTC)
    values = task_values(db, task)
    hours = values["auction.close_reminder_hours"]
    closes_at = in_utc(round_.closes_at)
    if (
        round_.reminded_at is not None
        or hours is None
        or not now < closes_at <= now + timedelta(hours=hours)
    ):
        return False
    round_.reminded_at = now
    # Shorter than the reminder time: people were told it opened just as recently.
    if closes_at - in_utc(round_.opens_at) <= timedelta(hours=hours):
        return True
    house_en, house_ar = named(house)
    _tell_round(
        db, task, house, round_, None, values["notifications.auction_closing"],
        kind="house_auction_closing",
        title=("Auction closing soon", "المزاد على وشك الإغلاق"),
        to_bidders=(
            f"Bidding on “{task.name}” in {house_en} closes soon. You have not sent a bid yet.",
            f"يُغلق مزاد «{task.name}» في {house_ar} قريبًا، ولم ترسل عرضًا بعد.",
        ),
        to_managers=(
            f"Bidding on “{task.name}” in {house_en} closes soon.",
            f"يُغلق مزاد «{task.name}» في {house_ar} قريبًا.",
        ),
    )
    return True


def run_due(db: Session) -> int:
    """Close the rounds whose time has passed and send the closing reminders. How many it did.

    Every process runs this each minute. A round is one short transaction with its rows locked, so
    two processes never do the same one, and one that fails does not stop the others.
    """
    if not settings.auction_houses_enabled:
        return 0
    now = datetime.now(UTC)
    closings = [
        (round_id, task_id)
        for round_id, task_id in db.execute(
            select(TaskAuction.id, TaskAuction.task_id)
            .where(TaskAuction.state == OPEN, TaskAuction.closes_at <= now)
            .order_by(TaskAuction.closes_at)
            .limit(CLOSINGS_PER_RUN)
        )
    ]
    reminders = _due_reminders(db, now)
    db.rollback()  # Ends the reading transaction before the first lock is taken.
    done = 0
    for step, due in ((_close_due, closings), (_remind, reminders)):
        for round_id, task_id in due:
            try:
                changed = step(db, round_id, task_id)
                if changed:
                    db.commit()
                    done += 1
                else:
                    db.rollback()
            except Exception as error:
                db.rollback()
                # SQL errors carry their parameters, so only the kind of error is logged.
                logger.error("An auction round was not updated (%s), will retry", type(error).__name__)
    return done
