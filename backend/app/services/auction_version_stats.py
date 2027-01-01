"""How each version of a routine went, read for many versions at once.

A version is its task and everything cut from it. The sums are in ``domain/auction_houses/
performance``. The number of queries does not grow with the versions; only a person with idle time
costs one more read of the shared time model. The caller has checked that the reader runs the house,
and hides the points where ``auction_viewers.veiled`` says so.
"""

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.domain.auction_houses import performance
from app.domain.auction_houses.lots import BULK, SINGLE
from app.domain.auction_houses.performance import Piece, Result
from app.models import (
    AdminUser,
    HouseBid,
    RoutineVersion,
    Task,
    TaskAuction,
    TaskAward,
    TaskAwardShare,
    TaskLot,
    TaskPointEntry,
    TaskSubmission,
    TaskTicket,
)
from app.services import auction_settings, auction_viewers
from app.services.auction_points import company_zone
from app.services.auction_round_common import LIVE_STATES, in_utc
from app.services.auction_task_time import tracked_seconds


@dataclass(frozen=True)
class Facts:
    """One version, before anything is hidden from the reader."""

    title: str
    kind: str
    over: bool  # nothing to wait for before the next version
    result: Result
    published_at: datetime
    accepted_at: datetime | None
    people: list[UUID]  # in the order they were given the work
    points_of: dict[UUID, Decimal]


@dataclass
class _Work:
    """What the queries found about the tasks of one version."""

    top: Any
    tasks: list[Any] = field(default_factory=list)


def _tasks(db: Session, company_id: UUID, version_task_ids: Collection[UUID]) -> dict[UUID, _Work]:
    """Every task of each version, by the version's own task."""
    tree = (
        select(Task.id.label("top"), Task.id.label("task_id"))
        .where(Task.id.in_(version_task_ids), Task.company_id == company_id)
        .cte("tree", recursive=True)
    )
    tree = tree.union_all(
        select(tree.c.top, TaskLot.task_id).where(TaskLot.from_task_id == tree.c.task_id)
    )
    found: dict[UUID, _Work] = {}
    rows = db.execute(
        select(
            tree.c.top,
            Task.id,
            Task.name,
            Task.stage,
            Task.status,
            Task.deadline,
            Task.deadline_time,
            Task.created_at,
            TaskLot.kind,
            TaskLot.units,
            TaskLot.settled_at,
        )
        .join(Task, Task.id == tree.c.task_id)
        .outerjoin(TaskLot, TaskLot.task_id == Task.id)
        .where(Task.company_id == company_id)
    ).all()
    for row in rows:
        if row.id == row.top:
            found[row.top] = _Work(top=row)
    for row in rows:
        if row.top in found:
            found[row.top].tasks.append(row)
    return found


def _posted(
    db: Session, company_id: UUID, task_ids: Collection[UUID]
) -> dict[UUID, dict[UUID, Decimal]]:
    """What each person received for each task."""
    found: dict[UUID, dict[UUID, Decimal]] = {}
    for task_id, person_id, total in db.execute(
        select(
            TaskPointEntry.task_id, TaskPointEntry.employee_id, func.sum(TaskPointEntry.amount)
        )
        .where(
            TaskPointEntry.company_id == company_id,
            TaskPointEntry.task_id.in_(task_ids),
            TaskPointEntry.house_id.is_not(None),
        )
        .group_by(TaskPointEntry.task_id, TaskPointEntry.employee_id)
    ):
        found.setdefault(task_id, {})[person_id] = Decimal(total)
    return found


def _piece(
    row: Any, posted: dict[UUID, dict[UUID, Decimal]], handed_in: date | None = None, late_minute: bool = False
) -> Piece:
    received = posted.get(row.id)
    return Piece(
        stage=row.stage,
        active=row.status == "active",
        settled=row.settled_at is not None,
        points=sum(received.values(), Decimal(0)) if received else None,
        units=row.units,
        deadline=row.deadline,
        handed_in=handed_in,
        late_minute=late_minute,
    )


