from datetime import UTC, date, datetime
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, BackgroundTasks, Depends, File, Query, Response, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.domain.timekeeping.paid_rest import mark_paid_rest, paid_rest_seconds
from app.domain.timekeeping.reporting_periods import reporting_month_bounds
from app.api.deps import get_current_employee
from app.services.timesheets import timesheet_rows
from app.services.task_attachments import MAX_TASK_ATTACHMENT_BYTES, stage_task_attachment
from app.services.employee_workspace import (build_employee_summary, period_summary, reconcile_today_summary_with_timeline, manual_request_status_seconds)
from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.database.session import get_db
from app.models import (
    Device,
    AdminUser,
    Employee,
    Project,
    Screenshot,
    Task,
    TaskCollaborator,
    TaskChecklistItem,
    TaskAttachment,
    TaskComment,
    TaskNotification,
    Team,
    TeamMember,
    TimeAdjustmentRequest,
    LeaveRequest,
)
from app.schemas.employee_portal import (
    EmployeePortalLeaveRequestCreate,
    EmployeePortalTaskCreate,
    EmployeePortalTaskUpdate,
    EmployeePortalTimeRequestCreate,
)
from app.schemas.admin import ChecklistItemCreate, ChecklistItemUpdate, TaskCommentCreate
from app.services.projects import (
    employee_task_time_totals,
    serialize_project,
    serialize_task,
    validate_task_dates,
)
from app.services.task_workflow import (
    create_workflow_request,
    mark_task_blocked,
    notify_project_admins,
    notify_task_participants,
    record_task_activity,
    resolve_task_block,
    serialize_notification,
    sync_due_notifications_for_employee,
    team_owner_admin_for_employee,
    validate_employee_stage_change,
    stop_task_tracking,
)
from app.services.screenshots import build_thumbnail
from app.services.employee_screenshot_history import employee_screenshot_page
from app.storage.local import LocalScreenshotStorage
from app.services.activity_timeline import local_today
from app.services.attendance import (
    accountable_idle_seconds,
    calculate_daily_attendance,
    serialize_daily_attendance,
)
from app.services.time_adjustments import serialize_time_adjustment_request
from app.services.work_profiles import (
    get_or_create_work_profile,
    payroll_preview,
    serialize_work_profile,
)
from app.services.leave_management import (
    requested_workdays,
    serialize_balance,
    serialize_leave_request,
)
from app.services.request_notifications import enqueue_request_review_emails
from app.services.terminal_attendance import my_punches
from app.services.personal_cycle import personal_cycle
from app.services.punch_report import personal_report

router = APIRouter(prefix="/employee-portal", tags=["employee-portal"])


@router.get("/monitoring")
def my_monitoring(
    response: Response,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
    day: date,
    details: bool = False,
    arrivals: bool = False,
):
    response.headers["Cache-Control"] = "private, no-store"
    return success_response(
        data=personal_cycle(db, current_employee, day, details=details, arrivals=arrivals)
    )


@router.get("/fingerprints/report")
def my_punch_report(
    response: Response,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
    start: date,
    end: date,
):
    response.headers["Cache-Control"] = "private, no-store"
    return success_response(data=personal_report(db, current_employee, start, end))


@router.get("/fingerprints")
def personal_punches(
    response: Response,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
    period: Annotated[str, Query(pattern=r"^\d{4}-\d{2}(-\d{2})?$")],
    page: Annotated[int, Query(ge=1, le=1000)] = 1,
):
    response.headers["Cache-Control"] = "private, no-store"
    return success_response(data=my_punches(db, current_employee, period, page))


def employee_task_participation(employee_id: UUID):
    return or_(
        Task.assignee_employee_id == employee_id,
        select(1)
        .where(
            TaskCollaborator.task_id == Task.id,
            TaskCollaborator.employee_id == employee_id,
        )
        .exists(),
    )


