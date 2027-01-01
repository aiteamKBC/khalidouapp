"""Who hears about a change to house work. The roles come from the notification rules.

Every notice is written in English and Arabic. The screen that shows it picks the reader's language.
"""

from collections.abc import Collection, Iterable, Mapping
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import insert, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseManager,
    Employee,
    Task,
    TaskAcceptanceStep,
    TaskNotification,
    TaskSubmission,
    TaskTicket,
)
from app.services.auction_scope import in_use, is_house_admin
from app.services.auction_task_common import Actor, number
from app.services.auction_viewers import veiled_accounts
from app.services.task_records import create_notification


Say = tuple[str, str]  # English, Arabic


def named(house: AuctionHouse) -> Say:
    return (house.name_en or house.name_ar or "", house.name_ar or house.name_en or "")


def admins_for(
    db: Session, house: AuctionHouse, actor: Actor | None, roles: Collection[str]
) -> set[UUID]:
    """The accounts behind the roles "managers" and "admins". No ``actor`` means the server acted."""
    found: set[UUID] = set()
    active = [AdminUser.company_id == house.company_id, in_use()]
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
    to_veiled: Say | None = None,
) -> None:
    """``to_holder`` names nobody; ``to_admins`` may say who acted. When it names points,
    ``to_veiled`` says the same without them, for managers who may still bid on this work."""
    if "holder" in roles:
        tell_employee(
            db, task, actor, task.assignee_employee_id,
            kind=kind, key=key, title=title, message=to_holder,
        )
    admin_ids = admins_for(db, house, actor, roles)
    sealed = veiled_accounts(db, task, admin_ids) if to_veiled is not None else set()
    for admin_id in admin_ids:
        said = to_veiled if to_veiled is not None and admin_id in sealed else to_admins
        create_notification(
            db,
            company_id=task.company_id,
            notification_type=kind,
            title=title[0],
            message=said[0],
            title_ar=title[1],
            message_ar=said[1],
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
    said = {"message": message[0], "message_ar": message[1]}
    _add_new(
        db,
        task,
        kind,
        title,
        [
            {"employee_id": one, "admin_user_id": None, **said,
             "dedupe_key": f"{kind}:{key}:employee:{one}"}
            for one in set(employee_ids)
        ]
        + [
            {"employee_id": None, "admin_user_id": one, **said,
             "dedupe_key": f"{kind}:{key}:admin:{one}"}
            for one in set(admin_ids)
        ],
    )


def tell_admins(
    db: Session,
    task: Task,
    *,
    kind: str,
    key: str,
    title: Say,
    message: Say,
    to_veiled: Say,
    admin_ids: Collection[UUID],
) -> None:
    """``message`` names the points of somebody's work. A manager who may still bid on the same work
    reads ``to_veiled``."""
    sealed = veiled_accounts(db, task, admin_ids)
    tell_many(
        db, task, kind=kind, key=key, title=title, message=message,
        admin_ids=set(admin_ids) - sealed,
    )
    tell_many(db, task, kind=kind, key=key, title=title, message=to_veiled, admin_ids=sealed)


def tell_each(
    db: Session, task: Task, *, kind: str, key: str, title: Say, messages: Mapping[UUID, Say]
) -> None:
    """Like ``tell_many`` for employees who each read their own figure."""
    _add_new(
        db,
        task,
        kind,
        title,
        [
            {"employee_id": one, "admin_user_id": None, "message": said[0], "message_ar": said[1],
             "dedupe_key": f"{kind}:{key}:employee:{one}"}
            for one, said in messages.items()
        ],
    )


def _add_new(
    db: Session, task: Task, kind: str, title: Say, rows: Collection[dict[str, Any]]
) -> None:
    """Write the notices whose ``dedupe_key`` is not there yet."""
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
            "title_ar": title[1],
        }
        for row in rows
        if row["dedupe_key"] not in told
    ]
    if new:
        db.execute(insert(TaskNotification), new)


# ---- delivery, review, tickets and acceptance ----------------------------------------


def _own_id(actor: Actor) -> UUID | None:
    return actor.id if isinstance(actor, Employee) else actor.employee_id


def _acceptors(
    db: Session, house: AuctionHouse, actor: Actor, step: TaskAcceptanceStep, crew: Collection[UUID]
) -> tuple[set[UUID], set[UUID]]:
    """Employees and accounts that may act on this step, without the person who just acted."""
    if step.employee_id is not None:
        return {step.employee_id} - {_own_id(actor)}, set()

    def able(ids: Collection[UUID]) -> dict[UUID, UUID | None]:
        """Whoever did the work never accepts it, so they are not asked to."""
        return {
            admin_id: person_id
            for admin_id, person_id in db.execute(
                select(AdminUser.id, AdminUser.employee_id).where(
                    AdminUser.company_id == house.company_id, AdminUser.id.in_(ids)
                )
            )
            if person_id is None or person_id not in crew
        }

    if step.admin_user_id is None and house.restricted_review:
        from app.services.work_permissions import recipients
        return set(), recipients(db, house, "approve")
    if step.admin_user_id is not None:
        found = able({step.admin_user_id})
    else:
        # A house whose only managers did the work themselves needs a company admin.
        found = able(admins_for(db, house, None, {"managers"})) or able(
            admins_for(db, house, None, {"admins"})
        )
    own = _own_id(actor)
    return set(), {
        admin_id
        for admin_id, person_id in found.items()
        if admin_id != actor.id and (person_id is None or person_id != own)
    }


