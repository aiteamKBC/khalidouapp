"""What the leaderboard and the statistics read (contract-m7.md). Nothing here writes.

Every function is a fixed number of queries, whatever the number of people, months or houses. The
rules are in ``domain/auction_houses/performance``.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import ColumnElement, Select, and_, case, exists, func, literal, or_, select, true
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses import performance
from app.domain.auction_houses.board import DONE
from app.domain.auction_houses.performance import Piece
from app.models import (
    AuctionHouse,
    AuctionHouseTeam,
    Employee,
    HouseBid,
    HouseStrike,
    Task,
    TaskAuction,
    TaskAward,
    TaskPointEntry,
    TaskSubmission,
    TaskTicket,
    Team,
    TeamMember,
    WorkSession,
)
from app.services import auction_viewers
from app.services.auction_points import company_zone
from app.services.auction_request_common import won_by_request
from app.services.auction_round_common import LIVE_STATES, in_utc
from app.services.auction_task_common import Actor

# ---- periods -------------------------------------------------------------------------


@dataclass(frozen=True)
class Calendar:
    """The company's months, and the one that was asked for. ``month`` None: all time."""

    zone: ZoneInfo
    now: int
    month: int | None

    @property
    def last(self) -> int:
        """The month a row of months ends with."""
        return self.now if self.month is None else self.month

    @property
    def text(self) -> str:
        return performance.ALL if self.month is None else performance.month_text(self.month)

    def start(self, month: int) -> datetime:
        first = performance.first_day(month)
        return datetime.combine(first, time.min, tzinfo=self.zone).astimezone(UTC)

    def month_at(self, moment: datetime) -> int:
        return performance.month_of(self.day_at(moment))

    def day_at(self, moment: datetime) -> date:
        return in_utc(moment).astimezone(self.zone).date()


def calendar(db: Session, company_id: UUID, period: str | None) -> Calendar:
    zone = company_zone(db, company_id)
    now = performance.month_of(datetime.now(zone).date())
    if period == performance.ALL:
        return Calendar(zone, now, None)
    month = now if period is None else performance.read_month(period)
    if month is None or month > now:
        raise ApiError("BAD_PERIOD", "Choose a month that has started, or all time.", 422)
    return Calendar(zone, now, month)


EARLIER = -1  # the bucket of everything before the first month


@dataclass(frozen=True)
class Months:
    """The last ``count`` months up to the one shown, as numbered buckets: 0 is the oldest.
    ``earlier`` keeps what is older as well, in one more bucket."""

    calendar: Calendar
    count: int
    earlier: bool = False

    @property
    def numbers(self) -> list[int]:
        last = self.calendar.last
        return list(range(last - self.count + 1, last + 1))

    def _edges(self) -> list[datetime]:
        first = self.numbers[0]
        return [self.calendar.start(first + step) for step in range(self.count + 1)]

    def within(self, at: Any) -> ColumnElement[bool]:
        edges = self._edges()
        end = at < edges[-1]
        return end if self.earlier else and_(at >= edges[0], end)

    def bucket(self, at: Any) -> ColumnElement[int]:
        return case(
            *[
                (at < edge, literal(position + EARLIER))
                for position, edge in enumerate(self._edges()[:-1])
            ],
            else_=literal(self.count + EARLIER),
        ).label("bucket")


# ---- points --------------------------------------------------------------------------

# house -> person -> points, by bucket
Earned = dict[int, dict[UUID, dict[UUID, Decimal]]]


def points(db: Session, company_id: UUID, house_ids: Collection[UUID], months: Months) -> Earned:
    """Only what auction houses posted: an entry of the old feature has no house."""
    found: Earned = {}
    if not house_ids:
        return found
    rows = (
        select(
            TaskPointEntry.house_id,
            TaskPointEntry.employee_id,
            TaskPointEntry.amount,
            months.bucket(TaskPointEntry.created_at),
        )
        .where(
            TaskPointEntry.company_id == company_id,
            TaskPointEntry.house_id.in_(house_ids),
            months.within(TaskPointEntry.created_at),
        )
        .subquery()
    )
    for house_id, person_id, bucket, total in db.execute(
        select(rows.c.house_id, rows.c.employee_id, rows.c.bucket, func.sum(rows.c.amount))
        .group_by(rows.c.house_id, rows.c.employee_id, rows.c.bucket)
    ):
        found.setdefault(bucket, {}).setdefault(house_id, {})[person_id] = Decimal(total)
    return found


