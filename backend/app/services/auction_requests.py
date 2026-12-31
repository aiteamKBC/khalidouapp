"""An employee asks to do a task without an auction, and a manager answers (contract-requests.md).

The task is made with the request and waits with the status "requested". Agreeing makes it an ordinary
house task held by that employee. Services flush and the route commits once. The request is locked
first, then its task, then the house.
"""

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses import requests as terms
from app.domain.auction_houses.board import HELD, column_for
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionSettingValue,
    Employee,
    HouseTaskRequest,
    Task,
    TaskAttachment,
    TaskChecklistItem,
    TaskMetricScore,
    WorkSession,
)
from app.schemas.auction_houses import (
    AcceptTerms,
    AnswerRequest,
    AskForTask,
    Assignment,
    DeclineRequest,
    RefuseTerms,
    TaskFields,
)
from app.services import auction_request_notices as notices
from app.services import auction_settings
from app.services.auction_accounts import refuse_unlinked_people
from app.services.auction_files import TASK_FILES, Upload, private_file
from app.services.auction_request_common import (
    AGREED,
    ALLOWED,
    CONFIRM,
    DECLINED,
    MAX_WAITING,
    OFFERED,
    OPEN,
    REFUSED,
    WAITING,
    WITHDRAWN,
    own_request,
    read_request,
    unlink_time,
    why_not_ask,
)
from app.services.auction_scope import REQUESTED, member_house
from app.services.auction_task_awards import (
    at_limit,
    award,
    check_house,
    check_person,
    member,
    place,
)
from app.services.auction_task_common import Actor, log, number, task_values
from app.services.auction_task_rules import (
    check_dates,
    check_form,
    check_new_files,
    check_points,
    check_saved_files,
)
from app.services.auction_tasks import MAX_NEW_FILES, attach_files, save_metrics, start_if_held

ACCEPTORS = "acceptance.steps"


# ---- terms ---------------------------------------------------------------------------


def terms_of(db: Session, task: Task, points: Any) -> dict[str, Any]:
    """Everything both sides agree to, as plain JSON. The rules of the task are kept apart."""
    return {
        "title": task.name,
        "points": number(points),
        "deadline": task.deadline.isoformat() if task.deadline else None,
        "start_date": task.start_date.isoformat() if task.start_date else None,
        "description": task.description or None,
        "estimated_minutes": task.estimated_minutes,
        "priority": task.priority or None,
        "labels": list(task.labels or []),
        "metrics": {
            metric_id: score
            for metric_id, score in db.execute(
                select(TaskMetricScore.metric_id, TaskMetricScore.score).where(
                    TaskMetricScore.task_id == task.id
                )
            )
        },
        "checklist": list(
            db.scalars(
                select(TaskChecklistItem.title)
                .where(TaskChecklistItem.task_id == task.id)
                .order_by(TaskChecklistItem.position)
            )
        ),
    }


def own_rules(db: Session, task: Task) -> dict[str, Any]:
    """The rules a manager set for this task alone."""
    return {
        key: value
        for key, value in db.execute(
            select(AuctionSettingValue.key, AuctionSettingValue.value).where(
                AuctionSettingValue.company_id == task.company_id,
                AuctionSettingValue.level == "task",
                AuctionSettingValue.owner_id == task.id,
            )
        )
    }


def _write(
    db: Session,
    task: Task,
    body: AskForTask | AnswerRequest,
    values: Mapping[str, Any],
    *,
    written_by: UUID | None,
) -> None:
    fields: TaskFields = body
    task.name = body.title
    task.description = fields.description or None
    task.start_date = fields.start_date
    task.deadline = fields.deadline
    task.estimated_minutes = fields.estimated_minutes
    task.labels = fields.labels
    task.priority = fields.priority or ""
    check_dates(task)
    db.flush()
    save_metrics(db, task, fields.metrics, values)
    _write_steps(db, task, body.checklist, written_by)
    db.flush()


