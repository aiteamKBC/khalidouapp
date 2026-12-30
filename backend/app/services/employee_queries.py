"""Small administrative employee read models; no tracking or payroll writes."""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import (
    AdminUser,
    AuctionHouse,
    Task,
)
from app.services.auction_labels import house_name


def employee_task_preview(db: Session, admin: AdminUser, employee_id: UUID) -> dict:
    """House work this person holds. Every manager with rights over them sees it, whatever the team."""
    if not settings.auction_houses_enabled:
        return {"items": [], "total": 0}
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
    items = [
        {
            "id": str(task.id),
            "name": task.name,
            "stage": task.stage,
            "priority": task.priority,
            "project_name": house_name(house),
            "team_name": "Auction house",
        }
        for task, house, _total in rows
    ]
    return {"items": items, "total": rows[0].total if rows else 0}