def every_bucket(earned: Earned) -> dict[UUID, dict[UUID, Decimal]]:
    """All time: the buckets added up."""
    found: dict[UUID, dict[UUID, Decimal]] = {}
    for houses in earned.values():
        for house_id, people in houses.items():
            own = found.setdefault(house_id, {})
            for person_id, amount in people.items():
                own[person_id] = own.get(person_id, Decimal(0)) + amount
    return found


def by_person(houses: Mapping[UUID, Mapping[UUID, Decimal]]) -> dict[UUID, Decimal]:
    return dict(performance.together(
        (performance.crowd(people, (), everyone=False) for people in houses.values()),
        (),
        everyone=False,
    ).points)


def first_month(
    db: Session,
    company_id: UUID,
    house_ids: Collection[UUID],
    calendar_: Calendar,
    *,
    employee_id: UUID | None = None,
) -> int:
    """The first month with points in these houses; this month when there are none."""
    if not house_ids:
        return calendar_.now
    statement = select(func.min(TaskPointEntry.created_at)).where(
        TaskPointEntry.company_id == company_id, TaskPointEntry.house_id.in_(house_ids)
    )
    if employee_id is not None:
        statement = statement.where(TaskPointEntry.employee_id == employee_id)
    first = db.scalar(statement)
    return calendar_.now if first is None else calendar_.month_at(first)


# ---- people --------------------------------------------------------------------------


def members(
    db: Session, company_id: UUID, houses: Sequence[AuctionHouse]
) -> dict[UUID, set[UUID]]:
    """Who takes part in each house now. Nobody does in an archived one."""
    found: dict[UUID, set[UUID]] = {house.id: set() for house in houses}
    active = [house for house in houses if house.status == "active"]
    everyone = [house.id for house in active if house.everyone]
    if everyone:
        all_active = set(
            db.scalars(
                select(Employee.id).where(
                    Employee.company_id == company_id, Employee.status == "active"
                )
            )
        )
        found.update((house_id, all_active) for house_id in everyone)
    by_team = [house.id for house in active if not house.everyone]
    if by_team:
        for house_id, employee_id in db.execute(
            select(AuctionHouseTeam.house_id, Employee.id)
            .join(Team, Team.id == AuctionHouseTeam.team_id)
            .join(TeamMember, TeamMember.team_id == Team.id)
            .join(Employee, Employee.id == TeamMember.employee_id)
            .where(
                AuctionHouseTeam.house_id.in_(by_team),
                Team.company_id == company_id,
                Team.status == "active",
                TeamMember.status == "active",
                Employee.company_id == company_id,
                Employee.status == "active",
            )
        ):
            found[house_id].add(employee_id)
    return found


def team_names(
    db: Session, company_id: UUID, people: Collection[Mapping[str, Any]]
) -> dict[str, dict[str, str]]:
    """The team behind each person's colours, by its id. A team has one name in both languages."""
    ids = {UUID(one["team_id"]) for one in people if one["team_id"]}
    if not ids:
        return {}
    return {
        str(team_id): {"en": name, "ar": name}
        for team_id, name in db.execute(
            select(Team.id, Team.name).where(Team.company_id == company_id, Team.id.in_(ids))
        )
    }


# ---- measures ------------------------------------------------------------------------