def _write_steps(db: Session, task: Task, titles: Sequence[str], written_by: UUID | None) -> None:
    """The checklist in its new order. A step the employee wrote stays theirs to change later."""
    before = db.scalars(
        select(TaskChecklistItem)
        .where(TaskChecklistItem.task_id == task.id)
        .order_by(TaskChecklistItem.position)
    ).all()
    left = list(before)
    for position, title in enumerate(titles):
        item = next((one for one in left if one.title == title), None)
        if item is not None:
            left.remove(item)
            item.position = position
            continue
        db.add(
            TaskChecklistItem(
                task_id=task.id, title=title, completed=False, position=position,
                created_by_employee_id=written_by,
            )
        )
    for item in left:
        db.delete(item)


# ---- the employee --------------------------------------------------------------------


def ask(
    db: Session,
    employee: Employee,
    body: AskForTask,
    uploads: Sequence[Upload],
    written: list[Path],
) -> UUID:
    """A request with its files. Its id is the id of its task."""
    if len(uploads) > MAX_NEW_FILES:
        raise ApiError(
            "TOO_MANY_FILES",
            f"A request can have up to {MAX_NEW_FILES} files.",
            422,
            {"field": "attachments", "limit": MAX_NEW_FILES},
        )
    house = db.scalar(
        select(AuctionHouse).where(AuctionHouse.id == body.house_id, member_house(employee))
    )
    if house is None:
        raise ApiError("HOUSE_NOT_FOUND", "This house was not found.", 404)
    values = auction_settings.values_for(db, employee.company_id, house_id=house.id)
    if not values[ALLOWED]:
        raise ApiError(
            "REQUESTS_OFF", "This house does not take requests. Choose another house.", 409
        )
    if values[MAX_WAITING]:
        # Two sent in the same moment are counted one after the other.
        db.execute(select(AuctionHouse.id).where(AuctionHouse.id == house.id).with_for_update())
    refusal = why_not_ask(db, employee, [(house, values)]).get(house.id)
    if refusal is not None:
        raise _may_not_ask(refusal)
    check_form(body, values, creating=True)
    check_new_files(values, len(uploads))
    if body.points is not None:
        check_points(body.points, values)
    refuse_unlinked_people(db, house, [employee.id])
    task = Task(
        company_id=house.company_id,
        house_id=house.id,
        name=body.title,
        status=REQUESTED,
        stage=HELD,
        labels=[],
        priority="",
        created_by_employee_id=employee.id,
    )
    db.add(task)
    db.flush()
    _write(db, task, body, values, written_by=employee.id)
    request = HouseTaskRequest(
        company_id=house.company_id,
        house_id=house.id,
        task_id=task.id,
        employee_id=employee.id,
        state=WAITING,
        version=1,
        asked=terms_of(db, task, body.points),
        points=body.points,
    )
    db.add(request)
    db.flush()
    log(db, employee, task, "requested")
    notices.asked(db, task, house, request, employee, values)
    # Last, so a refusal above costs no writing.
    attach_files(db, employee, task, uploads, written)
    db.flush()
    return task.id


def _may_not_ask(refusal: Mapping[str, Any]) -> ApiError:
    if refusal["reason"] == "banned":
        return ApiError(
            "BANNED_FROM_ASKING",
            "You are banned from bidding, and this house takes no requests during a ban.",
            409,
        )
    return ApiError(
        "REQUEST_LIMIT",
        "You have as many requests waiting as this house allows. "
        "Wait for an answer, or take one back.",
        409,
        {"waiting": refusal["waiting"], "limit": refusal["limit"]},
    )


def withdraw(db: Session, employee: Employee, task_id: UUID) -> None:
    """Taken back before anybody answered."""
    request, task, house = read_request(db, employee, task_id, lock=True)
    if request.state != WAITING:
        raise _moved_on(request)
    _end(db, request, task, WITHDRAWN)
    log(db, employee, task, "request_withdrawn")
    notices.withdrawn(db, task, house, request, employee, task_values(db, task))
    db.flush()


