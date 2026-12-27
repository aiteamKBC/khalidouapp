"""Strikes as the screens read them: the strikes page, who can be given one, and a person's own.

The number of strikes is for every manager of the person. A reason is for the person, for admins,
and for the managers ``strikes.reasons_visible_to`` names. For anyone else the entry says only that
there is one and when.
"""

from collections.abc import Collection, Mapping, Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, or_, select, true
from sqlalchemy.orm import Session, aliased

from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseTeam,
    BiddingBan,
    Employee,
    HouseStrike,
    Task,
    Team,
    TeamMember,
)
from app.services import auction_houses, auction_settings
from app.services.auction_bans import ACTIVE, ENABLED, banned, strike_counts
from app.services.auction_round_common import in_utc
from app.services.auction_scope import (
    get_managed_house,
    house_members,
    is_house_admin,
    managed_house,
    require_house_admin,
)
from app.services.auction_strikes import BAN_AT, REASON_REQUIRED, gives, had_work, rules
from app.services.auction_task_common import badge, person


def _takes_part_in(houses: Collection[AuctionHouse]) -> ColumnElement[bool]:
    """SQL condition on ``Employee``: active and a member of at least one of these houses."""
    if any(house.everyone for house in houses):
        return Employee.status == "active"
    return and_(
        Employee.status == "active",
        exists()
        .where(
            AuctionHouseTeam.house_id.in_([house.id for house in houses]),
            AuctionHouseTeam.team_id == TeamMember.team_id,
            Team.id == TeamMember.team_id,
            Team.status == "active",
            TeamMember.employee_id == Employee.id,
            TeamMember.status == "active",
        )
        .correlate(Employee),
    )


# ---- one strike ----------------------------------------------------------------------


def _strikes(db: Session, company_id: UUID, employee_ids: Collection[UUID]) -> dict[UUID, list[Any]]:
    """The active ones of each person, newest first."""
    found: dict[UUID, list[Any]] = {}
    if employee_ids:
        for row in db.execute(
            select(HouseStrike, AdminUser.name.label("by"), Task.name.label("title"))
            .join(AdminUser, AdminUser.id == HouseStrike.given_by_admin_id)
            .outerjoin(Task, Task.id == HouseStrike.task_id)
            .where(
                HouseStrike.company_id == company_id,
                HouseStrike.employee_id.in_(employee_ids),
                HouseStrike.state == ACTIVE,
            )
            .order_by(HouseStrike.created_at.desc(), HouseStrike.id)
        ):
            found.setdefault(row.HouseStrike.employee_id, []).append(row)
    return found


def _badges(
    db: Session, company_id: UUID, house_ids: Collection[UUID]
) -> dict[UUID, dict[str, Any]]:
    if not house_ids:
        return {}
    houses = db.scalars(
        select(AuctionHouse).where(
            AuctionHouse.company_id == company_id, AuctionHouse.id.in_(house_ids)
        )
    ).all()
    return {
        house_id: badge(value) for house_id, value in auction_houses.badges(db, houses).items()
    }


def _strike(
    row: Any, houses: Mapping[UUID, Mapping[str, Any]], *, hidden: bool = False, task: bool = True
) -> dict[str, Any]:
    strike = row.HouseStrike
    return {
        "id": str(strike.id),
        "house": None if hidden else houses.get(strike.house_id),
        "task": {"id": str(strike.task_id), "title": row.title}
        if task and not hidden and strike.task_id is not None
        else None,
        "reason": None if hidden else strike.reason,
        "reason_hidden": hidden,
        "by": None if hidden else row.by,
        "at": in_utc(strike.created_at).isoformat(),
    }


# ---- the strikes page ----------------------------------------------------------------


def _bans(db: Session, company_id: UUID, employee_ids: Collection[UUID]) -> dict[UUID, Any]:
    """Since when. The caller has checked that strikes are in use."""
    if not employee_ids:
        return {}
    return {
        employee_id: in_utc(since)
        for employee_id, since in db.execute(
            select(BiddingBan.employee_id, BiddingBan.created_at).where(
                BiddingBan.company_id == company_id,
                BiddingBan.employee_id.in_(employee_ids),
                BiddingBan.lifted_at.is_(None),
            )
        )
    }


