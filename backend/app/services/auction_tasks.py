"""House tasks: the board, the task form, giving work to a person and moving it (spec 023, M1).

Services flush and the route commits once. Writers lock the task row, then the house row.
"""

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.auction_houses.board import (
    DONE,
    HELD,
    OPEN_WORK,
    WORKING,
    column_for,
    refusal,
)
from app.domain.auction_houses.catalogue import BY_KEY
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAward,
    TaskChecklistItem,
    TaskMetricScore,
)
from app.schemas.auction_houses import (
    Assignment,
    HouseTaskCreate,
    HouseTaskUpdate,
    MetricScore,
    TaskFields,
)
from app.services import auction_houses, auction_settings
from app.services.auction_scope import (
    get_held_task,
    get_managed_house,
    get_managed_task,
    holds_task,
    house_members,
    managed_house,
    member_house,
)
from app.services.auction_task_common import (
    can_move,
    is_waiting,
    lock_task,
    log,
    number,
    require_unfinished,
    task_values,
    waiting_among,
)
from app.services.auction_labels import house_name
from app.services.auction_task_notices import named, tell, tell_employee
from app.services.auction_task_parts import (
    field_hidden,
    house_edges,
    link_dependencies,
    lock_tasks,
    reachable,
)
from app.services.auction_task_views import badge, card_rows, cards, own_person, person

# Request field -> its rule. The title has none: it is always required.
FORM_RULES = {
    "description": "task_form.description",
    "metrics": "task_form.metrics",
    "deadline": "task_form.deadline",
    "priority": "task_form.priority",
    "labels": "task_form.labels",
    "estimated_minutes": "task_form.estimate",
    "checklist": "task_form.checklist",
    "depends_on": "task_form.dependencies",
}
POINT_STEPS = {"whole": Decimal(1), "half": Decimal("0.5")}
REFUSALS = {
    "ONLY_HOLDER_MOVES": "Only the person doing this work can move its card.",
    "MOVE_IS_A_DECISION": "This step has its own button. A card can be dragged only between "
    "work that is waiting to start and work in progress.",
    "TASK_BLOCKED": "This task is blocked. Unblock it before moving it.",
    "WAITING_FOR_DEPENDENCIES": "This task waits for other tasks. It can start when they are done.",
}


# ---- reading -------------------------------------------------------------------------


def _open_counts(
    db: Session, house_id: UUID, *, except_task: UUID | None = None, employee_id: UUID | None = None
) -> dict[UUID, int]:
    """Unfinished tasks each person holds in this house."""
    statement = select(Task.assignee_employee_id, func.count()).where(
        Task.house_id == house_id,
        Task.status == "active",
        Task.stage.in_(OPEN_WORK),
        Task.assignee_employee_id.is_not(None),
    )
    if except_task is not None:
        statement = statement.where(Task.id != except_task)
    if employee_id is not None:
        statement = statement.where(Task.assignee_employee_id == employee_id)
    return {
        holder_id: count
        for holder_id, count in db.execute(statement.group_by(Task.assignee_employee_id))
    }


def board(db: Session, admin: AdminUser, house_id: UUID) -> dict[str, Any]:
    house = get_managed_house(db, admin, house_id)
    values = auction_settings.values_for(db, admin.company_id, house_id=house.id)
    rows = card_rows(db, Task.house_id == house.id, Task.company_id == admin.company_id)
    holders = auction_houses.people(
        db,
        admin.company_id,
        employee_ids={row.assignee_employee_id for row in rows if row.assignee_employee_id},
    )
    return {
        "house": auction_houses.house_card(db, admin, house),
        "columns": values["board.columns"],
        # Managers decide; only the holder drags.
        "cards": cards(db, rows, values={house.id: values}, holders=holders),
    }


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
    counts = _open_counts(db, house.id, except_task=task_id)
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
                "at_limit": limit is not None and counts.get(member_id, 0) >= limit,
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


