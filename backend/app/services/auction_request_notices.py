"""Who hears about a request for work. No notice names points: a manager may bid on the same work later."""

from collections.abc import Mapping
from typing import Any

from sqlalchemy.orm import Session

from app.models import AdminUser, AuctionHouse, Employee, HouseTaskRequest, Task
from app.services.auction_task_notices import Say, admins_for, named, tell_employee, tell_many

REQUESTED = "notifications.requested"
ANSWERED = "notifications.request_answered"


def _tell_managers(
    db: Session,
    task: Task,
    house: AuctionHouse,
    request: HouseTaskRequest,
    employee: Employee,
    roles: list[str],
    *,
    kind: str,
    title: Say,
    message: Say,
) -> None:
    found = admins_for(db, house, employee, roles)
    if not found and "managers" in roles:
        # The only manager of the house is the one asking, so an admin has to decide.
        found = admins_for(db, house, employee, ["admins"])
    tell_many(
        db, task, kind=kind, key=f"{request.id}:{request.version}", title=title, message=message,
        admin_ids=found,
    )


def asked(
    db: Session, task: Task, house: AuctionHouse, request: HouseTaskRequest, employee: Employee,
    values: Mapping[str, Any],
) -> None:
    house_en, house_ar = named(house)
    _tell_managers(
        db, task, house, request, employee, values[REQUESTED],
        kind="house_requested",
        title=("New task request", "طلب مهمة جديد"),
        message=(
            f"{employee.name} asks to do “{task.name}” in {house_en}.",
            f"طلب تنفيذ «{task.name}» في {house_ar} من {employee.name}.",
        ),
    )


def withdrawn(
    db: Session, task: Task, house: AuctionHouse, request: HouseTaskRequest, employee: Employee,
    values: Mapping[str, Any],
) -> None:
    _tell_managers(
        db, task, house, request, employee, values[REQUESTED],
        kind="house_request_withdrawn",
        title=("Request taken back", "سُحب الطلب"),
        message=(
            f"{employee.name} took back the request “{task.name}”.",
            f"سحب {employee.name} الطلب «{task.name}».",
        ),
    )


def accepted(
    db: Session, task: Task, house: AuctionHouse, request: HouseTaskRequest, employee: Employee,
    values: Mapping[str, Any],
) -> None:
    _tell_managers(
        db, task, house, request, employee, _managers(values),
        kind="house_request_accepted",
        title=("Your changes were accepted", "قُبلت تعديلاتك"),
        message=(
            f"{employee.name} accepted the terms of “{task.name}”. The task is on the board.",
            f"وافق {employee.name} على شروط «{task.name}». المهمة الآن على اللوحة.",
        ),
    )


def refused(
    db: Session, task: Task, house: AuctionHouse, request: HouseTaskRequest, employee: Employee,
    values: Mapping[str, Any],
) -> None:
    _tell_managers(
        db, task, house, request, employee, _managers(values),
        kind="house_request_refused",
        title=("Your changes were declined", "رُفضت تعديلاتك"),
        message=(
            f"{employee.name} declined the terms of “{task.name}”. The request is closed.",
            f"رفض {employee.name} شروط «{task.name}». أُغلق الطلب.",
        ),
    )


def _managers(values: Mapping[str, Any]) -> list[str]:
    return [role for role in values[ANSWERED] if role == "managers"]


def _tell_person(
    db: Session, task: Task, request: HouseTaskRequest, admin: AdminUser,
    values: Mapping[str, Any], *, kind: str, title: Say, message: Say,
) -> None:
    if "holder" in values[ANSWERED]:
        tell_employee(
            db, task, admin, request.employee_id,
            kind=kind, key=f"{request.id}:{request.version}", title=title, message=message,
        )


def offered(
    db: Session, task: Task, house: AuctionHouse, request: HouseTaskRequest, admin: AdminUser,
    values: Mapping[str, Any], *, changed: bool,
) -> None:
    house_en, house_ar = named(house)
    _tell_person(
        db, task, request, admin, values,
        kind="house_request_offered",
        title=("Your request needs your answer", "طلبك ينتظر ردك"),
        message=(
            f"“{task.name}” in {house_en} came back with changes. Read them, then accept or decline.",
            f"عاد طلب «{task.name}» في {house_ar} مع تعديلات. اطّلع عليها ثم وافق أو ارفض.",
        )
        if changed
        else (
            f"A manager agreed to “{task.name}” in {house_en}. Confirm the terms to start.",
            f"وافق المدير على «{task.name}» في {house_ar}. أكّد الشروط لتبدأ.",
        ),
    )


def agreed(
    db: Session, task: Task, house: AuctionHouse, request: HouseTaskRequest, admin: AdminUser,
    values: Mapping[str, Any],
) -> None:
    house_en, house_ar = named(house)
    _tell_person(
        db, task, request, admin, values,
        kind="house_request_agreed",
        title=("Your request was agreed", "تمت الموافقة على طلبك"),
        message=(
            f"“{task.name}” in {house_en} is yours. You can start.",
            f"أصبحت «{task.name}» في {house_ar} مهمتك. يمكنك البدء.",
        ),
    )


def declined(
    db: Session, task: Task, house: AuctionHouse, request: HouseTaskRequest, admin: AdminUser,
    values: Mapping[str, Any],
) -> None:
    house_en, house_ar = named(house)
    _tell_person(
        db, task, request, admin, values,
        kind="house_request_declined",
        title=("Your request was declined", "رُفض طلبك"),
        message=(
            f"“{task.name}” in {house_en} was declined. Open it to read why.",
            f"رُفض طلب «{task.name}» في {house_ar}. افتحه لقراءة السبب.",
        ),
    )