def employee_day_bounds(target_day: date, timezone_name: str | None) -> tuple[datetime, datetime]:
    try:
        tz = ZoneInfo(timezone_name or "UTC")
    except ZoneInfoNotFoundError:
        tz = ZoneInfo("UTC")
    start_at = datetime.combine(target_day, datetime.min.time(), tzinfo=tz).astimezone(UTC)
    end_at = datetime.combine(target_day, datetime.max.time(), tzinfo=tz).astimezone(UTC)
    return start_at, end_at


def participant_task(db: Session, employee: Employee, task_id: UUID) -> tuple[Task, Project, Team]:
    row = db.execute(
        select(Task, Project, Team)
        .join(Project, Project.id == Task.project_id)
        .join(Team, Team.id == Project.team_id)
        .where(
            Task.id == task_id,
            Task.company_id == employee.company_id,
            Task.stage.not_in(["rejected", "cancelled"]),
            employee_task_participation(employee.id),
        )
    ).one_or_none()
    if row is None:
        raise ApiError("TASK_NOT_FOUND", "Your assigned task was not found.", 404)
    return row


@router.get("/summary")
def summary(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=build_employee_summary(
        db, current_employee, today=local_today(current_employee.timezone),
        now=datetime.now(UTC), day_ribbon_enabled=settings.employee_day_ribbon_enabled,
    ))


@router.get("/day")
def own_day(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
    day: date,
):
    if day > local_today(current_employee.timezone):
        raise ApiError("INVALID_DAY", "Choose today or an earlier day.", 400)
    rows = timesheet_rows(
        db, current_employee.company_id, day, day, current_employee.id,
        refresh_current_attendance=False,
    )
    attendance, timeline = calculate_daily_attendance(
        db, employee=current_employee, work_date=day, now=datetime.now(UTC), persist=False,
    )
    totals = reconcile_today_summary_with_timeline(
        period_summary(rows, manual_request_status_seconds(db, current_employee, day, day)),
        timeline,
    )
    totals["paid_break_seconds"] = int(attendance.paid_break_seconds or 0)
    totals["paid_rest_seconds"] = paid_rest_seconds(attendance)
    totals["idle_seconds"] = accountable_idle_seconds(attendance)
    totals["tracked_seconds"] = totals["active_seconds"] + totals["idle_seconds"]
    db.commit()
    return success_response(
        data={
            "date": day.isoformat(),
            "summary": totals,
            "timeline": mark_paid_rest(timeline, attendance),
            "attendance": serialize_daily_attendance(attendance),
        }
    )


