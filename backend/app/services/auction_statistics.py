"""Statistics (contract-m7.md): each person beside the average, and what is behind it.

The sums and the bands are in ``domain/auction_houses/performance``; what is counted is in
``auction_performance_data``. An employee reads their own, and everyone's where the house shows it.
"""

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from decimal import Decimal
from fractions import Fraction
from typing import Any
from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses import performance
from app.domain.auction_houses.performance import Bands, Crowd
from app.models import AdminUser, Employee, TaskPointEntry
from app.services import auction_houses
from app.services.auction_bans import ENABLED
from app.services.auction_leaderboard import period_info
from app.services.auction_performance_data import (
    EARLIER,
    Counted,
    Measures,
    Months,
    calendar,
    every_bucket,
    first_month,
    measures,
    members,
    points,
    team_names,
)
from app.services.auction_performance_scope import (
    EVERYONE,
    OWN,
    Chosen,
    choose,
    house_badges,
    open_houses,
    scope,
)
from app.services.auction_task_common import Actor, number, person

TIMELINE = 12  # months behind one person
OVER = "statistics.average_over"


# ---- the average ---------------------------------------------------------------------


@dataclass(frozen=True)
class _Period:
    """The chosen houses in one period."""

    crowds: Mapping[UUID, Crowd]
    whole: Crowd
    members: Mapping[UUID, set[UUID]]
    by_house: bool  # each person beside the averages of their own houses
    closed: set[UUID]  # houses whose average this reader may not have

    def points(self, employee_id: UUID) -> Decimal:
        return self.whole.points.get(employee_id, Decimal(0))

    def average(self, employee_id: UUID) -> Fraction | None:
        """What this person is compared with. None also when it is not for this reader."""
        if not self.by_house:
            safe = performance.together_is_safe(self.crowds, self.closed)
            return self.whole.average if safe else None
        average, used = performance.own_average(
            employee_id,
            self.crowds,
            [house_id for house_id, people in self.members.items() if employee_id in people],
        )
        return average if used.isdisjoint(self.closed) else None


def _period(
    chosen: Chosen,
    taking_part: Mapping[UUID, set[UUID]],
    earned: Mapping[UUID, Mapping[UUID, Decimal]],
    *,
    own_only: bool,
) -> _Period:
    values = chosen.scope.values
    crowds = {
        house_id: performance.crowd(
            earned.get(house_id, {}),
            taking_part[house_id],
            everyone=values[house_id][OVER] == "everyone",
        )
        for house_id in chosen.ids
    }
    by_house = chosen.house_id is None and _average_of(chosen) == "house"
    return _Period(
        crowds=crowds,
        whole=performance.side_by_side(crowds.values())
        if by_house
        else performance.together(
            crowds.values(),
            set().union(*taking_part.values()),
            everyone=chosen.rules[OVER] == "everyone",
        ),
        members=taking_part,
        by_house=by_house,
        closed=performance.closed_houses(crowds, open_houses(chosen.scope, chosen.houses))
        if own_only
        else set(),
    )


def _average_of(chosen: Chosen) -> str:
    return chosen.scope.company["statistics.average"]


def _bands(chosen: Chosen) -> Bands:
    rules = chosen.rules
    return Bands(
        far_above=rules["statistics.far_above"],
        above=rules["statistics.above"],
        below=rules["statistics.below"],
    )


# ---- rows ----------------------------------------------------------------------------


def _measures(
    reader: Actor, chosen: Chosen, employee_id: UUID, found: Measures
) -> dict[str, int | None]:
    """Bids sent, strikes and tracked time are between a person and their managers."""
    colleague = isinstance(reader, Employee) and reader.id != employee_id
    hidden = {"strikes": colleague or not chosen.scope.company[ENABLED],
              "tracked_seconds": colleague, "bids": colleague}
    return {
        name: None if hidden.get(name) else value for name, value in vars(found).items()
    }


def _totals(period: _Period, counted: Counted, bucket: Collection[int], own: UUID | None) -> dict:
    people = {own} if own else {employee_id for employee_id, _bucket in counted.found}
    total = Measures()
    for employee_id in people:
        total.add(counted.of(employee_id, bucket))
    return {
        "points": number(period.points(own) if own else period.whole.total),
        "average": number(
            performance.shown(period.average(own) if own else period.whole.average)
        ),
        "done": total.done,
        "on_time": total.on_time,
        "with_deadline": total.with_deadline,
    }


