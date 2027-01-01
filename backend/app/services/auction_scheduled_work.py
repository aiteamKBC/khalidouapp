"""Opt-in recurring publications and deadline reminders, run by the existing minute worker."""

import logging
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid5

from sqlalchemy import and_, exists, or_, select, update

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.auction_houses.board import OWN_MOVES, REVIEW, SUBMITTED
from app.domain.auction_houses.workday import CAIRO, following
from app.models import (
    AdminUser, AuctionHouse, RoutineTask, Task, TaskAttachment, TaskSubmission,
)
from app.schemas.auction_houses import HouseTaskCreate
from app.services.auction_accounts import refuse_unlinked_account
from app.services.auction_deadlines import overdue
from app.services.auction_routines import is_over, newest_version
from app.services.auction_scope import in_use, managed_house
from app.services.auction_task_awards import active_award
from app.services.auction_task_notices import admins_for, tell_many

logger = logging.getLogger(__name__)


def schedule(db, admin, body, version, today):
    if not version:
        raise ApiError("ROUTINE_REQUIRED", "Name this routine before scheduling it.", 422)
    routine = db.get(RoutineTask, version.routine_id)
    rule = body.repeat
    due = following(today, rule.frequency, today.day)
    if not due <= rule.until <= today + timedelta(days=366):
        raise ApiError("INVALID_END", "Choose an end date after the first repeat, within a year.", 422)
    if body.depends_on or body.house_settings or (body.auction and body.auction.parts):
        raise ApiError("MANUAL_ONLY", "Publish dependencies, rule changes and split lots manually.", 422)
    template = body.model_dump(mode="json", exclude_none=True, exclude={
        "new_routine", "next_version", "repeat", "creation_token", "house_settings",
    })
    if body.assignment:
        template["assignment"].pop("over_limit_reason", None)
    db.flush()
    # Only reuse files that were in the manager's original template.
    files = list(db.scalars(select(TaskAttachment.storage_path).where(
        TaskAttachment.task_id == version.task_id,
        TaskAttachment.uploader_admin_user_id.is_not(None)).limit(20)))
    routine.schedule = {"files": files, "by": str(admin.id), "start": today.isoformat(), "template": template,
                        "last": version.number, **rule.model_dump(mode="json")}
    routine.next_run = due


def _publish(db, routine, today):
    from app.services.auction_tasks import create

    plan = routine.schedule
    origin = date.fromisoformat(plan["start"])
    until = date.fromisoformat(plan["until"])
    due = routine.next_run
    if today > until:
        routine.next_run = None
        return
    # Never backfill an outage with multiple assignments. Preserve month-end anchors.
    while (nxt := following(due, plan["frequency"], origin.day)) <= today:
        due = nxt
    routine.next_run = nxt if nxt <= until else None
    version = newest_version(db, routine)
    if not version or version.number != plan["last"]:
        routine.next_run = None
        return
    admin = db.scalar(select(AdminUser).where(
        AdminUser.id == UUID(plan["by"]), AdminUser.company_id == routine.company_id, in_use()))
    if not admin or not db.scalar(select(AuctionHouse.id).where(
            AuctionHouse.id == routine.house_id, managed_house(admin), AuctionHouse.status == "active")):
        raise ApiError("ACCESS_CHANGED", "Check who manages this routine.", 409)
    refuse_unlinked_account(db, admin)
    if not is_over(db, routine.company_id, version):
        routine.schedule = {**plan, "status": "unfinished"}
        return
    data = {**plan["template"], "creation_token": str(uuid5(routine.id, due.isoformat()))}
    for field in ("deadline", "start_date"):
        if data.get(field):
            data[field] = (today + (date.fromisoformat(data[field]) - origin)).isoformat()
    data["next_version"] = {"routine_id": routine.id, "number": version.number + 1,
                            "file_ids": list(db.scalars(select(TaskAttachment.id).where(
                                TaskAttachment.task_id == version.task_id,
                                TaskAttachment.uploader_admin_user_id.is_not(None),
                                TaskAttachment.storage_path.in_(plan.get("files", []))).limit(20)))}
    create(db, admin, routine.house_id, HouseTaskCreate.model_validate(data), [], [])
    routine.schedule = {**plan, "last": version.number + 1, "status": "published"}
    routine.next_run = nxt if nxt <= until else None


