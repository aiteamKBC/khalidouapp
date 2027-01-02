"""House tasks: the board, the task form, giving out work and moving it (spec 023).

Services flush and the route commits once. Writers lock the task row, then the house row.
"""

from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.auction_houses.board import (
    AUCTION,
    HELD,
    OPEN_WORK,
    WORKING,
    column_for,
    refusal,
)
from app.domain.auction_houses.column_list import Wanted
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAuction,
    TaskAward,
    TaskChecklistItem,
    TaskMetricScore,
)
from app.schemas.auction_houses import (
    Assignment,
    HouseTaskCreate,
    TaskBatchCreate,
    HouseTaskUpdate,
    MetricScore,
)
from app.services import (
    auction_deadlines,
    auction_plans,
    auction_columns,
    auction_bids,
    auction_delivery,
    auction_failure,
    auction_houses,
    auction_lots,
    auction_performance_scope,
    auction_request_common,
    auction_reviews,
    auction_rounds,
    auction_routines,
    auction_settings,
    auction_shares,
    auction_strike_views,
    auction_viewers,
)
from app.services.auction_files import TASK_FILES, Upload, private_root
from app.services.auction_labels import house_name
from app.services.auction_manager_accounts import portal_manager
from app.services.auction_round_common import live_round
from app.services.auction_scope import (
    get_held_task,
    get_managed_house,
    managed_house,
    member_house,
    works_on,
)
from app.services.auction_share_notices import tell_ended
from app.services.auction_task_awards import (
    active_award,
    award as award_work,
    check_direct,
    check_house,
    check_person,
    place,
    refuse_own,
)
from app.services.auction_task_common import (
    badge,
    can_move,
    is_waiting,
    lock_task,
    log,
    number,
    require_unfinished,
    task_values,
    waiting_among,
)
from app.services.auction_task_notices import named, tell, tell_employee
from app.services.auction_task_parts import (
    link_dependencies,
    lock_tasks,
)
from app.services.auction_task_rules import (
    check_dates,
    check_form,
    check_new_files,
    check_points,
    check_saved_files,
)
from app.services.auction_task_views import card_rows, cards, still_shown
from app.services.task_attachments import MAX_TASK_ATTACHMENT_BYTES, stage_task_attachment

MAX_NEW_FILES = 20

REFUSALS = {
    "ONLY_HOLDER_MOVES": "Only the person doing this work can move its card.",
    "MOVE_IS_A_DECISION": "This step has its own button. A card can be dragged only between "
    "work that is waiting to start and work in progress.",
    "TASK_BLOCKED": "This task is blocked. Unblock it before moving it.",
    "WAITING_FOR_DEPENDENCIES": "This task waits for other tasks. It can start when they are done.",
}


# ---- reading -------------------------------------------------------------------------


def board(db: Session, admin: AdminUser, house_id: UUID) -> dict[str, Any]:
    house = get_managed_house(db, admin, house_id)
    values = auction_settings.values_for(db, admin.company_id, house_id=house.id)
    ids, counts = auction_columns.first_cards(
        db,
        values,
        Task.house_id == house.id,
        Task.company_id == admin.company_id,
        still_shown({house.id: values}),
        auction_lots.not_settled(),
    )
    rows = card_rows(db, Task.id.in_(ids)) if ids else []
    holders = auction_houses.people(
        db,
        admin.company_id,
        employee_ids={row.assignee_employee_id for row in rows if row.assignee_employee_id},
    )
    veiled = auction_viewers.veiled(db, admin, [row.id for row in rows])
    return {
        "house": auction_houses.house_card(db, admin, house),
        "columns": values["board.columns"],
        # Of every column in full. The cards are only its first ones.
        "counts": counts,
        # Managers decide; only the holder drags.
        "cards": cards(
            db,
            admin.company_id,
            rows,
            values={house.id: values},
            holders=holders,
            auctions=auction_viewers.card_auctions(db, admin, TaskAuction.house_id == house.id),
            veiled=veiled,
        ),
    }