def statistics(
    db: Session, reader: Actor, period: str | None, house_id: UUID | None, *, everyone: bool
) -> dict[str, Any]:
    """``Statistics``. ``everyone`` False: the reader's own, one row. The number of queries does
    not grow with people, houses or months."""
    company_id = reader.company_id
    own = None if everyone else reader.id
    calendar_ = calendar(db, company_id, period)
    scope_ = scope(db, reader, EVERYONE if everyone else OWN)
    chosen = choose(scope_, reader, house_id)
    all_time = calendar_.month is None
    months = Months(calendar_, 1, earlier=True) if all_time else Months(calendar_, 2)
    earned = points(db, company_id, chosen.ids, months)
    taking_part = members(db, company_id, chosen.houses)
    now = _period(
        chosen,
        taking_part,
        every_bucket(earned) if all_time else earned.get(1, {}),
        own_only=own is not None,
    )
    counted = measures(
        db, reader, chosen.ids, months,
        employee_id=own, all_strikes=chosen.house_id is None,
    )
    shown_buckets = (EARLIER, 0) if all_time else (1,)
    first = first_month(db, company_id, chosen.ids, calendar_, employee_id=own)

    listed = {own} if own else set(now.whole.points).union(*taking_part.values())
    people = auction_houses.people(db, company_id, employee_ids=listed)
    teams = team_names(db, company_id, people.values())
    bands = _bands(chosen)

    def row(employee_id: UUID) -> dict[str, Any]:
        one = people["employee", employee_id]
        average = now.average(employee_id)
        ratio = performance.ratio(now.points(employee_id), average)
        return {
            "person": person(one),
            "team": teams.get(one["team_id"]),
            "points": number(now.points(employee_id)),
            "average": number(performance.shown(average)),
            "ratio": number(performance.shown(ratio, performance.RATIO)),
            "band": performance.band(ratio, bands),
            "measures": _measures(
                reader, chosen, employee_id, counted.of(employee_id, shown_buckets)
            ),
        }

    before = None
    if not all_time and calendar_.last > first:
        past = _period(chosen, taking_part, earned.get(0, {}), own_only=own is not None)
        before = _totals(past, counted, (0,), own)
    return {
        **period_info(calendar_, first),
        "houses": house_badges(db, scope_),
        "house_id": str(chosen.house_id) if chosen.house_id else None,
        "bands": vars(bands),
        "average_of": _average_of(chosen),
        "totals": _totals(now, counted, shown_buckets, own),
        "before": before,
        "rows": [
            row(one)
            for one in sorted(
                (one for one in listed if ("employee", one) in people),
                key=lambda one: (
                    -now.points(one), people["employee", one]["name"].casefold(), str(one)
                ),
            )
        ],
    }


# ---- one person ----------------------------------------------------------------------


def _not_here() -> ApiError:
    return ApiError("PERSON_NOT_FOUND", "This person was not found.", 404)


def _choose_for(
    db: Session, reader: Actor, employee_id: UUID, house_id: UUID | None
) -> tuple[Chosen, bool]:
    """The houses, and whether the averages are those of a person's own page."""
    if reader.id == employee_id and isinstance(reader, Employee):
        own = scope(db, reader, OWN)
        if own.houses and (house_id is None or house_id in {house.id for house in own.houses}):
            return choose(own, reader, house_id), True
    scope_ = scope(db, reader, EVERYONE)
    if not scope_.houses:
        raise _not_here()
    return choose(scope_, reader, house_id), False


def _seen_in(
    db: Session, chosen: Chosen, taking_part: Mapping[UUID, set[UUID]], employee_id: UUID
) -> bool:
    """In one of the chosen houses now, or with points from one of them."""
    return any(employee_id in people for people in taking_part.values()) or bool(
        db.scalar(
            select(
                exists().where(
                    TaskPointEntry.house_id.in_(chosen.ids),
                    TaskPointEntry.employee_id == employee_id,
                )
            )
        )
    )


def person_statistics(
    db: Session,
    reader: AdminUser | Employee,
    employee_id: UUID,
    period: str | None,
    house_id: UUID | None,
) -> dict[str, Any]:
    """``PersonStatistics``: twelve months ending with the one shown."""
    company_id = reader.company_id
    calendar_ = calendar(db, company_id, period)
    chosen, own_only = _choose_for(db, reader, employee_id, house_id)
    taking_part = members(db, company_id, chosen.houses)
    people = auction_houses.people(db, company_id, employee_ids=[employee_id])
    if not people or not _seen_in(db, chosen, taking_part, employee_id):
        raise _not_here()
    months = Months(calendar_, TIMELINE)
    earned = points(db, company_id, chosen.ids, months)
    counted = measures(
        db, reader, chosen.ids, months,
        employee_id=employee_id, all_strikes=chosen.house_id is None,
    )

    def month(bucket: int, number_: int) -> dict[str, Any]:
        one = _period(chosen, taking_part, earned.get(bucket, {}), own_only=own_only)
        return {
            "month": performance.month_text(number_),
            "points": number(one.points(employee_id)),
            "average": number(performance.shown(one.average(employee_id))),
            "measures": _measures(
                reader, chosen, employee_id, counted.of(employee_id, (bucket,))
            ),
        }

    return {
        "person": person(people["employee", employee_id]),
        "months": [month(bucket, one) for bucket, one in enumerate(months.numbers)],
    }