def _repeat(db, uid, house_id, today):
    # Same lock order used by manual publication, then re-check eligibility.
    if not db.scalar(select(AuctionHouse.id).where(
            AuctionHouse.id == house_id).with_for_update(skip_locked=True)):
        return
    routine = db.scalar(select(RoutineTask).where(
        RoutineTask.id == uid, RoutineTask.house_id == house_id, RoutineTask.stopped_at.is_(None),
        RoutineTask.next_run <= today).with_for_update(skip_locked=True))
    if not routine:
        return
    try:
        with db.begin_nested():
            _publish(db, routine, today)
    except (ApiError, ValueError):
        # Never bypass membership, role, delivery or capacity checks.
        routine.next_run = None
        routine.schedule = {**routine.schedule, "status": "needs_review"}
        previous = newest_version(db, routine)
        if previous:
            task = db.get(Task, previous.task_id)
            house = db.get(AuctionHouse, house_id)
            tell_many(db, task, kind="house_schedule", key=str(previous.id),
                      title=("Review paused schedule", "الجدول متوقف ويحتاج مراجعة"),
                      message=(f"Open task “{task.name}”.", f"افتح مهمة «{task.name}»."),
                      admin_ids=admins_for(db, house, None, ("managers", "admins")))


def _due(now):
    local = now.astimezone(CAIRO)
    soon = (now + timedelta(hours=2)).astimezone(CAIRO)
    late = overdue(now)
    near = or_(and_(Task.deadline_time.is_(None), Task.deadline == local.date(), local.hour >= 10),
               and_(Task.deadline_time.is_not(None), or_(
                   Task.deadline < soon.date(),
                   and_(Task.deadline == soon.date(), Task.deadline_time <= soon.strftime("%H:%M")))))
    stale = exists().where(
        TaskSubmission.task_id == Task.id, TaskSubmission.state == "review",
        TaskSubmission.submitted_at <= now - timedelta(hours=24))
    return and_(
        Task.status == "active", Task.assignee_employee_id.is_not(None),
        or_(
            and_(Task.stage.in_(OWN_MOVES),
                 or_(and_(late, or_(Task.reminded.is_(None), Task.reminded != "late")),
                     and_(near, Task.reminded.is_(None)))),
            and_(Task.stage.in_([SUBMITTED, REVIEW]), stale,
                 or_(Task.reminded.is_(None), Task.reminded != "review")),
        ),
    )


def _remind(db, uid, now):
    from app.services.auction_delivery import crew

    task = db.scalar(select(Task).where(Task.id == uid, _due(now))
                     .with_for_update(skip_locked=True, of=Task))
    if not task:
        return
    house = db.get(AuctionHouse, task.house_id)
    award = active_award(db, task.id)
    if not award or not house or house.status != "active":
        return
    here = now.astimezone(CAIRO)
    state = "review" if task.stage not in OWN_MOVES else (
        "late" if (task.deadline, task.deadline_time or "23:59") <
        (here.date(), here.strftime("%H:%M")) else "soon")
    titles = {"soon": ("Due soon", "اقترب موعد التسليم"),
              "late": ("Past deadline", "تجاوز موعد التسليم"),
              "review": ("Waiting for review for 24 hours", "بانتظار المراجعة منذ ٢٤ ساعة")}
    # A background notice must not invalidate a manager’s open edit form.
    db.execute(update(Task).where(Task.id == task.id).values(reminded=state, updated_at=Task.updated_at))
    tell_many(db, task, kind="house_due_" + state,
              key=f"{award.id}:{task.deadline}:{task.deadline_time}",
              title=titles[state], message=(f"Open task “{task.name}”.", f"افتح مهمة «{task.name}»."),
              employee_ids=crew(db, award) if state != "review" else (),
              admin_ids=admins_for(db, house, None, ("managers", "admins")) if state != "soon" else ())


def run(db, now=None):
    if not settings.auction_houses_enabled:
        return
    now = now or datetime.now(UTC)
    here = now.astimezone(CAIRO)
    repeats = db.execute(select(RoutineTask.id, RoutineTask.house_id).where(
        RoutineTask.stopped_at.is_(None), RoutineTask.next_run <= here.date()
    ).order_by(RoutineTask.next_run, RoutineTask.id).limit(10)).all() if here.hour >= 9 else []
    reminders = db.scalars(select(Task.id).join(AuctionHouse, Task.house_id == AuctionHouse.id)
                           .where(_due(now), AuctionHouse.status == "active")
                           .order_by(Task.deadline, Task.id).limit(30)).all()
    db.rollback()
    jobs = [(_repeat, (uid, hid, here.date())) for uid, hid in repeats]
    jobs.extend((_remind, (uid, now)) for uid in reminders)
    for fn, arguments in jobs:
        try:
            fn(db, *arguments)
            db.commit()
        except Exception as error:
            db.rollback()
            logger.error("Scheduled work retry needed (%s)", type(error).__name__)
