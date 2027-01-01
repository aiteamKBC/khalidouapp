"""Auctions as managers run them: publish, close, add time, cancel, award (spec 023, M2).

Bids are sealed. A bidder reads their own through ``auction_bids`` and a manager's account reads
them through ``auction_viewers``. A manager who bid on a task runs none of its auctions. What a bid
says never goes into the activity, the audit log, a notification or a log line.

Functions flush and the route commits once. Writers lock the task row, then the house row, so a
bid can never cross a close or an award.
"""

from collections.abc import Collection, Mapping
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, or_, select, update
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import AUCTION, HELD, column_for
from app.domain.auction_houses.lots import (
    BULK,
    SPLIT,
    cheapest_parts,
    lowest_by_part,
    whole_needs_reason,
)
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseTeam,
    AuctionInvite,
    AuctionPart,
    Employee,
    HouseBid,
    HouseBidPart,
    Task,
    TaskAuction,
    Team,
)
from app.schemas.auction_houses import AuctionTerms, AwardBid
from app.services import auction_bans, auction_plans, auction_settings
from app.services.auction_accounts import refuse_unlinked_people, unlinked_managers
from app.services.auction_lot_terms import limits, offer_units, offered, write_terms
from app.services.auction_lots import ancestors, was_cut
from app.services.auction_round_common import (
    AWARDED,
    CANCELLED,
    CLOSED,
    LIVE_STATES,
    OPEN,
    audience,
    in_utc,
    live_round,
    shown_state,
)
from app.services.auction_scope import house_members
from app.services.auction_task_awards import (
    at_limit,
    award as give,
    check_house,
    limit_refusal,
    member,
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
from app.services.auction_task_rules import check_saved_form
from app.services.auction_viewers import latest, refuse_bidder, refuse_sealed

MAX_HOURS_AHEAD = 720
SENT, WITHDRAWN, WON, LOST = "sent", "withdrawn", "won", "lost"


# ---- which round ---------------------------------------------------------------------


def _live(db: Session, task: Task) -> TaskAuction:
    round_ = latest(db, task)
    if round_.state not in LIVE_STATES:
        raise ApiError(
            "AUCTION_ENDED", "This auction has already ended. Refresh to see the result.", 409
        )
    return round_


# ---- publishing ----------------------------------------------------------------------


def _managers_may_bid(db: Session, task: Task, values: Mapping[str, Any]) -> bool:
    """Not once this task, or one it was cut from, had bids that its managers were free to read, and
    not while a manager of the house is linked to no employee."""
    if not values["auction.managers_may_bid"] or task.house_id is None:
        return False
    # The rule cannot be turned on with one, but an account can come later.
    if unlinked_managers(db, task.company_id, [task.house_id]):
        return False
    return not db.scalar(
        select(
            exists().where(
                HouseBid.auction_id == TaskAuction.id,
                TaskAuction.task_id.in_([task.id, *ancestors(db, task.id)]),
                TaskAuction.managers_may_bid.is_(False),
            )
        )
    )


def _invites(
    db: Session, house: AuctionHouse, chosen: str, terms: AuctionTerms, after: TaskAuction | None
) -> list[dict[str, UUID]]:
    if after is not None:
        return [
            {"team_id": team_id} if team_id else {"employee_id": employee_id}
            for team_id, employee_id in db.execute(
                select(AuctionInvite.team_id, AuctionInvite.employee_id).where(
                    AuctionInvite.auction_id == after.id
                )
            )
        ]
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
    *,
    bulk: tuple[int, int, int | None] | None = None,
    after: TaskAuction | None = None,
    lots: int = 1,
    tell: bool = True,
) -> TaskAuction:
    """Start bidding on a locked task that nobody holds. The caller has checked the form.

    ``after``: the round whose audience and negotiable deadline this one follows. ``bulk``: the
    units, least and most of a lot cut from it, whose lot row is already written. ``lots``: how
    many the notice speaks for.
    """
    if task.execution_mode:
        if bulk or terms.parts or terms.bulk:
            raise ApiError("SINGLE_TASK_REQUIRED", "A shared outcome needs a single task.", 422)
        auction_plans.weight(terms.min_points)
        auction_plans.weight(terms.max_points)
    if after is not None:
        chosen, negotiable = after.audience, after.negotiable
    else:
        chosen = terms.audience or values["auction.audience"]
        negotiable = values["deadline.negotiable"] if terms.negotiable is None else terms.negotiable
    invites = _invites(db, house, chosen, terms, after)
    has_deadline = task.deadline is not None or any(part.deadline for part in terms.parts or ())
    now = datetime.now(UTC)
    round_ = TaskAuction(
        company_id=task.company_id,
        house_id=house.id,
        task_id=task.id,
        state=OPEN,
        negotiable=negotiable and has_deadline,
        deadline=task.deadline,
        audience=chosen,
        managers_may_bid=_managers_may_bid(db, task, values),
        opens_at=now,
        closes_at=now + timedelta(hours=terms.length_hours or values["auction.length_hours"]),
        published_by_admin_id=admin.id,
    )
    db.add(round_)
    db.flush()
    if bulk is not None:
        round_.min_points, round_.max_points = limits(terms, values, one_unit=True)
        offer_units(round_, *bulk)
    else:
        write_terms(db, task, round_, terms, values)
    db.add_all(AuctionInvite(auction_id=round_.id, **invite) for invite in invites)
    place(db, task, column_for(values["board.columns"], AUCTION, None))
    db.flush()
    log(
        db, admin, task, "published",
        {
            "closes_at": round_.closes_at.isoformat(),
            "min_points": number(round_.min_points),
            "max_points": number(round_.max_points),
            "audience": chosen,
        },
    )
    if tell:
        _tell_opened(db, admin, task, house, round_, values, parts=len(terms.parts or ()), lots=lots)
    db.flush()
    return round_


