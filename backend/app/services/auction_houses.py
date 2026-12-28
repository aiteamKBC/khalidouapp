"""Auction houses: the house list, their teams and managers, and team crests (spec 023, M1).

Functions flush and never commit; the route commits once.
"""

from collections.abc import Collection, Iterable, Mapping, Sequence
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import and_, case, exists, func, or_, select
from sqlalchemy.orm import Session

from app.application.ports.runtime import RequestMetadata
from app.core.exceptions import ApiError
from app.domain.auction_houses.arms import COLORS, SHAPES, Arms, assign_arms
from app.domain.auction_houses.catalogue import MEANINGS
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseManager,
    AuctionHouseTeam,
    Company,
    Employee,
    Task,
    TaskAcceptanceStep,
    Team,
    TeamArms,
    TeamMember,
    TeamOwner,
)
from app.models.admin_user import HOUSE_ONLY
from app.schemas.auction_houses import ArmsUpdate, HouseCreate, HouseUpdate, Name
from app.services.auction_accounts import managers_not_linked, unlinked_managers
from app.services.auction_manager_accounts import manager_accounts
from app.services.auction_round_common import house_counts
from app.services.auction_scope import (
    get_managed_house,
    in_use,
    is_house_admin,
    managed_house,
    require_house_admin,
)
from app.services.audit import record_audit_log

TeamCrests = Mapping[UUID, Arms]


def house_name(house: AuctionHouse) -> dict[str, str]:
    return {"en": house.name_en or "", "ar": house.name_ar or ""}


def house_label(house: AuctionHouse) -> str:
    """One name for messages and the audit log."""
    return house.name_en or house.name_ar or ""


# ---- crests and people -----------------------------------------------------------------


def _saved_arms(db: Session, company_id: UUID) -> dict[UUID, Arms]:
    rows = db.execute(
        select(TeamArms.team_id, TeamArms.color, TeamArms.shape).where(
            TeamArms.company_id == company_id
        )
    )
    return {team_id: (color, shape) for team_id, color, shape in rows}


def _team_ids(db: Session, company_id: UUID) -> list[UUID]:
    """Every team, oldest first. Defaults depend on this order, so archived teams count too."""
    return list(
        db.scalars(
            select(Team.id).where(Team.company_id == company_id).order_by(Team.created_at, Team.id)
        )
    )


def arms_by_team(db: Session, company_id: UUID) -> dict[UUID, Arms]:
    return assign_arms(_team_ids(db, company_id), _saved_arms(db, company_id))


def _arms(pair: Arms | None) -> dict[str, str] | None:
    return {"color": pair[0], "shape": pair[1]} if pair else None


def _teams(
    db: Session, company_id: UUID, crests: TeamCrests, only: Collection[UUID] | None = None
) -> list[dict[str, Any]]:
    """``Team`` rows for the active teams, by name. ``only`` narrows them."""
    if only is not None and not only:
        return []
    query = (
        select(Team.id, Team.name, func.count(Employee.id))
        .outerjoin(TeamMember, and_(TeamMember.team_id == Team.id, TeamMember.status == "active"))
        .outerjoin(
            Employee, and_(Employee.id == TeamMember.employee_id, Employee.status == "active")
        )
        .where(Team.company_id == company_id, Team.status == "active")
        .group_by(Team.id, Team.name)
        .order_by(Team.name, Team.id)
    )
    if only is not None:
        query = query.where(Team.id.in_(only))
    return [
        {"id": str(team_id), "name": name, "arms": _arms(crests[team_id]), "member_count": members}
        for team_id, name, members in db.execute(query)
        if team_id in crests  # a team created a moment ago shows from the next read
    ]


def teams_by_name(db: Session, company_id: UUID, team_ids: Collection[UUID]) -> list[dict[str, Any]]:
    """``Team`` rows for these teams, without the ones that are no longer active."""
    if not team_ids:
        return []
    return _teams(db, company_id, arms_by_team(db, company_id), team_ids)