def tell_review_waiting(
    db: Session,
    task: Task,
    house: AuctionHouse,
    actor: Actor,
    *,
    submission: TaskSubmission,
    step: TaskAcceptanceStep,
    crew: Collection[UUID],
    roles: Collection[str],
) -> None:
    kind, key = "house_review_waiting", f"{submission.id}:{step.position}"
    house_en, house_ar = named(house)
    title = ("Work to review", "عمل بانتظار المراجعة")
    if "acceptors" in roles:
        employee_ids, admin_ids = _acceptors(db, house, actor, step, crew)
        tell_many(
            db, task, kind=kind, key=key, title=title,
            message=(
                f"“{task.name}” in {house_en} is waiting for your review.",
                f"«{task.name}» في {house_ar} بانتظار مراجعتك.",
            ),
            employee_ids=employee_ids,
            admin_ids=admin_ids,
        )
    if house.restricted_review:
        return
    # Someone told above is not told again: the key is the same.
    tell_many(
        db, task, kind=kind, key=key, title=title,
        message=(
            f"“{task.name}” in {house_en} was handed in and is waiting for a review.",
            f"سُلّمت «{task.name}» في {house_ar} وهي بانتظار المراجعة.",
        ),
        admin_ids=admins_for(db, house, actor, roles),
    )


TICKET_NEWS: dict[str, tuple[Say, Say]] = {
    "opened": (("New ticket", "تذكرة جديدة"), ("was opened", "فُتحت")),
    "reopened": (("Ticket reopened", "أُعيد فتح تذكرة"), ("was opened again", "أُعيد فتح")),
    "closed": (("Ticket closed", "أُغلقت تذكرة"), ("was closed", "أُغلقت")),
}


def tell_ticket(
    db: Session,
    task: Task,
    house: AuctionHouse,
    actor: Actor,
    *,
    ticket: TaskTicket,
    news: str,
    holder_id: UUID,
    step: TaskAcceptanceStep,
    crew: Collection[UUID],
    roles: Collection[str],
) -> None:
    """The ticket's title may be told, never what was written in it."""
    title, (happened, happened_ar) = TICKET_NEWS[news]
    message = (
        f"Ticket {ticket.number}, “{ticket.title}”, {happened} on “{task.name}”.",
        f"{happened_ar} التذكرة رقم {ticket.number} «{ticket.title}» على «{task.name}».",
    )
    employees: set[UUID] = set()
    if "holder" in roles:
        employees.add(holder_id)
    if "helpers" in roles:
        employees.update(set(crew) - {holder_id})
    admins = admins_for(db, house, actor, roles)
    if "acceptors" in roles:
        more_employees, more_admins = _acceptors(db, house, actor, step, crew)
        employees |= more_employees
        admins |= more_admins
    tell_many(
        # A ticket can be reopened more than once, and each time is news.
        db, task, kind="house_ticket", key=f"{ticket.id}:{news}:{uuid4().hex}",
        title=title, message=message,
        employee_ids=employees - {_own_id(actor)},
        admin_ids=admins,
    )


def tell_accepted(
    db: Session,
    task: Task,
    house: AuctionHouse,
    actor: AdminUser,
    *,
    award_id: UUID,
    holder_id: UUID,
    payouts: Mapping[UUID, Any],
    total: Any,
    roles: Collection[str],
) -> None:
    """Everyone who did the work reads exactly what was added to their own balance."""
    title = ("Work accepted", "قُبل العمل")
    chosen = {
        person_id: points
        for person_id, points in payouts.items()
        if ("holder" if person_id == holder_id else "helpers") in roles
        and person_id != actor.employee_id
    }
    tell_each(
        db, task, kind="house_work_accepted", key=str(award_id), title=title,
        messages={
            person_id: (
                f"“{task.name}” was accepted. Points added to your balance: {number(points)}.",
                f"قُبلت «{task.name}». النقاط المضافة إلى رصيدك: {number(points)}.",
            )
            for person_id, points in chosen.items()
        },
    )
    tell_admins(
        db, task, kind="house_work_accepted", key=str(award_id), title=title,
        message=(
            f"{actor.name} accepted “{task.name}”. Points posted: {number(total)}.",
            f"قُبلت «{task.name}» بواسطة {actor.name}. النقاط المضافة: {number(total)}.",
        ),
        to_veiled=(
            f"{actor.name} accepted “{task.name}”.",
            f"قُبلت «{task.name}» بواسطة {actor.name}.",
        ),
        admin_ids=admins_for(db, house, actor, roles),
    )
