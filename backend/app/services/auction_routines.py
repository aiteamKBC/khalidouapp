"""Routine tasks: an umbrella over numbered versions, each an ordinary house task (contract-m5.md).

Functions flush and the route commits once. Writers lock the task, then the house, then the routine.
"""

from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import exists, func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.catalogue import BY_KEY
from app.domain.auction_houses.lots import BULK, SINGLE, SPLIT
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionPart,
    RoutineTask,
    RoutineVersion,
    Task,
    TaskActivity,
    TaskAttachment,
    TaskAuction,
    TaskMetricScore,
)
from app.schemas.auction_houses import HouseTaskCreate, MakeRoutine, Name, NextVersion, RoutineUpdate
from app.services.audit import record_audit_log
from app.services.auction_families import routine_name
from app.services.auction_lots import lot_of
from app.services.auction_points import company_zone
from app.services.auction_round_common import in_utc
from app.services.auction_scope import get_managed_task, managed_house
from app.services.auction_task_awards import check_house
from app.services.auction_task_common import log, number, task_values
from app.services.auction_version_stats import is_over

ALLOWED, OVERLAP = "routine.allowed", "routine.overlap"


# ---- reading -------------------------------------------------------------------------


def _not_found() -> ApiError:
    return ApiError("ROUTINE_NOT_FOUND", "This routine task was not found.", 404)


def refuse_stopped(routine: RoutineTask) -> None:
    if routine.stopped_at is not None:
        raise ApiError(
            "ROUTINE_STOPPED", "This routine is stopped. Start it again to publish a version.", 409
        )


def managed_routine(
    db: Session, admin: AdminUser, routine_id: UUID
) -> tuple[RoutineTask, AuctionHouse]:
    row = (
        db.execute(
            select(RoutineTask, AuctionHouse)
            .join(AuctionHouse, AuctionHouse.id == RoutineTask.house_id)
            .where(
                RoutineTask.id == routine_id,
                RoutineTask.company_id == admin.company_id,
                managed_house(admin),
            )
        )
        .unique()
        .one_or_none()
    )
    if row is None:
        raise _not_found()
    return row[0], row[1]