def accept(db: Session, employee: Employee, task_id: UUID, body: AcceptTerms) -> None:
    """The employee takes the manager's terms, and the task is theirs."""
    request, task, house = read_request(db, employee, task_id, lock=True)
    _still(request, body.version, (OFFERED,))
    check_house(house)
    if member(db, house, employee.id) is None:
        raise ApiError(
            "NOT_IN_HOUSE", "You no longer take part in this house, so you cannot accept.", 409
        )
    refuse_unlinked_people(db, house, [employee.id])
    admin = db.get_one(AdminUser, request.decided_by_admin_id)
    values = task_values(db, task)
    # They may have taken on other work since the manager answered. Where the house only warns, the
    # manager has decided already.
    full = at_limit(db, house, task, employee.id, values)
    if full is not None and values["work.limit_action"] == "block":
        raise ApiError(
            "OWN_TASK_LIMIT",
            "You hold as many open tasks as this house allows. Finish one, then accept this.",
            409,
            full,
        )
    log(db, employee, task, "request_accepted")
    _agree(db, admin, request, task, house, employee, values)
    notices.accepted(db, task, house, request, employee, values)
    db.flush()


def refuse(db: Session, employee: Employee, task_id: UUID, body: RefuseTerms) -> None:
    request, task, house = read_request(db, employee, task_id, lock=True)
    _still(request, body.version, (OFFERED,))
    request.reply = body.reason or None
    _end(db, request, task, REFUSED)
    log(db, employee, task, "request_refused", {"reason": request.reply} if request.reply else None)
    notices.refused(db, task, house, request, employee, task_values(db, task))
    db.flush()


def file(
    db: Session, actor: Actor, task_id: UUID, file_id: UUID
) -> tuple[Path, TaskAttachment]:
    """A file of a request. Once it is agreed, its files belong to the task and are opened there."""
    request, task, _house = read_request(db, actor, task_id)
    found = db.scalar(
        select(TaskAttachment).where(
            TaskAttachment.id == file_id,
            TaskAttachment.task_id == task.id,
            TaskAttachment.company_id == task.company_id,
        )
    )
    if found is None or request.state == AGREED:
        raise ApiError("ATTACHMENT_NOT_FOUND", "This file was not found.", 404)
    return private_file(TASK_FILES, found.storage_path), found


# ---- the manager ---------------------------------------------------------------------


def answer(db: Session, admin: AdminUser, task_id: UUID, body: AnswerRequest) -> None:
    """Agree to these terms. What the employee did not ask for goes back to them first."""
    request, task, house = _for_answer(db, admin, task_id, body.version)
    check_house(house)
    person = db.get_one(Employee, request.employee_id)
    _refuse_self_acceptor(db, person, body.task_settings.get(ACCEPTORS) or [])
    before = own_rules(db, task)
    auction_settings.save(
        db, admin, level="task", owner_id=task.id, set_values=body.task_settings,
        clear=[key for key in before if key not in body.task_settings], asked_for=True,
    )
    values = task_values(db, task)
    check_form(body, values, creating=True)
    check_saved_files(db, task, values)
    check_points(body.points, values)
    employee, reason = check_person(
        db, house, task,
        Assignment(
            employee_id=person.id, points=body.points, over_limit_reason=body.over_limit_reason
        ),
        values,
    )
    _write(db, task, body, values, written_by=None)
    request.points = body.points
    request.note = body.note or None
    request.over_limit_reason = reason
    _decided(request, admin)
    house_values = auction_settings.values_for(db, task.company_id, house_id=house.id)
    changed = terms.changed_fields(
        request.asked, terms_of(db, task, body.points)
    ) + terms.changed_rules(own_rules(db, task), house_values)
    if changed or values[CONFIRM] == "always":
        request.state = OFFERED
        log(db, admin, task, "request_offered", {"points": number(body.points)})
        notices.offered(db, task, house, request, admin, values, changed=bool(changed))
    else:
        log(db, admin, task, "request_agreed", {"points": number(body.points)})
        _agree(db, admin, request, task, house, employee, values)
        notices.agreed(db, task, house, request, admin, values)
    db.flush()