def _employee_houses(employee: Employee):
    """Houses this person takes part in, or still has work in after leaving its teams."""
    return or_(
        member_house(employee),
        AuctionHouse.id.in_(select(Task.house_id).where(works_on(employee))),
    )


def employee_status(db: Session, employee: Employee) -> dict[str, Any]:
    if not settings.auction_houses_enabled:
        return {
            "enabled": False,
            "house_count": 0,
            "work_count": 0,
            "auction_count": 0,
            "offer_count": 0,
            "review_count": 0,
            "request_count": 0,
            "requests": False,
            "leaderboard": False,
            "statistics": False,
            "statistics_all": False,
            "standing": None,
            "manages": None,
        }
    house_count, pages = auction_performance_scope.status_of(
        db, employee, _employee_houses(employee)
    )
    return {
        "enabled": True,
        "employee_id": str(employee.id),
        "house_count": house_count,
        "work_count": db.scalar(
            select(func.count())
            .select_from(Task)
            .where(works_on(employee), Task.stage.in_(OPEN_WORK))
        ),
        "auction_count": auction_bids.waiting_count(db, employee),
        "offer_count": auction_shares.waiting_offers(db, employee),
        "review_count": auction_reviews.waiting_count(db, employee),
        "request_count": auction_request_common.waiting_count(db, employee),
        "requests": auction_request_common.shows_requests(db, employee),
        **pages,
        "standing": auction_strike_views.standing(db, employee),
        "manages": _manages(db, employee),
    }


