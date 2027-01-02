"""Work proposals and post-delivery checks. Never grants an administrative identity."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from app.core.exceptions import ApiError
from app.domain.auction_houses.board import WORKING, column_for
from app.models import TaskAwardShare
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAward,
    TaskNotification,
    TaskSubmission,
    TaskSubmissionFile,
)
from app.models.work_flow import WorkGrant, WorkCheck, WorkRequest
from app.services import auction_task_awards
from app.services.auction_scope import managed_house, member_house
from app.services.auction_task_common import log, task_values
from app.services.auction_task_notices import tell_many
from app.services.work_permissions import allowed, allowed_sql, forbidden, manages_sql, recipients

PAGE = 30


def _stale():
    return ApiError("WORK_CHANGED", "The work changed. Refresh before continuing.", 409)


def spaces(db, actor):
    if isinstance(actor, AdminUser):
        scope = managed_house(actor)
    else:
        scope = or_(member_house(actor), allowed_sql(actor, "propose"))
    return [
        {"id": str(idx), "name": en or ar, "company": everyone}
        for idx, en, ar, everyone in db.execute(
            select(
                AuctionHouse.id, AuctionHouse.name_en, AuctionHouse.name_ar, AuctionHouse.everyone
            )
            .where(
                scope, AuctionHouse.status == "active", AuctionHouse.company_id == actor.company_id
            )
            .order_by(AuctionHouse.name_en, AuctionHouse.id)
            .limit(250)
        )
    ]


def propose(db, employee, body):
    house = db.scalar(
        select(AuctionHouse)
        .where(
            AuctionHouse.id == body.house_id,
            AuctionHouse.company_id == employee.company_id,
            AuctionHouse.status == "active",
            or_(member_house(employee), allowed_sql(employee, "propose")),
        )
        .with_for_update()
    )
    if not house or employee.status != "active":
        raise forbidden()
    return receive(db, house, "employee", str(body.key), body.title, body.description, employee.id)


def receive(db, house, source, key, title, description, employee_id=None):
    existing = select(WorkRequest).where(
        WorkRequest.company_id == house.company_id,
        WorkRequest.source == source,
        WorkRequest.source_key == key,
    )
    row = db.scalar(existing)
    if not row:
        row = WorkRequest(
            company_id=house.company_id,
            house_id=house.id,
            employee_id=employee_id,
            source=source,
            source_key=key,
            title=title,
            description=description,
        )
        try:
            with db.begin_nested():
                db.add(row)
                db.flush()
        except IntegrityError:
            row = db.scalar(existing)
            if not row:
                raise
        else:
            for admin_id in recipients(db, house, "triage"):
                db.add(
                    TaskNotification(
                        company_id=house.company_id,
                        admin_user_id=admin_id,
                        notification_type="house_work_request",
                        title="New work request",
                        message="Open the work inbox to review the request.",
                        dedupe_key=f"work-inbox:{row.id}:{admin_id}",
                    )
                )
    if (row.employee_id, row.house_id) != (employee_id, house.id):
        raise _stale()
    if source == "employee" and (title, description) != (row.title, row.description):
        raise _stale()
    return {"id": str(row.id), "state": row.state}


def requests(db, actor, offset, *, houses=None):
    scope = (
        manages_sql(actor, "triage")
        if isinstance(actor, AdminUser)
        else WorkRequest.employee_id == actor.id
    )
    query = (
        select(WorkRequest, AuctionHouse.name_en, AuctionHouse.name_ar, Employee.name)
        .join(AuctionHouse, AuctionHouse.id == WorkRequest.house_id)
        .outerjoin(
            Employee,
            (Employee.id == WorkRequest.employee_id) & (Employee.company_id == actor.company_id),
        )
        .where(
            WorkRequest.company_id == actor.company_id,
            AuctionHouse.company_id == actor.company_id,
            scope,
        )
    )
    if houses is not None:
        query = query.where(WorkRequest.house_id.in_(houses))
    items = db.execute(
        query.order_by(
            (WorkRequest.state == "new").desc(), WorkRequest.created_at.desc(), WorkRequest.id
        )
        .offset(offset)
        .limit(PAGE + 1)
    ).all()
    return {
        "more": len(items) > PAGE,
        "items": [
            {
                "id": str(r.id),
                "title": r.title,
                "description": r.description,
                "house_id": str(r.house_id),
                "house": en or ar,
                "source": r.source,
                "requested_by": name,
                "state": r.state,
                "reason": r.reason,
                "task_id": str(r.task_id) if r.task_id else None,
            }
            for r, en, ar, name in items[:PAGE]
        ],
    }


def _resolve(db, admin, request_id):
    row = db.scalar(
        select(WorkRequest)
        .join(AuctionHouse, AuctionHouse.id == WorkRequest.house_id)
        .where(
            WorkRequest.company_id == admin.company_id,
            WorkRequest.id == request_id,
            manages_sql(admin, "triage"),
            AuctionHouse.status == "active",
        )
        .with_for_update(of=WorkRequest)
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise forbidden()
    if row.state != "new":
        raise _stale()
    row.decided_by = admin.id
    return row


def _notice(db, row):
    if row.employee_id:
        db.add(
            TaskNotification(
                company_id=row.company_id,
                employee_id=row.employee_id,
                notification_type="house_work_request",
                title="Work request updated",
                message=f"{row.title} · {row.state}",
                dedupe_key=f"work-state:{row.id}:{row.state}",
            )
        )


def reject(db, admin, request_id, body):
    row = _resolve(db, admin, request_id)
    row.state, row.reason = "declined", body.reason
    _notice(db, row)


def publish(db, admin, request_id, body):
    from app.services.auction_tasks import create

    row = _resolve(db, admin, request_id)
    if body.repeat or body.next_version or body.new_routine or body.house_settings:
        raise ApiError("ONE_REQUEST", "A request must create one task.", 422)
    row.task_id = create(db, admin, row.house_id, body, [], [])
    row.state = "published"
    _notice(db, row)
    return {"id": str(row.task_id)}


def finish(db, task):
    # The close intent and point ledger share the acceptance transaction.
    item = db.scalar(
        select(WorkRequest)
        .where(
            WorkRequest.company_id == task.company_id,
            WorkRequest.task_id == task.id,
            WorkRequest.state == "published",
        )
        .with_for_update()
    )
    if item:
        if item.source == "support":
            item.state, item.retry_at = "close_pending", datetime.now(UTC)
        else:
            item.state = "completed"
            _notice(db, item)


def _current(company_id):
    return (
        select(TaskSubmission, Task, TaskAward)
        .join(Task, Task.id == TaskSubmission.task_id)
        .join(TaskAward, TaskAward.id == TaskSubmission.award_id)
        .where(
            TaskSubmission.company_id == company_id,
            Task.company_id == company_id,
            TaskSubmission.house_id == Task.house_id,
            Task.status == "active",
            TaskAward.task_id == Task.id,
            TaskAward.company_id == company_id,
            TaskAward.house_id == Task.house_id,
            TaskSubmission.state == "review",
            TaskAward.state == "active",
            TaskAward.posted_at.is_(None),
        )
    )


def deliveries(db, admin, offset):
    rows = db.execute(
        _current(admin.company_id)
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(manages_sql(admin, "triage"), AuctionHouse.status == "active")
        .order_by(TaskSubmission.submitted_at, TaskSubmission.id)
        .offset(offset)
        .limit(PAGE + 1)
    ).all()
    ids = [sub.id for sub, _, _ in rows[:PAGE]]
    checks = (
        db.execute(
            select(WorkCheck, Employee.name)
            .join(Employee, Employee.id == WorkCheck.employee_id)
            .where(
                WorkCheck.company_id == admin.company_id,
                Employee.company_id == admin.company_id,
                WorkCheck.submission_id.in_(ids),
                WorkCheck.state.in_(["waiting", "passed"]),
            )
        ).all()
        if ids
        else []
    )
    return {
        "more": len(rows) > PAGE,
        "items": [
            {
                "id": str(sub.id),
                "task_id": str(task.id),
                "title": task.name,
                "house_id": str(task.house_id),
                "note": sub.note,
                "required": sub.test_required,
                "revision": sub.revision,
                "checks": [
                    {"id": str(c.id), "name": name, "state": c.state, "note": c.note}
                    for c, name in checks
                    if c.submission_id == sub.id
                ],
            }
            for sub, task, _ in rows[:PAGE]
        ],
    }


def choices(db, admin, house_id):
    from app.services.auction_scope import house_members

    house = db.scalar(
        select(AuctionHouse).where(AuctionHouse.id == house_id, manages_sql(admin, "triage"))
    )
    if not house:
        raise ApiError("HOUSE_NOT_FOUND", "This house was not found.", 404)
    people = db.execute(
        select(Employee.id, Employee.name, Employee.employee_code)
        .where(house_members(house))
        .order_by(Employee.name, Employee.id)
        .limit(250)
    )
    testers = db.execute(
        select(Employee.id, Employee.name, Employee.employee_code)
        .join(WorkGrant, Employee.id == WorkGrant.employee_id)
        .where(
            Employee.company_id == admin.company_id,
            WorkGrant.company_id == admin.company_id,
            Employee.status == "active",
            WorkGrant.test.is_(True),
            WorkGrant.house_id == house_id,
        )
        .order_by(Employee.name)
        .limit(250)
    )

    def options(rows):
        return [{"id": str(idx), "name": name, "code": code} for idx, name, code in rows]

    from app.services.auction_settings import values_for

    rules = values_for(db, admin.company_id, house_id=house.id)
    return {
        "people": options(people),
        "testers": options(testers),
        "teams": rules["helpers.allowed"],
        "keep": max(1, rules["helpers.keep_percent"]),
        "maximum": min(20, rules["helpers.max_people"] or 20),
        "exclude_lead": None if allowed(db, admin, house, "assign_self") else admin.employee_id,
        "manager": admin.employee_id,
    }


def assign_test(db, admin, body):
    from app.services.auction_delivery import crew

    row = db.execute(
        _current(admin.company_id)
        .where(TaskSubmission.id == body.submission_id)
        .with_for_update(of=Task)
        .execution_options(populate_existing=True)
    ).first()
    if row is None:
        raise _stale()
    sub, task, award = row
    house = db.scalar(
        select(AuctionHouse)
        .where(
            AuctionHouse.id == task.house_id, managed_house(admin), AuctionHouse.status == "active"
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not house or not allowed(db, admin, house, "triage"):
        raise forbidden()
    if not db.execute(_current(admin.company_id).where(TaskSubmission.id == sub.id)).first():
        raise _stale()
    people = set(body.employees)
    eligible = {UUID(item["id"]) for item in choices(db, admin, task.house_id)["testers"]}
    if (
        len(people) != len(body.employees)
        or not people.issubset(eligible)
        or people & crew(db, award)
    ):
        raise ApiError(
            "BAD_TESTER", "Choose active testers who did not work on this delivery.", 422
        )
    old = list(
        db.scalars(
            select(WorkCheck).where(
                WorkCheck.submission_id == sub.id,
                WorkCheck.company_id == admin.company_id,
                WorkCheck.state.in_(["waiting", "passed"]),
            )
        )
    )
    if any(c.state == "passed" for c in old) or set(body.replaces) != {c.id for c in old}:
        raise _stale()
    for check in old:
        check.state = "replaced"
    sub.test_required = True
    new = [
        WorkCheck(
            company_id=admin.company_id,
            house_id=house.id,
            submission_id=sub.id,
            assigned_by=admin.id,
            employee_id=person,
        )
        for person in people
    ]
    db.add_all(new)
    db.flush()
    log(db, admin, task, "test_assigned", {"revision": sub.revision, "count": len(new)})
    tell_many(
        db,
        task,
        kind="house_work_check",
        key=str(new[0].id),
        employee_ids=people,
        title=("Ready to test", "جاهز للاختبار"),
        message=(task.name, task.name),
    )
    return {"assigned": len(people)}


def _assigned(employee, houses=None):
    query = (
        _current(employee.company_id)
        .join(WorkCheck, WorkCheck.submission_id == TaskSubmission.id)
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(
            WorkCheck.company_id == employee.company_id,
            WorkCheck.employee_id == employee.id,
            WorkCheck.state == "waiting",
            WorkCheck.house_id == Task.house_id,
            AuctionHouse.company_id == employee.company_id,
            AuctionHouse.status == "active",
            allowed_sql(employee, "test"),
            TaskAward.employee_id != employee.id,
            ~select(TaskAwardShare.id)
            .where(
                TaskAwardShare.award_id == TaskAward.id,
                TaskAwardShare.employee_id == employee.id,
                TaskAwardShare.state == "accepted",
            )
            .exists(),
        )
    )
    if houses is None:
        return query
    return query.where(
        WorkCheck.house_id.in_(houses),
        select(WorkGrant.id).where(
            WorkGrant.company_id == employee.company_id, WorkGrant.employee_id == employee.id,
            WorkGrant.house_id == WorkCheck.house_id, WorkGrant.workspace_role_id.is_not(None),
            WorkGrant.test.is_(True)
        ).correlate(WorkCheck).exists(),
    )


def tests(db, employee, offset, *, houses=None):
    rows = db.execute(
        _assigned(employee, houses)
        .add_columns(WorkCheck.id)
        .order_by(WorkCheck.created_at, WorkCheck.id)
        .offset(offset)
        .limit(PAGE + 1)
    ).all()
    ids = [sub.id for sub, _, _, _ in rows[:PAGE]]
    files = (
        list(
            db.scalars(
                select(TaskSubmissionFile).where(
                    TaskSubmissionFile.company_id == employee.company_id,
                    TaskSubmissionFile.submission_id.in_(ids),
                )
            )
        )
        if ids
        else []
    )
    return {
        "more": len(rows) > PAGE,
        "items": [
            {
                "id": str(idx),
                "title": task.name,
                "description": task.description,
                "note": sub.note,
                "revision": sub.revision,
                "files": [
                    {"id": str(f.id), "name": f.file_name}
                    for f in files
                    if f.submission_id == sub.id
                ],
            }
            for sub, task, _, idx in rows[:PAGE]
        ],
    }


def file(db, employee, check_id, file_id, *, houses=None):
    from app.services.auction_review_views import _delivered

    result = db.execute(_assigned(employee, houses).where(WorkCheck.id == check_id)).first()
    if not result:
        raise forbidden()
    sub, _, award = result
    return _delivered(db, award.id, sub.id, file_id)


def decide(db, employee, check_id, body, *, houses=None):
    from app.services.auction_delivery import crew

    row = db.execute(
        _assigned(employee, houses).where(WorkCheck.id == check_id).with_for_update(of=Task)
    ).first()
    if not row:
        raise _stale()
    sub, task, award = row
    house = db.scalar(
        select(AuctionHouse)
        .where(AuctionHouse.id == task.house_id, AuctionHouse.company_id == employee.company_id)
        .with_for_update()
    )
    if not db.execute(
        _assigned(employee, houses).where(WorkCheck.id == check_id)
    ).first() or employee.id in crew(db, award):
        raise _stale()
    db.refresh(sub)
    result = "passed" if body.result == "pass" else "returned"
    for check in db.scalars(
        select(WorkCheck)
        .where(
            WorkCheck.submission_id == sub.id,
            WorkCheck.company_id == employee.company_id,
            WorkCheck.state == "waiting",
        )
        .with_for_update()
    ):
        check.state = result if check.id == check_id else "superseded"
        if check.id == check_id:
            check.note = body.note
    if result == "returned":
        sub.state, sub.decided_at = "returned", datetime.now(UTC)
        auction_task_awards.place(
            db, task, column_for(task_values(db, task)["board.columns"], WORKING, None)
        )
    log(db, employee, task, "test_" + result, {"revision": sub.revision, "note": body.note})
    message = f"{task.name} · {employee.name} · {body.note}"[:950]
    title = (
        ("Testing passed", "تم الاختبار")
        if result == "passed"
        else ("Changes requested", "مطلوب تعديل")
    )
    approvers = recipients(db, house, "approve") if result == "passed" else set()
    managers = recipients(db, house, "triage")
    if result == "returned":
        managers |= recipients(db, house, "approve")
    if approvers:
        tell_many(
            db,
            task,
            kind="house_work_passed",
            key=str(check_id),
            admin_ids=approvers,
            title=title,
            message=(message, message),
        )
    tell_many(
        db,
        task,
        kind="house_work_result",
        key=str(check_id),
        admin_ids=managers - approvers,
        employee_ids=crew(db, award),
        title=title,
        message=(message, message),
    )
    return {"state": result}


def ensure_passed(db, submission):
    if submission.test_required and not db.scalar(
        select(WorkCheck.id)
        .where(
            WorkCheck.company_id == submission.company_id,
            WorkCheck.submission_id == submission.id,
            WorkCheck.state == "passed",
        )
        .limit(1)
    ):
        raise ApiError("TEST_REQUIRED", "Wait for a tester to approve this revision first.", 409)