def decline(db: Session, admin: AdminUser, task_id: UUID, body: DeclineRequest) -> None:
    request, task, house = _for_answer(db, admin, task_id, body.version)
    request.note = body.reason
    _decided(request, admin)
    _end(db, request, task, DECLINED)
    log(db, admin, task, "request_declined", {"reason": body.reason})
    notices.declined(db, task, house, request, admin, task_values(db, task))
    db.flush()


def _for_answer(
    db: Session, admin: AdminUser, task_id: UUID, version: int
) -> tuple[HouseTaskRequest, Task, AuctionHouse]:
    request, task, house = read_request(db, admin, task_id, lock=True)
    if own_request(admin, request):
        raise ApiError(
            "OWN_REQUEST",
            "This is your own request. Another manager of the house or an admin decides about it.",
            403,
        )
    _still(request, version, OPEN)
    return request, task, house


def _refuse_self_acceptor(db: Session, person: Employee, steps: Sequence[str]) -> None:
    """Nobody accepts their own work, under any of their accounts."""
    accounts = db.scalars(select(AdminUser.id).where(AdminUser.employee_id == person.id))
    own = {f"employee:{person.id}", *(f"admin:{one}" for one in accounts)}
    if any(str(step).lower() in own for step in steps):
        raise ApiError(
            "SELF_ACCEPTOR",
            f"{person.name} asked for this work, so somebody else has to accept it.",
            422,
            {"key": ACCEPTORS},
        )


# ---- moving on -----------------------------------------------------------------------


def _moved_on(request: HouseTaskRequest) -> ApiError:
    if request.state in OPEN:
        return ApiError(
            "REQUEST_CHANGED",
            "This request has a new answer. Read it as it is now, then decide.",
            409,
            {"state": request.state},
        )
    return ApiError(
        "REQUEST_CLOSED", "This request is already settled.", 409, {"state": request.state}
    )


def _still(request: HouseTaskRequest, version: int, states: Sequence[str]) -> None:
    if request.state not in states or request.version != version:
        raise _moved_on(request)


def _decided(request: HouseTaskRequest, admin: AdminUser) -> None:
    request.version += 1
    request.decided_by_admin_id = admin.id
    request.decided_at = datetime.now(UTC)


def _end(db: Session, request: HouseTaskRequest, task: Task, state: str) -> None:
    request.state = state
    request.closed_at = datetime.now(UTC)
    unlink_time(db, task)


def _agree(
    db: Session,
    admin: AdminUser,
    request: HouseTaskRequest,
    task: Task,
    house: AuctionHouse,
    employee: Employee,
    values: Mapping[str, Any],
) -> None:
    """From here on it is a house task like any other. ``admin`` agreed the terms."""
    if request.points is None:  # an answer always has points
        raise _moved_on(request)
    request.state = AGREED
    request.agreed = terms_of(db, task, request.points)
    request.closed_at = datetime.now(UTC)
    task.status = "active"
    award(
        db, admin, task, house,
        employee_id=employee.id, points=request.points, reason=request.over_limit_reason,
    )
    place(db, task, column_for(values["board.columns"], HELD, None))
    db.flush()
    # They may have been working on it while it waited, so its card starts where the work is.
    if values["board.follow_working_on"] and db.scalar(
        select(WorkSession.id)
        .where(
            WorkSession.company_id == employee.company_id,
            WorkSession.employee_id == employee.id,
            WorkSession.task_id == task.id,
            WorkSession.ended_at.is_(None),
        )
        .limit(1)
    ):
        start_if_held(db, employee, task)
