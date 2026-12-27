"""Small administrative employee read models; no tracking or payroll writes."""

from uuid import UUID

from sqlalchemy import and_, exists, func, not_, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import (
    AdminUser,
    AuctionHouse,
    Project,
    Task,
    TaskChecklistItem,
    TaskCollaborator,
    Team,
)
from app.services.auction_labels import house_name
from app.services.team_scope import accessible_team_ids_statement


def employee_task_preview(
    db: Session, admin: AdminUser, employee_id: UUID, team_ids: list[UUID] | None = None
) -> dict:
    """Filter before limiting: company-wide task pagination cannot hide assignments."""
    participates = or_(
        Task.assignee_employee_id == employee_id,
        exists().where(
            TaskCollaborator.task_id == Task.id,
            TaskCollaborator.employee_id == employee_id,
        ),
        exists().where(
            TaskChecklistItem.task_id == Task.id,
            TaskChecklistItem.assignee_employee_id == employee_id,
        ),
    )
    statement = (
        select(
            Task.id,
            Task.name,
            Task.stage,
            Task.priority,
            Project.name.label("project_name"),
            Team.name.label("team_name"),
            func.count().over().label("total"),
        )
        .join(Project, Project.id == Task.project_id)
        .join(Team, Team.id == Project.team_id)
        .where(
            Task.company_id == admin.company_id,
            Project.company_id == admin.company_id,
            Team.company_id == admin.company_id,
            Team.id.in_(accessible_team_ids_statement(admin)),
            Task.status == "active",
            participates,
            not_(
                and_(
                    Task.name == "General Work",
                    Task.assignee_employee_id.is_(None),
                    Task.created_by_employee_id.is_(None),
                    Project.name.startswith("General Work"),
                )
            ),
        )
    )
    if team_ids:
        statement = statement.where(Team.id.in_(team_ids))
    rows = list(
        db.execute(
            statement.order_by(
                Team.name, Project.name, Task.stage, Task.position, Task.name, Task.id
            ).limit(5)
        ).mappings()
    )
    items = [
        {**{key: value for key, value in row.items() if key != "total"}, "id": str(row["id"])}
        for row in rows
    ]
    total = rows[0]["total"] if rows else 0
    if settings.auction_houses_enabled and not team_ids:
        house_items, house_total = _house_preview(db, admin, employee_id)
        items, total = (house_items + items)[:5], total + house_total
    return {"items": items, "total": total}


def _house_preview(db: Session, admin: AdminUser, employee_id: UUID) -> tuple[list[dict], int]:
    """House work this person holds. A house is not a team, so a team filter leaves it out."""
    rows = db.execute(
        select(Task, AuctionHouse, func.count().over().label("total"))
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(
            Task.company_id == admin.company_id,
            Task.status == "active",
            Task.assignee_employee_id == employee_id,
        )
        .order_by(Task.deadline.asc().nulls_last(), Task.name, Task.id)
        .limit(5)
    ).unique().all()
    return [
        {
            "id": str(task.id),
            "name": task.name,
            "stage": task.stage,
            "priority": task.priority,
            "project_name": house_name(house),
            "team_name": "Auction house",
        }
        for task, house, _total in rows
    ], (rows[0].total if rows else 0)