def _employee_houses(employee: Employee):
    """Houses this person takes part in, or still holds work in after leaving its teams."""
    return or_(
        member_house(employee),
        AuctionHouse.id.in_(select(Task.house_id).where(holds_task(employee))),
    )


def employee_status(db: Session, employee: Employee) -> dict[str, Any]:
    if not settings.auction_houses_enabled:
        return {"enabled": False, "house_count": 0, "work_count": 0}
    return {
        "enabled": True,
        "house_count": db.scalar(
            select(func.count()).select_from(AuctionHouse).where(_employee_houses(employee))
        ),
        "work_count": db.scalar(
            select(func.count())
            .select_from(Task)
            .where(holds_task(employee), Task.stage.in_(OPEN_WORK))
        ),
    }


def work(db: Session, employee: Employee, house_id: UUID | None = None) -> dict[str, Any]:
    # Imported here because tracking itself uses ``start_if_held`` from this module.
    from app.services import auction_tracking

    statement = select(AuctionHouse).where(_employee_houses(employee))
    if house_id is not None:
        statement = statement.where(AuctionHouse.id == house_id)
    houses = sorted(db.scalars(statement).all(), key=lambda house: house_name(house).casefold())
    if house_id is not None and not houses:
        raise ApiError("HOUSE_NOT_FOUND", "This house was not found.", 404)
    values = auction_settings.values_for_houses(
        db, employee.company_id, [house.id for house in houses]
    )
    badges = auction_houses.badges(db, houses)
    scope = [holds_task(employee)]
    if house_id is not None:
        scope.append(Task.house_id == house_id)
    # A house that appeared between two queries is left for the next refresh.
    rows = [
        row
        for row in card_rows(db, *scope, by_deadline=house_id is None)
        if row.house_id in values
    ]
    waiting = waiting_among(db, employee.company_id, rows, values)
    me = own_person(db, employee)
    return {
        "houses": [badge(badges[house.id]) for house in houses],
        "columns": values[house_id]["board.columns"] if house_id is not None else [],
        "cards": cards(
            db,
            rows,
            values=values,
            holders={("employee", employee.id): me} if me else {},
            movable={row.id for row in rows if can_move(row, waiting=row.id in waiting)},
        ),
        "focus": auction_tracking.focus(db, employee),
    }


# ---- the form's rules ----------------------------------------------------------------


def _check_form(body: TaskFields, values: Mapping[str, Any], *, creating: bool) -> None:
    for field, key in FORM_RULES.items():
        if field not in type(body).model_fields:
            continue
        filled = getattr(body, field) not in (None, "", [])
        if filled and values[key] == "off":
            raise field_hidden(field, key)
        asked = creating or field in body.model_fields_set
        if asked and not filled and values[key] == "required":
            raise ApiError(
                "FIELD_REQUIRED",
                f"Fill in “{BY_KEY[key].label.en}”. This house requires it.",
                422,
                {"field": field},
            )


def _check_dates(task: Task) -> None:
    if task.start_date and task.deadline and task.deadline < task.start_date:
        raise ApiError(
            "DEADLINE_BEFORE_START",
            "The deadline is before the start date. Choose a later deadline.",
            422,
            {"field": "deadline"},
        )


def _check_points(points: Decimal, values: Mapping[str, Any]) -> None:
    precision = values["points.precision"]
    if points % POINT_STEPS[precision]:
        raise ApiError(
            "POINTS_PRECISION",
            "Points in this house are whole numbers."
            if precision == "whole"
            else "Points in this house go up in halves, such as 12 or 12.5.",
            422,
            {"field": "points"},
        )