def _over(top: Any, state: str) -> bool:
    """An archived version holds up nothing, also when pieces of it are still worked on."""
    return top.status != "active" or performance.is_over(state)


def is_over(db: Session, company_id: UUID, version: RoutineVersion) -> bool:
    """For the rule about publishing before the last version is finished."""
    work = _tasks(db, company_id, [version.task_id])[version.task_id]
    posted = _posted(db, company_id, [row.id for row in work.tasks])
    return _over(work.top, performance.state([_piece(row, posted) for row in work.tasks]))


# ---- everything about many versions --------------------------------------------------


@dataclass
class _Bids:
    counts: dict[UUID, int]
    published: dict[UUID, datetime]  # the first round of each task
    sealed: set[UUID]  # tasks whose live count is not this reader's to see


def _bids(db: Session, admin: AdminUser, task_ids: Collection[UUID]) -> _Bids:
    rounds = db.execute(
        select(
            TaskAuction.id,
            TaskAuction.task_id,
            TaskAuction.house_id,
            TaskAuction.state,
            TaskAuction.opens_at,
        )
        .where(TaskAuction.company_id == admin.company_id, TaskAuction.task_id.in_(task_ids))
        .order_by(TaskAuction.opens_at)
    ).all()
    published: dict[UUID, datetime] = {}
    for round_ in rounds:
        published.setdefault(round_.task_id, in_utc(round_.opens_at))
    counts = dict.fromkeys(published, 0)
    if rounds:
        for task_id, count in db.execute(
            select(HouseBid.task_id, func.count())
            .where(
                HouseBid.company_id == admin.company_id,
                HouseBid.task_id.in_(list(published)),
                HouseBid.state != auction_viewers.WITHDRAWN,
            )
            .group_by(HouseBid.task_id)
        ):
            counts[task_id] = count
    live = [round_ for round_ in rounds if round_.state in LIVE_STATES]
    role = auction_viewers.roles(db, admin, live)
    bidding = {
        round_.task_id: round_.house_id
        for round_ in live
        if role[round_.id] != auction_viewers.READER
    }
    values = auction_settings.values_for_tasks(db, admin.company_id, bidding)
    return _Bids(
        counts=counts,
        published=published,
        sealed={
            task_id for task_id in bidding if not values[task_id][auction_viewers.SHOW_COUNT]
        },
    )


@dataclass
class _Awards:
    first: dict[UUID, datetime]  # by task: when somebody was first given it
    last: dict[UUID, datetime]  # by task: when its points were posted
    people: dict[UUID, list[tuple[datetime, UUID]]]  # by task: who does it now, and since when
    handed_in: dict[UUID, datetime]
    returns: dict[UUID, int]
    tickets: dict[UUID, int]


def _awards(db: Session, company_id: UUID, task_ids: Collection[UUID]) -> _Awards:
    found = _Awards({}, {}, {}, {}, {}, {})
    since: dict[tuple[UUID, UUID], datetime] = {}
    active: dict[UUID, UUID] = {}
    for award in db.execute(
        select(
            TaskAward.id,
            TaskAward.task_id,
            TaskAward.employee_id,
            TaskAward.state,
            TaskAward.created_at,
            TaskAward.posted_at,
        )
        .where(TaskAward.company_id == company_id, TaskAward.task_id.in_(task_ids))
        .order_by(TaskAward.created_at)
    ):
        given = in_utc(award.created_at)
        found.first.setdefault(award.task_id, given)
        # Other agreed points add an award row, not new work.
        began = since.setdefault((award.task_id, award.employee_id), given)
        if award.state == "active":
            active[award.id] = award.task_id
            found.people.setdefault(award.task_id, []).append((began, award.employee_id))
        if award.posted_at is not None:
            found.last[award.task_id] = in_utc(award.posted_at)
    if not since:
        return found
    for share in db.execute(
        select(TaskAwardShare.task_id, TaskAwardShare.employee_id, TaskAwardShare.created_at).where(
            TaskAwardShare.company_id == company_id,
            TaskAwardShare.award_id.in_(list(active)),
            TaskAwardShare.state == "accepted",
        )
    ):
        found.people[share.task_id].append((in_utc(share.created_at), share.employee_id))
    for award_id, task_id, first, returned in db.execute(
        select(
            TaskSubmission.award_id,
            TaskSubmission.task_id,
            func.min(TaskSubmission.submitted_at),
            func.sum(case((TaskSubmission.state == "returned", 1), else_=0)),
        )
        .where(TaskSubmission.company_id == company_id, TaskSubmission.task_id.in_(task_ids))
        .group_by(TaskSubmission.award_id, TaskSubmission.task_id)
    ):
        # Whoever had the work before does not make the next person's delivery late or on time.
        if award_id in active:
            found.handed_in[task_id] = in_utc(first)
        found.returns[task_id] = found.returns.get(task_id, 0) + int(returned or 0)
    for task_id, count in db.execute(
        select(TaskTicket.task_id, func.count())
        .where(TaskTicket.company_id == company_id, TaskTicket.task_id.in_(task_ids))
        .group_by(TaskTicket.task_id)
    ):
        found.tickets[task_id] = count
    return found