def board(db: Session, admin: AdminUser) -> dict[str, Any]:
    """``StrikeBoard``. The number of queries does not grow with people or houses."""
    values = rules(db, admin)
    company_id, is_admin = admin.company_id, is_house_admin(admin)
    houses = db.scalars(
        select(AuctionHouse).where(managed_house(admin)).order_by(AuctionHouse.created_at)
    ).all()
    managed = {house.id for house in houses}
    active = [house for house in houses if house.status == "active"]
    strike = aliased(HouseStrike)
    theirs = or_(
        _takes_part_in(active),
        # Someone who left the house is still there for the managers who gave the strike.
        exists()
        .where(
            strike.employee_id == Employee.id,
            strike.state == ACTIVE,
            strike.house_id.in_(managed),
        )
        .correlate(Employee),
    )
    employee_ids = set(
        db.scalars(
            select(Employee.id).where(
                Employee.company_id == company_id,
                true() if is_admin else theirs,
                or_(
                    exists()
                    .where(HouseStrike.employee_id == Employee.id, HouseStrike.state == ACTIVE)
                    .correlate(Employee),
                    exists()
                    .where(BiddingBan.employee_id == Employee.id, BiddingBan.lifted_at.is_(None))
                    .correlate(Employee),
                ),
            )
        )
    )
    strikes = _strikes(db, company_id, employee_ids)
    since = _bans(db, company_id, employee_ids)
    people = auction_houses.people(db, company_id, employee_ids=employee_ids)
    gives_in = active if gives(admin, values) else []
    members = (
        set(
            db.scalars(
                select(Employee.id).where(
                    Employee.company_id == company_id,
                    Employee.id.in_(employee_ids),
                    _takes_part_in(gives_in),
                )
            )
        )
        if employee_ids and gives_in
        else set()
    )
    badges = _badges(
        db,
        company_id,
        {row.HouseStrike.house_id for own in strikes.values() for row in own}
        | {house.id for house in gives_in},
    )
    every_reason = is_admin or values["strikes.reasons_visible_to"] == "managers"

    def shown(employee_id: UUID) -> dict[str, Any]:
        own, is_you = strikes.get(employee_id, []), employee_id == admin.employee_id
        is_banned = employee_id in since
        return {
            "person": person(people[("employee", employee_id)]),
            "count": len(own),
            "banned_since": since[employee_id].isoformat() if is_banned else None,
            "strikes": [
                _strike(
                    row,
                    badges,
                    hidden=not (every_reason or is_you or row.HouseStrike.house_id in managed),
                )
                for row in own
            ],
            "can": {
                "strike": employee_id in members and not is_banned and not is_you,
                "lift": is_admin and is_banned and not is_you,
                "cancel": is_admin and not is_banned and not is_you,
            },
        }

    def by_name(one: Mapping[str, Any]) -> tuple[str, str]:
        return one["person"]["name"].casefold(), one["person"]["id"]

    listed = sorted(
        (shown(one) for one in employee_ids if ("employee", one) in people), key=by_name
    )
    return {
        "rules": {"ban_at": values[BAN_AT], "reason_required": values[REASON_REQUIRED]},
        "give_in": [badges[house.id] for house in gives_in],
        "banned": sorted(
            (one for one in listed if one["banned_since"]),
            key=lambda one: one["banned_since"],
            reverse=True,
        ),
        "marked": sorted(
            (one for one in listed if not one["banned_since"]), key=lambda one: -one["count"]
        ),
    }


def people_of(db: Session, admin: AdminUser, house_id: UUID) -> list[dict[str, Any]]:
    """``StrikePeople``: who can be given a strike in this house."""
    values = rules(db, admin)
    if not gives(admin, values):
        require_house_admin(admin)
    house = get_managed_house(db, admin, house_id)
    member_ids: Sequence[UUID] = [
        one
        for one in db.scalars(
            select(Employee.id).where(house_members(house)).order_by(Employee.name, Employee.id)
        )
        if one != admin.employee_id
    ]
    people = auction_houses.people(db, admin.company_id, employee_ids=member_ids)
    counts = strike_counts(db, admin.company_id, member_ids)
    out = banned(db, member_ids)
    return [
        {
            "person": person(people[("employee", one)]),
            "count": counts.get(one, 0),
            "banned": one in out,
        }
        for one in member_ids
        if ("employee", one) in people
    ]


def sees_strikes(db: Session, admin: AdminUser) -> bool:
    """Runs a house, in a company that uses strikes."""
    if not is_house_admin(admin) and not auction_houses.count_houses(db, admin):
        return False
    return bool(auction_settings.values_for(db, admin.company_id)[ENABLED])


# ---- the person's own ----------------------------------------------------------------


def standing(db: Session, employee: Employee) -> dict[str, Any] | None:
    """``Standing``. Two queries for someone without a strike, who is almost everyone."""
    own = _strikes(db, employee.company_id, [employee.id]).get(employee.id, [])
    since = _bans(db, employee.company_id, [employee.id]).get(employee.id)
    if not own and since is None:
        return None
    values = auction_settings.values_for(db, employee.company_id)
    if not values[ENABLED]:
        return None
    houses = _badges(db, employee.company_id, {row.HouseStrike.house_id for row in own})
    # A task they never worked on is somebody else's, and so is its title.
    known = had_work(
        db, employee.id, {row.HouseStrike.task_id for row in own if row.HouseStrike.task_id}
    )
    return {
        "count": len(own),
        "ban_at": values[BAN_AT],
        "banned_since": since.isoformat() if since else None,
        "strikes": [_strike(row, houses, task=row.HouseStrike.task_id in known) for row in own],
    }
