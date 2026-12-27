"""Which tasks are the same work: pieces cut from one task, and the versions of one routine.

A piece has no version of its own. Its version is the one of the task at the top (contract-m5.md).
Nothing here reads a bid or a point.
"""

from collections.abc import Collection
from typing import Any
from uuid import UUID

from sqlalchemy import Integer, literal_column, select
from sqlalchemy.orm import Session

from app.models import RoutineTask, RoutineVersion, TaskLot


def routine_name(routine: Any) -> dict[str, str]:
    """``routine`` is a RoutineTask or a row with its two names."""
    return {"en": routine.name_en or "", "ar": routine.name_ar or ""}


def tops(db: Session, company_id: UUID, task_ids: Collection[UUID]) -> dict[UUID, UUID]:
    """The task at the top for each of these. A task that was not cut from another is its own."""
    found = {task_id: task_id for task_id in task_ids}
    if not found:
        return {}
    chain = (
        select(
            TaskLot.task_id.label("start"),
            TaskLot.from_task_id.label("above"),
            literal_column("1", Integer).label("steps"),
        )
        .where(
            TaskLot.company_id == company_id,
            TaskLot.task_id.in_(list(found)),
            TaskLot.from_task_id.is_not(None),
        )
        .cte("chain", recursive=True)
    )
    chain = chain.union_all(
        select(chain.c.start, TaskLot.from_task_id, chain.c.steps + 1).where(
            TaskLot.task_id == chain.c.above, TaskLot.from_task_id.is_not(None)
        )
    )
    for start, above in db.execute(select(chain.c.start, chain.c.above).order_by(chain.c.steps)):
        found[start] = above
    return found


def routines_of(
    db: Session, company_id: UUID, task_ids: Collection[UUID]
) -> dict[UUID, dict[str, Any]]:
    """``RoutineRef`` by task id, in two queries. Tasks that belong to no routine are left out."""
    top = tops(db, company_id, task_ids)
    if not top:
        return {}
    refs = {
        row.task_id: {
            "id": str(row.routine_id), "name": routine_name(row), "number": row.number
        }
        for row in db.execute(
            select(
                RoutineVersion.task_id,
                RoutineVersion.routine_id,
                RoutineVersion.number,
                RoutineTask.name_en,
                RoutineTask.name_ar,
            )
            .join(RoutineTask, RoutineTask.id == RoutineVersion.routine_id)
            .where(
                RoutineVersion.company_id == company_id,
                RoutineVersion.task_id.in_(set(top.values())),
            )
        )
    }
    return {task_id: refs[above] for task_id, above in top.items() if above in refs}


def families(db: Session, company_id: UUID, task_ids: Collection[UUID]) -> dict[UUID, UUID]:
    """One id for everything that is the same work: the routine, or the task at the top."""
    top = tops(db, company_id, task_ids)
    if not top:
        return {}
    routines = {
        task_id: routine_id
        for task_id, routine_id in db.execute(
            select(RoutineVersion.task_id, RoutineVersion.routine_id).where(
                RoutineVersion.company_id == company_id,
                RoutineVersion.task_id.in_(set(top.values())),
            )
        )
    }
    return {task_id: routines.get(above, above) for task_id, above in top.items()}
