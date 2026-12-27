from datetime import date, timedelta
import logging
from typing import Annotated
from uuid import UUID
from datetime import UTC, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, BackgroundTasks, Body, Depends, Query, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.domain.timekeeping.reporting_periods import reporting_month_bounds
from app.api.deps import DeviceAuthContext, get_current_device, get_current_employee
from app.services.appearance import AppearanceUpdate, read_appearance, write_appearance
from app.services.employee_workspace import (
    manual_request_status_seconds,
    period_summary,
    reconcile_today_summary_with_timeline,
)
from app.services.timesheets import TimesheetAttendanceProjection, timesheet_rows
from app.services.sync_ownership import owned_sync_references
from app.core.responses import success_response
from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.security import create_employee_handoff_token
from app.database.session import get_db
from app.models import (
    AuditLog,
    DailyAttendance,
    Employee,
    LeaveRequest,
    PauseSession,
    Project,
    Screenshot,
    Task,
    TaskChecklistItem,
    ShiftRescheduleRequest,
    Team,
    TeamMember,
    TimeAdjustmentRequest,
)
from app.schemas.agent import (
    AgentChecklistItemCreate,
    AgentSyncOwnershipRequest,
    AgentChecklistItemUpdate,
    AgentLeaveRequestCreate,
    AgentMeetingEnd,
    AgentMeetingStart,
    AgentShiftRescheduleCreate,
    AgentTaskCreate,
    AgentTaskUpdate,
    AgentTimeAdjustmentRequestCreate,
    AuthenticatedEnrollmentRequest,
    RefreshDeviceTokenRequest,
)
from app.services.audit import request_ip
from app.services import assessment_exam_hold, assessment_survey
from app.services.meetings import (
    auto_end_due_meetings,
    end_meeting,
    serialize_meeting,
    start_meeting,
)
from app.models import MeetingRecord
from app.schemas.session import (
    ActivityEventRequest,
    ClosedSessionRecoveryRequest,
    HeartbeatRequest,
    HeartbeatHistoryRequest,
    PauseStartRequest,
    SessionEndRequest,
    SessionTaskUpdateRequest,
    SessionStartRequest,
)
from app.schemas.screenshot import (
    ScreenshotCompleteRequest,
    ScreenshotInitiateRequest,
    ScreenshotSkipRequest,
)
from app.services.device_enrollment import (
    enroll_employee_device,
    get_or_create_tracking_settings,
    refresh_device_token,
    serialize_tracking_settings,
)
from app.services.session_tracking import (
    current_session_response,
    end_session,
    record_agent_event,
    record_heartbeat,
    resume_paid_pause,
    start_paid_pause,
    start_or_get_session,
    update_session_task,
)
from app.services.closed_session_recovery import recover_closed_session
from app.services.heartbeat_replay import replay_heartbeat_history
from app.services.screenshots import (
    available_screenshot_preview_path,
    complete_screenshot,
    initiate_screenshot,
    record_screenshot_skip,
    upload_screenshot_content,
)
from app.storage.local import LocalScreenshotStorage
from app.services.request_notifications import enqueue_request_review_emails
from app.services.projects import (
    ensure_general_work_project,
    list_employee_tasks,
    serialize_task,
    validate_task_dates,
)
from app.services.task_workflow import (
    create_workflow_request,
    mark_task_blocked,
    notify_project_admins,
    record_task_activity,
    resolve_task_block,
    team_owner_admin_for_employee,
    validate_employee_stage_change,
    stop_task_tracking,
)
from app.services.activity_timeline import local_today
from app.services.leave_management import (
    requested_workdays,
    serialize_balance,
    serialize_leave_request,
)
from app.services.idle_request_periods import build_idle_request_periods
from app.services.shift_reschedules import (
    EMPLOYEE_NOTICE_DAYS,
    base_day_schedule,
    cancel_employee_request,
    create_employee_request,
    employee_today,
    expire_company_pending,
    serialize_base_day,
    serialize_shift_reschedule,
)
from app.services.time_adjustments import (
    create_employee_time_adjustment_request,
    serialize_time_adjustment_request,
)
from app.services.schedules import apply_flexible_cutoff, effective_schedule
from app.services.work_profiles import (
    DEFAULT_WORKING_DAYS,
    get_or_create_work_profile,
    resolve_day_policy,
)
from app.services.rate_limit import enforce_rate_limit, request_client_ip
from app.services.attendance import cached_daily_attendance, calculate_daily_attendance
from app.services.device_location import refresh_device_location

router = APIRouter(prefix="/agent", tags=["desktop-agent"])


