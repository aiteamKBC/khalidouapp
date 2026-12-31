"""The time tracked on house tasks, as the old task workspace counts it. Nothing is counted here."""

from collections.abc import Collection
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import WorkSession
from app.services.task_time import employee_task_time_totals


def tracked_seconds(
    db: Session,
    company_id: UUID,
    task_ids: Collection[UUID],
    *,
    employee_id: UUID | None = None,
) -> dict[UUID, int]:
    """Session totals by task, in one query. A person with idle time on some of these tasks is read
    from the shared read model instead, once for all of them."""
    found = dict.fromkeys(task_ids, 0)
    if not found:
        return {}
    statement = select(
        WorkSession.task_id,
        WorkSession.employee_id,
        func.coalesce(func.sum(WorkSession.active_seconds), 0),
        func.coalesce(func.sum(WorkSession.idle_seconds), 0),
        func.coalesce(func.sum(WorkSession.deducted_seconds), 0),
    ).where(WorkSession.company_id == company_id, WorkSession.task_id.in_(list(found)))
    if employee_id is not None:
        statement = statement.where(WorkSession.employee_id == employee_id)
    with_idle: dict[UUID, list[UUID]] = {}
    for task_id, worker_id, active, idle, deducted in db.execute(
        statement.group_by(WorkSession.task_id, WorkSession.employee_id)
    ).all():
        if int(idle) > 0:
            with_idle.setdefault(worker_id, []).append(task_id)
        else:
            found[task_id] += max(0, int(active) - int(deducted))
    for worker_id, worked_on in with_idle.items():
        totals = employee_task_time_totals(
            db, company_id=company_id, employee_id=worker_id, task_ids=worked_on
        )
        for task_id in worked_on:
            found[task_id] += totals.get(task_id, {}).get("tracked_seconds", 0)
    return found
