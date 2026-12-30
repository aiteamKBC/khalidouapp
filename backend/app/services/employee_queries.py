"""Small administrative employee read models; no tracking or payroll writes."""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.domain.auction_houses.board import DONE
from app.models import (
    AdminUser,
    AuctionHouse,
    Task,
)


def employee_task_preview(db: Session, admin: AdminUser, employee_id: UUID) -> dict:
    """House work this person still has to finish. Every manager with rights over them sees it, whatever the team."""
    if not settings.auction_houses_enabled:
        return {"items": [], "total": 0}
    rows = db.execute(
        select(
            Task.id, Task.name, Task.stage, Task.priority, AuctionHouse.name_en, AuctionHouse.name_ar,
            func.count().over().label("total"),
        )
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(
            Task.company_id == admin.company_id,
            Task.status == "active",
            Task.stage != DONE,
            Task.assignee_employee_id == employee_id,
        )
        .order_by(Task.deadline.asc().nulls_last(), Task.name, Task.id)
        .limit(5)
    ).all()
    items = [
        {
            "id": str(row.id),
            "name": row.name,
            "stage": row.stage,
            "priority": row.priority,
            "project_name": row.name_en or row.name_ar or "",
            "team_name": "Auction house",
        }
        for row in rows
    ]
    return {"items": items, "total": rows[0].total if rows else 0}