@router.post("/sync/ownership")
def agent_sync_ownership(
    payload: AgentSyncOwnershipRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(owned_sync_references(db, context.device, payload.session_ids, payload.screenshot_ids))

@router.get("/appearance")
def get_appearance(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=read_appearance(db, context.device.company_id, context.device.employee_id))


@router.patch("/appearance")
def update_appearance(
    payload: AppearanceUpdate,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=write_appearance(db, context.device.company_id, context.device.employee_id, payload))
logger = logging.getLogger(__name__)

DEFAULT_DAILY_TARGET_SECONDS = 8 * 60 * 60


def _employee_zone(employee: Employee, timezone_name: str | None = None) -> ZoneInfo:
    try:
        return ZoneInfo(timezone_name or employee.timezone or "UTC")
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _seconds_after_exclusions(
    start: datetime,
    end: datetime,
    exclusions: list[tuple[datetime, datetime]],
) -> int:
    clipped = sorted(
        (max(start, excluded_start), min(end, excluded_end))
        for excluded_start, excluded_end in exclusions
        if excluded_end > start and excluded_start < end
    )
    cursor = start
    included_seconds = 0
    for excluded_start, excluded_end in clipped:
        if excluded_start > cursor:
            included_seconds += int((excluded_start - cursor).total_seconds())
        cursor = max(cursor, excluded_end)
    if cursor < end:
        included_seconds += int((end - cursor).total_seconds())
    return max(0, included_seconds)


def _eligible_idle_seconds(
    db: Session,
    employee: Employee,
    profile,
    work_date: date,
    timeline: dict,
    *,
    timezone_name: str | None = None,
) -> int:
    policy = resolve_day_policy(db, employee, profile, work_date)
    working_days = profile.working_days or DEFAULT_WORKING_DAYS
    weekly_off_days = profile.weekly_off_days or []
    if (
        work_date.weekday() not in working_days
        or work_date.weekday() in weekly_off_days
        or policy["approved_leave"]
        or not policy["shift_start"]
        or not policy["shift_end"]
    ):
        return 0

    zone = _employee_zone(employee, timezone_name)
    shift_start = datetime.combine(work_date, policy["shift_start"], tzinfo=zone).astimezone(UTC)
    shift_end = datetime.combine(work_date, policy["shift_end"], tzinfo=zone).astimezone(UTC)
    break_bank_seconds = 0
    if policy["flexible"]:
        # Only idle before the daily target is met is owed, and the break bank
        # pays the first of it, exactly as attendance counts it.
        flexible_day = apply_flexible_cutoff(
            effective_schedule(db, employee, profile, work_date, timezone_name=zone.key),
            timeline.get("intervals", []),
        )
        if not flexible_day["start_at"] or not flexible_day["end_at"]:
            return 0
        shift_start, shift_end = flexible_day["start_at"], flexible_day["end_at"]
        break_bank_seconds = int(flexible_day.get("break_bank_seconds") or 0)
    if shift_end <= shift_start:
        return 0

    exclusions: list[tuple[datetime, datetime]] = []
    for rule in policy["break_rules"]:
        if not rule.get("paid") or not rule.get("start_time") or not rule.get("end_time"):
            continue
        try:
            break_start_time = datetime.strptime(str(rule["start_time"])[:5], "%H:%M").time()
            break_end_time = datetime.strptime(str(rule["end_time"])[:5], "%H:%M").time()
        except ValueError:
            continue
        exclusions.append(
            (
                datetime.combine(work_date, break_start_time, tzinfo=zone).astimezone(UTC),
                datetime.combine(work_date, break_end_time, tzinfo=zone).astimezone(UTC),
            )
        )
    if policy["approved_early_leave_from"]:
        exclusions.append((_as_utc(policy["approved_early_leave_from"]), shift_end))
    pauses = db.scalars(
        select(PauseSession).where(
            PauseSession.company_id == employee.company_id,
            PauseSession.employee_id == employee.id,
            PauseSession.started_at < shift_end,
            PauseSession.scheduled_end_at > shift_start,
        )
    ).all()
    exclusions.extend(
        (_as_utc(pause.started_at), _as_utc(pause.scheduled_end_at)) for pause in pauses
    )

    total = 0
    now = datetime.now(UTC)
    for interval in timeline.get("intervals", []):
        if interval.get("type") not in {"idle", "locked", "sleeping"}:
            continue
        interval_start = datetime.fromisoformat(interval["started_at"]).astimezone(UTC)
        interval_end = (
            datetime.fromisoformat(interval["ended_at"]).astimezone(UTC)
            if interval.get("ended_at")
            else now
        )
        eligible_start = max(interval_start, shift_start)
        eligible_end = min(interval_end, shift_end)
        if eligible_end > eligible_start:
            total += _seconds_after_exclusions(eligible_start, eligible_end, exclusions)
    return max(0, total - break_bank_seconds)


@router.post("/enroll-authenticated")
def enroll_authenticated(
    payload: AuthenticatedEnrollmentRequest,
    request: Request,
    current_employee: Annotated[Employee, Depends(get_current_employee)],
    db: Annotated[Session, Depends(get_db)],
):
    """Link the desktop after employee email/password authentication."""
    enforce_rate_limit(request, action="device-enroll-authenticated", limit=15, window_seconds=300)
    ip_address = request_client_ip(request)
    return success_response(
        data=enroll_employee_device(db, current_employee, payload.device, ip_address)
    )


@router.get("/config")
def config(
    request: Request,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    settings_row = get_or_create_tracking_settings(db, context.device.company_id)
    employee = db.get(Employee, context.device.employee_id)
    if employee is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "Employee profile was not found.", 404)
    refresh_device_location(
        context.device,
        client_ip=request_client_ip(request),
        reported_timezone=None,
        employee_timezone=employee.timezone,
    )
    device_timezone = context.device.timezone or employee.timezone or "UTC"
    profile = get_or_create_work_profile(db, employee)
    today = local_today(device_timezone)
    day_policy = resolve_day_policy(db, employee, profile, today)
    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)
    early_leave_seconds = (
        db.scalar(
            select(func.coalesce(func.sum(TimeAdjustmentRequest.requested_seconds), 0)).where(
                TimeAdjustmentRequest.company_id == context.device.company_id,
                TimeAdjustmentRequest.employee_id == context.device.employee_id,
                TimeAdjustmentRequest.request_type == "early_leave",
                TimeAdjustmentRequest.requested_date >= week_start,
                TimeAdjustmentRequest.requested_date <= week_end,
                TimeAdjustmentRequest.status.in_(["pending", "approved"]),
            )
        )
        or 0
    )
    weekly_allowance = max(0, int(profile.weekly_early_leave_minutes or 0))
    db.commit()
    return success_response(
        data={
            "employee": {
                "id": str(employee.id),
                "name": employee.name,
                "email": employee.email,
            },
            **serialize_tracking_settings(settings_row),
            "counter_trust_min_version": settings.required_agent_version,
            "request_policy": {
                "timezone": device_timezone,
                "shift_start": day_policy["shift_start"].isoformat(timespec="minutes")
                if day_policy["shift_start"]
                else None,
                "shift_end": day_policy["shift_end"].isoformat(timespec="minutes")
                if day_policy["shift_end"]
                else None,
                "working_days": profile.working_days or DEFAULT_WORKING_DAYS,
                "break_rules": day_policy["break_rules"],
                # Flexible staff owe required_daily_minutes anywhere between
                # shift_start and shift_end (their allowed window), and take
                # break_bank_minutes of paid rest whenever they like.
                "schedule_type": "flexible" if day_policy["flexible"] else "fixed",
                "required_daily_minutes": day_policy["required_daily_minutes"],
                "break_bank_minutes": day_policy["break_bank_minutes"],
                "approved_leave_today": day_policy["approved_leave"],
                "approved_early_leave_from": (
                    _as_utc(day_policy["approved_early_leave_from"])
                    .astimezone(_employee_zone(employee, device_timezone))
                    .strftime("%H:%M")
                    if day_policy["approved_early_leave_from"]
                    else None
                ),
                "weekly_early_leave_minutes": weekly_allowance,
                "weekly_early_leave_used_minutes": round(early_leave_seconds / 60),
                "weekly_early_leave_remaining_minutes": max(
                    0, weekly_allowance - round(early_leave_seconds / 60)
                ),
            },
        }
    )


@router.get("/tasks")
def tasks(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=list_employee_tasks(db, context.device))


