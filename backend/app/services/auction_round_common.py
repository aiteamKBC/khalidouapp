"""One round of bidding: whether it is open, who it is for, and counts for the house list.

Nothing here reads a bid.
"""

from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, Select, and_, exists, false, not_, or_, select, true
from sqlalchemy.orm import Session, selectinload

from app.core.exceptions import ApiError
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseManager,
    AuctionInvite,
    Employee,
    TaskAuction,
    TaskBidReader,
    Team,
    TeamMember,
)
from app.services.auction_scope import house_members, is_house_admin, member_house

OPEN, CLOSED, AWARDED, CANCELLED = "open", "closed", "awarded", "cancelled"
LIVE_STATES = (OPEN, CLOSED)


@contextmanager
def pointing_at(**where: Any) -> Iterator[None]:
    """Say in a refusal which part of the form it is about."""
    try:
        yield
    except ApiError as refusal:
        refusal.details.update(where)
        raise


def in_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def shown_state(round_: TaskAuction, now: datetime) -> str:
    """``closes_at`` decides: the minute job may not have written ``closed`` yet."""
    if round_.state == OPEN and in_utc(round_.closes_at) <= now:
        return CLOSED
    return round_.state


def is_open(now: datetime) -> ColumnElement[bool]:
    """SQL condition on ``TaskAuction``: it still takes bids."""
    return and_(TaskAuction.state == OPEN, TaskAuction.closes_at > now)


def latest_round(db: Session, task_id: UUID) -> TaskAuction | None:
    """The live round, or the last one that ended: a new round starts only after the old one."""
    return db.scalar(
        select(TaskAuction)
        .where(TaskAuction.task_id == task_id)
        .order_by(TaskAuction.opens_at.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    )


def live_round(db: Session, task_id: UUID) -> TaskAuction | None:
    round_ = latest_round(db, task_id)
    return round_ if round_ is not None and round_.state in LIVE_STATES else None


def reads_bids(db: Session, employee: Employee) -> ColumnElement[bool]:
    """SQL condition on ``AuctionHouse``: this person can read its bids with a dashboard account."""
    accounts = db.scalars(
        select(AdminUser)
        .options(selectinload(AdminUser.permission_overrides))
        .where(
            AdminUser.company_id == employee.company_id,
            AdminUser.employee_id == employee.id,
            AdminUser.status == "active",
        )
    ).all()
    if any(is_house_admin(account) for account in accounts):
        return true()
    if not accounts:
        return false()
    return (
        exists()
        .where(
            AuctionHouseManager.house_id == AuctionHouse.id,
            AuctionHouseManager.admin_user_id.in_([account.id for account in accounts]),
        )
        .correlate(AuctionHouse)
    )


def _bid_readers(db: Session, house: AuctionHouse) -> set[UUID]:
    """The employees behind the accounts that can read this house's bids."""
    managers = {link.admin_user_id for link in house.manager_links}
    accounts = db.scalars(
        select(AdminUser)
        .options(selectinload(AdminUser.permission_overrides))
        .where(
            AdminUser.company_id == house.company_id,
            AdminUser.employee_id.is_not(None),
            AdminUser.status == "active",
        )
    )
    return {
        account.employee_id
        for account in accounts
        if account.employee_id and (account.id in managers or is_house_admin(account))
    }


def invited(db: Session, employee: Employee) -> ColumnElement[bool]:
    """SQL condition on ``TaskAuction`` joined to its ``AuctionHouse``: this person may bid."""
    by_name = (
        exists()
        .where(AuctionInvite.auction_id == TaskAuction.id, AuctionInvite.employee_id == employee.id)
        .correlate(TaskAuction)
    )
    by_team = (
        exists()
        .where(
            AuctionInvite.auction_id == TaskAuction.id,
            AuctionInvite.team_id == TeamMember.team_id,
            Team.id == TeamMember.team_id,
            Team.status == "active",
            TeamMember.employee_id == employee.id,
            TeamMember.status == "active",
        )
        .correlate(TaskAuction)
    )
    read_the_bids = (
        exists()
        .where(
            TaskBidReader.task_id == TaskAuction.task_id,
            TaskBidReader.employee_id == employee.id,
        )
        .correlate(TaskAuction)
    )
    return and_(
        member_house(employee),
        ~read_the_bids,
        or_(TaskAuction.managers_may_bid.is_(True), not_(reads_bids(db, employee))),
        or_(
            TaskAuction.audience == "house",
            and_(TaskAuction.audience == "people", by_name),
            and_(TaskAuction.audience == "teams", by_team),
        ),
    )


def audience(db: Session, house: AuctionHouse, round_: TaskAuction) -> ColumnElement[bool]:
    """SQL condition on ``Employee``: everyone who may bid in this round. Same rule as ``invited``."""
    scope = and_(
        house_members(house),
        Employee.id.not_in(
            select(TaskBidReader.employee_id).where(TaskBidReader.task_id == round_.task_id)
        ),
    )
    if not round_.managers_may_bid:
        scope = and_(scope, Employee.id.not_in(_bid_readers(db, house)))
    if round_.audience == "people":
        chosen: Select[Any] = select(AuctionInvite.employee_id).where(
            AuctionInvite.auction_id == round_.id, AuctionInvite.employee_id.is_not(None)
        )
    elif round_.audience == "teams":
        chosen = (
            select(TeamMember.employee_id)
            .join(Team, Team.id == TeamMember.team_id)
            .join(AuctionInvite, AuctionInvite.team_id == Team.id)
            .where(
                AuctionInvite.auction_id == round_.id,
                Team.status == "active",
                TeamMember.status == "active",
            )
        )
    else:
        return scope
    return and_(scope, Employee.id.in_(chosen))


def house_counts(
    db: Session, closing_soon_hours: Mapping[UUID, int], now: datetime
) -> dict[UUID, dict[str, Any]]:
    """Live rounds of several houses in one query. The keys say which houses."""
    counts: dict[UUID, dict[str, Any]] = {
        house_id: {"open": 0, "closing_soon": 0, "waiting": 0, "next_close": None}
        for house_id in closing_soon_hours
    }
    if not counts:
        return {}
    for house_id, state, closes_at in db.execute(
        select(TaskAuction.house_id, TaskAuction.state, TaskAuction.closes_at)
        .where(TaskAuction.house_id.in_(list(counts)), TaskAuction.state.in_(LIVE_STATES))
        .order_by(TaskAuction.closes_at)
    ):
        house, closes_at = counts[house_id], in_utc(closes_at)
        if state == CLOSED or closes_at <= now:
            house["waiting"] += 1
            continue
        house["open"] += 1
        house["next_close"] = house["next_close"] or closes_at.isoformat()
        if closes_at <= now + timedelta(hours=closing_soon_hours[house_id]):
            house["closing_soon"] += 1
    return counts