def badges(
    db: Session, houses: Sequence[AuctionHouse], *, crests: TeamCrests | None = None
) -> dict[UUID, dict[str, Any]]:
    """``HouseBadge`` by house id. The houses belong to one company."""
    if not houses:
        return {}
    company_id = houses[0].company_id
    linked = {
        house.id: set() if house.everyone else {link.team_id for link in house.team_links}
        for house in houses
    }
    wanted = set().union(*linked.values())
    if wanted and crests is None:
        crests = arms_by_team(db, company_id)
    teams = _teams(db, company_id, crests or {}, wanted)
    return {
        house.id: {
            "id": str(house.id),
            "name": house_name(house),
            "everyone": house.everyone,
            "teams": [team for team in teams if UUID(team["id"]) in linked[house.id]],
        }
        for house in houses
    }


def people(
    db: Session,
    company_id: UUID,
    *,
    employee_ids: Iterable[UUID] = (),
    admin_ids: Iterable[UUID] = (),
    crests: TeamCrests | None = None,
) -> dict[tuple[str, UUID], dict[str, Any]]:
    """``Person`` by ("employee" | "admin", id). Ids of another company are left out."""
    employee_ids, admin_ids = set(employee_ids), set(admin_ids)
    # (kind, id) -> name, picture, and the employee whose team colours the initials.
    found: dict[tuple[str, UUID], tuple[str, str | None, UUID | None]] = {}
    if employee_ids:
        for person_id, name, picture in db.execute(
            select(Employee.id, Employee.name, Employee.avatar_url).where(
                Employee.company_id == company_id, Employee.id.in_(employee_ids)
            )
        ):
            found["employee", person_id] = (name, picture, person_id)
    if admin_ids:
        for person_id, name, picture, employee_id, employee_picture in db.execute(
            select(
                AdminUser.id,
                # A house-only account has no profile of its own: it is the employee.
                case(
                    (AdminUser.status == HOUSE_ONLY, func.coalesce(Employee.name, AdminUser.name)),
                    else_=AdminUser.name,
                ),
                AdminUser.avatar_url,
                AdminUser.employee_id,
                Employee.avatar_url,
            )
            .outerjoin(Employee, Employee.id == AdminUser.employee_id)
            .where(AdminUser.company_id == company_id, AdminUser.id.in_(admin_ids))
        ):
            found["admin", person_id] = (name, picture or employee_picture, employee_id)

    team_of: dict[UUID, UUID] = {}
    tracked = {employee_id for _, _, employee_id in found.values() if employee_id}
    if tracked:
        for employee_id, team_id in db.execute(
            select(TeamMember.employee_id, Team.id)
            .join(Team, Team.id == TeamMember.team_id)
            .where(
                TeamMember.employee_id.in_(tracked),
                TeamMember.status == "active",
                Team.company_id == company_id,
                Team.status == "active",
            )
            .order_by(Team.name, Team.id)
        ):
            team_of.setdefault(employee_id, team_id)
    if team_of and crests is None:
        crests = arms_by_team(db, company_id)

    result = {}
    for (kind, person_id), (name, picture, employee_id) in found.items():
        team_id = team_of.get(employee_id) if employee_id else None
        result[kind, person_id] = {
            "id": str(person_id),
            "kind": kind,
            "name": name,
            "avatar_url": picture,
            "team_id": str(team_id) if team_id else None,
            "arms": _arms(crests.get(team_id)) if team_id and crests else None,
        }
    return result