@router.get("/projects")
def projects(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    rows = db.execute(
        select(Project, Team)
        .join(Team, Team.id == Project.team_id)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(
            Project.company_id == context.device.company_id,
            Project.status == "active",
            Team.status == "active",
            TeamMember.employee_id == context.device.employee_id,
            TeamMember.status == "active",
        )
        .order_by(Team.name, Project.name)
    ).all()
    return success_response(
        data=[
            {
                "id": str(project.id),
                "name": project.name,
                "team_id": str(team.id),
                "team_name": team.name,
            }
            for project, team in rows
        ]
    )


def agent_period_summary(context: DeviceAuthContext, db: Session) -> dict:
    calculation_now = datetime.now(UTC)
    employee = db.get(Employee, context.device.employee_id)
    device_timezone = context.device.timezone or (employee.timezone if employee else None) or "UTC"
    today = local_today(device_timezone, calculation_now)
    week_start = today - timedelta(days=today.weekday())
    month_start, month_end = reporting_month_bounds(today)

    profile = get_or_create_work_profile(db, employee)

    # The device view is read-only. Materialize the employee-wide day explicitly
    # so broad reports can use its in-shift idle/pay figures even on first use.
    cached_daily_attendance(
        db,
        employee=employee,
        work_date=today,
        now=calculation_now,
        profile=profile,
    )
    attendance_row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=today,
        now=calculation_now,
        persist=False,
        device_id=context.device.id,
        timezone_name=device_timezone,
        profile=profile,
    )
    attendance_sources = attendance_row.calculation_sources or {}
    # All three periods overlap today. Read their union once so each refresh
    # does not rebuild today's device evidence and scan historical facts three
    # times while live heartbeats wait for the same database/thread capacity.
    week_end = week_start + timedelta(days=6)
    rows = timesheet_rows(
        db,
        context.device.company_id,
        min(week_start, month_start),
        max(week_end, month_end),
        context.device.employee_id,
        device_id=context.device.id,
        now=calculation_now,
        current_projection=TimesheetAttendanceProjection(
            company_id=context.device.company_id,
            employee_id=context.device.employee_id,
            device_id=context.device.id,
            work_date=today,
            timezone=device_timezone,
            observed_at=calculation_now,
            attendance=attendance_row,
            timeline=timeline,
        ),
    )

    def rows_between(start: date, end: date) -> list[dict]:
        return [row for row in rows if start.isoformat() <= row["date"] <= end.isoformat()]

    def summarize(start: date, end: date) -> dict:
        return period_summary(
            rows_between(start, end),
            manual_request_status_seconds(db, employee, start, end),
        )

    today_summary = reconcile_today_summary_with_timeline(summarize(today, today), timeline)
    today_summary["eligible_idle_seconds"] = _eligible_idle_seconds(
        db,
        employee,
        profile,
        today,
        timeline,
        timezone_name=device_timezone,
    )
    # Device idle outside the employee's scheduled shift is a live device state,
    # not accountable attendance idle.
    today_summary["idle_seconds"] = int(timeline.get("idle_seconds", 0))
    today_summary["tracked_seconds"] = (
        today_summary["active_seconds"] + today_summary["idle_seconds"]
    )
    today_policy = resolve_day_policy(db, employee, profile, today)
    shift_start = today_policy["shift_start"]
    shift_end = today_policy["shift_end"]
    target_seconds = int(profile.required_daily_minutes or 480) * 60
    if not today_policy["flexible"] and shift_start and shift_end and shift_end > shift_start:
        target_seconds = (
            shift_end.hour * 3600
            + shift_end.minute * 60
            - shift_start.hour * 3600
            - shift_start.minute * 60
        )
    tracked_seconds = today_summary["tracked_active_seconds"]
    activity_base_seconds = tracked_seconds + today_summary["idle_seconds"]
    idle_request_periods = build_idle_request_periods(
        db,
        employee=employee,
        company_id=context.device.company_id,
        work_date=today,
        timeline=timeline,
        timezone_name=device_timezone,
    )
    week_rows = rows_between(week_start, week_end)
    return {
        "employee": {
            "id": str(employee.id),
            "name": employee.name,
            "avatar_url": employee.avatar_url,
        },
        "daily_target_seconds": target_seconds,
        "daily_target_progress_percent": min(
            100,
            round((tracked_seconds / target_seconds) * 100),
        )
        if target_seconds
        else 0,
        "activity_percent": round((tracked_seconds / activity_base_seconds) * 100)
        if activity_base_seconds
        else 0,
        "today": today_summary,
        "today_timeline": timeline,
        "session_counters": timeline.get("session_counters", {}),
        "idle_request_periods": idle_request_periods,
        # Same-day saved-break ledger: seconds saved by working through a
        # scheduled break, what later idle already used automatically, and what
        # is left to cover idle later today. ``approved_seconds`` and
        # ``reserved_seconds`` are kept for older desktop builds.
        "break_bank": {
            "policy_active": bool(attendance_sources.get("financial_policy_active", False)),
            "worked_break_seconds": int(attendance_sources.get("worked_break_seconds", 0)),
            "earned_seconds": int(attendance_sources.get("earned_break_credit_seconds", 0)),
            "used_seconds": int(attendance_sources.get("approved_delayed_break_seconds", 0)),
            "approved_seconds": int(attendance_sources.get("approved_delayed_break_seconds", 0)),
            "reserved_seconds": int(attendance_sources.get("reserved_break_credit_seconds", 0)),
            "remaining_seconds": int(
                attendance_sources.get("remaining_break_credit_seconds", 0)
            ),
            "paid_late_allowance_seconds": int(
                attendance_sources.get("paid_late_allowance_seconds", 0)
            ),
        },
        # Flexible staff: progress toward the daily target and the break bank
        # they can spend at any time. None for fixed shifts.
        "flexible_day": {
            "required_seconds": target_seconds,
            "normal_seconds": int(attendance_row.normal_worked_seconds or 0),
            "paid_break_seconds": int(attendance_row.paid_break_seconds or 0),
            "payable_seconds": int(attendance_row.total_payable_seconds or 0)
            - int(attendance_row.approved_overtime_seconds or 0),
            "extra_seconds": int(attendance_row.recorded_overtime_seconds or 0),
            "break_bank_seconds": int(attendance_sources.get("break_bank_seconds", 0)),
            "break_bank_remaining_seconds": max(
                0,
                int(attendance_sources.get("break_bank_seconds", 0))
                - int(attendance_row.paid_break_seconds or 0),
            ),
            "target_reached_at": attendance_sources.get("flexible_target_reached_at"),
            "window_start": today_policy["shift_start"].isoformat(timespec="minutes"),
            "window_end": today_policy["shift_end"].isoformat(timespec="minutes"),
        }
        if today_policy["flexible"]
        else None,
        "week": period_summary(
            week_rows,
            manual_request_status_seconds(db, employee, week_start, week_end),
        ),
        "month": summarize(month_start, month_end),
        # Read-only figures for the desktop Insights screen: this week's days
        # from the same timesheet rows the week total uses, plus late seconds
        # from the stored attendance (today from the live calculation above).
        "attendance_week": _attendance_week(
            db,
            employee=employee,
            profile=profile,
            device=context.device,
            week_rows=week_rows,
            today=today,
            today_attendance=attendance_row,
            week_start=week_start,
            week_end=week_end,
            month_start=month_start,
            month_end=month_end,
        ),
    }