@dataclass
class Measures:
    bids: int = 0
    won: int = 0
    done: int = 0
    # Of the work done, how much they had asked for themselves.
    requested: int = 0
    on_time: int = 0
    with_deadline: int = 0
    returns: int = 0
    tickets: int = 0
    strikes: int = 0
    tracked_seconds: int = 0

    def add(self, other: "Measures") -> None:
        for name, value in vars(other).items():
            setattr(self, name, getattr(self, name) + value)


@dataclass
class Counted:
    """Measures by person and bucket."""

    found: dict[tuple[UUID, int], Measures] = field(default_factory=dict)

    def at(self, person_id: UUID, bucket: int) -> Measures:
        return self.found.setdefault((person_id, bucket), Measures())

    def of(self, person_id: UUID, buckets: Collection[int]) -> Measures:
        total = Measures()
        for bucket in buckets:
            if (person_id, bucket) in self.found:
                total.add(self.found[person_id, bucket])
        return total


def _live_and_sealed(
    db: Session, reader: Actor, house_ids: Collection[UUID]
) -> Collection[UUID]:
    """Undecided rounds whose bids this reader may not read. A count that goes up by one would
    say who has just bid."""
    rounds = db.execute(
        select(TaskAuction.id, TaskAuction.task_id).where(
            TaskAuction.company_id == reader.company_id,
            TaskAuction.house_id.in_(house_ids),
            TaskAuction.state.in_(LIVE_STATES),
        )
    ).all()
    if isinstance(reader, Employee):
        return [round_.id for round_ in rounds]
    role = auction_viewers.roles(db, reader, rounds)
    return [round_.id for round_ in rounds if role[round_.id] != auction_viewers.READER]


def measures(
    db: Session,
    reader: Actor,
    house_ids: Collection[UUID],
    months: Months,
    *,
    employee_id: UUID | None = None,
    all_strikes: bool,
) -> Counted:
    """``employee_id``: one person only. ``all_strikes``: a strike counts everywhere, so the view
    over every house shows them all. The caller hides what the reader may not see."""
    company_id = reader.company_id
    counted = Counted()
    if not house_ids:
        return counted

    def only(column: Any) -> ColumnElement[bool]:
        return true() if employee_id is None else column == employee_id

    def count(name: str, rows: Select[Any]) -> None:
        """``rows`` has a person and the moment it counts at."""
        inner = rows.subquery()
        placed = (
            select(inner.c.person, months.bucket(inner.c.at)).where(months.within(inner.c.at))
        ).subquery()
        for person_id, bucket, number in db.execute(
            select(placed.c.person, placed.c.bucket, func.count())
            .group_by(placed.c.person, placed.c.bucket)
        ):
            setattr(counted.at(person_id, bucket), name, number)

    me = reader.id if isinstance(reader, Employee) else reader.employee_id
    readable: ColumnElement[bool] = true()
    if employee_id is None or employee_id != me:
        sealed = _live_and_sealed(db, reader, house_ids)
        if sealed:
            readable = or_(HouseBid.auction_id.not_in(sealed), HouseBid.employee_id == me)
    bids = (
        select(HouseBid.employee_id.label("person"), HouseBid.sent_at.label("at"))
        .join(TaskAuction, TaskAuction.id == HouseBid.auction_id)
        .where(
            HouseBid.company_id == company_id,
            TaskAuction.house_id.in_(house_ids),
            HouseBid.state != auction_viewers.WITHDRAWN,
            only(HouseBid.employee_id),
            readable,
        )
    )
    count("bids", bids)
    # Of those bids, how many won, whenever that was. One that won several parts counts once.
    count("won", bids.where(exists().where(TaskAward.bid_id == HouseBid.id).correlate(HouseBid)))
    count(
        "returns",
        select(TaskSubmission.employee_id.label("person"), TaskSubmission.decided_at.label("at"))
        .where(
            TaskSubmission.company_id == company_id,
            TaskSubmission.house_id.in_(house_ids),
            TaskSubmission.state == "returned",
            only(TaskSubmission.employee_id),
        ),
    )
    count(
        "tickets",
        select(TaskAward.employee_id.label("person"), TaskTicket.created_at.label("at"))
        .join(TaskAward, TaskAward.id == TaskTicket.award_id)
        .where(
            TaskTicket.company_id == company_id,
            TaskAward.house_id.in_(house_ids),
            only(TaskAward.employee_id),
        ),
    )
    count(
        "strikes",
        select(HouseStrike.employee_id.label("person"), HouseStrike.created_at.label("at"))
        .where(
            HouseStrike.company_id == company_id,
            true() if all_strikes else HouseStrike.house_id.in_(house_ids),
            HouseStrike.state != "cancelled",
            only(HouseStrike.employee_id),
        ),
    )
    _accepted(db, company_id, house_ids, months, counted, only(TaskAward.employee_id))
    _time(db, company_id, house_ids, months, counted, only(WorkSession.employee_id))
    return counted


