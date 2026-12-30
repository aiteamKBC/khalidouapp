"""Names for time linked to a task, or to no task (spec 023)."""

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import AdminUser, AuctionHouse, Task

NO_TASK = "No task"


def house_name(house: AuctionHouse) -> str:
    return house.name_en or house.name_ar or ""


def house_links(
    db: Session, company_id: UUID, task_ids: Iterable[UUID | None]
) -> dict[UUID, dict[str, str]]:
    """``{task_id: {task_name, house_name}}``. A task of the old projects has no house to name."""
    wanted = {task_id for task_id in task_ids if task_id}
    if not wanted:
        return {}
    rows = db.execute(
        select(Task.id, Task.name, AuctionHouse)
        .outerjoin(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(Task.company_id == company_id, Task.id.in_(wanted))
    ).unique()
    return {
        task_id: {"task_name": name, **({"house_name": house_name(house)} if house else {})}
        for task_id, name, house in rows
    }


def link_label(task_id: UUID | None, names: dict[UUID, dict[str, str]]) -> dict[str, str]:
    """What to add to one session or screenshot."""
    return names.get(task_id, {"task_name": NO_TASK}) if task_id else {"task_name": NO_TASK}


def check_task_filter(db: Session, admin: AdminUser, task_id: UUID) -> None:
    """A task a list of time may be filtered by. It has no team to check: the list itself holds only
    the people this manager may see, so no other person's rows can appear."""
    if not db.scalar(
        select(Task.id).where(Task.id == task_id, Task.company_id == admin.company_id)
    ):
        raise ApiError("TASK_NOT_FOUND", "Task was not found.", 404)