def newest_version(db: Session, routine: RoutineTask) -> RoutineVersion | None:
    return db.scalar(
        select(RoutineVersion)
        .where(
            RoutineVersion.routine_id == routine.id,
            RoutineVersion.company_id == routine.company_id,
        )
        .order_by(RoutineVersion.number.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    )


def can_repeat(
    db: Session, task: Task, house: AuctionHouse, values: Mapping[str, Any]
) -> bool:
    """This task can become version 1: not a piece, in no routine yet, in a house that uses them."""
    if not values[ALLOWED] or house.status != "active":
        return False
    lot = lot_of(db, task.id)
    return (lot is None or lot.from_task_id is None) and not _is_version(db, task)


def _is_version(db: Session, task: Task) -> bool:
    return bool(db.scalar(select(exists().where(RoutineVersion.task_id == task.id))))


# ---- what was published --------------------------------------------------------------


def first_round(db: Session, task: Task) -> TaskAuction | None:
    return db.scalar(
        select(TaskAuction)
        .where(TaskAuction.task_id == task.id, TaskAuction.company_id == task.company_id)
        .order_by(TaskAuction.opens_at)
        .limit(1)
    )


def days_until(deadline: date | None, published: date) -> int | None:
    return max(0, (deadline - published).days) if deadline else None


def published_day(db: Session, task: Task, round_: TaskAuction | None) -> date:
    at = round_.opens_at if round_ is not None else task.created_at
    return in_utc(at).astimezone(company_zone(db, task.company_id)).date()


def _length_hours(db: Session, task: Task, round_: TaskAuction) -> int:
    """As it was published. A round closed early or given more time no longer says so itself."""
    first = db.scalar(
        select(TaskActivity)
        .where(
            TaskActivity.company_id == task.company_id,
            TaskActivity.task_id == task.id,
            TaskActivity.action == "published",
        )
        .order_by(TaskActivity.created_at)
        .limit(1)
    )
    said = (first.details or {}).get("closes_at") if first is not None else None
    closes = datetime.fromisoformat(said) if said else round_.closes_at
    return max(1, round((in_utc(closes) - in_utc(round_.opens_at)).total_seconds() / 3600))


def terms_of(db: Session, task: Task) -> dict[str, Any]:
    """The snapshot of a version: the task as it is now, and the terms of its first round.

    The deadline is the one bidders were shown: an award may move the task's own to the winner's.
    """
    db.flush()
    round_ = first_round(db, task)
    lot = lot_of(db, task.id) if round_ is not None and round_.kind == BULK else None
    # Ready to show in either language.
    unit = " / ".join(dict.fromkeys(name for name in (lot.unit_en, lot.unit_ar) if name)) if lot else ""
    return {
        "title": task.name,
        "description": task.description or None,
        "kind": round_.kind if round_ is not None else SINGLE,
        "units": round_.units if round_ is not None else None,
        "unit": unit or None,
        "parts": db.scalar(
            select(func.count()).select_from(AuctionPart).where(AuctionPart.auction_id == round_.id)
        )
        if round_ is not None and round_.kind == SPLIT
        else None,
        "min_points": number(round_.min_points) if round_ is not None else None,
        "max_points": number(round_.max_points) if round_ is not None else None,
        "days": days_until(
            round_.deadline if round_ is not None else task.deadline,
            published_day(db, task, round_),
        ),
        "length_hours": _length_hours(db, task, round_) if round_ is not None else None,
        "negotiable": round_.negotiable if round_ is not None else None,
        "audience": round_.audience if round_ is not None else None,
        "priority": task.priority or None,
        "metrics": {
            row.metric_id: row.score
            for row in db.scalars(
                select(TaskMetricScore)
                .where(
                    TaskMetricScore.task_id == task.id,
                    TaskMetricScore.company_id == task.company_id,
                )
                .order_by(TaskMetricScore.metric_id)
            )
        },
    }


# ---- making and publishing -----------------------------------------------------------


def _check_allowed(values: Mapping[str, Any]) -> None:
    if not values[ALLOWED]:
        raise ApiError(
            "KIND_OFF",
            f"This house does not use “{BY_KEY[ALLOWED].label.en}”. "
            "Turn it on in the house settings first.",
            409,
        )


def _new_routine(db: Session, admin: AdminUser, house: AuctionHouse, name: Name) -> RoutineTask:
    routine = RoutineTask(
        company_id=house.company_id,
        house_id=house.id,
        name_en=name.en or None,
        name_ar=name.ar or None,
        created_by_admin_id=admin.id,
    )
    db.add(routine)
    db.flush()
    _audit(db, admin, "created", routine)
    return routine


def _add_version(db: Session, routine: RoutineTask, task: Task, number_: int) -> RoutineVersion:
    version = RoutineVersion(
        company_id=routine.company_id,
        routine_id=routine.id,
        task_id=task.id,
        number=number_,
        terms={},
    )
    db.add(version)
    db.flush()
    return version


def make(db: Session, admin: AdminUser, task_id: UUID, body: MakeRoutine) -> UUID:
    """A task that exists becomes version 1 and carries on as it is. Returns the routine."""
    task, house = get_managed_task(db, admin, task_id, lock=True)
    if task.status != "active":
        raise ApiError("TASK_NOT_FOUND", "This task was not found.", 404)
    check_house(house)
    _check_allowed(task_values(db, task))
    lot = lot_of(db, task.id)
    if lot is not None and lot.from_task_id is not None:
        raise ApiError(
            "PIECE_OF_TASK",
            "This is a piece of a larger task. Make the task it was cut from a routine instead.",
            409,
        )
    if _is_version(db, task):
        raise ApiError("ALREADY_ROUTINE", "This task already belongs to a routine.", 409)
    routine = _new_routine(db, admin, house, body.name)
    _add_version(db, routine, task, 1).terms = terms_of(db, task)
    log(db, admin, task, "routine_made", {"routine": _label(routine)})
    db.flush()
    return routine.id


def begin(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    body: HouseTaskCreate,
    values: Mapping[str, Any],
) -> RoutineVersion | None:
    """The version a new task is, or None. Written before the task is given out or published, so
    everyone told about it is told as a member of its family. The caller holds the house lock and
    fills ``terms`` once they are written.
    """
    if body.new_routine is None and body.next_version is None:
        return None
    _check_allowed(values)
    if body.next_version is None:
        assert body.new_routine is not None
        return _add_version(db, _new_routine(db, admin, house, body.new_routine), task, 1)
    wanted = body.next_version
    routine = db.scalar(
        select(RoutineTask)
        .where(
            RoutineTask.id == wanted.routine_id,
            RoutineTask.company_id == house.company_id,
            RoutineTask.house_id == house.id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    newest = newest_version(db, routine) if routine is not None else None
    if routine is None or newest is None:
        raise _not_found()
    refuse_stopped(routine)
    if wanted.number != newest.number + 1:
        raise ApiError(
            "VERSION_EXISTS",
            f"Version {wanted.number} cannot be published: the next one is {newest.number + 1}. "
            "Open the form again.",
            409,
            {"next": newest.number + 1},
        )
    if values[OVERLAP] == "block" and not is_over(db, house.company_id, newest):
        raise ApiError(
            "VERSION_UNFINISHED",
            f"Version {newest.number} is not finished. "
            "This house publishes the next one after it is accepted.",
            409,
            {"number": newest.number},
        )
    return _add_version(db, routine, task, wanted.number)


def copy_files(db: Session, task: Task, version: RoutineVersion, wanted: NextVersion) -> None:
    """Files that stay from the version before: new rows, the same stored files."""
    ids = set(wanted.file_ids)
    if not ids:
        return
    rows: Sequence[TaskAttachment] = db.scalars(
        select(TaskAttachment)
        .join(RoutineVersion, RoutineVersion.task_id == TaskAttachment.task_id)
        .where(
            RoutineVersion.routine_id == version.routine_id,
            RoutineVersion.number == version.number - 1,
            TaskAttachment.id.in_(ids),
            TaskAttachment.company_id == task.company_id,
            TaskAttachment.uploader_admin_user_id.is_not(None),
        )
    ).all()
    if len(rows) != len(ids):
        raise ApiError(
            "UNKNOWN_FILE",
            "One of these files is not on the last version any more. Open the form again.",
            422,
            {"field": "file_ids"},
        )
    db.add_all(
        TaskAttachment(
            company_id=task.company_id,
            task_id=task.id,
            uploader_admin_user_id=row.uploader_admin_user_id,
            file_name=row.file_name,
            content_type=row.content_type,
            size_bytes=row.size_bytes,
            storage_path=row.storage_path,
            created_at=row.created_at,  # keeps their order
        )
        for row in rows
    )
    db.flush()


# ---- changing the umbrella -----------------------------------------------------------


def _label(routine: RoutineTask) -> str:
    return routine.name_en or routine.name_ar or ""


def _audit(db: Session, admin: AdminUser, action: str, routine: RoutineTask) -> None:
    record_audit_log(
        db, admin, action, "routine_task",
        entity_id=routine.id, entity_name=_label(routine),
        details={**routine_name(routine), "active": routine.stopped_at is None},
    )


def update(db: Session, admin: AdminUser, routine_id: UUID, body: RoutineUpdate) -> None:
    """Its name, and whether it repeats. Versions already published carry on."""
    _routine, house = managed_routine(db, admin, routine_id)
    db.execute(select(AuctionHouse.id).where(AuctionHouse.id == house.id).with_for_update())
    routine = db.scalars(
        select(RoutineTask)
        .where(RoutineTask.id == routine_id, RoutineTask.company_id == admin.company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    before = (routine.name_en, routine.name_ar, routine.stopped_at)
    if body.name is not None:
        routine.name_en, routine.name_ar = body.name.en or None, body.name.ar or None
    if body.active is True:
        routine.stopped_at = None
    elif body.active is False and routine.stopped_at is None:
        routine.stopped_at = datetime.now(UTC)
    if before != (routine.name_en, routine.name_ar, routine.stopped_at):
        _audit(db, admin, "updated", routine)
    db.flush()