def _attendance_week(
    db: Session,
    *,
    employee: Employee,
    profile,
    device,
    week_rows: list[dict],
    today: date,
    today_attendance: DailyAttendance,
    week_start: date,
    week_end: date,
    month_start: date,
    month_end: date,
) -> dict:
    stored = {
        row.work_date: row
        for row in db.scalars(
            select(DailyAttendance).where(
                DailyAttendance.employee_id == employee.id,
                DailyAttendance.work_date >= week_start,
                DailyAttendance.work_date < today,
            )
        ).all()
    }
    stored[today] = today_attendance
    rows_by_date = {row["date"]: row for row in week_rows}
    days = []
    for offset in range(7):
        day = week_start + timedelta(days=offset)
        row = rows_by_date.get(day.isoformat()) or {}
        attendance = stored.get(day)
        days.append(
            {
                "date": day.isoformat(),
                "start_time": row.get("start_time"),
                "end_time": row.get("end_time"),
                "session_count": int(row.get("session_count", 0)),
                "active_seconds": int(row.get("active_seconds", 0)),
                "idle_seconds": int(row.get("idle_seconds", 0)),
                "payable_seconds": int(row.get("payable_seconds", 0)),
                "leave_status": row.get("leave_status"),
                "status": attendance.status if attendance is not None else None,
                "raw_late_seconds": int(attendance.raw_late_seconds or 0)
                if attendance is not None
                else 0,
                "deductible_late_seconds": int(attendance.deductible_late_seconds or 0)
                if attendance is not None
                else 0,
                "sign_out_at": attendance.actual_sign_out_at.isoformat()
                if attendance is not None and attendance.actual_sign_out_at
                else None,
            }
        )
    return {
        "week_start": week_start.isoformat(),
        "week_end": week_end.isoformat(),
        "month_start": month_start.isoformat(),
        "month_end": month_end.isoformat(),
        "late_grace_minutes": int(profile.late_grace_minutes or 0),
        "working_days": list(profile.working_days) if profile.working_days is not None else None,
        "enrolled_at": device.registered_at.isoformat() if device.registered_at else None,
        "days": days,
    }


@router.get("/summary")
def agent_summary(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=agent_period_summary(context, db))