def _accepted(
    db: Session,
    company_id: UUID,
    house_ids: Collection[UUID],
    months: Months,
    counted: Counted,
    whose: ColumnElement[bool],
) -> None:
    """Work accepted as its holder, and whether its first hand-in was in time."""
    first = (
        select(
            TaskSubmission.award_id, func.min(TaskSubmission.submitted_at).label("submitted_at")
        )
        .where(TaskSubmission.company_id == company_id, TaskSubmission.house_id.in_(house_ids))
        .group_by(TaskSubmission.award_id)
        .subquery()
    )
    from app.domain.auction_houses.workday import on_time

    for person_id, deadline, clock, submitted_at, bucket, asked_for in db.execute(
        select(
            TaskAward.employee_id,
            Task.deadline,
            Task.deadline_time,
            first.c.submitted_at,
            months.bucket(TaskAward.posted_at),
            won_by_request(),
        )
        .join(Task, Task.id == TaskAward.task_id)
        .outerjoin(first, first.c.award_id == TaskAward.id)
        .where(
            TaskAward.company_id == company_id,
            TaskAward.house_id.in_(house_ids),
            TaskAward.posted_at.is_not(None),
            months.within(TaskAward.posted_at),
            whose,
        )
    ):
        handed_in = months.calendar.day_at(submitted_at) if submitted_at else None
        late = performance.late_days(
            [Piece(DONE, True, False, deadline=deadline, handed_in=handed_in)]
        )
        if deadline and submitted_at and clock and not on_time(submitted_at, deadline, clock, months.calendar):
            late = max(1, late or 0)
        own = counted.at(person_id, bucket)
        own.done += 1
        own.requested += bool(asked_for)
        if late is not None:
            own.with_deadline += 1
            own.on_time += late == 0


def _time(
    db: Session,
    company_id: UUID,
    house_ids: Collection[UUID],
    months: Months,
    counted: Counted,
    whose: ColumnElement[bool],
) -> None:
    """Active time of the sessions that started in each month, without what was deducted.

    These are the columns ``task_time.employee_task_time_totals`` starts from. It then rebuilds the
    idle time inside the shift day by day, for one person and over all their sessions: neither a
    month nor a whole company can be read that way here.
    """
    rows = (
        select(
            WorkSession.employee_id,
            WorkSession.task_id,
            WorkSession.active_seconds,
            WorkSession.deducted_seconds,
            months.bucket(WorkSession.started_at),
        )
        .join(Task, Task.id == WorkSession.task_id)
        .where(
            WorkSession.company_id == company_id,
            Task.company_id == company_id,
            Task.house_id.in_(house_ids),
            months.within(WorkSession.started_at),
            whose,
        )
        .subquery()
    )
    for person_id, _task_id, bucket, active, deducted in db.execute(
        select(
            rows.c.employee_id,
            rows.c.task_id,
            rows.c.bucket,
            func.coalesce(func.sum(rows.c.active_seconds), 0),
            func.coalesce(func.sum(rows.c.deducted_seconds), 0),
        ).group_by(rows.c.employee_id, rows.c.task_id, rows.c.bucket)
    ):
        counted.at(person_id, bucket).tracked_seconds += max(0, int(active) - int(deducted))