def _tell_opened(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    round_: TaskAuction,
    values: Mapping[str, Any],
    *,
    parts: int,
    lots: int,
) -> None:
    house_en, house_ar = named(house)
    what_en, what_ar = offered(db, task.id, round_, parts=parts, lots=lots)
    tell_round(
        db, task, house, round_, admin, values["notifications.auction_opened"],
        kind="house_auction_opened",
        title=("New auction", "مزاد جديد"),
        to_bidders=(
            f"“{task.name}”{what_en} in {house_en} is open for bids.",
            f"«{task.name}»{what_ar} في {house_ar} مفتوحة الآن لتقديم العروض.",
        ),
        to_managers=(
            f"{admin.name} published “{task.name}”{what_en} in {house_en}.",
            f"نُشرت «{task.name}»{what_ar} في {house_ar} بواسطة {admin.name}.",
        ),
    )


def publish(db: Session, admin: AdminUser, task_id: UUID, terms: AuctionTerms) -> None:
    task, house = lock_task(db, admin, task_id)
    refuse_bidder(db, admin, task)
    require_unfinished(task)
    check_house(house)
    if task.assignee_employee_id is not None:
        raise ApiError(
            "TASK_HAS_HOLDER", "Someone already has this work, so it cannot be published.", 409
        )
    if live_round(db, task.id) is not None:
        raise ApiError("AUCTION_LIVE", "This task is already published for bids.", 409)
    if was_cut(db, task.id):
        raise ApiError(
            "ALREADY_CUT",
            "Some of this task was already given out. Decide about what is left instead.",
            409,
        )
    values = task_values(db, task)
    check_saved_form(db, task, values)
    open_round(db, admin, task, house, terms, values)


# ---- notices -------------------------------------------------------------------------


def _may_still_bid(
    db: Session, house: AuctionHouse, round_: TaskAuction
) -> ColumnElement[bool]:
    """SQL condition on ``Employee``: in the audience, not banned, no bid yet and never withdrew on
    this task."""
    spent = (
        exists()
        .where(
            HouseBid.employee_id == Employee.id,
            HouseBid.task_id == round_.task_id,
            or_(HouseBid.auction_id == round_.id, HouseBid.state == WITHDRAWN),
        )
        .correlate(Employee)
    )
    rules = auction_settings.values_for(db, house.company_id)
    return and_(audience(db, house, round_), auction_bans.may_bid(rules), ~spent)