def _save_metrics(
    db: Session, task: Task, scores: Sequence[MetricScore], values: Mapping[str, Any]
) -> bool:
    """Replace the scores of the metrics in use. A score for one switched off later is kept."""
    active = {metric["id"] for metric in values["metrics.list"] if metric["active"]}
    saved = {
        row.metric_id: row
        for row in db.scalars(select(TaskMetricScore).where(TaskMetricScore.task_id == task.id))
    }
    sent = {score.metric_id: score.score for score in scores}
    changed = False
    for metric_id, score in sent.items():
        row = saved.get(metric_id)
        if row is not None and row.score == score:
            continue
        if metric_id not in active:
            raise ApiError(
                "UNKNOWN_METRIC",
                "This house does not use one of these metrics. Reload the form and score it again.",
                422,
                {"metric_id": metric_id},
            )
        changed = True
        if row is not None:
            row.score = score
        else:
            db.add(
                TaskMetricScore(
                    company_id=task.company_id, task_id=task.id, metric_id=metric_id, score=score
                )
            )
    for metric_id, row in saved.items():
        if metric_id in active and metric_id not in sent:
            db.delete(row)
            changed = True
    return changed


# ---- giving work ---------------------------------------------------------------------


def _place(db: Session, task: Task, column: Mapping[str, Any]) -> None:
    """Put the card at the end of a column."""
    last = db.scalar(
        select(func.max(Task.position)).where(Task.house_id == task.house_id, Task.id != task.id)
    )
    task.stage = column["meaning"]
    task.house_column_id = column["id"]
    task.position = 0 if last is None else last + 1


def _check_direct(house: AuctionHouse, values: Mapping[str, Any]) -> None:
    if house.status != "active":
        raise ApiError(
            "HOUSE_ARCHIVED", "This house is archived. Restore it before giving out work.", 409
        )
    if not values["assignment.direct"]:
        raise ApiError(
            "DIRECT_ASSIGNMENT_OFF",
            "This house does not allow giving work directly. Change it in the house settings.",
            409,
        )


def _check_person(
    db: Session,
    house: AuctionHouse,
    task: Task,
    body: Assignment,
    values: Mapping[str, Any],
) -> tuple[Employee, str | None]:
    """The person who will hold the work, and the reason to keep when they are at the limit."""
    employee = db.scalar(
        select(Employee).where(Employee.id == body.employee_id, house_members(house))
    )
    if employee is None:
        raise ApiError(
            "NOT_IN_HOUSE", "This person does not take part in this house. Choose a member.", 422
        )
    limit = values["work.max_open_tasks"]
    if limit is None:
        return employee, None
    held = _open_counts(db, house.id, except_task=task.id, employee_id=employee.id)
    open_tasks = held.get(employee.id, 0)
    if open_tasks < limit:
        return employee, None
    details = {"open_tasks": open_tasks, "limit": limit}
    if values["work.limit_action"] == "block":
        raise ApiError(
            "OPEN_TASK_LIMIT",
            "This person already holds as many open tasks as this house allows. "
            "Choose someone else, or wait until they finish one.",
            409,
            details,
        )
    if not body.over_limit_reason:
        raise ApiError(
            "LIMIT_REASON_REQUIRED",
            "This person is at the open-task limit. Write a reason to give them more work.",
            409,
            details,
        )
    return employee, body.over_limit_reason


def _award(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    *,
    employee_id: UUID,
    points: Decimal,
    reason: str | None,
) -> TaskAward:
    """End the present award and start a new one. The assignee always equals the active award."""
    for old in db.scalars(
        select(TaskAward).where(TaskAward.task_id == task.id, TaskAward.state == "active")
    ):
        old.state = "ended"
        old.ended_at = datetime.now(UTC)
        old.ended_by_admin_id = admin.id
    # Before the insert: one person can have only one active award on a task.
    db.flush()
    award = TaskAward(
        company_id=task.company_id,
        house_id=house.id,
        task_id=task.id,
        employee_id=employee_id,
        agreed_points=points,
        source="direct",
        state="active",
        over_limit_reason=reason,
        awarded_by_admin_id=admin.id,
    )
    db.add(award)
    task.assignee_employee_id = employee_id
    db.flush()
    return award


