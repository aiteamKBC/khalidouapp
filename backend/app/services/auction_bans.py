"""Who is banned from bidding now (contract-m6.md, "The ban").

Every place that asks this asks here. A ban stops bids and nothing else: work already held, direct
work, helping, hours and pay stay as they are. While ``strikes.enabled`` is off no ban applies.
"""

from collections.abc import Collection, Iterable, Mapping
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, exists, func, select, true
from sqlalchemy.orm import Session

from app.models import BiddingBan, Employee, HouseBid, HouseStrike
from app.services import auction_settings

ENABLED, OPEN_BIDS, WHO_GIVES = "strikes.enabled", "strikes.open_bids", "strikes.who_gives"
ACTIVE = "active"
# The notices of a strike, a ban and a lifted ban. They may name no task.
STRIKE_NOTICES = ("house_strike", "house_ban", "house_ban_lifted")


def banned(db: Session, employee_ids: Collection[UUID]) -> set[UUID]:
    """Those of them who may not bid now. One query while nobody among them has a ban."""
    if not employee_ids:
        return set()
    rows = db.execute(
        select(BiddingBan.company_id, BiddingBan.employee_id).where(
            BiddingBan.employee_id.in_(set(employee_ids)), BiddingBan.lifted_at.is_(None)
        )
    ).all()
    in_use = {
        company_id: auction_settings.values_for(db, company_id)[ENABLED]
        for company_id in {row.company_id for row in rows}
    }
    return {row.employee_id for row in rows if in_use[row.company_id]}


def may_bid(values: Mapping[str, Any]) -> ColumnElement[bool]:
    """SQL condition on ``Employee``: no ban. ``values`` are the rules of any task or house."""
    if not values[ENABLED]:
        return true()
    return ~(
        exists()
        .where(BiddingBan.employee_id == Employee.id, BiddingBan.lifted_at.is_(None))
        .correlate(Employee)
    )


def set_aside(db: Session, bids: Iterable[HouseBid], values: Mapping[str, Any]) -> set[UUID]:
    """The bids among these that cannot be chosen now, because of who sent them."""
    bids = list(bids)
    if not values[ENABLED] or values[OPEN_BIDS] != "set_aside":
        return set()
    out = banned(db, {bid.employee_id for bid in bids})
    return {bid.id for bid in bids if bid.employee_id in out}


def strike_counts(db: Session, company_id: UUID, employee_ids: Collection[UUID]) -> dict[UUID, int]:
    """Active strikes of each, over every house. People without one are left out."""
    if not employee_ids:
        return {}
    return {
        employee_id: count
        for employee_id, count in db.execute(
            select(HouseStrike.employee_id, func.count())
            .where(
                HouseStrike.company_id == company_id,
                HouseStrike.employee_id.in_(set(employee_ids)),
                HouseStrike.state == ACTIVE,
            )
            .group_by(HouseStrike.employee_id)
        )
    }
