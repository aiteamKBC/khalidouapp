"""The publish form filled in from the last version: ``RoutineNext`` (contract-m5.md)."""

from collections.abc import Collection, Iterable, Mapping
from datetime import date
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.auction_houses.board import DONE
from app.domain.auction_houses.catalogue import BY_KEY, TASK
from app.domain.auction_houses.lots import BULK, SINGLE, SPLIT
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseTeam,
    AuctionInvite,
    AuctionPart,
    AuctionSettingValue,
    Employee,
    RoutineVersion,
    Task,
    TaskAttachment,
    TaskAuction,
    TaskChecklistItem,
    TaskMetricScore,
    Team,
)
from app.services import auction_viewers
from app.services.auction_scope import in_use
from app.services.auction_families import routine_name
from app.services.auction_lots import lot_of
from app.services.auction_routines import (
    OVERLAP,
    days_until,
    first_round,
    managed_routine,
    newest_version,
    published_day,
    refuse_stopped,
)
from app.services.auction_scope import house_members
from app.services.auction_task_common import number, task_values
from app.services.auction_version_stats import Facts, facts

MAX_FILES = 50  # as many as ``NextVersion.file_ids`` takes
LAST_TIMES = 3


def next_version(db: Session, admin: AdminUser, routine_id: UUID) -> dict[str, Any]:
    """The last version's text, labels and lists as they are now, and the terms of its first round."""
    routine, house = managed_routine(db, admin, routine_id)
    refuse_stopped(routine)
    versions = db.scalars(
        select(RoutineVersion)
        .where(
            RoutineVersion.routine_id == routine.id,
            RoutineVersion.company_id == admin.company_id,
        )
        .order_by(RoutineVersion.number.desc())
    ).all()
    last = newest_version(db, routine)
    assert last is not None  # a routine is never written without its first version
    task = db.scalars(
        select(Task).where(Task.id == last.task_id, Task.company_id == admin.company_id)
    ).one()
    values = task_values(db, task)  # its own rules are copied, so the lists follow them too
    found = facts(db, admin, versions, with_time=False)
    hidden = bool(auction_viewers.veiled(db, admin, [last.task_id]))
    last_fact = found[last.task_id]
    round_ = first_round(db, task)
    published = published_day(db, task, round_)
    return {
        "routine": {
            "id": str(routine.id), "name": routine_name(routine), "number": last.number + 1
        },
        "from": {"task_id": str(task.id), "number": last.number},
        "overlap": values[OVERLAP],
        "unfinished": None
        if last_fact.over
        else {
            "task_id": str(task.id),
            "number": last.number,
            "state": last_fact.result.state,
        },
        "title": task.name,
        "description": task.description or None,
        "labels": task.labels or [],
        "priority": task.priority or None,
        "estimated_minutes": task.estimated_minutes,
        "days": days_until(round_.deadline if round_ is not None else task.deadline, published),
        "metrics": _metrics(db, task, values),
        "checklist": list(
            db.scalars(
                select(TaskChecklistItem.title)
                .where(
                    TaskChecklistItem.task_id == task.id,
                    TaskChecklistItem.created_by_employee_id.is_(None),
                )
                .order_by(TaskChecklistItem.position, TaskChecklistItem.created_at)
            )
        ),
        "files": _files(db, task),
        "task_settings": _task_settings(db, task),
        **_terms(db, house, task, round_, last.terms, values, published),
        "last_points": [] if hidden else _last_points(versions, found),
        "points_hidden": hidden,
    }


def _last_points(
    versions: Iterable[RoutineVersion], found: Mapping[UUID, Facts]
) -> list[dict[str, Any]]:
    done = [version for version in versions if found[version.task_id].result.state == DONE]
    return [
        {
            "number": version.number,
            "points": number(found[version.task_id].result.points),
            "unit_points": number(found[version.task_id].result.unit_points),
        }
        for version in done[:LAST_TIMES]
    ]


# ---- the task ------------------------------------------------------------------------