def _manages(db: Session, employee: Employee) -> dict[str, int] | None:
    """For somebody who runs houses with their portal sign-in: how many, and the unread notices.
    None for everyone else, managers with a dashboard account among them."""
    account = portal_manager(db, employee)
    if account is None:
        return None
    # Imported here because tracking itself uses ``start_if_held`` from this module.
    from app.services.auction_tracking import unread_count

    return {
        "house_count": auction_houses.count_houses(db, account),
        "unread_count": unread_count(db, account),
        "review_count": auction_reviews.waiting_count(db, account),
        "request_count": auction_request_common.waiting_count(db, account),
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
    scope = [works_on(employee), still_shown(values)]
    counts: dict[str, int] = {}
    if house_id is not None:
        ids, counts = auction_columns.first_cards(
            db, values[house_id], *scope, Task.house_id == house_id
        )
        scope = [Task.id.in_(ids)]
    # A house that appeared between two queries is left for the next refresh.
    rows = [
        row
        for row in card_rows(db, *scope)
        if row.house_id in values
    ]
    waiting = waiting_among(db, employee.company_id, rows, values)
    holders = auction_houses.people(
        db,
        employee.company_id,
        employee_ids={row.assignee_employee_id for row in rows if row.assignee_employee_id},
    )
    return {
        "houses": [badge(badges[house.id]) for house in houses],
        "columns": values[house_id]["board.columns"] if house_id is not None else [],
        # One house: every column in full, while the cards are only its first ones.
        "counts": counts,
        "cards": cards(
            db,
            employee.company_id,
            rows,
            values=values,
            holders=holders,
            movable={
                row.id
                for row in rows
                if row.assignee_employee_id == employee.id
                and can_move(row, waiting=row.id in waiting)
            },
            viewer=employee,
        ),
        "offer_count": auction_shares.waiting_offers(db, employee),
        "review_count": auction_reviews.waiting_count(db, employee),
        "focus": auction_tracking.focus(db, employee),
    }


def column(
    db: Session, employee: Employee, house_id: UUID, column_id: str, wanted: Wanted, start: int
) -> dict[str, Any]:
    """One column of a house in full: only this person's own work, as on their board."""
    house = db.scalar(
        select(AuctionHouse).where(AuctionHouse.id == house_id, _employee_houses(employee))
    )
    if house is None:
        raise ApiError("HOUSE_NOT_FOUND", "This house was not found.", 404)
    return auction_columns.for_employee(db, employee, house, column_id, wanted, start)


# ---- giving work ---------------------------------------------------------------------


def save_metrics(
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


def tell_assigned(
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
        to_veiled=(
            f"{admin.name} gave “{task.name}” to {employee.name}.",
            f"أُسندت «{task.name}» إلى {employee.name} بواسطة {admin.name}.",
        ),
    )


def attach_files(
    db: Session,
    uploader: AdminUser | Employee,
    task: Task,
    uploads: Sequence[Upload],
    written: list[Path],
) -> None:
    """The files sent with a new task. ``written`` collects what to remove if a later step fails."""
    for upload in uploads:
        saved = stage_task_attachment(
            db,
            task,
            uploader=uploader,
            filename=upload.filename,
            content_type=upload.content_type,
            content=upload.read(MAX_TASK_ATTACHMENT_BYTES),
        )
        written.append(private_root(TASK_FILES) / saved.storage_path)


def _give(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    body: Assignment,
    values: Mapping[str, Any],
    plan: HouseTaskCreate,
) -> None:
    """The first person to hold a new task."""
    check_points(body.points, values)
    employee, reason = check_person(db, house, task, body, values)
    award = award_work(
        db, admin, task, house, employee_id=employee.id, points=body.points, reason=reason
    )
    if plan.crew:
        auction_plans.attach(db, admin, house, task, award, plan.crew)
    place(db, task, column_for(values["board.columns"], HELD, None))
    log(
        db, admin, task, "assigned",
        {"employee_id": str(employee.id), "points": number(body.points),
         **({"self_assigned":True} if admin.employee_id==employee.id else {})},
    )
    tell_assigned(db, admin, task, house, award, employee, values)


def create(
    db: Session,
    admin: AdminUser,
    house_id: UUID,
    body: HouseTaskCreate,
    uploads: Sequence[Upload],
    written: list[Path],
) -> UUID:
    """A new task with its files, given to a person or published, in one transaction."""
    kept_files = len(set(body.next_version.file_ids)) if body.next_version else 0
    if len(uploads) + kept_files > MAX_NEW_FILES:
        raise ApiError(
            "TOO_MANY_FILES",
            f"A task can start with up to {MAX_NEW_FILES} files. Add the others later.",
            422,
            {"field": "attachments", "limit": MAX_NEW_FILES},
        )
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
    check_house(house)
    if body.creation_token and db.scalar(select(Task.id).where(
        Task.house_id == house.id, Task.creation_token == body.creation_token
    )):
        raise ApiError("TASK_ALREADY_CREATED", "This task was already saved. Refresh the board.", 409)
    if body.house_settings:
        auction_settings.save(
            db, admin, level="house", owner_id=house.id, set_values=body.house_settings, clear=[]
        )
    task = Task(
        company_id=house.company_id,
        house_id=house.id,
        name=body.title,
        execution_mode=body.execution_mode,
        estimated_points=body.estimated_points,
        creation_token=body.creation_token,
        description=body.description or None,
        status="active",
        stage=HELD if body.assignment else AUCTION,
        start_date=body.start_date,
        deadline=body.deadline,
        deadline_time=body.deadline_time,
        deliverable=body.deliverable,
        estimated_minutes=body.estimated_minutes,
        labels=body.labels,
        priority=body.priority or "",
    )
    check_dates(task)
    db.add(task)
    db.flush()
    if body.task_settings:
        auction_settings.save(
            db, admin, level="task", owner_id=task.id, set_values=body.task_settings, clear=[]
        )
    values = task_values(db, task)
    auction_deadlines.check_rule(task, values, body.checklist)
    auction_plans.check_create(body, values)
    version = auction_routines.begin(db, admin, task, house, body, values)
    if body.assignment is not None:
        refuse_own(db, admin, house, body.assignment.employee_id)
        check_direct(values)
    check_form(body, values, creating=True)
    check_new_files(values, len(uploads) + kept_files)
    save_metrics(db, task, body.metrics, values)
    db.add_all(
        TaskChecklistItem(task_id=task.id, title=title, completed=False, position=position)
        for position, title in enumerate(body.checklist)
    )
    if needed_ids:
        link_dependencies(db, task, house, needed_ids)
    log(db, admin, task, "created", {"version": version.number} if version else None)
    if body.assignment is not None:
        _give(db, admin, task, house, body.assignment, values, body)
    elif body.auction is not None:
        auction_rounds.open_round(db, admin, task, house, body.auction, values)
    if version is not None:
        version.terms = auction_routines.terms_of(db, task)
    db.flush()
    if version is not None and body.next_version is not None:
        auction_routines.copy_files(db, task, version, body.next_version)
    # Last, so a refusal above costs no writing.
    attach_files(db, admin, task, uploads, written)
    if body.repeat:
        from datetime import datetime
        from app.domain.auction_houses.workday import CAIRO
        from app.services.auction_scheduled_work import schedule

        schedule(db, admin, body, version, datetime.now(CAIRO).date())
    db.flush()
    return task.id


def assign(db: Session, admin: AdminUser, task_id: UUID, body: Assignment) -> None:
    """Give the work to someone else, or agree other points with the person who has it."""
    task, house = lock_task(db, admin, task_id)
    current = active_award(db, task.id)
    if auction_shares.own_work(db, admin, current):
        raise ApiError(
            "OWN_WORK",
            "You are part of this work, so another manager has to change who has it "
            "or for how many points.",
            403,
        )
    refuse_own(db, admin, house, body.employee_id)
    auction_viewers.refuse_bidder(db, admin, task)
    auction_viewers.refuse_veiled(db, admin, task)
    require_unfinished(task)
    check_house(house)
    if live_round(db, task.id) is not None:
        raise ApiError(
            "AUCTION_LIVE",
            "This task is open for bids. Cancel the auction or choose a bid first.",
            409,
        )
    if (
        current is None
        and auction_lots.cutting(db, task) is not None
        and auction_failure.came_back(db, task) is None
    ):
        raise ApiError(
            "USE_REST",
            "This task is given out in units or parts. Decide about what is left of it instead.",
            409,
        )
    values = task_values(db, task)
    check_direct(values)
    if task.execution_mode:
        auction_plans.weight(body.points)
        if (current and current.lead_job and (current.agreed_points != body.points or current.employee_id != body.employee_id)) or (
            task.execution_mode == "team" and (not current or current.employee_id != body.employee_id)
        ):
            raise ApiError("REPLAN_REQUIRED", "Create a new team agreement before changing the lead or points.", 409)
    check_points(body.points, values)
    details = {"employee_id": str(body.employee_id), "points": number(body.points)}
    if current is not None and current.employee_id == body.employee_id:
        if current.agreed_points == body.points:
            return
        if not body.reason:
            raise ApiError(
                "FIELD_REQUIRED",
                "Write why the agreed points change.",
                422,
                {"field": "reason"},
            )
        # The work stays where it is, so neither membership nor the limit is asked again.
        award = award_work(
            db, admin, task, house,
            employee_id=current.employee_id,
            points=body.points,
            reason=current.over_limit_reason,
        )
        auction_delivery.move_to_award(db, current, award)
        auction_shares.move_to_award(db, admin, task, current, award)
        log(db, admin, task, "points_changed", {**details, "reason": body.reason})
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
    check_saved_files(db, task, values)
    employee, reason = check_person(db, house, task, body, values)
    award = award_work(
        db, admin, task, house, employee_id=employee.id, points=body.points, reason=reason
    )
    if current is not None:
        # The next person starts clean. What happened under the old award stays as history.
        auction_delivery.end_live(db, current)
        helpers = auction_shares.end_all(db, current)
        tell_ended(db, admin, task, set(helpers) - {employee.id}, archived=False)
    place(db, task, column_for(values["board.columns"], HELD, None))
    log(db, admin, task, "assigned", details)
    tell_assigned(db, admin, task, house, award, employee, values)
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
    auction_lots.refuse_settled(db, task)
    values = task_values(db, task)
    if body.seen_at is not None and body.seen_at != auction_deadlines.stamp(task):
        raise ApiError("STALE_TASK", "Someone edited this task. Refresh before saving.", 409)
    before = auction_deadlines.due_label(task)
    sent = body.model_fields_set
    if "title" in sent and not body.title:
        raise ApiError("FIELD_REQUIRED", "Write a title.", 422, {"field": "title"})
    check_form(body, values, creating=False)
    new = {
        "name": ("title", body.title),
        "description": ("description", body.description or None),
        "start_date": ("start_date", body.start_date),
        "deadline": ("deadline", body.deadline),
        "deadline_time": ("deadline_time", body.deadline_time),
        "estimated_minutes": ("estimated_minutes", body.estimated_minutes),
        "labels": ("labels", body.labels),
        "priority": ("priority", body.priority or ""),
    }
    changed = []
    for column, (field, value) in new.items():
        if field in sent and getattr(task, column) != value:
            setattr(task, column, value)
            changed.append(field)
    check_dates(task)
    if not task.deadline:
        task.deadline_time = None
    auction_deadlines.check_clock(task.deadline, task.deadline_time)
    if "deadline" in changed or "deadline_time" in changed:
        auction_rounds.follow_deadline(db, admin, task)
    if "metrics" in sent and save_metrics(db, task, body.metrics, values):
        changed.append("metrics")
    if not {"deadline", "deadline_time", "metrics"}.isdisjoint(changed):
        auction_shares.refuse_own_terms(db, admin, task)
        auction_shares.check_terms_reason(db, task, body.reason)
    if changed:
        why = {"reason": body.reason.strip()} if body.reason and body.reason.strip() else {}
        if "deadline_time" in changed and values["task_form.deadline"] == "off":
            raise ApiError("DEADLINE_OFF", "Deadlines are disabled.", 409)
        if before != auction_deadlines.due_label(task):
            task.reminded = None
            task.extension = None
            why.update({"previous_due": before, "due": auction_deadlines.due_label(task)})
        if task.assignee_employee_id and set(changed).intersection(
            ("deadline", "deadline_time", "title", "description")
        ):
            from uuid import uuid4
            from app.services.auction_task_notices import tell_many

            current = active_award(db, task.id)
            if current:
                tell_many(db, task, kind="house_terms", key=str(uuid4()),
                          title=("Task updated", "تغيرت تفاصيل المهمة"),
                          message=(task.name, task.name),
                          employee_ids=auction_delivery.crew(db, current))
        log(db, admin, task, "updated", {"fields": changed, **why})
    db.flush()


def archive(
    db: Session, admin: AdminUser, task_id: UUID, reason: str, *, confirm_closes: bool = False
) -> None:
    """Off the board and out of the tracker's list. The award, history and time stay as they are.

    Shares and a delivery still open end with it. Those of accepted work are its record and stay.
    """
    auction_lots.lock_family(db, task_id)
    task, house = lock_task(db, admin, task_id)
    auction_lots.refuse_settled(db, task)
    closes = auction_lots.archive_closes(db, task)
    if closes is not None and not confirm_closes:
        raise ApiError(
            "CONFIRM_CLOSES",
            "Some of this task was not given to anyone yet. Archiving closes that too.",
            409,
            closes,
        )
    auction_rounds.cancel_for_archive(db, admin, task, house, reason)
    award = active_award(db, task.id)
    if award is not None and award.posted_at is None:
        auction_delivery.end_live(db, award)
        tell_ended(db, admin, task, auction_shares.end_all(db, award), archived=True)
    task.status = "archived"
    log(db, admin, task, "archived", {"reason": reason})
    auction_lots.finish_ancestors(db, task)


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
    place(db, task, target)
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


def create_batch(db: Session, admin: AdminUser, house_id: UUID, body: TaskBatchCreate) -> dict:
    """One house, one transaction, including the notifications. No uploads or changed rules."""
    created = []
    for position, item in enumerate(body.tasks, 1):
        try:
            created.append(str(create(db, admin, house_id, item, [], [])))
        except ApiError as error:
            db.rollback()
            raise ApiError(error.code, error.message, error.status_code,
                           {**error.details, "position": position}) from None
    db.commit()
    return {"ids": created}
