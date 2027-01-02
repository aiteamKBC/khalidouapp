"""Helpers' shares as the screens read them: ``Shares``, ``ShareBoard``, ``Offers`` and a card's part.

A house may hide the shares from its helpers. Then the others are never put in a helper's answer;
nothing is left for the screen to hide.
"""

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.domain.auction_houses.board import DONE
from app.domain.auction_houses.points import kept_percent
from app.models import (
    AuctionHouse,
    Employee,
    Task,
    TaskAward,
    TaskAwardShare,
    TaskTicket,
)
from app.services import auction_lead_choice, auction_houses, auction_settings, auction_shares
from app.services.auction_points import amounts, payouts
from app.services.auction_round_common import in_utc
from app.services.auction_scope import get_held_task, house_members
from app.services.auction_shares import ENDED, WAITING, Line
from app.services.auction_task_awards import active_award
from app.services.auction_task_common import badge, number, permissions, person, task_values

SEE_ALL = "helpers.see_all_shares"
Lines = Mapping[UUID, Line]
People = Mapping[tuple[str, UUID], Mapping[str, Any]]


# ---- one task's shares ---------------------------------------------------------------


def _terms(award: TaskAward, row: TaskAwardShare | None, *, private: bool) -> dict[str, Any] | None:
    """``private``: this reader may also read why somebody declined or a manager changed it."""
    if row is None:
        return None
    return {
        "id": str(row.id),
        "percent": row.percent,
        "points": number(auction_shares.points_for(award, row.percent)),
        "job": row.job,
        "state": row.state,
        "reason": row.reason if private else None,
    }


def _hides(award: TaskAward, lines: Lines, viewer: Employee | None, see_all: bool) -> bool:
    """Only helpers are kept from the others' shares; the holder, acceptors and managers never."""
    return (
        not see_all
        and viewer is not None
        and viewer.id != award.employee_id
        and viewer.id in lines
    )


def _shares(
    award: TaskAward, lines: Lines, people: People, *, viewer: Employee | None, see_all: bool
) -> dict[str, Any]:
    hidden = _hides(award, lines, viewer, see_all)
    helpers = {who: line.now.percent for who, line in lines.items() if line.now is not None}
    reader_id = viewer.id if viewer is not None else None
    helping = reader_id in lines and reader_id != award.employee_id
    return {
        "total": number(award.agreed_points),
        "owner": None
        if hidden
        else {
            "person": person(people.get(("employee", award.employee_id))),
            **({"job": award.lead_job} if award.lead_job and not helping else {}),
            "percent": kept_percent(helpers),
            "points": number(payouts(award, helpers)[award.employee_id]),
        },
        "helpers": [
            {
                "person": person(people.get(("employee", who))),
                "now": _terms(award, line.now, private=not helping or who == reader_id),
                "offer": _terms(award, line.offer, private=not helping or who == reader_id),
            }
            for who, line in lines.items()
            if not hidden or who == reader_id
        ],
        "hidden": hidden,
    }