def _metrics(db: Session, task: Task, values: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Only those still used for this task: the form refuses the others."""
    used = {metric["id"] for metric in values["metrics.list"] if metric["active"]}
    return [
        {"metric_id": row.metric_id, "score": row.score}
        for row in db.scalars(
            select(TaskMetricScore)
            .where(
                TaskMetricScore.task_id == task.id, TaskMetricScore.company_id == task.company_id
            )
            .order_by(TaskMetricScore.metric_id)
        )
        if row.metric_id in used
    ]


def _files(db: Session, task: Task) -> list[dict[str, Any]]:
    return [
        {"id": str(row.id), "file_name": row.file_name, "size_bytes": row.size_bytes}
        for row in db.scalars(
            select(TaskAttachment)
            .where(
                TaskAttachment.task_id == task.id,
                TaskAttachment.company_id == task.company_id,
                TaskAttachment.uploader_admin_user_id.is_not(None),
            )
            .order_by(TaskAttachment.created_at.desc())
            .limit(MAX_FILES)
        )
    ]


def _task_settings(db: Session, task: Task) -> dict[str, Any]:
    """The rules saved on the task itself, as saving them on the next one would accept them."""
    saved = {
        key: value
        for key, value in db.execute(
            select(AuctionSettingValue.key, AuctionSettingValue.value).where(
                AuctionSettingValue.company_id == task.company_id,
                AuctionSettingValue.level == TASK,
                AuctionSettingValue.owner_id == task.id,
            )
        )
        if key in BY_KEY and TASK in BY_KEY[key].levels
    }
    named = {
        one for key, value in saved.items() if BY_KEY[key].kind == "people" for one in value or ()
    }
    active = _still_active(db, task.company_id, named)
    return {
        key: [one for one in value or () if one in active]
        if BY_KEY[key].kind == "people"
        else value
        for key, value in saved.items()
    }


def _still_active(db: Session, company_id: UUID, named: Collection[str]) -> set[str]:
    """``named`` as the people rules write them: "employee:id" and "admin:id"."""
    found: set[str] = set()
    for kind, model, active in (
        ("employee", Employee, Employee.status == "active"),
        ("admin", AdminUser, in_use()),
    ):
        ids = [UUID(one.partition(":")[2]) for one in named if one.startswith(f"{kind}:")]
        if ids:
            found.update(
                f"{kind}:{one}"
                for one in db.scalars(
                    select(model.id).where(
                        model.company_id == company_id,
                        active,
                        model.id.in_(ids),
                    )
                )
            )
    return found


# ---- the terms of its first round ----------------------------------------------------


def _terms(
    db: Session,
    house: AuctionHouse,
    task: Task,
    round_: TaskAuction | None,
    published: Mapping[str, Any],
    values: Mapping[str, Any],
    day: date,
) -> dict[str, Any]:
    """``published`` is the version's snapshot: it knows the length as it was chosen."""
    if round_ is None:  # given directly, so the auction part of the form follows the rules
        return {
            "kind": SINGLE,
            "min_points": None,
            "max_points": None,
            "bulk": None,
            "parts": [],
            "whole_bids": values["split.whole_bids"],
            "negotiable": values["deadline.negotiable"],
            "length_hours": None,
            "audience": values["auction.audience"],
            "team_ids": [],
            "employee_ids": [],
        }
    lot = lot_of(db, task.id) if round_.kind == BULK else None
    parts = (
        db.scalars(
            select(AuctionPart)
            .where(
                AuctionPart.auction_id == round_.id, AuctionPart.company_id == task.company_id
            )
            .order_by(AuctionPart.position)
        ).all()
        if round_.kind == SPLIT
        else []
    )
    team_ids, employee_ids = _invited(db, house, round_)
    return {
        "kind": round_.kind,
        "min_points": number(round_.min_points),
        "max_points": number(round_.max_points),
        "bulk": {
            "units": round_.units,
            "unit": {
                "en": (lot.unit_en if lot else None) or "",
                "ar": (lot.unit_ar if lot else None) or "",
            },
            "least": round_.least_units,
            "most": round_.most_units,
        }
        if round_.kind == BULK
        else None,
        "parts": [
            {
                "title": part.title,
                "description": part.description,
                "days": days_until(part.deadline, day),
                "min_points": number(part.min_points),
                "max_points": number(part.max_points),
            }
            for part in parts
        ],
        "whole_bids": round_.whole_bids,
        "negotiable": round_.negotiable,
        "length_hours": published.get("length_hours"),
        "audience": round_.audience,
        "team_ids": team_ids,
        "employee_ids": employee_ids,
    }


def _invited(
    db: Session, house: AuctionHouse, round_: TaskAuction
) -> tuple[list[str], list[str]]:
    """The teams and people chosen then who still take part in the house."""
    chosen = select(AuctionInvite.team_id).where(
        AuctionInvite.auction_id == round_.id, AuctionInvite.team_id.is_not(None)
    )
    teams = select(Team.id).where(
        Team.id.in_(chosen), Team.company_id == house.company_id, Team.status == "active"
    )
    if not house.everyone:
        teams = teams.where(
            Team.id.in_(
                select(AuctionHouseTeam.team_id).where(AuctionHouseTeam.house_id == house.id)
            )
        )
    named = select(AuctionInvite.employee_id).where(
        AuctionInvite.auction_id == round_.id, AuctionInvite.employee_id.is_not(None)
    )
    people = select(Employee.id).where(Employee.id.in_(named), house_members(house))
    return (
        [str(one) for one in db.scalars(teams.order_by(Team.name, Team.id))],
        [str(one) for one in db.scalars(people.order_by(Employee.name, Employee.id))],
    )
