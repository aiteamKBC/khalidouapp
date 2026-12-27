"""Names for time linked to a house task, or to no task (spec 023).

Old project tasks are named by the queries that already read them. A house task has no project,
so a link with a task and no project is the only case that asks the database anything.
"""

from collections.abc import Iterable
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import AdminUser, AuctionHouse, Task

NO_TASK = "No task"


def house_name(house: AuctionHouse) -> str:
    return house.name_en or house.name_ar or ""


def house_links(
    db: Session, company_id: UUID, links: Iterable[tuple[UUID | None, UUID | None]]
) -> dict[UUID, dict[str, str]]:
    """``{task_id: {task_name, house_name}}`` for the house tasks among ``(task_id, project_id)``."""
    wanted = {task_id for task_id, project_id in links if task_id and not project_id}
    if not wanted or not settings.auction_houses_enabled:
        return {}
    rows = db.execute(
        select(Task.id, Task.name, AuctionHouse)
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(Task.company_id == company_id, Task.id.in_(wanted))
    ).unique()
    return {
        task_id: {"task_name": name, "house_name": house_name(house)}
        for task_id, name, house in rows
    }


def check_task_filter(db: Session, admin: AdminUser, task_id: UUID) -> None:
    """A task a list of time may be filtered by. A house task has no team to check: the list itself
    holds only the people this manager may see, so no other person's rows can appear."""
    if settings.auction_houses_enabled and db.scalar(
        select(Task.id).where(
            Task.id == task_id, Task.company_id == admin.company_id, Task.house_id.is_not(None)
        )
    ):
        return
    from app.services.projects import get_task_or_404

    get_task_or_404(db, admin, task_id)


def link_label(
    task_id: UUID | None, names: dict[UUID, dict[str, str]]
) -> dict[str, str]:
    """What to add to one session or screenshot. Empty for an old task, and while the feature is off."""
    if task_id is not None:
        return names.get(task_id, {})
    return {"task_name": NO_TASK} if settings.auction_houses_enabled else {}


def label_sessions(db: Session, company_id: UUID, contexts: Iterable[dict[str, Any]]) -> None:
    """Fill ``task_name``/``project_name`` of timeline contexts in place; ids and times are not read."""
    contexts = list(contexts)
    names = house_links(db, company_id, ((one["task_id"], one["project_id"]) for one in contexts))
    for one in contexts:
        label = link_label(one["task_id"], names)
        if label:
            one["task_name"] = label["task_name"]
            one["project_name"] = label.get("house_name")