def shares(
    db: Session,
    task: Task,
    award: TaskAward | None,
    *,
    viewer: Employee | None,
    values: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """``Shares``. No ``viewer`` means a manager or an acceptor, who always see all of them."""
    if award is None:
        return {"total": 0, "owner": None, "helpers": [], "hidden": False}
    lines = auction_shares.lines_of(db, [award.id])[award.id]
    see_all = True
    if viewer is not None and viewer.id in lines:
        see_all = (values or task_values(db, task))[SEE_ALL]
    people = auction_houses.people(
        db, task.company_id, employee_ids={award.employee_id, *lines}
    )
    return _shares(award, lines, people, viewer=viewer, see_all=see_all)


def without_points(shown: Mapping[str, Any]) -> dict[str, Any]:
    """The same ``Shares`` for a veiled reader: who helps and for what percent, never for how much."""

    def bare(one: Mapping[str, Any] | None) -> dict[str, Any] | None:
        return {**one, "points": None} if one is not None else None

    return {
        **shown,
        "total": None,
        "owner": bare(shown["owner"]),
        "helpers": [
            {**line, "now": bare(line["now"]), "offer": bare(line["offer"])}
            for line in shown["helpers"]
        ],
    }


# ---- the winner's screen -------------------------------------------------------------


def board(db: Session, employee: Employee, task_id: UUID) -> dict[str, Any]:
    """``ShareBoard``, for the person who holds the work only."""
    task, house = get_held_task(db, employee, task_id)
    award = active_award(db, task.id)
    values = task_values(db, task)
    lines = auction_shares.lines_of(db, [award.id])[award.id] if award is not None else {}
    member_ids = db.scalars(
        select(Employee.id)
        .where(house_members(house), Employee.id != employee.id)
        .order_by(Employee.name, Employee.id)
    ).all()
    people = auction_houses.people(
        db, employee.company_id, employee_ids={employee.id, *lines, *member_ids}
    )
    fixed = award is None or auction_shares.handed_in(db, award.id)
    choice = auction_lead_choice.available(task, award, employee, fixed)
    return {
        **(
            {
                "choice": {
                    "version": auction_lead_choice.revision(award, lines),
                    "confirmed": award.lead_confirmed,
                    "team": values["helpers.allowed"],
                }
            }
            if choice
            else {}
        ),
        "task": _task(task),
        "house": badge(auction_houses.badges(db, [house])[house.id]),
        "shares": _shares(award, lines, people, viewer=employee, see_all=True)
        if award is not None
        else shares(db, task, None, viewer=employee),
        "rules": {
            "max_people": values["helpers.max_people"],
            "keep_percent": values["helpers.keep_percent"],
            "must_accept": values["helpers.must_accept"],
            "manager_approves": values["helpers.manager_approves"],
        },
        "people": [
            person(people[("employee", one)])
            for one in member_ids
            if one not in lines and ("employee", one) in people
        ],
        "can_change": permissions(employee, task, values, waiting=False, handed_in=fixed)["share"],
    }


def _task(task: Task) -> dict[str, Any]:
    return {
        "id": str(task.id),
        "title": task.name,
        "deadline": task.deadline.isoformat() if task.deadline else None,
    }


# ---- the helper's screen -------------------------------------------------------------


def offers(db: Session, employee: Employee) -> dict[str, Any]:
    """``Offers``: what waits for this person's answer, then what they answered on unfinished work."""
    found = db.execute(
        select(Task, TaskAward, AuctionHouse)
        .join(TaskAward, TaskAward.task_id == Task.id)
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(
            Task.company_id == employee.company_id,
            Task.status == "active",
            Task.stage != DONE,
            TaskAward.state == "active",
            TaskAward.id.in_(
                select(TaskAwardShare.award_id).where(
                    TaskAwardShare.company_id == employee.company_id,
                    TaskAwardShare.employee_id == employee.id,
                    TaskAwardShare.state != ENDED,
                )
            ),
        )
    ).unique().all()
    lines = auction_shares.lines_of(db, [award.id for _task_row, award, _house in found])
    # An offer taken back between the two queries is simply not there any more.
    rows = [
        (task, award, house, lines[award.id][employee.id])
        for task, award, house in found
        if employee.id in lines[award.id]
    ]
    houses = {house.id: house for _task_row, _award, house, _line in rows}
    badges = auction_houses.badges(db, list(houses.values()))
    values = auction_settings.values_for_tasks(
        db, employee.company_id, {task.id: house.id for task, _award, house, _line in rows}
    )
    people = auction_houses.people(
        db,
        employee.company_id,
        employee_ids={
            who
            for _task_row, award, _house, _line in rows
            for who in (award.employee_id, *lines[award.id])
        },
    )
    items: list[tuple[bool, datetime, dict[str, Any]]] = []
    for task, award, house, line in rows:
        row = line.offer or line.now
        if row is None:
            continue
        sent_at = in_utc(row.created_at)
        items.append(
            (
                row.state == WAITING,
                sent_at,
                {
                    "task": _task(task),
                    "house": badge(badges[house.id]),
                    "from": person(people.get(("employee", award.employee_id))),
                    "share": _terms(award, row, private=True),
                    "now": _terms(award, line.now, private=True) if line.offer else None,
                    "shares": _shares(
                        award, lines[award.id], people,
                        viewer=employee, see_all=values[task.id][SEE_ALL],
                    ),
                    "sent_at": sent_at.isoformat(),
                },
            )
        )
    # The longest wait first, then the newest answers.
    waiting = sorted((one for one in items if one[0]), key=lambda one: one[1])
    answered = sorted((one for one in items if not one[0]), key=lambda one: one[1], reverse=True)
    return {"waiting": len(waiting), "items": [one[2] for one in [*waiting, *answered]]}


# ---- cards ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Held:
    """What a card needs to know of the award behind it."""

    task_id: UUID
    award_id: UUID
    holder_id: UUID
    agreed: Decimal
    bonus_percent: int = 0


def card_parts(
    db: Session, held: Iterable[Held], viewer: Employee | None
) -> dict[UUID, dict[str, Any]]:
    """``mine``, ``helpers`` and ``open_tickets`` by task id, in two queries for any number of cards."""
    held = list(held)
    award_ids = [one.award_id for one in held]
    helpers = auction_shares.in_force_for(db, award_ids)
    tickets = _open_tickets(db, award_ids)
    found = {}
    for one in held:
        inside = helpers[one.award_id]
        holds = viewer is not None and viewer.id == one.holder_id
        mine = None
        if viewer is not None and (holds or viewer.id in inside):
            parts = amounts(one.agreed, one.holder_id, inside, one.bonus_percent)
            mine = {
                "role": "holder" if holds else "helper",
                "percent": kept_percent(inside) if holds else inside[viewer.id],
                "points": number(parts[viewer.id]),
            }
        found[one.task_id] = {
            "mine": mine,
            # How many others there are is part of what a house may hide from a helper.
            "helpers": len(inside) if viewer is None or holds else 0,
            "open_tickets": tickets.get(one.award_id, 0),
        }
    return found


def _open_tickets(db: Session, award_ids: Collection[UUID]) -> dict[UUID, int]:
    if not award_ids:
        return {}
    return {
        award_id: count
        for award_id, count in db.execute(
            select(TaskTicket.award_id, func.count())
            .where(TaskTicket.award_id.in_(award_ids), TaskTicket.state != "closed")
            .group_by(TaskTicket.award_id)
        )
    }