def save_arms(
    db: Session,
    admin: AdminUser,
    team_id: UUID,
    data: ArmsUpdate,
    *,
    request: RequestMetadata | None = None,
) -> dict[str, Any]:
    require_house_admin(admin)
    if data.color not in COLORS or data.shape not in SHAPES:
        raise ApiError("INVALID_CREST", "Choose a colour and a shape from the list.", 422)
    company_id = admin.company_id
    # One crest change at a time per company, so two teams cannot take the same pair.
    db.execute(select(Company.id).where(Company.id == company_id).with_for_update(key_share=True))
    team = db.scalar(
        select(Team).where(
            Team.id == team_id, Team.company_id == company_id, Team.status == "active"
        )
    )
    if team is None:
        raise ApiError("TEAM_NOT_FOUND", "This team was not found.", 404)

    order, saved = _team_ids(db, company_id), _saved_arms(db, company_id)
    shown = assign_arms(order, saved)
    pair = (data.color, data.shape)
    holder = next((other for other in order if other != team_id and shown[other] == pair), None)
    if holder is not None:
        name = db.scalar(select(Team.name).where(Team.id == holder))
        raise ApiError(
            "CREST_TAKEN",
            f"{name} already uses this colour and shape. Choose another pair.",
            409,
            {"team_name": name},
        )

    row = db.scalar(select(TeamArms).where(TeamArms.team_id == team_id))
    if row is None:
        row = TeamArms(company_id=company_id, team_id=team_id)
        db.add(row)
    row.color, row.shape = pair
    db.flush()  # frees this team's old pair before other teams' are saved

    chosen = {**saved, team_id: pair}
    after = assign_arms(order, chosen)
    if any(after[other] != shown[other] for other in order if other != team_id):
        # This choice would shift other teams' defaults, so save what they show today.
        taken = set(chosen.values())
        for other in order:
            # Past 80 teams crests repeat, and a repeated pair cannot be saved twice.
            if other not in chosen and shown[other] not in taken:
                chosen[other] = shown[other]
                taken.add(shown[other])
                color, shape = shown[other]
                db.add(TeamArms(company_id=company_id, team_id=other, color=color, shape=shape))

    record_audit_log(
        db, admin, "crest_updated", "team",
        entity_id=team.id, entity_name=team.name,
        details={"color": data.color, "shape": data.shape}, request=request,
    )
    db.flush()
    return _teams(db, company_id, {team_id: pair}, {team_id})[0]


# ---- houses ----------------------------------------------------------------------------


def _rounds(
    db: Session, company_id: UUID, houses: Sequence[AuctionHouse]
) -> dict[UUID, dict[str, Any]]:
    """The live auctions of each house, counted by the house's own "closing soon" rule."""
    # Imported here because the settings service uses the names and badges above.
    from app.services.auction_settings import values_for_houses

    values = values_for_houses(db, company_id, [house.id for house in houses])
    hours = {house_id: own["auction.closing_soon_hours"] for house_id, own in values.items()}
    counts = house_counts(db, hours, datetime.now(UTC))
    return {house_id: {**counts[house_id], "hours": hours[house_id]} for house_id in hours}