def facts(
    db: Session, admin: AdminUser, versions: Sequence[RoutineVersion], *, with_time: bool = True
) -> dict[UUID, Facts]:
    """By the version's task id."""
    if not versions:
        return {}
    company_id = admin.company_id
    works = _tasks(db, company_id, [version.task_id for version in versions])
    task_ids = [row.id for work in works.values() for row in work.tasks]
    posted = _posted(db, company_id, task_ids)
    bids = _bids(db, admin, task_ids)
    awards = _awards(db, company_id, task_ids)
    seconds = tracked_seconds(db, company_id, task_ids) if with_time else {}
    zone = company_zone(db, company_id)
    return {
        task_id: _facts(work, posted, bids, awards, seconds, zone)
        for task_id, work in works.items()
    }


def _facts(
    work: _Work,
    posted: dict[UUID, dict[UUID, Decimal]],
    bids: _Bids,
    awards: _Awards,
    seconds: dict[UUID, int],
    zone: ZoneInfo,
) -> Facts:
    ids = [row.id for row in work.tasks]

    def known(values: dict[UUID, Any]) -> list[Any]:
        return [values[one] for one in ids if one in values]

    handed_in = {
        one: awards.handed_in[one].astimezone(zone).date() for one in ids if one in awards.handed_in
    }
    from app.domain.auction_houses.workday import on_time

    pieces = [
        _piece(row, posted, handed_in.get(row.id),
               bool(row.deadline_time and row.deadline and row.id in awards.handed_in and
                    not on_time(awards.handed_in[row.id], row.deadline, row.deadline_time, None)))
        for row in work.tasks
    ]
    accepted_at = max(known(awards.last), default=None)
    points_of: dict[UUID, Decimal] = {}
    for received in known(posted):
        for person_id, amount in received.items():
            points_of[person_id] = points_of.get(person_id, Decimal(0)) + amount
    kind = work.top.kind or SINGLE
    state = performance.state(pieces)
    return Facts(
        title=work.top.name,
        kind=kind,
        over=_over(work.top, state),
        result=Result(
            state=state,
            points=performance.posted_points(pieces),
            unit_points=performance.unit_points(pieces) if kind == BULK else None,
            # 0 for work given directly. None: the count of a live auction this reader may not see.
            bids=sum(known(bids.counts)) if bids.sealed.isdisjoint(ids) else None,
            days=performance.days_between(min(known(awards.first), default=None), accepted_at),
            late_days=performance.late_days(pieces),
            tracked_seconds=sum(known(seconds)),
            returns=sum(known(awards.returns)),
            tickets=sum(known(awards.tickets)),
        ),
        published_at=bids.published.get(work.top.id) or in_utc(work.top.created_at),
        accepted_at=accepted_at,
        people=_in_order(one for own in known(awards.people) for one in own),
        points_of=points_of,
    )


def _in_order(given: Iterable[tuple[datetime, UUID]]) -> list[UUID]:
    return list(dict.fromkeys(person_id for _since, person_id in sorted(given)))