@router.get("/time-summary/today")
def today_time_summary(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    summary = agent_period_summary(context, db)["today"]
    return success_response(data={"active_seconds": summary["tracked_active_seconds"]})


@router.get("/tasks/recent")
def recent_tasks(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
    limit: int = Query(default=3, ge=1, le=8),
):
    tasks = list_employee_tasks(db, context.device)
    ordered = sorted(
        tasks,
        key=lambda task: (
            task.get("tracked_seconds", 0),
            task.get("active_seconds", 0),
            task.get("name", ""),
        ),
        reverse=True,
    )
    return success_response(data=ordered[:limit])


@router.post("/tasks")
def create_own_task(
    payload: AgentTaskCreate,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    memberships = db.scalars(
        select(TeamMember).where(
            TeamMember.employee_id == context.device.employee_id,
            TeamMember.status == "active",
        )
    ).all()
    if not memberships:
        from app.core.exceptions import ApiError

        raise ApiError("TEAM_REQUIRED", "Ask an administrator to assign you to a team first.", 400)
    team_ids = {membership.team_id for membership in memberships}
    if payload.project_id:
        project = db.scalar(
            select(Project).where(
                Project.id == payload.project_id,
                Project.company_id == context.device.company_id,
                Project.team_id.in_(team_ids),
                Project.status == "active",
            )
        )
        if project is None:
            from app.core.exceptions import ApiError

            raise ApiError("INVALID_PROJECT", "Project is not available to your teams.", 400)
    elif settings.auction_houses_enabled:
        from app.core.exceptions import ApiError

        raise ApiError("PROJECT_REQUIRED", "Choose a project for this task.", 400)
    else:
        team_id = sorted(team_ids, key=str)[0]
        project = ensure_general_work_project(
            db, company_id=context.device.company_id, team_id=team_id
        )
    clean_name = " ".join(payload.name.split())
    validate_task_dates(payload.start_date, payload.deadline)
    existing = db.scalar(
        select(Task).where(
            Task.company_id == context.device.company_id,
            Task.project_id == project.id,
            Task.name == clean_name,
            Task.status == "active",
        )
    )
    if existing is None:
        team_leader_admin = team_owner_admin_for_employee(
            db,
            company_id=context.device.company_id,
            team_id=project.team_id,
            employee_id=context.device.employee_id,
        )
        if settings.task_points_enabled:
            team_leader_admin = None
        existing = Task(
            company_id=context.device.company_id,
            project_id=project.id,
            assignee_employee_id=context.device.employee_id,
            name=clean_name,
            description=payload.description or "Created by employee from the desktop app.",
            status="active",
            stage="assigned" if team_leader_admin is not None else "new_requests",
            created_by_employee_id=context.device.employee_id,
            start_date=payload.start_date,
            deadline=payload.deadline,
            estimated_minutes=payload.estimated_minutes,
            priority=payload.priority,
            completed_at=None,
        )
        db.add(existing)
        db.flush()
        employee = db.get(Employee, context.device.employee_id)
        if team_leader_admin is not None:
            record_task_activity(
                db,
                existing,
                "team_leader_task_created",
                employee=employee,
                details={"stage": "assigned"},
            )
        else:
            workflow_request = create_workflow_request(
                db,
                existing,
                requested_by_employee_id=context.device.employee_id,
                request_type="task_creation",
                from_stage="new_requests",
                requested_stage="assigned",
            )
            record_task_activity(
                db,
                existing,
                "employee_task_requested",
                employee=employee,
                details={"workflow_request_id": str(workflow_request.id)},
            )
            notify_project_admins(
                db,
                existing,
                project,
                "task_approval_requested",
                "New task needs approval",
                f"{employee.name if employee else 'An employee'} requested: {existing.name}",
                "employee-task-requested",
                workflow_request_id=workflow_request.id,
            )
    elif existing.assignee_employee_id != context.device.employee_id:
        from app.core.exceptions import ApiError

        raise ApiError(
            "TASK_NAME_IN_USE", "A task with this name already exists in the project.", 409
        )
    team = db.scalar(select(Team).where(Team.id == project.team_id))
    db.commit()
    db.refresh(existing)
    return success_response(data=serialize_task(existing, project, team))


@router.patch("/tasks/{task_id}")
def update_own_task(
    task_id: UUID,
    payload: AgentTaskUpdate,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    from app.core.exceptions import ApiError

    task = db.scalar(
        select(Task).where(
            Task.id == task_id,
            Task.company_id == context.device.company_id,
            Task.assignee_employee_id == context.device.employee_id,
            Task.status == "active",
            Task.house_id.is_(None),
        )
    )
    if task is None:
        raise ApiError("TASK_NOT_FOUND", "You can only update your own task.", 404)
    changes = payload.model_dump(exclude_unset=True)
    from app.services import task_delivery as delivery_service
    if settings.task_points_enabled:
        task = delivery_service.lock_task(db, task)
    delivery_service.guard_changes(db, task, changes)
    note = changes.pop("note", None)
    if "name" in changes:
        changes["name"] = " ".join(changes["name"].split())
    previous_stage = task.stage
    if task.created_by_employee_id == context.device.employee_id and task.stage == "new_requests":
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
                "A team manager or company admin must approve this task first.",
                409,
            )
    else:
        forbidden = set(changes) - {"stage"}
        if forbidden:
            raise ApiError("TASK_FIELDS_FORBIDDEN", "Only managers can change task details.", 403)
    if "stage" in changes:
        employee = db.get(Employee, context.device.employee_id)
        project = db.scalar(select(Project).where(Project.id == task.project_id))
        validate_employee_stage_change(task, changes["stage"], note)
        if changes["stage"] == "ready_for_review":
            workflow_request = create_workflow_request(
                db,
                task,
                requested_by_employee_id=context.device.employee_id,
                request_type="completion",
                from_stage=task.stage,
                requested_stage="completed",
                request_note=note,
            )
            task.review_note = note
        elif changes["stage"] == "blocked":
            mark_task_blocked(task, note or "", employee=employee)
            stop_task_tracking(db, task, reason="task_blocked")
            notify_project_admins(
                db,
                task,
                project,
                "task_blocked",
                "Task blocked",
                f"{employee.name if employee else 'An employee'} blocked {task.name}: {note}",
                f"blocked:{datetime.now(UTC).isoformat()}",
            )
        elif changes["stage"] == "in_progress":
            if previous_stage == "blocked":
                resolve_task_block(task, note or "")
    for field, value in changes.items():
        setattr(task, field, value)
    validate_task_dates(task.start_date, task.deadline)
    project = db.scalar(select(Project).where(Project.id == task.project_id))
    team = db.scalar(select(Team).where(Team.id == project.team_id))
    if task.stage != previous_stage:
        employee = db.get(Employee, context.device.employee_id)
        activity_details = {"from": previous_stage, "to": task.stage, "note": note}
        if task.stage == "ready_for_review":
            activity_details["workflow_request_id"] = str(workflow_request.id)
        record_task_activity(
            db,
            task,
            "stage_changed",
            employee=employee,
            details=activity_details,
        )
        if task.stage == "ready_for_review":
            stop_task_tracking(db, task, reason="submitted_for_review")
            notify_project_admins(
                db,
                task,
                project,
                "task_review_requested",
                "Task ready for review",
                f"{employee.name if employee else 'An employee'} submitted {task.name} for review.",
                f"review-requested:{datetime.now(UTC).isoformat()}",
                workflow_request_id=workflow_request.id,
            )
    db.commit()
    db.refresh(task)
    return success_response(data=serialize_task(task, project, team))


@router.post("/tasks/{task_id}/checklist")
def create_own_task_checklist_item(
    task_id: UUID,
    payload: AgentChecklistItemCreate,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    task = db.scalar(
        select(Task).where(
            Task.id == task_id,
            Task.company_id == context.device.company_id,
            Task.assignee_employee_id == context.device.employee_id,
            Task.status == "active",
            Task.house_id.is_(None),
        )
    )
    if task is None:
        raise ApiError("TASK_NOT_FOUND", "You can only update your own task.", 404)
    if task.stage in {"completed", "rejected", "cancelled", "ready_for_review"}:
        raise ApiError("TASK_STAGE_LOCKED", "Closed or submitted tasks cannot be changed.", 409)
    item = TaskChecklistItem(
        task_id=task.id,
        title=payload.title.strip(),
        assignee_employee_id=context.device.employee_id,
        position=max((entry.position for entry in task.checklist_items), default=-1) + 1,
    )
    db.add(item)
    employee = db.get(Employee, context.device.employee_id)
    project = db.scalar(select(Project).where(Project.id == task.project_id))
    team = db.scalar(select(Team).where(Team.id == project.team_id))
    record_task_activity(
        db,
        task,
        "checklist_item_added",
        employee=employee,
        details={"item": item.title},
    )
    db.commit()
    db.refresh(task)
    return success_response(data=serialize_task(task, project, team))


@router.patch("/tasks/{task_id}/checklist/{item_id}")
def update_own_task_checklist_item(
    task_id: UUID,
    item_id: UUID,
    payload: AgentChecklistItemUpdate,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    task = db.scalar(
        select(Task).where(
            Task.id == task_id,
            Task.company_id == context.device.company_id,
            Task.assignee_employee_id == context.device.employee_id,
            Task.status == "active",
            Task.house_id.is_(None),
        )
    )
    if task is None:
        raise ApiError("TASK_NOT_FOUND", "You can only update your own task.", 404)
    if task.stage in {"completed", "rejected", "cancelled", "ready_for_review"}:
        raise ApiError("TASK_STAGE_LOCKED", "Closed or submitted tasks cannot be changed.", 409)
    item = db.scalar(
        select(TaskChecklistItem).where(
            TaskChecklistItem.id == item_id, TaskChecklistItem.task_id == task.id
        )
    )
    if item is None:
        raise ApiError("CHECKLIST_ITEM_NOT_FOUND", "Checklist item was not found.", 404)
    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(item, field, value)
    employee = db.get(Employee, context.device.employee_id)
    project = db.scalar(select(Project).where(Project.id == task.project_id))
    team = db.scalar(select(Team).where(Team.id == project.team_id))
    record_task_activity(
        db,
        task,
        "checklist_item_completed"
        if changes.get("completed") is True
        else "checklist_item_updated",
        employee=employee,
        details={"item": item.title, **changes},
    )
    db.commit()
    db.refresh(task)
    return success_response(data=serialize_task(task, project, team))


@router.delete("/tasks/{task_id}/checklist/{item_id}")
def delete_own_task_checklist_item(
    task_id: UUID,
    item_id: UUID,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    task = db.scalar(
        select(Task).where(
            Task.id == task_id,
            Task.company_id == context.device.company_id,
            Task.assignee_employee_id == context.device.employee_id,
            Task.status == "active",
            Task.house_id.is_(None),
        )
    )
    if task is None:
        raise ApiError("TASK_NOT_FOUND", "You can only update your own task.", 404)
    if task.stage in {"completed", "rejected", "cancelled", "ready_for_review"}:
        raise ApiError("TASK_STAGE_LOCKED", "Closed or submitted tasks cannot be changed.", 409)
    item = db.scalar(
        select(TaskChecklistItem).where(
            TaskChecklistItem.id == item_id,
            TaskChecklistItem.task_id == task.id,
        )
    )
    if item is None:
        raise ApiError("CHECKLIST_ITEM_NOT_FOUND", "Checklist item was not found.", 404)
    title = item.title
    db.delete(item)
    employee = db.get(Employee, context.device.employee_id)
    record_task_activity(
        db,
        task,
        "checklist_item_deleted",
        employee=employee,
        details={"item": title},
    )
    db.commit()
    return success_response(data={"deleted": True})


@router.post("/refresh-token")
def refresh_token(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
    _: RefreshDeviceTokenRequest = Body(default_factory=RefreshDeviceTokenRequest),
):
    return success_response(data=refresh_device_token(db, context.device, context.token_record))


@router.post("/employee-portal-handoff")
def employee_portal_handoff(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
):
    return success_response(
        data={
            "handoff_token": create_employee_handoff_token(
                employee_id=context.device.employee_id,
                company_id=context.device.company_id,
            ),
            "expires_in_seconds": 120,
        }
    )


@router.post("/sessions/start")
def start_session(
    payload: SessionStartRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=start_or_get_session(db, context.device, payload))


@router.post("/sessions/recover-closed")
def recover_closed_work_session(
    payload: ClosedSessionRecoveryRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=recover_closed_session(db, context.device, payload))


@router.get("/sessions/current")
def current_session(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=current_session_response(db, context.device))


@router.post("/sessions/{session_id}/heartbeat")
def heartbeat(
    session_id: UUID,
    payload: HeartbeatRequest,
    request: Request,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    employee = db.get(Employee, context.device.employee_id)
    client_ip = request_client_ip(request)
    if client_ip:
        context.device.last_ip_address = client_ip
    refresh_device_location(
        context.device,
        # Public-IP geolocation can take seconds and is already refreshed by
        # the periodic config request. A heartbeat only needs the locally
        # reported timezone and must stay on the fast ingestion path.
        client_ip=None,
        reported_timezone=payload.timezone,
        employee_timezone=employee.timezone if employee else None,
    )
    if payload.mac_address:
        context.device.mac_address = payload.mac_address
    response = record_heartbeat(
        db,
        device=context.device,
        session_id=session_id,
        payload=payload,
    )
    # DailyAttendance is a derived read model. Attendance/payroll reads refresh
    # it when needed; doing a full-day rebuild in every agent heartbeat caused
    # reconnect bursts to starve the interactive admin API.
    if settings.assessments_enabled:
        # Spec 013: a survey/check-in page is waiting for this desktop to pause
        # screenshots; the agent polls /agent/capture-pause at once.
        response = {
            **response,
            "capture_pause_check": assessment_survey.pause_needs_device(
                db, context.device.company_id, context.device.employee_id
            ),
            # Spec 022: an exam is running; the tracker polls /agent/exam-hold.
            "exam_hold_check": assessment_exam_hold.has_exam_in_progress(
                db, context.device.company_id, context.device.employee_id
            ),
        }
    return success_response(data=response)


@router.post("/sessions/{session_id}/heartbeats/replay")
def replay_heartbeats(
    session_id: UUID,
    payload: HeartbeatHistoryRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=replay_heartbeat_history(
        db, device=context.device, session_id=session_id, payload=payload,
    ))


@router.post("/sessions/{session_id}/pause")
def paid_pause(
    session_id: UUID,
    payload: PauseStartRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(
        data=start_paid_pause(db, device=context.device, session_id=session_id, payload=payload)
    )


@router.post("/sessions/{session_id}/resume")
def resume_from_paid_pause(
    session_id: UUID,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(
        data=resume_paid_pause(db, device=context.device, session_id=session_id)
    )


@router.post("/sessions/{session_id}/events")
def event(
    session_id: UUID,
    payload: ActivityEventRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(
        data=record_agent_event(db, device=context.device, session_id=session_id, payload=payload)
    )


@router.post("/diagnostics/open")
def diagnostics_open(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
    request: Request,
    payload: Annotated[dict, Body(default_factory=dict)],
):
    """Record that the on-device diagnostics panel was opened.

    This is a transparent support tool, not a hidden channel: every open is
    written to the company audit log against the originating device, so the
    team can see which machine a support session ran on and when. The device
    bearer token authenticates it; no admin user is attributed (the audit view
    shows such rows as "System").
    """
    device = context.device
    # Only keep a small, non-sensitive summary of connectivity — never contents.
    network = payload.get("network")
    unsynced = payload.get("unsynced")
    details = {
        "app_version": str(payload.get("app_version", ""))[:40],
        "network": network if isinstance(network, dict) else None,
        "unsynced": unsynced if isinstance(unsynced, dict) else None,
    }
    db.add(
        AuditLog(
            company_id=device.company_id,
            admin_user_id=None,
            action="diagnostics_mode_opened",
            entity_type="device",
            entity_id=device.id,
            entity_name=device.device_name,
            ip_address=request_ip(request),
            details=details,
        )
    )
    db.commit()
    return success_response(data={"recorded": True})


@router.post("/sessions/{session_id}/task")
def session_task(
    session_id: UUID,
    payload: SessionTaskUpdateRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    data = update_session_task(db, device=context.device, session_id=session_id, payload=payload)
    if settings.auction_houses_enabled:
        from app.services import auction_tracking

        employee = db.get(Employee, context.device.employee_id)
        if employee is not None:
            auction_tracking.task_selected(db, employee, payload.task_id)
            db.commit()
    return success_response(data=data)


@router.post("/sessions/{session_id}/end")
def end(
    session_id: UUID,
    payload: SessionEndRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(
        data=end_session(db, device=context.device, session_id=session_id, payload=payload)
    )


@router.post("/screenshots/initiate")
def screenshot_initiate(
    payload: ScreenshotInitiateRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=initiate_screenshot(db, context.device, payload))


@router.post("/screenshots/skips")
def screenshot_skip(
    payload: ScreenshotSkipRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(data=record_screenshot_skip(db, context.device, payload))


def _own_screenshot_or_404(
    db: Session,
    context: DeviceAuthContext,
    screenshot_id: UUID,
) -> Screenshot:
    screenshot = db.scalar(
        select(Screenshot).where(
            Screenshot.id == screenshot_id,
            Screenshot.company_id == context.device.company_id,
            Screenshot.employee_id == context.device.employee_id,
            Screenshot.deleted_at.is_(None),
            Screenshot.status.in_(("uploaded", "completed")),
        )
    )
    if screenshot is None:
        raise ApiError("SCREENSHOT_NOT_FOUND", "Screenshot was not found.", 404)
    return screenshot


@router.get("/screenshots/recent")
def recent_screenshots(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
    limit: int = Query(default=4, ge=1, le=4),
):
    candidates = db.scalars(
        select(Screenshot)
        .where(
            Screenshot.company_id == context.device.company_id,
            Screenshot.employee_id == context.device.employee_id,
            Screenshot.deleted_at.is_(None),
            Screenshot.status.in_(("uploaded", "completed")),
        )
        .order_by(Screenshot.captured_at.desc())
        # Some legacy rows outlived their local files. Scan a bounded recent
        # window so a stale row cannot break the employee's latest preview.
        .limit(max(20, limit * 10))
    ).all()
    storage = LocalScreenshotStorage()
    rows = [
        screenshot
        for screenshot in candidates
        if available_screenshot_preview_path(storage, screenshot) is not None
    ][:limit]
    return success_response(
        data=[
            {
                "id": str(screenshot.id),
                "captured_at": screenshot.captured_at.isoformat(),
                "mime_type": screenshot.mime_type,
                "display_name": screenshot.display_name,
            }
            for screenshot in rows
        ]
    )


@router.get("/screenshots/{screenshot_id}/preview")
def own_screenshot_preview(
    screenshot_id: UUID,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    screenshot = _own_screenshot_or_404(db, context, screenshot_id)
    path = available_screenshot_preview_path(LocalScreenshotStorage(), screenshot)
    if path is None:
        raise ApiError("SCREENSHOT_FILE_NOT_FOUND", "Screenshot preview was not found.", 404)
    return FileResponse(
        path,
        media_type="image/jpeg" if path.name.endswith(".thumb.jpg") else screenshot.mime_type,
        headers={
            "Cache-Control": "private, max-age=1800",
            "Vary": "Authorization",
        },
    )


@router.get("/screenshots/{screenshot_id}/file")
def own_screenshot_file(
    screenshot_id: UUID,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    screenshot = _own_screenshot_or_404(db, context, screenshot_id)
    storage = LocalScreenshotStorage()
    try:
        file_path = storage.resolve(screenshot.storage_path)
    except ValueError as exc:
        raise ApiError("SCREENSHOT_FILE_NOT_FOUND", "Screenshot file was not found.", 404) from exc
    if not file_path.is_file():
        # Desktop 1.1.89 requests this legacy route for its home-page preview.
        # Keep it working while clients update by serving an existing compact
        # thumbnail when the legacy original has already gone missing.
        file_path = available_screenshot_preview_path(storage, screenshot)
    if file_path is None or not file_path.is_file():
        raise ApiError("SCREENSHOT_FILE_NOT_FOUND", "Screenshot file was not found.", 404)
    return FileResponse(
        file_path,
        media_type=(
            "image/jpeg" if file_path.name.endswith(".thumb.jpg") else screenshot.mime_type
        ),
        headers={
            "Cache-Control": "private, max-age=1800",
            "Vary": "Authorization",
        },
    )


@router.post("/screenshots/{screenshot_id}/upload")
def screenshot_upload(
    screenshot_id: UUID,
    file: UploadFile,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    max_bytes = settings.screenshot_max_file_size_mb * 1024 * 1024
    content = file.file.read(max_bytes + 1)
    return success_response(
        data=upload_screenshot_content(
            db,
            device=context.device,
            screenshot_id=screenshot_id,
            content=content,
            content_type=file.content_type,
        )
    )


@router.post("/screenshots/{screenshot_id}/complete")
def screenshot_complete(
    screenshot_id: UUID,
    payload: ScreenshotCompleteRequest,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    return success_response(
        data=complete_screenshot(
            db, device=context.device, screenshot_id=screenshot_id, payload=payload
        )
    )


@router.get("/time-adjustment-requests")
def list_time_adjustment_requests(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    rows = db.scalars(
        select(TimeAdjustmentRequest)
        .where(
            TimeAdjustmentRequest.company_id == context.device.company_id,
            TimeAdjustmentRequest.employee_id == context.device.employee_id,
        )
        .order_by(TimeAdjustmentRequest.created_at.desc())
        .limit(10)
    ).all()
    return success_response(data=[serialize_time_adjustment_request(row) for row in rows])


@router.post("/time-adjustment-requests")
def create_time_adjustment_request(
    payload: AgentTimeAdjustmentRequestCreate,
    background_tasks: BackgroundTasks,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    employee = db.get(Employee, context.device.employee_id)
    if employee is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "Employee profile was not found.", 404)
    row = create_employee_time_adjustment_request(
        db,
        device=context.device,
        requested_date=payload.requested_date
        or local_today(context.device.timezone or employee.timezone),
        requested_minutes=payload.requested_minutes,
        reason=payload.reason,
        request_type=payload.request_type,
        work_session_id=payload.work_session_id,
        source_start_at=payload.source_start_at,
        source_end_at=payload.source_end_at,
        requested_leave_time=payload.requested_leave_time,
    )
    if row.request_type == "early_leave":
        enqueue_request_review_emails(
            db,
            background_tasks,
            employee=employee,
            request_id=row.id,
            request_type="early_leave",
            details=[
                ("Date", row.requested_date.isoformat()),
                ("Requested time", f"{round(row.requested_seconds / 60)} minutes"),
                ("Reason", row.reason),
            ],
        )
    return success_response(data=serialize_time_adjustment_request(row))


@router.post("/meetings")
def start_meeting_endpoint(
    payload: AgentMeetingStart,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    row = start_meeting(
        db,
        device=context.device,
        title=payload.title,
        reason=payload.reason,
        expected_end_at=payload.expected_end_at,
        idempotency_key=payload.idempotency_key,
        claimed_device_id=payload.device_id,
        started_at=payload.started_at,
        work_session_id=payload.work_session_id,
        project_id=payload.project_id,
        task_id=payload.task_id,
    )
    return success_response(data=serialize_meeting(row))


@router.post("/meetings/end")
def end_meeting_endpoint(
    payload: AgentMeetingEnd,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    row = end_meeting(
        db,
        device=context.device,
        idempotency_key=payload.idempotency_key,
        claimed_device_id=payload.device_id,
        ended_at=payload.ended_at,
    )
    return success_response(data=serialize_meeting(row))


@router.get("/meetings")
def list_meetings_endpoint(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    auto_end_due_meetings(
        db,
        company_id=context.device.company_id,
        employee_id=context.device.employee_id,
    )
    rows = db.scalars(
        select(MeetingRecord)
        .where(
            MeetingRecord.company_id == context.device.company_id,
            MeetingRecord.employee_id == context.device.employee_id,
        )
        .order_by(MeetingRecord.started_at.desc())
        .limit(20)
    ).all()
    return success_response(data=[serialize_meeting(row) for row in rows])


@router.get("/leave-requests")
def list_leave_requests(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    employee = db.get(Employee, context.device.employee_id)
    if employee is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "Employee profile was not found.", 404)
    rows = db.scalars(
        select(LeaveRequest)
        .where(
            LeaveRequest.company_id == context.device.company_id,
            LeaveRequest.employee_id == context.device.employee_id,
        )
        .order_by(LeaveRequest.created_at.desc())
        .limit(10)
    ).all()
    return success_response(
        data={
            "balance": serialize_balance(
                db,
                employee,
                local_today(context.device.timezone or employee.timezone).year,
            ),
            "requests": [serialize_leave_request(row) for row in rows],
        }
    )


@router.post("/leave-requests")
def create_leave_request(
    payload: AgentLeaveRequestCreate,
    background_tasks: BackgroundTasks,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    employee = db.get(Employee, context.device.employee_id)
    if employee is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "Employee profile was not found.", 404)
    if payload.end_date < payload.start_date:
        raise ApiError("INVALID_LEAVE_DATES", "End date must be on or after start date.", 400)
    if payload.start_date.year != payload.end_date.year:
        raise ApiError(
            "LEAVE_YEAR_BOUNDARY", "A holiday request must stay within one calendar year.", 400
        )
    profile = get_or_create_work_profile(db, employee)
    days = requested_workdays(payload.start_date, payload.end_date, profile.working_days)
    if days < 1:
        raise ApiError("NO_WORKDAYS", "The selected period contains no working days.", 400)
    balance = serialize_balance(db, employee, payload.start_date.year)
    if payload.leave_type == "annual" and days > balance["remaining_days"]:
        raise ApiError("INSUFFICIENT_LEAVE_CREDIT", "You do not have enough holiday credit.", 409)
    overlap = db.scalar(
        select(LeaveRequest.id).where(
            LeaveRequest.employee_id == employee.id,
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
        company_id=employee.company_id,
        employee_id=employee.id,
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
        employee=employee,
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


def _agent_employee(context: DeviceAuthContext, db: Session) -> Employee:
    employee = db.get(Employee, context.device.employee_id)
    if employee is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "Employee profile was not found.", 404)
    return employee


@router.get("/shift-reschedules")
def list_shift_reschedules(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    employee = _agent_employee(context, db)
    expire_company_pending(db, employee.company_id, employee_id=employee.id)
    db.commit()
    rows = db.scalars(
        select(ShiftRescheduleRequest)
        .where(
            ShiftRescheduleRequest.company_id == context.device.company_id,
            ShiftRescheduleRequest.employee_id == employee.id,
        )
        .order_by(ShiftRescheduleRequest.work_date.desc(), ShiftRescheduleRequest.created_at.desc())
        .limit(20)
    ).all()
    profile = get_or_create_work_profile(db, employee)
    return success_response(
        data={
            "policy": {
                "timezone": employee.timezone or "UTC",
                "notice_days": EMPLOYEE_NOTICE_DAYS,
                "earliest_date": (
                    employee_today(employee) + timedelta(days=EMPLOYEE_NOTICE_DAYS)
                ).isoformat(),
                "working_days": profile.working_days
                if profile.working_days is not None
                else DEFAULT_WORKING_DAYS,
                "weekly_off_days": profile.weekly_off_days or [],
            },
            "requests": [serialize_shift_reschedule(row) for row in rows],
        }
    )


@router.get("/shift-reschedules/day")
def shift_reschedule_day(
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
    work_date: date = Query(alias="date"),
):
    employee = _agent_employee(context, db)
    base = base_day_schedule(db, employee, work_date)
    db.commit()
    return success_response(data=serialize_base_day(work_date, base))


@router.post("/shift-reschedules")
def create_shift_reschedule(
    payload: AgentShiftRescheduleCreate,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    employee = _agent_employee(context, db)
    row = create_employee_request(
        db,
        employee=employee,
        work_date=payload.work_date,
        requested_start=payload.requested_start,
        requested_end=payload.requested_end,
        reason=payload.reason,
    )
    db.commit()
    db.refresh(row)
    return success_response(data=serialize_shift_reschedule(row))


@router.post("/shift-reschedules/{request_id}/cancel")
def cancel_shift_reschedule(
    request_id: UUID,
    context: Annotated[DeviceAuthContext, Depends(get_current_device)],
    db: Annotated[Session, Depends(get_db)],
):
    employee = _agent_employee(context, db)
    row = db.scalar(
        select(ShiftRescheduleRequest)
        .where(
            ShiftRescheduleRequest.id == request_id,
            ShiftRescheduleRequest.company_id == context.device.company_id,
            ShiftRescheduleRequest.employee_id == employee.id,
        )
        .with_for_update()
    )
    if row is None:
        raise ApiError("SHIFT_RESCHEDULE_NOT_FOUND", "Shift reschedule was not found.", 404)
    try:
        cancel_employee_request(db, employee=employee, row=row)
    except ApiError:
        # Persist a lazily-detected expiry before surfacing the error.
        db.commit()
        raise
    db.commit()
    db.refresh(row)
    return success_response(data=serialize_shift_reschedule(row))