def house_cards(
    db: Session,
    admin: AdminUser,
    houses: Sequence[AuctionHouse],
    rounds: Mapping[UUID, Mapping[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """``HouseCard`` for each house, with the same number of queries for one house or many."""
    if not houses:
        return []
    if rounds is None:
        rounds = _rounds(db, admin.company_id, houses)
    # Imported here because the lots service reads the rules, which use the names and badges above.
    from app.services.auction_lots import not_settled

    company_id = admin.company_id
    crests = arms_by_team(db, company_id)
    badge = badges(db, houses, crests=crests)
    manager_ids = {link.admin_user_id for house in houses for link in house.manager_links}
    active_ids = set(
        db.scalars(
            select(AdminUser.id).where(AdminUser.id.in_(manager_ids), in_use())
        )
    )
    behind = {
        account_id: (str(employee_id) if employee_id else None, status != HOUSE_ONLY)
        for account_id, employee_id, status in db.execute(
            select(AdminUser.id, AdminUser.employee_id, AdminUser.status).where(
                AdminUser.id.in_(active_ids)
            )
        )
    }
    managers = people(db, company_id, admin_ids=active_ids, crests=crests)
    counts = {house.id: dict.fromkeys(MEANINGS, 0) for house in houses}
    for house_id, meaning, total in db.execute(
        select(Task.house_id, Task.stage, func.count())
        .where(
            Task.company_id == company_id,
            Task.house_id.in_(list(counts)),
            Task.status == "active",
            not_settled(),
        )
        .group_by(Task.house_id, Task.stage)
    ):
        if meaning in counts[house_id]:
            counts[house_id][meaning] = total
    company_wide = is_house_admin(admin)
    cards = []
    for house in houses:
        named = {link.admin_user_id for link in house.manager_links}
        cards.append(
            {
                **badge[house.id],
                "status": house.status,
                "managers": sorted(
                    (
                        {
                            **person,
                            "employee_id": behind[person_id][0],
                            "has_account": behind[person_id][1],
                        }
                        for (_, person_id), person in managers.items()
                        if person_id in named
                    ),
                    key=lambda person: (person["name"], person["id"]),
                ),
                "can_manage": company_wide or admin.id in named,
                "counts": counts[house.id],
                "open_auctions": rounds[house.id]["open"],
                "waiting_decisions": rounds[house.id]["waiting"],
                "next_close": rounds[house.id]["next_close"],
                "closing_soon_hours": rounds[house.id]["hours"],
            }
        )
    return cards


def house_card(db: Session, admin: AdminUser, house: AuctionHouse) -> dict[str, Any]:
    return house_cards(db, admin, [house])[0]


def count_houses(db: Session, admin: AdminUser) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(AuctionHouse)
            .where(managed_house(admin), AuctionHouse.status == "active")
        )
        or 0
    )


def sees_reviews(db: Session, admin: AdminUser) -> bool:
    """Runs a house, or is or was a named acceptor somewhere, so the review queue is theirs to open."""
    if is_house_admin(admin) or count_houses(db, admin):
        return True
    return bool(
        db.scalar(
            select(
                exists().where(
                    TaskAcceptanceStep.company_id == admin.company_id,
                    TaskAcceptanceStep.admin_user_id == admin.id,
                )
            )
        )
    )


def list_houses(db: Session, admin: AdminUser, status: str) -> dict[str, Any]:
    # Imported here because the points service uses the names and badges above.
    from app.services.auction_points import points_this_month

    houses = db.scalars(
        select(AuctionHouse)
        .where(managed_house(admin), AuctionHouse.status == status)
        .order_by(AuctionHouse.created_at, AuctionHouse.id)
    ).all()
    rounds = _rounds(db, admin.company_id, houses)
    return {
        "summary": {
            "open_auctions": sum(one["open"] for one in rounds.values()),
            "closing_soon": sum(one["closing_soon"] for one in rounds.values()),
            "points_this_month": points_this_month(db, admin, [house.id for house in houses]),
        },
        "houses": house_cards(db, admin, houses, rounds),
    }


def _set_name(house: AuctionHouse, name: Name) -> None:
    house.name_en, house.name_ar = name.en or None, name.ar or None


def _set_teams(db: Session, house: AuctionHouse, team_ids: Iterable[UUID]) -> None:
    wanted = list(dict.fromkeys(team_ids))
    found = set(
        db.scalars(
            select(Team.id).where(
                Team.company_id == house.company_id, Team.status == "active", Team.id.in_(wanted)
            )
        )
    )
    if len(found) != len(wanted):
        raise ApiError(
            "INVALID_TEAM", "One of these teams is no longer active. Reload and choose again.", 422
        )
    kept = {link.team_id: link for link in house.team_links}
    house.team_links = [kept.get(item) or AuctionHouseTeam(team_id=item) for item in wanted]


def _set_managers(
    db: Session,
    house: AuctionHouse,
    employee_ids: Iterable[UUID],
    kept_account_ids: Collection[UUID] = (),
) -> None:
    """``employee_ids``: everyone who manages the house from now on. ``kept_account_ids``: managers
    from before whose account is linked to nobody. New ones cannot be chosen that way."""
    kept = {link.admin_user_id: link for link in house.manager_links}
    unlinked = (
        set(
            db.scalars(
                select(AdminUser.id).where(
                    AdminUser.id.in_(set(kept) & set(kept_account_ids)),
                    AdminUser.status == "active",
                    AdminUser.employee_id.is_(None),
                )
            )
        )
        if kept_account_ids
        else set()
    )
    if unlinked != set(kept_account_ids):
        raise ApiError(
            "INVALID_MANAGER", "Managers are chosen from the employees. Reload and choose again.", 422
        )
    accounts = manager_accounts(db, house.company_id, employee_ids)
    wanted = list(dict.fromkeys([*(one.id for one in accounts.values()), *unlinked]))
    if not wanted:
        raise ApiError("MANAGER_REQUIRED", "A house needs at least one manager.", 422)
    house.manager_links = [
        kept.get(item) or AuctionHouseManager(admin_user_id=item) for item in wanted
    ]


def _check_linked(db: Session, house: AuctionHouse, before: Collection[UUID]) -> None:
    """Where managers may bid, a new manager has to be somebody the rules can recognise."""
    # Imported here because the settings service uses the names and badges above.
    from app.services.auction_settings import MANAGERS_BID, values_for

    if not values_for(db, house.company_id, house_id=house.id)[MANAGERS_BID]:
        return
    unlinked = unlinked_managers(db, house.company_id, [house.id]).get(house.id, [])
    added = [account for account in unlinked if account.id not in before]
    if added:
        raise managers_not_linked(added, "manager_ids")


def _audit(
    db: Session,
    admin: AdminUser,
    action: str,
    house: AuctionHouse,
    fields: Collection[str],
    request: RequestMetadata | None,
) -> None:
    record_audit_log(
        db, admin, action, "auction_house",
        entity_id=house.id, entity_name=house_label(house),
        details={
            "fields": sorted(fields),
            "status": house.status,
            "everyone": house.everyone,
            "team_ids": [str(link.team_id) for link in house.team_links],
            "manager_ids": [str(link.admin_user_id) for link in house.manager_links],
        },
        request=request,
    )


def create_house(
    db: Session, admin: AdminUser, data: HouseCreate, *, request: RequestMetadata | None = None
) -> AuctionHouse:
    require_house_admin(admin)
    house = AuctionHouse(
        company_id=admin.company_id,
        everyone=data.everyone,
        status="active",
        created_by_admin_id=admin.id,
        team_links=[],
        manager_links=[],
    )
    _set_name(house, data.name)
    # A house open to everyone needs no team list: teams created later are in it too.
    if not data.everyone:
        _set_teams(db, house, data.team_ids)
    _set_managers(db, house, data.manager_ids)
    db.add(house)
    db.flush()
    _check_linked(db, house, set())
    _audit(db, admin, "created", house, data.model_fields_set, request)
    db.flush()
    return house


def update_house(
    db: Session,
    admin: AdminUser,
    house_id: UUID,
    data: HouseUpdate,
    *,
    request: RequestMetadata | None = None,
) -> AuctionHouse:
    # Scope first: someone else's house answers 404, not "admins only".
    get_managed_house(db, admin, house_id)
    require_house_admin(admin)
    house = db.scalars(
        select(AuctionHouse)
        .where(AuctionHouse.id == house_id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    ).one()
    if data.name is not None:
        _set_name(house, data.name)
    if data.everyone is not None:
        house.everyone = data.everyone
    if house.everyone:
        if data.team_ids and data.everyone is None:
            raise ApiError(
                "HOUSE_OPEN_TO_EVERYONE",
                "This house is open to everyone. Turn that off to choose teams.",
                422,
            )
        house.team_links = []
    elif data.team_ids is not None:
        _set_teams(db, house, data.team_ids)
    if not house.everyone and not house.team_links:
        raise ApiError(
            "HOUSE_NEEDS_TEAM", "Choose at least one team, or open the house to everyone.", 422
        )
    if data.manager_ids is not None:
        before = {link.admin_user_id for link in house.manager_links}
        _set_managers(db, house, data.manager_ids, data.unlinked_manager_ids)
        db.flush()
        _check_linked(db, house, before)
    if data.status is not None:
        house.status = data.status
    changed = {field for field in data.model_fields_set if getattr(data, field) is not None}
    if changed:
        _audit(db, admin, "updated", house, changed, request)
    db.flush()
    return house


def directory(db: Session, admin: AdminUser) -> dict[str, Any]:
    """Who can be chosen. A manager gets only the people and teams of the houses they run."""
    company_id = admin.company_id
    team_ids: set[UUID] | None = None
    manager_ids: set[UUID] | None = None
    if not is_house_admin(admin):
        houses = db.scalars(select(AuctionHouse).where(managed_house(admin))).all()
        manager_ids = {link.admin_user_id for house in houses for link in house.manager_links}
        # A house open to everyone includes every team.
        if not any(house.everyone for house in houses):
            team_ids = {link.team_id for house in houses for link in house.team_links}

    crests = arms_by_team(db, company_id)
    # A house-only account is left out: its employee is on the other list.
    admins = select(AdminUser.id).where(
        AdminUser.company_id == company_id, AdminUser.status == "active"
    )
    if manager_ids is not None:
        admins = admins.where(AdminUser.id.in_(manager_ids))
    employees = select(Employee.id).where(
        Employee.company_id == company_id, Employee.status == "active"
    )
    if team_ids is not None:
        employees = employees.where(
            Employee.id.in_(
                select(TeamMember.employee_id)
                .join(Team, Team.id == TeamMember.team_id)
                .where(
                    Team.id.in_(team_ids), Team.status == "active", TeamMember.status == "active"
                )
            )
        )
    found = people(
        db,
        company_id,
        employee_ids=db.scalars(employees),
        admin_ids=db.scalars(admins),
        crests=crests,
    )
    account = (
        select(AdminUser.id)
        .where(
            AdminUser.company_id == company_id,
            AdminUser.status == "active",
            or_(
                AdminUser.employee_id == Employee.id,
                and_(
                    AdminUser.employee_id.is_(None),
                    func.lower(AdminUser.email) == func.lower(Employee.email),
                ),
            ),
        )
        .exists()
    )
    more = {
        str(person_id): {"job_title": job, "has_account": has_account}
        for person_id, job, has_account in db.execute(
            select(Employee.id, Employee.job_title, account).where(
                Employee.id.in_([one for kind, one in found if kind == "employee"])
            )
        )
    }
    for person in found.values():
        person.update(more.get(person["id"], {}))
    by_name = sorted(found.values(), key=lambda person: (person["name"].casefold(), person["id"]))
    return {
        "teams": _teams(db, company_id, crests, team_ids),
        "admins": [person for person in by_name if person["kind"] == "admin"],
        "employees": [person for person in by_name if person["kind"] == "employee"],
        "leaders": _leaders(db, company_id, team_ids),
    }


def _leaders(
    db: Session, company_id: UUID, team_ids: Collection[UUID] | None
) -> list[dict[str, str]]:
    """The team leaders set in Khaliduo, as employees: suggested first when managers are chosen."""
    query = (
        select(TeamOwner.team_id, Employee.id)
        .join(Team, Team.id == TeamOwner.team_id)
        .join(AdminUser, AdminUser.id == TeamOwner.admin_user_id)
        .join(
            Employee,
            or_(
                Employee.id == AdminUser.employee_id,
                and_(
                    AdminUser.employee_id.is_(None),
                    func.lower(Employee.email) == func.lower(AdminUser.email),
                ),
            ),
        )
        .where(
            Team.company_id == company_id,
            Team.status == "active",
            AdminUser.status == "active",
            Employee.company_id == company_id,
            Employee.status == "active",
        )
        .order_by(Team.name, Employee.name, Employee.id)
    )
    if team_ids is not None:
        query = query.where(Team.id.in_(team_ids))
    return [
        {"team_id": str(team_id), "employee_id": str(employee_id)}
        for team_id, employee_id in db.execute(query)
    ]
