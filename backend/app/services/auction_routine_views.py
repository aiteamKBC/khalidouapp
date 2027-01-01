"""Routines as the screens read them: a house's list, one routine, the form for the next version,
and what a bidder did before (contract-m5.md).

A manager who may still bid on a version sees no points on any of the dashboard's answers, and
nothing is put in order by points: the order would tell them. A bidder's answer is built from their
own entries alone.
"""

from collections.abc import Collection, Mapping, Sequence
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.domain.auction_houses import performance
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    RoutineTask,
    RoutineVersion,
    Task,
    TaskAward,
    TaskAwardShare,
    TaskLot,
    TaskPointEntry,
)
from app.services import auction_houses, auction_routines, auction_settings, auction_viewers
from app.services.auction_families import routine_name, routines_of
from app.services.auction_paging import before_mark, page_mark
from app.services.auction_round_common import in_utc
from app.services.auction_scope import get_managed_house
from app.services.auction_task_common import badge, number, person
from app.services.auction_version_stats import Facts, facts

ROUTINES_ON_A_PAGE = 20
LIST_VERSIONS = 12
DETAIL_VERSIONS = 200
MAX_OWN = 200

# ``VersionChange.field``, in the order they are shown.
FIELDS = (
    "title", "description", "kind", "units", "unit", "parts", "min_points", "max_points", "days",
    "length_hours", "negotiable", "audience", "priority", "metrics",
)  # fmt: skip


# ---- one version ---------------------------------------------------------------------