@router.get("/work-profile")
def own_work_profile(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    profile = get_or_create_work_profile(db, current_employee)
    return success_response(data=serialize_work_profile(profile))


@router.get("/payroll-preview")
def own_payroll_preview(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
    start_date: date | None = None,
    end_date: date | None = None,
):
    today = local_today(current_employee.timezone)
    return success_response(
        data=payroll_preview(
            db,
            company_id=current_employee.company_id,
            employee=current_employee,
            start_date=start_date or reporting_month_bounds(today)[0],
            end_date=end_date or today,
        )
    )


@router.get("/tasks")
def tasks(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    rows = db.execute(
        select(Task, Project, Team)
        .join(Project, Project.id == Task.project_id)
        .join(Team, Team.id == Project.team_id)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(
            Task.company_id == current_employee.company_id,
            Task.status == "active",
            Project.status == "active",
            Team.status == "active",
            TeamMember.employee_id == current_employee.id,
            TeamMember.status == "active",
            Task.stage.not_in(["rejected", "cancelled"]),
            employee_task_participation(current_employee.id),
        )
        .order_by(Team.name, Project.name, Task.name)
    ).all()
    time_totals = employee_task_time_totals(
        db,
        company_id=current_employee.company_id,
        employee_id=current_employee.id,
        task_ids=[task.id for task, _project, _team in rows],
    )
    data = []
    for task, project, team in rows:
        item = serialize_task(task, project, team)
        item["can_update_stage"] = task.assignee_employee_id == current_employee.id
        item.update(
            time_totals.get(
                task.id,
                {"active_seconds": 0, "idle_seconds": 0, "tracked_seconds": 0},
            )
        )
        data.append(item)
    return success_response(data=data)


@router.get("/projects")
def projects(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    rows = db.scalars(
        select(Project)
        .join(TeamMember, TeamMember.team_id == Project.team_id)
        .where(
            Project.company_id == current_employee.company_id,
            Project.status == "active",
            TeamMember.employee_id == current_employee.id,
            TeamMember.status == "active",
        )
        .order_by(Project.name)
    ).all()
    return success_response(data=[serialize_project(project) for project in rows])


@router.post("/tasks")
def create_own_task(
    payload: EmployeePortalTaskCreate,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    project = db.scalar(
        select(Project)
        .join(TeamMember, TeamMember.team_id == Project.team_id)
        .where(
            Project.id == payload.project_id,
            Project.company_id == current_employee.company_id,
            Project.status == "active",
            TeamMember.employee_id == current_employee.id,
            TeamMember.status == "active",
        )
    )
    if project is None:
        raise ApiError("INVALID_PROJECT", "Project is not available to your teams.", 400)
    clean_name = " ".join(payload.name.split())
    validate_task_dates(payload.start_date, payload.deadline)
    if db.scalar(select(Task.id).where(Task.project_id == project.id, Task.name == clean_name)):
        raise ApiError(
            "TASK_NAME_IN_USE", "A task with this name already exists in the project.", 409
        )
    team_leader_admin = team_owner_admin_for_employee(
        db,
        company_id=current_employee.company_id,
        team_id=project.team_id,
        employee_id=current_employee.id,
    )
    if settings.task_points_enabled:
        team_leader_admin = None
    task = Task(
        company_id=current_employee.company_id,
        project_id=project.id,
        assignee_employee_id=current_employee.id,
        created_by_employee_id=current_employee.id,
        name=clean_name,
        description=payload.description,
        stage="assigned" if team_leader_admin is not None else "new_requests",
        status="active",
        start_date=payload.start_date,
        deadline=payload.deadline,
        estimated_minutes=payload.estimated_minutes,
        priority=payload.priority,
        completed_at=None,
    )
    db.add(task)
    db.flush()
    if team_leader_admin is not None:
        record_task_activity(
            db,
            task,
            "team_leader_task_created",
            employee=current_employee,
            details={"stage": "assigned"},
        )
    else:
        workflow_request = create_workflow_request(
            db,
            task,
            requested_by_employee_id=current_employee.id,
            request_type="task_creation",
            from_stage="new_requests",
            requested_stage="assigned",
        )
        record_task_activity(
            db,
            task,
            "employee_task_requested",
            employee=current_employee,
            details={"workflow_request_id": str(workflow_request.id)},
        )
        notify_project_admins(
            db,
            task,
            project,
            "task_approval_requested",
            "New task needs approval",
            f"{current_employee.name} requested: {task.name}",
            "employee-task-requested",
            workflow_request_id=workflow_request.id,
        )
    db.commit()
    db.refresh(task)
    team = db.scalar(select(Team).where(Team.id == project.team_id))
    return success_response(data=serialize_task(task, project, team))


@router.patch("/tasks/{task_id}")
def update_own_task(
    task_id: UUID,
    payload: EmployeePortalTaskUpdate,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    task, project, team = participant_task(db, current_employee, task_id)
    is_assignee = task.assignee_employee_id == current_employee.id
    is_collaborator = any(employee.id == current_employee.id for employee in task.collaborators)
    if not (is_assignee or is_collaborator):
        raise ApiError("TASK_FORBIDDEN", "You are not a participant on this task.", 403)
    changes = payload.model_dump(exclude_unset=True)
    from app.services import task_delivery as delivery_service
    if settings.task_points_enabled:
        task = delivery_service.lock_task(db, task)
    delivery_service.guard_changes(db, task, changes)
    note = changes.pop("note", None)
    if task.created_by_employee_id == current_employee.id and task.stage == "new_requests":
        forbidden = set(changes) - {
            "name",
            "description",
            "start_date",
            "deadline",
            "estimated_minutes",
        }
        if forbidden:
            raise ApiError(
                "TASK_AWAITING_APPROVAL",
                "A Team Leader or company admin must approve this task first.",
                409,
            )
    else:
        forbidden = set(changes) - {"stage"}
        if forbidden:
            raise ApiError("TASK_FIELDS_FORBIDDEN", "Only managers can change task details.", 403)
    if "stage" in changes:
        if not is_assignee:
            raise ApiError(
                "TASK_STAGE_FORBIDDEN", "Only the primary assignee can change stage.", 403
            )
        validate_employee_stage_change(task, changes["stage"], note)
        if changes["stage"] == "ready_for_review":
            workflow_request = create_workflow_request(
                db,
                task,
                requested_by_employee_id=current_employee.id,
                request_type="completion",
                from_stage=task.stage,
                requested_stage="completed",
                request_note=note,
            )
            task.review_note = note
            notify_project_admins(
                db,
                task,
                project,
                "task_review_requested",
                "Task ready for review",
                f"{current_employee.name} submitted {task.name} for review.",
                f"review-requested:{datetime.now(UTC).isoformat()}",
                workflow_request_id=workflow_request.id,
            )
            stop_task_tracking(db, task, reason="submitted_for_review")
        elif changes["stage"] == "blocked":
            mark_task_blocked(task, note or "", employee=current_employee)
            stop_task_tracking(db, task, reason="task_blocked")
            notify_project_admins(
                db,
                task,
                project,
                "task_blocked",
                "Task blocked",
                f"{current_employee.name} blocked {task.name}: {note}",
                f"blocked:{datetime.now(UTC).isoformat()}",
            )
        elif changes["stage"] == "in_progress":
            if task.stage == "blocked":
                resolve_task_block(task, note or "")
        activity_details = {"from": task.stage, "to": changes["stage"], "note": note}
        if changes["stage"] == "ready_for_review":
            activity_details["workflow_request_id"] = str(workflow_request.id)
        record_task_activity(
            db,
            task,
            "stage_changed",
            employee=current_employee,
            details=activity_details,
        )
    for key, value in changes.items():
        setattr(task, key, value)
    validate_task_dates(task.start_date, task.deadline)
    db.add(task)
    db.commit()
    db.refresh(task)
    return success_response(data=serialize_task(task, project, team))


@router.post("/tasks/{task_id}/checklist")
def create_own_checklist_item(
    task_id: UUID,
    payload: ChecklistItemCreate,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    task, project, team = participant_task(db, current_employee, task_id)
    if task.stage in {"completed", "rejected", "cancelled"}:
        raise ApiError("TASK_STAGE_LOCKED", "Closed tasks cannot be changed.", 409)
    if payload.assignee_employee_id:
        valid = db.scalar(
            select(TeamMember.id).where(
                TeamMember.team_id == project.team_id,
                TeamMember.employee_id == payload.assignee_employee_id,
                TeamMember.status == "active",
            )
        )
        if not valid:
            raise ApiError("INVALID_ASSIGNEE", "Checklist assignee must belong to the team.", 400)
    item = TaskChecklistItem(
        task_id=task.id,
        title=payload.title.strip(),
        assignee_employee_id=payload.assignee_employee_id,
        position=max((entry.position for entry in task.checklist_items), default=-1) + 1,
    )
    db.add(item)
    db.flush()
    record_task_activity(
        db, task, "checklist_item_added", employee=current_employee, details={"item": item.title}
    )
    db.commit()
    db.refresh(task)
    return success_response(data=serialize_task(task, project, team))


@router.patch("/tasks/{task_id}/checklist/{item_id}")
def update_own_checklist_item(
    task_id: UUID,
    item_id: UUID,
    payload: ChecklistItemUpdate,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    task, project, team = participant_task(db, current_employee, task_id)
    if task.stage in {"completed", "rejected", "cancelled"}:
        raise ApiError("TASK_STAGE_LOCKED", "Closed tasks cannot be changed.", 409)
    item = db.scalar(
        select(TaskChecklistItem).where(
            TaskChecklistItem.id == item_id, TaskChecklistItem.task_id == task.id
        )
    )
    if item is None:
        raise ApiError("CHECKLIST_ITEM_NOT_FOUND", "Checklist item was not found.", 404)
    changes = payload.model_dump(exclude_unset=True)
    if "assignee_employee_id" in changes and changes["assignee_employee_id"]:
        valid = db.scalar(
            select(TeamMember.id).where(
                TeamMember.team_id == project.team_id,
                TeamMember.employee_id == changes["assignee_employee_id"],
                TeamMember.status == "active",
            )
        )
        if not valid:
            raise ApiError("INVALID_ASSIGNEE", "Checklist assignee must belong to the team.", 400)
    for key, value in changes.items():
        setattr(item, key, value.strip() if key == "title" else value)
    record_task_activity(
        db,
        task,
        "checklist_item_completed"
        if changes.get("completed") is True
        else "checklist_item_updated",
        employee=current_employee,
        details={"item": item.title, **changes},
    )
    db.commit()
    db.refresh(task)
    return success_response(data=serialize_task(task, project, team))


@router.delete("/tasks/{task_id}/checklist/{item_id}")
def delete_own_checklist_item(
    task_id: UUID,
    item_id: UUID,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    task, _project, _team = participant_task(db, current_employee, task_id)
    item = db.scalar(
        select(TaskChecklistItem).where(
            TaskChecklistItem.id == item_id, TaskChecklistItem.task_id == task.id
        )
    )
    if item is None:
        raise ApiError("CHECKLIST_ITEM_NOT_FOUND", "Checklist item was not found.", 404)
    title = item.title
    db.delete(item)
    record_task_activity(
        db, task, "checklist_item_deleted", employee=current_employee, details={"item": title}
    )
    db.commit()
    return success_response(data={"deleted": True})


@router.get("/tasks/{task_id}/workspace")
def own_task_workspace(
    task_id: UUID,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    task, _project, _team = participant_task(db, current_employee, task_id)
    comments = db.scalars(
        select(TaskComment)
        .where(TaskComment.task_id == task.id)
        .order_by(TaskComment.created_at.desc())
        .limit(200)
    ).all()
    attachments = db.scalars(
        select(TaskAttachment)
        .where(TaskAttachment.task_id == task.id)
        .order_by(TaskAttachment.created_at.desc())
        .limit(200)
    ).all()
    employee_ids = {comment.employee_id for comment in comments if comment.employee_id}
    admin_ids = {comment.admin_user_id for comment in comments if comment.admin_user_id}
    employee_names = (
        dict(
            db.execute(
                select(Employee.id, Employee.name).where(
                    Employee.company_id == current_employee.company_id,
                    Employee.id.in_(employee_ids),
                )
            ).all()
        )
        if employee_ids
        else {}
    )
    admin_names = (
        dict(
            db.execute(
                select(AdminUser.id, AdminUser.name).where(
                    AdminUser.company_id == current_employee.company_id,
                    AdminUser.id.in_(admin_ids),
                )
            ).all()
        )
        if admin_ids
        else {}
    )
    return success_response(
        data={
            "comments": [
                {
                    "id": str(comment.id),
                    "body": comment.body,
                    "author_name": (
                        employee_names.get(comment.employee_id, "Employee")
                        if comment.employee_id
                        else admin_names.get(comment.admin_user_id, "Admin")
                        if comment.admin_user_id
                        else "System"
                    ),
                    "created_at": comment.created_at.isoformat(),
                }
                for comment in comments
            ],
            "attachments": [
                {
                    "id": str(attachment.id),
                    "file_name": attachment.file_name,
                    "size_bytes": attachment.size_bytes,
                    "created_at": attachment.created_at.isoformat(),
                }
                for attachment in attachments
            ],
        }
    )


@router.post("/tasks/{task_id}/comments", status_code=201)
def create_own_task_comment(
    task_id: UUID,
    payload: TaskCommentCreate,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    task, project, _team = participant_task(db, current_employee, task_id)
    comment = TaskComment(
        task_id=task.id, employee_id=current_employee.id, body=payload.body.strip()
    )
    db.add(comment)
    db.flush()
    record_task_activity(
        db,
        task,
        "comment_added",
        employee=current_employee,
        details={"comment_id": str(comment.id)},
    )
    notify_task_participants(
        db,
        task,
        "task_comment",
        "New task comment",
        f"{current_employee.name} commented on {task.name}.",
        f"comment:{comment.id}",
        exclude_employee_id=current_employee.id,
    )
    notify_project_admins(
        db,
        task,
        project,
        "task_comment",
        "New task comment",
        f"{current_employee.name} commented on {task.name}.",
        f"comment:{comment.id}",
    )
    db.commit()
    return success_response(data={"id": str(comment.id)})


@router.post("/tasks/{task_id}/attachments", status_code=201)
def upload_own_task_attachment(
    task_id: UUID,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
    file: UploadFile = File(...),
):
    task, project, _team = participant_task(db, current_employee, task_id)
    attachment = stage_task_attachment(
        db, task, uploader=current_employee, filename=file.filename,
        content_type=file.content_type, content=file.file.read(MAX_TASK_ATTACHMENT_BYTES + 1),
    )
    record_task_activity(
        db, task, "attachment_added", employee=current_employee, details={"file_name": attachment.file_name}
    )
    notify_project_admins(
        db,
        task,
        project,
        "task_attachment",
        "Task attachment added",
        f"{current_employee.name} attached {attachment.file_name} to {task.name}.",
        f"attachment:{attachment.id}",
    )
    db.commit()
    return success_response(data={"id": str(attachment.id)})


@router.get("/tasks/{task_id}/attachments/{attachment_id}/file")
def download_own_task_attachment(
    task_id: UUID,
    attachment_id: UUID,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    task, _project, _team = participant_task(db, current_employee, task_id)
    attachment = db.scalar(
        select(TaskAttachment).where(
            TaskAttachment.id == attachment_id, TaskAttachment.task_id == task.id
        )
    )
    if attachment is None:
        raise ApiError("ATTACHMENT_NOT_FOUND", "Attachment was not found.", 404)
    root = (settings.screenshot_storage_path.parent / "task-attachments").resolve()
    target = (root / attachment.storage_path).resolve()
    if root not in target.parents or not target.exists():
        raise ApiError("ATTACHMENT_FILE_NOT_FOUND", "Attachment file is unavailable.", 404)
    return FileResponse(target, filename=attachment.file_name, media_type=attachment.content_type)


@router.get("/notifications")
def notifications(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    sync_due_notifications_for_employee(db, current_employee)
    rows = db.scalars(
        select(TaskNotification)
        .where(TaskNotification.employee_id == current_employee.id)
        .order_by(TaskNotification.created_at.desc())
        .limit(100)
    ).all()
    return success_response(data=[serialize_notification(row) for row in rows])


@router.patch("/notifications/{notification_id}/read")
def read_notification(
    notification_id: UUID,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    row = db.scalar(
        select(TaskNotification).where(
            TaskNotification.id == notification_id,
            TaskNotification.employee_id == current_employee.id,
        )
    )
    if row is None:
        raise ApiError("NOTIFICATION_NOT_FOUND", "Notification was not found.", 404)
    row.read_at = datetime.now(UTC)
    db.commit()
    return success_response(data=serialize_notification(row))


@router.post("/notifications/read-all")
def read_all_notifications(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    rows = db.scalars(
        select(TaskNotification).where(
            TaskNotification.employee_id == current_employee.id,
            TaskNotification.read_at.is_(None),
        )
    ).all()
    now = datetime.now(UTC)
    for row in rows:
        row.read_at = now
    db.commit()
    return success_response(data={"updated": len(rows)})


@router.get("/screenshots")
def screenshots(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
    day: date | None = None,
    month: str | None = Query(default=None, min_length=7, max_length=7),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=50, ge=1, le=100),
):
    try:
        data, meta = employee_screenshot_page(
            db, current_employee, day=day, month=month, page=page, page_size=page_size,
        )
    except (ValueError, OverflowError):
        raise ApiError("INVALID_SCREENSHOT_RANGE", "Choose a valid day or calendar month (YYYY-MM), not both.", 422)
    return success_response(data=data, meta=meta)


def _employee_screenshot_or_404(
    db: Session,
    current_employee: Employee,
    screenshot_id: UUID,
) -> Screenshot:
    screenshot = db.scalar(
        select(Screenshot).where(
            Screenshot.id == screenshot_id,
            Screenshot.company_id == current_employee.company_id,
            Screenshot.employee_id == current_employee.id,
            Screenshot.deleted_at.is_(None),
        )
    )
    if screenshot is None:
        raise ApiError("SCREENSHOT_NOT_FOUND", "Screenshot was not found.", 404)
    return screenshot


@router.get("/screenshots/{screenshot_id}/file")
def screenshot_file(
    screenshot_id: UUID,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    screenshot = _employee_screenshot_or_404(db, current_employee, screenshot_id)
    storage = LocalScreenshotStorage()
    try:
        path = storage.resolve(screenshot.storage_path)
    except ValueError as exc:
        raise ApiError("SCREENSHOT_FILE_NOT_FOUND", "Screenshot file was not found.", 404) from exc
    if not path.exists():
        raise ApiError("SCREENSHOT_FILE_NOT_FOUND", "Screenshot file was not found.", 404)
    return FileResponse(
        path,
        media_type=screenshot.mime_type,
        headers={
            "Cache-Control": "private, max-age=1800",
            "Vary": "Authorization",
        },
    )


@router.get("/screenshots/{screenshot_id}/thumbnail")
def screenshot_thumbnail(
    screenshot_id: UUID,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    screenshot = _employee_screenshot_or_404(db, current_employee, screenshot_id)
    storage = LocalScreenshotStorage()
    try:
        original_path = storage.resolve(screenshot.storage_path)
        thumbnail_path = storage.resolve(screenshot.thumbnail_path) if screenshot.thumbnail_path else None
    except ValueError as exc:
        raise ApiError(
            "SCREENSHOT_FILE_NOT_FOUND",
            "Screenshot preview was not found.",
            404,
        ) from exc

    if thumbnail_path is None or not thumbnail_path.is_file():
        if not original_path.is_file():
            raise ApiError("SCREENSHOT_FILE_NOT_FOUND", "Screenshot preview was not found.", 404)
        thumbnail = build_thumbnail(original_path.read_bytes(), screenshot.storage_path)
        if thumbnail is not None:
            screenshot.thumbnail_path, thumbnail_content = thumbnail
            thumbnail_path = storage.save(screenshot.thumbnail_path, thumbnail_content)
            db.add(screenshot)
            db.commit()

    path = thumbnail_path if thumbnail_path and thumbnail_path.is_file() else original_path
    if not path.is_file():
        raise ApiError("SCREENSHOT_FILE_NOT_FOUND", "Screenshot preview was not found.", 404)
    return FileResponse(
        path,
        media_type="image/jpeg" if path == thumbnail_path else screenshot.mime_type,
        headers={
            "Cache-Control": "private, max-age=1800",
            "Vary": "Authorization",
        },
    )


@router.get("/time-adjustment-requests")
def list_time_requests(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    rows = db.scalars(
        select(TimeAdjustmentRequest)
        .where(
            TimeAdjustmentRequest.company_id == current_employee.company_id,
            TimeAdjustmentRequest.employee_id == current_employee.id,
        )
        .order_by(TimeAdjustmentRequest.created_at.desc())
        .limit(50)
    ).all()
    return success_response(data=[serialize_time_adjustment_request(row) for row in rows])


@router.post("/time-adjustment-requests")
def create_time_request(
    payload: EmployeePortalTimeRequestCreate,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    device = db.scalar(
        select(Device)
        .where(
            Device.company_id == current_employee.company_id,
            Device.employee_id == current_employee.id,
        )
        .order_by(Device.last_seen_at.desc().nullslast())
    )
    row = TimeAdjustmentRequest(
        company_id=current_employee.company_id,
        employee_id=current_employee.id,
        device_id=device.id if device else None,
        requested_date=payload.requested_date or local_today(current_employee.timezone),
        requested_seconds=payload.requested_minutes * 60,
        reason=payload.reason.strip(),
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return success_response(data=serialize_time_adjustment_request(row))


@router.get("/leave-requests")
def list_employee_leave_requests(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    rows = db.scalars(
        select(LeaveRequest)
        .where(
            LeaveRequest.company_id == current_employee.company_id,
            LeaveRequest.employee_id == current_employee.id,
        )
        .order_by(LeaveRequest.created_at.desc())
        .limit(50)
    ).all()
    return success_response(
        data={
            "balance": serialize_balance(
                db,
                current_employee,
                local_today(current_employee.timezone).year,
            ),
            "requests": [serialize_leave_request(row) for row in rows],
        }
    )


@router.post("/leave-requests")
def create_employee_leave_request(
    payload: EmployeePortalLeaveRequestCreate,
    background_tasks: BackgroundTasks,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    if payload.end_date < payload.start_date:
        raise ApiError("INVALID_LEAVE_DATES", "End date must be on or after start date.", 400)
    if payload.start_date.year != payload.end_date.year:
        raise ApiError(
            "LEAVE_YEAR_BOUNDARY", "A holiday request must stay within one calendar year.", 400
        )
    profile = get_or_create_work_profile(db, current_employee)
    days = requested_workdays(payload.start_date, payload.end_date, profile.working_days)
    if days < 1:
        raise ApiError("NO_WORKDAYS", "The selected period contains no working days.", 400)
    balance = serialize_balance(db, current_employee, payload.start_date.year)
    if payload.leave_type == "annual" and days > balance["remaining_days"]:
        raise ApiError("INSUFFICIENT_LEAVE_CREDIT", "You do not have enough holiday credit.", 409)
    overlap = db.scalar(
        select(LeaveRequest.id).where(
            LeaveRequest.employee_id == current_employee.id,
            LeaveRequest.status.in_(["pending", "approved"]),
            LeaveRequest.start_date <= payload.end_date,
            LeaveRequest.end_date >= payload.start_date,
        )
    )
    if overlap:
        raise ApiError(
            "OVERLAPPING_LEAVE_REQUEST", "You already have a holiday request in this period.", 409
        )
    row = LeaveRequest(
        company_id=current_employee.company_id,
        employee_id=current_employee.id,
        start_date=payload.start_date,
        end_date=payload.end_date,
        requested_days=days,
        leave_type=payload.leave_type,
        reason=payload.reason.strip() if payload.reason else None,
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    enqueue_request_review_emails(
        db,
        background_tasks,
        employee=current_employee,
        request_id=row.id,
        request_type="annual_leave",
        details=[
            ("From", row.start_date.isoformat()),
            ("To", row.end_date.isoformat()),
            ("Working days", row.requested_days),
            ("Reason", row.reason or "No note provided"),
        ],
    )
    return success_response(data=serialize_leave_request(row))
