"""What the form for a new or changed house task needs (contract-m1.md): the rules, the people who can
hold it and the tasks it can wait for."""

from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import DONE, OPEN_WORK
from app.models import AdminUser, Employee, Task, TaskAward, TaskAwardShare
from app.services import auction_houses, auction_settings
from app.services.auction_bans import banned
from app.services.auction_scope import get_managed_house, get_managed_task, house_members
from app.services.auction_task_awards import open_counts
from app.services.auction_task_common import person
from app.services.auction_task_parts import house_edges, reachable


def form(
    db: Session, admin: AdminUser, house_id: UUID, task_id: UUID | None = None
) -> dict[str, Any]:
    house = get_managed_house(db, admin, house_id)
    if task_id is not None:
        task, _house = get_managed_task(db, admin, task_id)
        if task.house_id != house.id:
            raise ApiError("TASK_NOT_FOUND", "This task was not found.", 404)
    values = auction_settings.values_for(db, admin.company_id, house_id=house.id, task_id=task_id)
    member_ids = db.scalars(
        select(Employee.id).where(house_members(house)).order_by(Employee.name, Employee.id)
    ).all()
    people = auction_houses.people(db, admin.company_id, employee_ids=member_ids)
    counts = open_counts(db, house.id, except_task=task_id)
    # A shared delivery is a commitment for its helpers too. The lead-only cap stays intact.
    scope = [
        Task.house_id == house.id,
        Task.company_id == admin.company_id,
        Task.status == "active",
        Task.stage.in_(OPEN_WORK),
    ]
    if task_id is not None:
        scope.append(Task.id != task_id)
    work = (
        select(Task.assignee_employee_id.label("person"), Task.id, Task.estimated_points)
        .where(*scope, Task.assignee_employee_id.is_not(None))
        .union(
            select(TaskAwardShare.employee_id, Task.id, Task.estimated_points)
            .select_from(Task)
            .join(TaskAward, TaskAward.task_id == Task.id)
            .join(TaskAwardShare, TaskAwardShare.award_id == TaskAward.id)
            .where(*scope, TaskAward.state == "active", TaskAwardShare.state == "accepted")
        )
        .subquery()
    )
    load = {
        key: {"open": n, "sized": sized, "weight": weight or 0}
        for key, n, sized, weight in db.execute(
            select(
                work.c.person,
                func.count(),
                func.count(work.c.estimated_points),
                func.sum(work.c.estimated_points),
            ).group_by(work.c.person)
        )
    }
    out = banned(db, member_ids)
    limit = values["work.max_open_tasks"]
    # A task cannot depend on itself or on anything that already waits for it.
    waiting_for_it = (
        reachable([(needed, waiter) for waiter, needed in house_edges(db, house.id)], task_id)
        if task_id is not None
        else set()
    )
    others = db.execute(
        select(Task.id, Task.name, Task.stage)
        .where(
            Task.house_id == house.id,
            Task.company_id == admin.company_id,
            Task.status == "active",
        )
        .order_by(Task.name, Task.id)
    ).all()
    return {
        "house": auction_houses.house_card(db, admin, house),
        "settings": values,
        "members": [
            {
                **(person(people.get(("employee", member_id))) or {}),
                "open_tasks": counts.get(member_id, 0),
                "workload": load.get(member_id),
                "at_limit": limit is not None and counts.get(member_id, 0) >= limit,
                "is_you": member_id == admin.employee_id,
                "banned": member_id in out,
            }
            for member_id in member_ids
            if ("employee", member_id) in people
        ],
        "tasks": [
            {"id": str(other_id), "title": title, "done": stage == DONE}
            for other_id, title, stage in others
            if other_id not in waiting_for_it
        ],
    }
