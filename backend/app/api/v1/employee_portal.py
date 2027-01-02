from datetime import UTC, date, datetime
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.timekeeping.paid_rest import mark_paid_rest, paid_rest_seconds
from app.domain.timekeeping.reporting_periods import reporting_month_bounds
from app.api.deps import get_current_employee
from app.services.timesheets import timesheet_rows
from app.services.employee_workspace import (build_employee_summary, period_summary, reconcile_today_summary_with_timeline, manual_request_status_seconds)
from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.database.session import get_db
from app.models import (
    Device,
    Employee,
    Screenshot,
    TaskNotification,
    TimeAdjustmentRequest,
    LeaveRequest,
)
from app.schemas.employee_portal import (
    EmployeePortalLeaveRequestCreate,
    EmployeePortalTimeRequestCreate,
)
from app.services.task_records import serialize_notification, shown_notices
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


def employee_day_bounds(target_day: date, timezone_name: str | None) -> tuple[datetime, datetime]:
    try:
        tz = ZoneInfo(timezone_name or "UTC")
    except ZoneInfoNotFoundError:
        tz = ZoneInfo("UTC")
    start_at = datetime.combine(target_day, datetime.min.time(), tzinfo=tz).astimezone(UTC)
    end_at = datetime.combine(target_day, datetime.max.time(), tzinfo=tz).astimezone(UTC)
    return start_at, end_at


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


@router.get("/notifications")
def notifications(
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    rows = db.scalars(
        select(TaskNotification)
        .where(TaskNotification.employee_id == current_employee.id, shown_notices())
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
            shown_notices(),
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