def _tell_assigned(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    award: TaskAward,
    employee: Employee,
    values: Mapping[str, Any],
) -> None:
    points = number(award.agreed_points)
    house_en, house_ar = named(house)
    tell(
        db, task, house, admin, values["notifications.assigned"],
        kind="house_assigned",
        key=str(award.id),
        title=("New work assigned", "عمل جديد لك"),
        to_holder=(
            f"“{task.name}” in {house_en} is now yours, for {points} points.",
            f"أُسندت إليك «{task.name}» في {house_ar}، النقاط: {points}.",
        ),
        to_admins=(
            f"{admin.name} gave “{task.name}” to {employee.name}, for {points} points.",
            f"أُسندت «{task.name}» إلى {employee.name} بواسطة {admin.name}، النقاط: {points}.",
        ),
    )


def create(db: Session, admin: AdminUser, house_id: UUID, body: HouseTaskCreate) -> UUID:
    needed_ids = list(dict.fromkeys(body.depends_on))
    lock_tasks(db, admin, needed_ids)
    # There is no task row to lock yet, so the house row alone orders the open-task count.
    house = db.scalar(
        select(AuctionHouse)
        .where(AuctionHouse.id == house_id, managed_house(admin))
        .with_for_update(of=AuctionHouse)
        .execution_options(populate_existing=True)
    )
    if house is None:
        raise ApiError("HOUSE_NOT_FOUND", "This house was not found.", 404)
    if body.house_settings:
        auction_settings.save(
            db, admin, level="house", owner_id=house.id, set_values=body.house_settings, clear=[]
        )
    task = Task(
        company_id=house.company_id,
        house_id=house.id,
        name=body.title,
        description=body.description or None,
        status="active",
        stage=HELD,
        start_date=body.start_date,
        deadline=body.deadline,
        estimated_minutes=body.estimated_minutes,
        labels=body.labels,
        priority=body.priority or "",
    )
    _check_dates(task)
    db.add(task)
    db.flush()
    if body.task_settings:
        auction_settings.save(
            db, admin, level="task", owner_id=task.id, set_values=body.task_settings, clear=[]
        )
    values = task_values(db, task)
    _check_direct(house, values)
    _check_form(body, values, creating=True)
    _check_points(body.points, values)
    employee, reason = _check_person(db, house, task, body, values)
    _place(db, task, column_for(values["board.columns"], HELD, None))
    _save_metrics(db, task, body.metrics, values)
    db.add_all(
        TaskChecklistItem(task_id=task.id, title=title, completed=False, position=position)
        for position, title in enumerate(body.checklist)
    )
    if needed_ids:
        link_dependencies(db, task, house, needed_ids)
    award = _award(
        db, admin, task, house, employee_id=employee.id, points=body.points, reason=reason
    )
    log(db, admin, task, "created")
    log(
        db, admin, task, "assigned",
        {"employee_id": str(employee.id), "points": number(body.points)},
    )
    _tell_assigned(db, admin, task, house, award, employee, values)
    db.flush()
    return task.id


def assign(db: Session, admin: AdminUser, task_id: UUID, body: Assignment) -> None:
    """Give the work to someone else, or agree other points with the person who has it."""
    task, house = lock_task(db, admin, task_id)
    require_unfinished(task)
    values = task_values(db, task)
    _check_direct(house, values)
    _check_points(body.points, values)
    current = db.scalar(
        select(TaskAward).where(TaskAward.task_id == task.id, TaskAward.state == "active")
    )
    details = {"employee_id": str(body.employee_id), "points": number(body.points)}
    if current is not None and current.employee_id == body.employee_id:
        if current.agreed_points == body.points:
            return
        # The work stays where it is, so neither membership nor the limit is asked again.
        award = _award(
            db, admin, task, house,
            employee_id=current.employee_id,
            points=body.points,
            reason=current.over_limit_reason,
        )
        log(db, admin, task, "points_changed", details)
        if "holder" in values["notifications.assigned"]:
            tell_employee(
                db, task, admin, award.employee_id,
                kind="house_assigned",
                key=str(award.id),
                title=("Agreed points changed", "تغيّرت النقاط المتفق عليها"),
                message=(
                    f"“{task.name}” is now worth {number(body.points)} points.",
                    f"نقاط «{task.name}» أصبحت {number(body.points)}.",
                ),
            )
        db.flush()
        return
    employee, reason = _check_person(db, house, task, body, values)
    award = _award(
        db, admin, task, house, employee_id=employee.id, points=body.points, reason=reason
    )
    _place(db, task, column_for(values["board.columns"], HELD, None))
    log(db, admin, task, "assigned", details)
    _tell_assigned(db, admin, task, house, award, employee, values)
    if current is not None and "holder" in values["notifications.assigned"]:
        tell_employee(
            db, task, admin, current.employee_id,
            kind="house_assigned",
            key=f"{award.id}:moved",
            title=("Work moved to someone else", "انتقل العمل إلى شخص آخر"),
            message=(
                f"“{task.name}” is no longer with you. Your history on it is kept.",
                f"لم تعد «{task.name}» لديك. سجل عملك عليها محفوظ.",
            ),
        )
    db.flush()