def _changes(before: Mapping[str, Any], after: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Two snapshots compared. The scores are not listed: the screen says that metrics changed.

    A minimum or maximum is what every bidder was offered, not what anybody got.
    """
    return [
        {
            "field": name,
            "from": None if name == "metrics" else before.get(name),
            "to": None if name == "metrics" else after.get(name),
        }
        for name in FIELDS
        if before.get(name) != after.get(name)
    ]


def _version(
    version: RoutineVersion,
    before: RoutineVersion | None,
    fact: Facts,
    people: Mapping[tuple[str, UUID], Mapping[str, Any]],
    *,
    hidden: bool,
) -> dict[str, Any]:
    result = fact.result
    return {
        "task_id": str(version.task_id),
        "number": version.number,
        "title": fact.title,
        "kind": fact.kind,
        "state": result.state,
        "published_at": fact.published_at.isoformat(),
        "people": [
            person(people[("employee", one)]) for one in fact.people if ("employee", one) in people
        ],
        "points": None if hidden else number(result.points),
        "unit_points": None if hidden else number(result.unit_points),
        "points_hidden": hidden,
        "bids": result.bids,
        "days": number(result.days),
        "late_days": result.late_days,
        "tracked_seconds": result.tracked_seconds,
        "returns": result.returns,
        "tickets": result.tickets,
        "accepted_at": fact.accepted_at.isoformat() if fact.accepted_at else None,
        "changes": _changes(before.terms, version.terms) if before is not None else [],
    }


def _totals(found: Sequence[Facts], *, hidden: bool) -> dict[str, Any]:
    total = performance.totals([fact.result for fact in found])
    return {
        "finished": total.finished,
        "points": None if hidden else number(total.points),
        "average_points": None if hidden else number(total.average_points),
        "average_unit_points": None if hidden else number(total.average_unit_points),
        "average_days": number(total.average_days),
        "average_bids": number(total.average_bids),
        "on_time": total.on_time,
        "with_deadline": total.with_deadline,
        "tracked_seconds": total.tracked_seconds,
        "returns": total.returns,
        "tickets": total.tickets,
    }


def _unfinished(version: RoutineVersion, fact: Facts) -> dict[str, Any] | None:
    if fact.over:
        return None
    return {
        "task_id": str(version.task_id), "number": version.number, "state": fact.result.state
    }


# ---- routines ------------------------------------------------------------------------


def _versions(
    db: Session, company_id: UUID, routine_ids: Collection[UUID]
) -> dict[UUID, list[RoutineVersion]]:
    """Oldest first."""
    found: dict[UUID, list[RoutineVersion]] = {one: [] for one in routine_ids}
    if found:
        for version in db.scalars(
            select(RoutineVersion)
            .where(
                RoutineVersion.company_id == company_id,
                RoutineVersion.routine_id.in_(list(found)),
            )
            .order_by(RoutineVersion.number)
        ):
            found[version.routine_id].append(version)
    return found


def _show(
    db: Session,
    admin: AdminUser,
    house: AuctionHouse,
    routines: Sequence[RoutineTask],
    *,
    most: int,
) -> list[dict[str, Any]]:
    """``RoutineDetail`` for routines of one house, in the same number of queries for one or many.

    The totals are those of every version, also of those too old to be sent.
    """
    if not routines:
        return []
    versions = _versions(db, admin.company_id, [routine.id for routine in routines])
    every = [version for own in versions.values() for version in own]
    found = facts(db, admin, every)
    hidden = auction_viewers.veiled(db, admin, [version.task_id for version in every])
    people = auction_houses.people(
        db, admin.company_id, employee_ids={one for fact in found.values() for one in fact.people}
    )
    values = auction_settings.values_for(db, admin.company_id, house_id=house.id)
    crest = badge(auction_houses.badges(db, [house])[house.id])
    may_publish = values[auction_routines.ALLOWED] and house.status == "active"
    shown = []
    for routine in routines:
        own = versions[routine.id]
        own_facts = [found[version.task_id] for version in own]
        sealed = any(version.task_id in hidden for version in own)
        first = max(0, len(own) - most)
        shown.append(
            {
                "id": str(routine.id),
                "house": crest,
                "name": routine_name(routine),
                "active": routine.stopped_at is None,
                **({"schedule": {
                    "frequency": routine.schedule["frequency"],
                    "until": routine.schedule["until"],
                    "next": routine.next_run.isoformat() if routine.next_run else None,
                    "status": routine.schedule.get("status"),
                }} if routine.schedule else {}),
                "next_number": own[-1].number + 1 if own else 1,
                "versions": [
                    _version(
                        own[at],
                        own[at - 1] if at else None,
                        own_facts[at],
                        people,
                        hidden=sealed,
                    )
                    for at in range(first, len(own))
                ],
                "totals": _totals(own_facts, hidden=sealed),
                "unfinished": _unfinished(own[-1], own_facts[-1]) if own else None,
                "overlap": values[auction_routines.OVERLAP],
                # Also while the last version is unfinished: the form then says what the rule is.
                "can": {"publish": may_publish and routine.stopped_at is None, "edit": True},
                "people": _people(own_facts, people, hidden=sealed),
            }
        )
    return shown


def _people(
    found: Sequence[Facts],
    people: Mapping[tuple[str, UUID], Mapping[str, Any]],
    *,
    hidden: bool,
) -> list[dict[str, Any]]:
    """Who did it most often first, then by name. A version closed without a result is not counted."""
    times: dict[UUID, int] = {}
    points: dict[UUID, Decimal] = {}
    for fact in found:
        if fact.result.state == performance.CLOSED:
            continue
        for one in fact.people:
            times[one] = times.get(one, 0) + 1
        for one, amount in fact.points_of.items():
            points[one] = points.get(one, Decimal(0)) + amount
    listed = [
        {
            "person": person(people[("employee", one)]),
            "versions": count,
            "points": None if hidden else number(points.get(one)),
        }
        for one, count in times.items()
        if ("employee", one) in people
    ]
    return sorted(
        listed, key=lambda row: (-row["versions"], row["person"]["name"].casefold(), row["person"]["id"])
    )


def routine_list(
    db: Session, admin: AdminUser, house_id: UUID, cursor: str | None
) -> dict[str, Any]:
    """``RoutineList``: those that repeat first, then the newest version first."""
    house = get_managed_house(db, admin, house_id)
    newest = (
        select(RoutineVersion.routine_id, func.max(RoutineVersion.created_at).label("at"))
        .where(RoutineVersion.company_id == admin.company_id)
        .group_by(RoutineVersion.routine_id)
        .subquery()
    )
    active = RoutineTask.stopped_at.is_(None)
    query = (
        select(RoutineTask, newest.c.at)
        .join(newest, newest.c.routine_id == RoutineTask.id)
        .where(RoutineTask.company_id == admin.company_id, RoutineTask.house_id == house.id)
    )
    if cursor:
        group, _, mark = cursor.partition("_")
        after = before_mark(mark, newest.c.at, RoutineTask.id)
        query = query.where(
            or_(and_(active, after), ~active) if group == "active" else and_(~active, after)
        )
    rows = db.execute(
        query.order_by(active.desc(), newest.c.at.desc(), RoutineTask.id.desc()).limit(
            ROUTINES_ON_A_PAGE + 1
        )
    ).all()
    page = rows[:ROUTINES_ON_A_PAGE]
    items = _show(db, admin, house, [row[0] for row in page], most=LIST_VERSIONS)
    return {
        "house": badge(auction_houses.badges(db, [house])[house.id]),
        "items": [{key: value for key, value in one.items() if key != "people"} for one in items],
        "next": _mark(page[-1][0], page[-1][1]) if len(rows) > ROUTINES_ON_A_PAGE else None,
    }


def _mark(last: RoutineTask, at: datetime) -> str:
    return f"{'active' if last.stopped_at is None else 'stopped'}_{page_mark(at, last.id)}"


def routine_detail(db: Session, admin: AdminUser, routine_id: UUID) -> dict[str, Any]:
    routine, house = auction_routines.managed_routine(db, admin, routine_id)
    return _show(db, admin, house, [routine], most=DETAIL_VERSIONS)[0]


# ---- a bidder's own versions ---------------------------------------------------------


def my_versions(db: Session, employee: Employee, task_id: UUID) -> list[dict[str, Any]]:
    """``OwnVersion`` rows for the routine this task belongs to: only what this person was paid for."""
    ref = routines_of(db, employee.company_id, [task_id]).get(task_id)
    if ref is None:
        return []
    tree = (
        select(RoutineVersion.number.label("number"), RoutineVersion.task_id.label("task_id"))
        .where(
            RoutineVersion.routine_id == UUID(ref["id"]),
            RoutineVersion.company_id == employee.company_id,
        )
        .cte("tree", recursive=True)
    )
    tree = tree.union_all(
        select(tree.c.number, TaskLot.task_id).where(TaskLot.from_task_id == tree.c.task_id)
    )
    rows = db.execute(
        select(
            tree.c.number,
            Task.id,
            TaskPointEntry.amount,
            TaskAward.employee_id.label("holder_id"),
            TaskAward.posted_at,
            TaskLot.units,
        )
        .join(Task, Task.id == tree.c.task_id)
        .join(TaskPointEntry, TaskPointEntry.task_id == Task.id)
        .join(
            TaskAward,
            and_(TaskAward.task_id == Task.id, TaskAward.posted_at.is_not(None)),
        )
        .outerjoin(TaskLot, TaskLot.task_id == Task.id)
        .where(
            Task.company_id == employee.company_id,
            TaskPointEntry.employee_id == employee.id,
            TaskPointEntry.house_id.is_not(None),
        )
    ).all()
    if not rows:
        return []
    began = _began(db, employee, {row.id for row in rows})
    by_number: dict[int, list[Any]] = {}
    for row in rows:
        by_number.setdefault(row.number, []).append(row)
    found = []
    for number_ in sorted(by_number, reverse=True)[:MAX_OWN]:
        own = by_number[number_]
        # A helper has a part of the points, not a number of units.
        held = {row.id: row.units or 0 for row in own if row.holder_id == employee.id}
        units = sum(held.values())
        last = max(in_utc(row.posted_at) for row in own)
        first = min((began[row.id] for row in own if row.id in began), default=None)
        found.append(
            {
                "number": number_,
                "points": number(sum((row.amount for row in own), Decimal(0))),
                "units": units or None,
                "days": number(performance.days_between(first, last)),
                "accepted_at": last.isoformat(),
            }
        )
    return found


def _began(db: Session, employee: Employee, task_ids: Collection[UUID]) -> dict[UUID, datetime]:
    """When this person was given each task, or a share of it."""
    found: dict[UUID, datetime] = {}
    for model in (TaskAward, TaskAwardShare):
        for task_id, first in db.execute(
            select(model.task_id, func.min(model.created_at))
            .where(
                model.company_id == employee.company_id,
                model.task_id.in_(task_ids),
                model.employee_id == employee.id,
            )
            .group_by(model.task_id)
        ):
            first = in_utc(first)
            found[task_id] = min(first, found.get(task_id, first))
    return found
