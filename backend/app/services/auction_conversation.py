"""Only actual participants in this work can be addressed. A tag grants no access."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import exists, literal, or_, select
from sqlalchemy.orm import undefer

from app.core.exceptions import ApiError
from app.models import AdminUser, AuctionHouseManager, Employee, TaskAward, TaskAwardShare, TaskComment, TaskNotification
from app.services.auction_comments import for_worker, outside_auctions
from app.services.auction_scope import in_use
from app.services.auction_shares import ACCEPTED
from app.services.auction_task_common import lock_task, log
from app.services.auction_task_notices import tell_many


def own(row, actor):
    return (row.employee_id if isinstance(actor, Employee) else row.admin_user_id) == actor.id


def targets(db, task, actor, *, known=None):
    if not task.assignee_employee_id or task.status != "active":
        return []
    own_id = actor.id if isinstance(actor, Employee) else actor.employee_id
    active = select(TaskAward.id).where(TaskAward.task_id == task.id, TaskAward.state == "active")
    helpers = select(TaskAwardShare.employee_id).where(
        TaskAwardShare.award_id.in_(active), TaskAwardShare.state == ACCEPTED)
    staff = select(literal("e:"), Employee.id, Employee.name).where(
        Employee.company_id == task.company_id, Employee.id != own_id,
        Employee.status == "active", exists(active),
        or_(Employee.id == task.assignee_employee_id, Employee.id.in_(helpers)),
    )
    if isinstance(actor, Employee):
        if known is not None:
            staff = staff.where(Employee.id.in_(known))
        elif actor.id != task.assignee_employee_id:
            from app.services.auction_share_views import SEE_ALL
            from app.services.auction_task_common import task_values

            if not task_values(db, task)[SEE_ALL]:
                staff = staff.where(Employee.id == task.assignee_employee_id)
    managers = select(literal("a:"), AdminUser.id, AdminUser.name).join(
        AuctionHouseManager, AdminUser.id == AuctionHouseManager.admin_user_id
    ).where(
        AuctionHouseManager.house_id == task.house_id,
        AdminUser.company_id == task.company_id, in_use(),
        or_(AdminUser.employee_id.is_(None), AdminUser.employee_id != own_id),
    )
    if isinstance(actor, AdminUser):
        managers = managers.where(AdminUser.id != actor.id)
    recipients = staff.union_all(managers.where(exists(active))).subquery()
    return [{"key": prefix + str(uid), "name": name}
            for prefix, uid, name in db.execute(
                select(recipients).order_by(recipients.c.name, recipients.c.id).limit(200))]


def notify(db, task, actor, key, kind, source, title):
    if key not in {entry["key"] for entry in targets(db, task, actor)}:
        raise ApiError("INVALID_RECIPIENT", "Choose a current participant or manager.", 422)
    uid = UUID(key[2:])
    manager = key.startswith("a:")
    # Upgrade the ordinary notification when the recipient already received it.
    dedupe = f"{kind}:{source}:{'admin' if manager else 'employee'}:{uid}"
    note = db.scalar(select(TaskNotification).where(
        TaskNotification.task_id == task.id, TaskNotification.company_id == task.company_id,
        TaskNotification.dedupe_key == dedupe))
    if note:
        note.title, note.title_ar = title
    else:
        tell_many(db, task, kind=kind, key=source, title=title, message=(f"Open task “{task.name}”.", f"افتح مهمة «{task.name}»."),
                  employee_ids=[] if manager else [uid], admin_ids=[uid] if manager else [])


def check_reply(db, actor, task, reply):
    if not reply:
        return
    statement = select(TaskComment.id).where(TaskComment.task_id == task.id, TaskComment.id == reply)
    if isinstance(actor, Employee):
        statement = statement.where(for_worker(task))
    else:
        # Do not let a reply quote or reference a sealed bid note in a public thread.
        statement = statement.where(for_worker(task), outside_auctions(task))
    if db.scalar(statement) is None:
        raise ApiError("COMMENT_NOT_FOUND", "Choose a shared comment on this task.", 404)


def edit(db, actor, task_id, comment_id, body):
    task, _ = lock_task(db, actor, task_id)
    row = db.scalar(select(TaskComment).options(undefer(TaskComment.revisions)).where(TaskComment.task_id == task.id,
                    TaskComment.id == comment_id).with_for_update())
    if not row or not own(row, actor):
        raise ApiError("COMMENT_NOT_FOUND", "You can edit only your own comment.", 404)
    history = row.revisions or []
    if len(history) != body.revision or len(history) >= 20:
        raise ApiError("COMMENT_CHANGED", "Refresh or add another comment.", 409)
    if row.body == body.body:
        return
    row.revisions = [*history, {"body": row.body, "edited_at": datetime.now(UTC).isoformat()}]
    row.body = body.body
    log(db, actor, task, "comment_edited", {"comment_id": str(row.id)})
    db.flush()


def history(db, actor, task_id, comment_id):
    from app.services.auction_task_common import read_task
    from app.services import auction_viewers

    task, _ = read_task(db, actor, task_id)
    query = select(TaskComment).options(undefer(TaskComment.revisions)).where(TaskComment.id == comment_id, TaskComment.task_id == task.id)
    if isinstance(actor, Employee):
        query = query.where(for_worker(task))
    elif auction_viewers.standing_on(db, actor, task).role != auction_viewers.READER:
        query = query.where(or_(TaskComment.admin_user_id == actor.id, outside_auctions(task)))
    row = db.scalar(query)
    if not row:
        raise ApiError("COMMENT_NOT_FOUND", "Comment not found.", 404)
    return row.revisions or []
