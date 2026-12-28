"""Which houses a reader may compare people in (contract-m7.md, "Who sees what").

Managers see their houses and admins every house, whatever the settings say. Everyone else sees a
house only when its setting shows it. Houses kept from the reader are in no total, only counted.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import AdminUser, AuctionHouse, Employee, TaskPointEntry
from app.services import auction_houses, auction_settings
from app.services.auction_labels import house_name
from app.services.auction_scope import is_house_admin, managed_house, member_house
from app.services.auction_task_common import Actor, badge

LEADERBOARD, EVERYONE, OWN = "leaderboard", "statistics", "own statistics"
_SHOWN_BY: dict[str, tuple[str, Any]] = {
    LEADERBOARD: ("leaderboard.visible_to", "everyone"),
    EVERYONE: ("statistics.visible_to", "everyone"),
    OWN: ("statistics.own", True),
}


def shows(values: Mapping[str, Any], what: str) -> bool:
    key, wanted = _SHOWN_BY[what]
    return values[key] == wanted


@dataclass(frozen=True)
class Scope:
    houses: Sequence[AuctionHouse]  # by name
    left_out: int
    together: bool  # may see all of them as one
    values: Mapping[UUID, Mapping[str, Any]]
    company: Mapping[str, Any]


@dataclass(frozen=True)
class Chosen:
    """What one page is about. ``house_id`` None: every house of the scope together."""

    scope: Scope
    house_id: UUID | None
    houses: Sequence[AuctionHouse]

    @property
    def ids(self) -> list[UUID]:
        return [house.id for house in self.houses]

    @property
    def rules(self) -> Mapping[str, Any]:
        """One house, chosen or the only one there is: its own values. Else the company's."""
        if self.house_id is not None:
            return self.scope.values[self.house_id]
        if len(self.houses) == 1:
            return self.scope.values[self.houses[0].id]
        return self.scope.company


def has_points(employee: Employee) -> ColumnElement[bool]:
    """SQL condition on ``AuctionHouse``: this person got points in it."""
    return and_(
        AuctionHouse.company_id == employee.company_id,
        exists()
        .where(
            TaskPointEntry.house_id == AuctionHouse.id,
            TaskPointEntry.employee_id == employee.id,
        )
        .correlate(AuctionHouse),
    )


def _candidates(db: Session, reader: Actor) -> tuple[Sequence[AuctionHouse], set[UUID]]:
    """Houses with something to show, and the ones this account runs."""
    if isinstance(reader, Employee):
        statement = select(AuctionHouse).where(or_(member_house(reader), has_points(reader)))
    else:
        earned = exists().where(TaskPointEntry.house_id == AuctionHouse.id).correlate(AuctionHouse)
        statement = select(AuctionHouse).where(or_(AuctionHouse.status == "active", earned))
    houses = db.scalars(statement.where(AuctionHouse.company_id == reader.company_id)).all()
    if isinstance(reader, Employee) or not houses:
        return houses, set()
    if is_house_admin(reader):
        return houses, {house.id for house in houses}
    return houses, set(db.scalars(select(AuctionHouse.id).where(managed_house(reader))))


def scope(db: Session, reader: Actor, what: str) -> Scope:
    houses, runs = _candidates(db, reader)
    company = auction_settings.values_for(db, reader.company_id)
    values = auction_settings.values_for_houses(
        db, reader.company_id, [house.id for house in houses]
    )
    # An account that runs no house is no manager, so what is shown to everyone is not for it.
    outside = isinstance(reader, AdminUser) and not runs
    seen = [
        house
        for house in houses
        if house.id in runs or (not outside and shows(values[house.id], what))
    ]
    return Scope(
        houses=sorted(seen, key=lambda house: (house_name(house).casefold(), str(house.id))),
        left_out=len(houses) - len(seen),
        together=isinstance(reader, AdminUser) or what == OWN or shows(company, what),
        values=values,
        company=company,
    )


def choose(scope_: Scope, reader: Actor, house_id: UUID | None) -> Chosen:
    """The house asked for. Someone who may not see them all together starts with the first."""
    if house_id is None:
        if not scope_.houses and isinstance(reader, Employee):
            raise ApiError("NOT_FOUND", "Not found.", 404)
        if scope_.together or not scope_.houses:
            return Chosen(scope_, None, scope_.houses)
        house_id = scope_.houses[0].id
    houses = [house for house in scope_.houses if house.id == house_id]
    if not houses:
        raise ApiError("HOUSE_NOT_FOUND", "This house was not found.", 404)
    return Chosen(scope_, house_id, houses)


def house_badges(db: Session, scope_: Scope) -> list[dict[str, Any]]:
    badges = auction_houses.badges(db, scope_.houses)
    return [badge(badges[house.id]) for house in scope_.houses]


def open_houses(scope_: Scope, houses: Collection[AuctionHouse]) -> set[UUID]:
    """Of these houses of an employee, the ones where they may read everyone's points anyway."""
    return {
        house.id
        for house in houses
        if shows(scope_.values[house.id], LEADERBOARD) or shows(scope_.values[house.id], EVERYONE)
    }


# ---- the menu ------------------------------------------------------------------------


def status_of(
    db: Session, employee: Employee, with_work: ColumnElement[bool]
) -> tuple[int, dict[str, bool]]:
    """How many houses this person takes part in or has work in (``with_work``), and which pages of
    ``EmployeeStatus`` they may open. The tracker asks often: one query for the houses, which were
    counted anyway, and one for their rules."""
    compared = or_(member_house(employee), has_points(employee))
    rows = db.execute(
        select(AuctionHouse.id, with_work.label("counted"), compared.label("compared")).where(
            AuctionHouse.company_id == employee.company_id, or_(with_work, compared)
        )
    ).all()
    values = auction_settings.values_for_houses(
        db, employee.company_id, [row.id for row in rows if row.compared]
    ).values()
    everyone = any(shows(own, EVERYONE) for own in values)
    return sum(bool(row.counted) for row in rows), {
        "leaderboard": any(shows(own, LEADERBOARD) for own in values),
        "statistics": everyone or any(shows(own, OWN) for own in values),
        "statistics_all": everyone,
    }