def tell_round(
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


def tell_closed(
    db: Session,
    task: Task,
    house: AuctionHouse,
    round_: TaskAuction,
    actor: AdminUser | None,
    values: Mapping[str, Any],
) -> None:
    house_en, house_ar = named(house)
    any_bid = db.scalar(select(HouseBid.id).where(
        HouseBid.auction_id == round_.id, HouseBid.state == "sent").limit(1))
    tell_round(
        db, task, house, round_, actor, values["notifications.auction_closed"],
        kind="house_auction_closed",
        title=("Auction closed", "أُغلق المزاد") if any_bid else ("No bids received", "انتهى المزاد بدون عروض"),
        to_bidders=None,
        to_managers=(
            f"Bidding on “{task.name}” in {house_en} has closed. Open it to decide.",
            f"انتهى تقديم العروض على «{task.name}» في {house_ar}. افتحها لاتخاذ القرار.",
        ),
    )


# ---- closing, more time, cancelling --------------------------------------------------


def close(db: Session, admin: AdminUser, task_id: UUID) -> None:
    """End bidding now, before its time."""
    task, house = lock_task(db, admin, task_id)
    refuse_bidder(db, admin, task)
    round_ = _live(db, task)
    now = datetime.now(UTC)
    if shown_state(round_, now) != OPEN:
        raise ApiError("AUCTION_CLOSED", "Bidding on this task has already closed.", 409)
    round_.state, round_.closes_at = CLOSED, now
    log(db, admin, task, "auction_closed")
    tell_closed(db, task, house, round_, admin, task_values(db, task))
    db.flush()


def extend(db: Session, admin: AdminUser, task_id: UUID, closes_at: datetime) -> None:
    """A later closing time. A closed round takes bids again."""
    task, house = lock_task(db, admin, task_id)
    refuse_bidder(db, admin, task)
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
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    round_: TaskAuction,
    reason: str,
) -> None:
    round_.state = CANCELLED
    round_.ended_at = datetime.now(UTC)
    round_.ended_by_admin_id = admin.id
    round_.cancel_reason = reason
    log(db, admin, task, "auction_cancelled", {"reason": reason})
    roles = task_values(db, task)["notifications.result"]
    entrants = set(
        db.scalars(
            select(HouseBid.employee_id).where(
                HouseBid.auction_id == round_.id, HouseBid.state == SENT
            )
        )
    )
    told: dict[str, Any] = {
        "kind": "house_auction_cancelled",
        "key": str(round_.id),
        "title": ("Auction cancelled", "أُلغي المزاد"),
        "message": (
            f"The auction for “{task.name}” was cancelled. No bid was chosen.",
            f"أُلغي مزاد «{task.name}» ولم يُختر أي عرض.",
        ),
    }
    if "entrants" in roles:
        tell_many(db, task, employee_ids=entrants, **told)
    # A manager who bid has the bidder's notice.
    own = db.scalars(select(AdminUser.id).where(AdminUser.employee_id.in_(entrants)))
    tell_many(db, task, admin_ids=admins_for(db, house, admin, roles) - set(own), **told)
    db.flush()


def cancel(db: Session, admin: AdminUser, task_id: UUID, reason: str) -> None:
    """The task waits in the auction column until it is published again, assigned or archived."""
    task, house = lock_task(db, admin, task_id)
    refuse_bidder(db, admin, task)
    _cancel(db, admin, task, house, _live(db, task), reason)


def follow_deadline(db: Session, admin: AdminUser, task: Task) -> None:
    """A manager changed the deadline: bidders see the new one while the round is live, so nobody
    who bid may change it. The caller holds the task lock."""
    round_ = live_round(db, task.id)
    if round_ is not None:
        refuse_bidder(db, admin, task)
        round_.deadline = task.deadline


def cancel_for_archive(
    db: Session, admin: AdminUser, task: Task, house: AuctionHouse, reason: str
) -> None:
    """The caller holds the task lock and is archiving the task."""
    round_ = live_round(db, task.id)
    if round_ is not None:
        refuse_bidder(db, admin, task)
        _cancel(db, admin, task, house, round_, reason)


# ---- choosing the winner -------------------------------------------------------------


def standing_bids(db: Session, round_: TaskAuction) -> list[HouseBid]:
    """The bids a manager can still choose from, in the order they were sent."""
    return list(
        db.scalars(
            select(HouseBid)
            .where(HouseBid.auction_id == round_.id, HouseBid.state == SENT)
            .order_by(HouseBid.sent_at, HouseBid.id)
            .execution_options(populate_existing=True)
        )
    )


def refuse_banned() -> ApiError:
    return ApiError(
        "BIDDER_BANNED",
        "This person is banned from bidding, so this bid is set aside. "
        "It counts again if an admin lifts the ban before you decide.",
        409,
    )


def end_round(db: Session, admin: AdminUser, round_: TaskAuction, now: datetime) -> None:
    round_.state, round_.ended_at, round_.ended_by_admin_id = AWARDED, now, admin.id
    db.flush()


