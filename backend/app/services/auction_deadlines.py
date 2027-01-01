"""Deadline changes are serialized with awards, delivery, and other board edits."""

import re
from datetime import UTC
from uuid import uuid4

from sqlalchemy import and_, or_

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import OWN_MOVES
from app.domain.auction_houses.workday import CAIRO, instant
from app.models import AdminUser, Employee, Task
from app.schemas.auction_houses import AskExtension, HouseTaskUpdate, ResolveExtension
from app.services.auction_task_common import lock_task, log, task_values
from app.services.auction_task_notices import admins_for, tell_many


def overdue(now, table=Task):
    here = now.astimezone(CAIRO)
    return or_(table.deadline < here.date(), and_(
        table.deadline == here.date(), table.deadline_time < here.strftime("%H:%M")
    ))


def check_clock(day, clock):
    if clock:
        if day is None:
            raise ApiError("DATE_REQUIRED", "Choose a date before adding the time.", 422)
        here = instant(day, clock)
        if here.astimezone(UTC).astimezone(CAIRO).hour != here.hour:
            raise ApiError("INVALID_TIME", "Choose a valid local time in Cairo.", 422)


def check_rule(task, values, checklist):
    check_clock(task.deadline, task.deadline_time)
    rule = task.deliverable
    if rule == "checklist" and not checklist:
        raise ApiError("CHECKLIST_REQUIRED", "Add at least one checklist item.", 422)
    if rule in ("file", "link") and values["acceptance.documentation"] == "off":
        raise ApiError("DOCUMENTATION_OFF", "Enable delivery documentation first.", 422)
    if rule == "file" and not values["acceptance.max_files"]:
        raise ApiError("FILES_OFF", "Allow files for this delivery first.", 422)


def require_evidence(task, note, files):
    if task.deliverable == "link" and not re.search(r"(?i)\bhttps?://[^\s/]+", note or ""):
        raise ApiError("LINK_REQUIRED", "Include the delivery link in your note.", 422)
    if task.deliverable == "file" and not files:
        raise ApiError("FILE_REQUIRED", "Attach a delivery file.", 422)
    if task.deliverable == "checklist" and (
        not task.checklist_items or not all(item.completed for item in task.checklist_items)
    ):
        raise ApiError("CHECKLIST_INCOMPLETE", "Finish the checklist first.", 409)


def stamp(task):
    return (task.updated_at if task.updated_at.tzinfo else task.updated_at.replace(tzinfo=UTC))


def due_label(task):
    return f"{task.deadline} {task.deadline_time or '23:59'}" if task.deadline else None


def extension(db, actor, task_id, body):
    task, house = lock_task(db, actor, task_id)
    current = task.extension or {}
    if task.stage not in OWN_MOVES or not task.deadline or not task.assignee_employee_id:
        raise ApiError("EXTENSION_CLOSED", "Only open work with a deadline can be extended.", 409)
    managers = admins_for(db, house, actor, ("managers", "admins"))
    if isinstance(body, AskExtension) and isinstance(actor, Employee):
        if actor.id != task.assignee_employee_id:
            raise ApiError("LEAD_ONLY", "Only the lead can request more time.", 403)
        if current.get("state") == "pending":
            raise ApiError("EXTENSION_PENDING", "A request is already pending.", 409)
        if task_values(db, task)["task_form.deadline"] == "off":
            raise ApiError("DEADLINE_OFF", "Deadline changes are disabled.", 409)
        clock = body.time_requested or task.deadline_time
        check_clock(body.date_requested, clock)
        if instant(body.date_requested, clock) <= instant(task.deadline, task.deadline_time):
            raise ApiError("LATER_REQUIRED", "Choose a later deadline.", 422)
        task.extension = {
            "id": str(uuid4()), "state": "pending", "date": body.date_requested.isoformat(),
            "time": clock, "reason": body.reason, "before": due_label(task),
            "owner": str(actor.id),
        }
        log(db, actor, task, "extension_requested", task.extension)
        tell_many(db, task, kind="house_extension", key=task.extension["id"],
                  title=("Extension requested", "طلب تمديد موعد التسليم"),
                  message=(f"Open task “{task.name}”.", f"افتح مهمة «{task.name}»."), admin_ids=managers)
    elif isinstance(body, ResolveExtension) and isinstance(actor, AdminUser):
        from datetime import date
        from app.services import auction_shares, auction_tasks

        auction_shares.refuse_own_terms(db, actor, task)
        if (current.get("state") != "pending" or current.get("id") != str(body.request_id)
                or current.get("owner") != str(task.assignee_employee_id)
                or current.get("before") != due_label(task)):
            raise ApiError("EXTENSION_STALE", "The request changed. Refresh this task.", 409)
        if body.approve:
            auction_tasks.update(db, actor, task.id, HouseTaskUpdate(
                deadline=date.fromisoformat(current["date"]), deadline_time=current["time"],
                reason=current["reason"],
            ))
        state = "approved" if body.approve else "declined"
        task.extension = {**current, "state": state}
        log(db, actor, task, "extension_" + state, {"id": current["id"]})
        if not body.approve:
            tell_many(db, task, kind="house_extension_decision", key=current["id"],
                      title=("Extension declined", "تم رفض طلب التمديد"),
                      message=(f"Open task “{task.name}”.", f"افتح مهمة «{task.name}»."), employee_ids=[task.assignee_employee_id])
    else:
        raise ApiError("FORBIDDEN", "You cannot perform this action.", 403)
    db.flush()
