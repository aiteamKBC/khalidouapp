"""Who hears about a change to house work. The roles come from the notification rules.

Every notice is written in English and Arabic. The screen that shows it picks the reader's language.
"""

from collections.abc import Collection, Iterable
from uuid import UUID

from sqlalchemy import insert, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseManager,
    Employee,
    Task,
    TaskNotification,
)
from app.services.auction_scope import is_house_admin
from app.services.auction_task_common import Actor
from app.services.task_workflow import create_notification


Say = tuple[str, str]  # English, Arabic


def named(house: AuctionHouse) -> Say:
    return (house.name_en or house.name_ar or "", house.name_ar or house.name_en or "")


def admins_for(
    db: Session, house: AuctionHouse, actor: Actor | None, roles: Collection[str]
) -> set[UUID]:
    """The accounts behind the roles "managers" and "admins". No ``actor`` means the server acted."""
    found: set[UUID] = set()
    active = [AdminUser.company_id == house.company_id, AdminUser.status == "active"]
    # Never the person who acted, under either of their accounts.
    if isinstance(actor, Employee):
        active.append(or_(AdminUser.employee_id.is_(None), AdminUser.employee_id != actor.id))
    elif actor is not None:
        active.append(AdminUser.id != actor.id)
    if "managers" in roles:
        found.update(
            db.scalars(
                select(AdminUser.id)
                .join(AuctionHouseManager, AuctionHouseManager.admin_user_id == AdminUser.id)
                .where(AuctionHouseManager.house_id == house.id, *active)
            )
        )
    if "admins" in roles:
        accounts = db.scalars(
            select(AdminUser).options(selectinload(AdminUser.permission_overrides)).where(*active)
        )
        found.update(account.id for account in accounts if is_house_admin(account))
    return found


def tell_employee(
    db: Session,
    task: Task,
    actor: Actor,
    employee_id: UUID | None,
    *,
    kind: str,
    key: str,
    title: Say,
    message: Say,
) -> None:
    own = actor.id if isinstance(actor, Employee) else actor.employee_id
    if employee_id is None or employee_id == own:
        return
    create_notification(
        db,
        company_id=task.company_id,
        notification_type=kind,
        title=title[0],
        message=message[0],
        title_ar=title[1],
        message_ar=message[1],
        dedupe_key=f"{kind}:{key}:employee:{employee_id}",
        task_id=task.id,
        employee_id=employee_id,
    )


def tell(
    db: Session,
    task: Task,
    house: AuctionHouse,
    actor: Actor,
    roles: Collection[str],
    *,
    kind: str,
    key: str,
    title: Say,
    to_holder: Say,
    to_admins: Say,
) -> None:
    """``to_holder`` names nobody; ``to_admins`` may say who acted."""
    if "holder" in roles:
        tell_employee(
            db, task, actor, task.assignee_employee_id,
            kind=kind, key=key, title=title, message=to_holder,
        )
    for admin_id in admins_for(db, house, actor, roles):
        create_notification(
            db,
            company_id=task.company_id,
            notification_type=kind,
            title=title[0],
            message=to_admins[0],
            title_ar=title[1],
            message_ar=to_admins[1],
            dedupe_key=f"{kind}:{key}:admin:{admin_id}",
            task_id=task.id,
            admin_user_id=admin_id,
        )


def tell_many(
    db: Session,
    task: Task,
    *,
    kind: str,
    key: str,
    title: Say,
    message: Say,
    employee_ids: Iterable[UUID] = (),
    admin_ids: Iterable[UUID] = (),
) -> None:
    """One notice for many people in two statements, however many they are."""
    rows = [
        {"employee_id": one, "admin_user_id": None, "dedupe_key": f"{kind}:{key}:employee:{one}"}
        for one in set(employee_ids)
    ] + [
        {"employee_id": None, "admin_user_id": one, "dedupe_key": f"{kind}:{key}:admin:{one}"}
        for one in set(admin_ids)
    ]
    if not rows:
        return
    told = set(
        db.scalars(
            select(TaskNotification.dedupe_key).where(
                TaskNotification.dedupe_key.in_([row["dedupe_key"] for row in rows])
            )
        )
    )
    new = [
        {
            **row,
            "company_id": task.company_id,
            "task_id": task.id,
            "notification_type": kind,
            "title": title[0],
            "message": message[0],
            "title_ar": title[1],
            "message_ar": message[1],
        }
        for row in rows
        if row["dedupe_key"] not in told
    ]
    if new:
        db.execute(insert(TaskNotification), new)