def update(db: Session, admin: AdminUser, task_id: UUID, body: HouseTaskUpdate) -> None:
    task, _house = lock_task(db, admin, task_id)
    require_unfinished(task)
    values = task_values(db, task)
    sent = body.model_fields_set
    if "title" in sent and not body.title:
        raise ApiError("FIELD_REQUIRED", "Write a title.", 422, {"field": "title"})
    _check_form(body, values, creating=False)
    new = {
        "name": ("title", body.title),
        "description": ("description", body.description or None),
        "start_date": ("start_date", body.start_date),
        "deadline": ("deadline", body.deadline),
        "estimated_minutes": ("estimated_minutes", body.estimated_minutes),
        "labels": ("labels", body.labels),
        "priority": ("priority", body.priority or ""),
    }
    changed = []
    for column, (field, value) in new.items():
        if field in sent and getattr(task, column) != value:
            setattr(task, column, value)
            changed.append(field)
    _check_dates(task)
    if "metrics" in sent and _save_metrics(db, task, body.metrics, values):
        changed.append("metrics")
    if changed:
        log(db, admin, task, "updated", {"fields": changed})
    db.flush()


def archive(db: Session, admin: AdminUser, task_id: UUID, reason: str) -> None:
    """Off the board and out of the tracker's list. The award, history and time stay as they are."""
    task, _house = lock_task(db, admin, task_id)
    task.status = "archived"
    log(db, admin, task, "archived", {"reason": reason})
    db.flush()


# ---- moving --------------------------------------------------------------------------


def move(db: Session, employee: Employee, task_id: UUID, column_id: str) -> None:
    task, _house = get_held_task(db, employee, task_id, lock=True)
    values = task_values(db, task)
    columns = values["board.columns"]
    target = next((column for column in columns if column["id"] == column_id), None)
    if target is None:
        raise ApiError(
            "COLUMN_NOT_FOUND", "This column is no longer on the board. Refresh and try again.", 404
        )
    if column_for(columns, task.stage, task.house_column_id)["id"] == target["id"]:
        return
    code = refusal(
        meaning=task.stage,
        target=target["meaning"],
        is_holder=True,
        blocked=task.blocked_reason is not None,
        waiting=is_waiting(db, task, values),
    )
    if code is not None:
        raise ApiError(code, REFUSALS[code], 409)
    _move(db, employee, task, target)


def _move(db: Session, employee: Employee, task: Task, target: Mapping[str, Any]) -> None:
    before = task.stage
    _place(db, task, target)
    log(db, employee, task, "moved", {"from": before, "to": target["meaning"]})
    db.flush()


def start_if_held(db: Session, employee: Employee, task: Task) -> bool:
    """Move a held card to the first working column, when the rules allow it. True when it moved.

    Whether the house wants this (``board.follow_working_on``) is the caller's question.
    """
    try:
        task, _house = get_held_task(db, employee, task.id, lock=True)
    except ApiError:  # given to someone else a moment ago
        return False
    if task.stage != HELD:
        return False
    values = task_values(db, task)
    if not can_move(task, waiting=is_waiting(db, task, values)):
        return False
    _move(db, employee, task, column_for(values["board.columns"], WORKING, None))
    return True