def _lower_exists(
    db: Session, round_: TaskAuction, bid: HouseBid, standing: Collection[HouseBid]
) -> bool:
    """A lower bid was sent, or lower bids on all the parts together."""
    if round_.kind != SPLIT:
        return any(other.points < bid.points for other in standing)
    lines = db.execute(
        select(HouseBidPart.bid_id, HouseBidPart.part_id, HouseBidPart.points).where(
            HouseBidPart.bid_id.in_([other.id for other in standing])
        )
    ).all()
    in_parts = {line.bid_id for line in lines}
    if bid.id in in_parts:
        raise _other_kind()
    parts = db.scalars(select(AuctionPart.id).where(AuctionPart.auction_id == round_.id)).all()
    return whole_needs_reason(
        bid.points,
        [other.points for other in standing if other.id not in in_parts],
        cheapest_parts(parts, lowest_by_part((line.part_id, line.points) for line in lines)),
    )


def _other_kind() -> ApiError:
    return ApiError(
        "BID_KIND", "This bid is not for the whole task, so it is accepted another way.", 409
    )


def _reasons(
    db: Session,
    house: AuctionHouse,
    task: Task,
    bid: HouseBid,
    lower_exists: bool,
    body: AwardBid,
    values: Mapping[str, Any],
) -> tuple[str | None, str | None]:
    """Why this bid, and why this person at the limit: what to keep, or the refusal."""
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
    """One bid takes the whole task. A split task won whole is held as it is and never cut."""
    task, house = lock_task(db, admin, task_id)
    refuse_bidder(db, admin, task)
    require_unfinished(task)
    round_ = _live(db, task)
    refuse_sealed(db, admin, round_)
    check_house(house)
    now = datetime.now(UTC)
    if shown_state(round_, now) == OPEN:
        raise ApiError(
            "AUCTION_STILL_OPEN", "Bidding is still open. Close it before choosing a winner.", 409
        )
    if round_.kind == BULK:
        raise _other_kind()
    standing = standing_bids(db, round_)
    bid = next((one for one in standing if one.id == body.bid_id), None)
    if bid is None:
        raise ApiError(
            "BID_NOT_AVAILABLE", "This bid can no longer be chosen. Refresh and choose another.", 409
        )
    values = task_values(db, task)
    aside = auction_bans.set_aside(db, standing, values)
    if bid.id in aside:
        raise refuse_banned()
    if task.execution_mode in ("team", "either"):
        from app.models.house_auction import BidParticipant

        pending = set(db.scalars(select(BidParticipant.bid_id).where(
            BidParticipant.bid_id.in_([one.id for one in standing]),
            BidParticipant.released_at.is_(None),
            BidParticipant.state != "accepted",
        )))
        if bid.id in pending:
            raise ApiError("TEAM_UNCONFIRMED", "All teammates must accept before award.", 409)
        aside = aside.union(pending)
    lower_exists = _lower_exists(
        db, round_, bid, [one for one in standing if one.id not in aside]
    )
    winner = member(db, house, bid.employee_id)
    if winner is None:
        raise ApiError(
            "NOT_IN_HOUSE", "This person no longer takes part in this house. Choose another bid.", 409
        )
    refuse_unlinked_people(db, house, [winner.id])
    choice_reason, limit_reason = _reasons(db, house, task, bid, lower_exists, body, values)
    losing = [one for one in standing if one.id != bid.id]
    others = {one.employee_id for one in losing} | auction_plans.concluded_members(db, losing)
    db.execute(
        update(HouseBid)
        .where(HouseBid.auction_id == round_.id, HouseBid.state == SENT, HouseBid.id != bid.id)
        .values(state=LOST)
    )
    bid.state = WON
    end_round(db, admin, round_, now)
    if bid.proposed_deadline is not None:
        task.deadline = bid.proposed_deadline
    agreed = give(
        db, admin, task, house,
        employee_id=winner.id,
        points=bid.points,
        reason=limit_reason,
        bid_id=bid.id,
        choice_reason=choice_reason,
    )
    if task.execution_mode:
        auction_plans.award_team(db, admin, house, task, round_, bid, agreed, values)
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
        # A manager who lost has the bidder's notice, and that one does not say who won.
        admin_ids=admins_for(db, house, admin, roles)
        - set(db.scalars(select(AdminUser.id).where(AdminUser.employee_id.in_(others)))),
    )
