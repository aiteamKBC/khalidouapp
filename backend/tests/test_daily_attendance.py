from datetime import UTC, date, datetime, time, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.base import Base
from app.models import (
    ActivityEvent,
    AdminUser,
    AuditLog,
    AttendanceCorrection,
    Company,
    Device,
    Employee,
    EmployeeWorkProfile,
    LeaveRequest,
    TimeAdjustmentRequest,
    OvertimeRecord,
    PayrollRun,
    WorkScheduleOverride,
    WorkSession,
)
from app.services.attendance import (
    attendance_with_new_tracking,
    cached_daily_attendance,
    calculate_daily_attendance,
    current_idle_context,
    serialize_daily_attendance,
)
from app.services.activity_timeline import build_workday_timeline, build_workday_timelines
from app.services.attendance_refresh import refresh_tracking_page
from app.services.payroll import calculate_employee_metrics


@pytest.fixture()
def attendance_context():
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    db: Session = sessionmaker(bind=engine, expire_on_commit=False)()
    company = Company(name="Attendance Company", status="active")
    db.add(company)
    db.flush()
    employee = Employee(
        company_id=company.id,
        name="Attendance Employee",
        email="attendance@example.com",
        employee_code="ATT-1",
        timezone="UTC",
        status="active",
    )
    db.add(employee)
    db.flush()
    profile = EmployeeWorkProfile(
        company_id=company.id,
        employee_id=employee.id,
        shift_start=time(9, 0),
        shift_end=time(17, 0),
        working_days=[0, 1, 2, 3, 4],
        weekly_off_days=[5, 6],
        required_daily_minutes=480,
        late_grace_minutes=15,
        overtime_enabled=True,
        break_rules=[
            {
                "name": "Lunch",
                "start_time": "12:00",
                "end_time": "12:30",
                "minutes": 30,
                "paid": True,
            }
        ],
    )
    device = Device(
        company_id=company.id,
        employee_id=employee.id,
        device_name="Attendance Device",
        installation_id="attendance-device",
        operating_system="Windows 11",
        agent_version="1.0.0",
        status="active",
    )
    admin = AdminUser(
        company_id=company.id,
        name="Attendance Admin",
        email="attendance-admin@example.com",
        password_hash="test",
        role="general_admin",
        status="active",
        data_scope="company",
    )
    db.add_all([profile, device, admin])
    db.commit()
    try:
        yield db, employee, device, admin
    finally:
        db.close()
        Base.metadata.drop_all(engine)
        engine.dispose()


def _session(db, employee, device, started_at, ended_at):
    row = WorkSession(
        company_id=employee.company_id,
        employee_id=employee.id,
        device_id=device.id,
        started_at=started_at,
        ended_at=ended_at,
        status="ended",
        active_seconds=int((ended_at - started_at).total_seconds()),
        idle_seconds=0,
    )
    db.add(row)
    db.flush()
    return row


def _offday_recovery_context(ctx, *, status="approved", approved_seconds=25200,
                             request_type="overtime_recovery", bounds=True):
    db, employee, device, admin = ctx
    start = datetime(2026, 11, 28, 8, 30, tzinfo=UTC)  # Saturday, a configured day off.
    session = _session(db, employee, device, start + timedelta(hours=2), start + timedelta(hours=4))
    request = TimeAdjustmentRequest(company_id=employee.company_id, employee_id=employee.id,
        device_id=device.id, requested_date=start.date(), request_type=request_type,
        requested_seconds=25200, approved_seconds=approved_seconds, status=status,
        source_start_at=start if bounds else None, source_end_at=start + timedelta(hours=7) if bounds else None,
        reason="Owner-attested offday meeting/work recovery", reviewed_by_admin_user_id=admin.id,
        reviewed_at=start + timedelta(hours=7))
    db.add(request); db.commit()
    return start, session, request


def test_explicit_offday_recovery_pays_seven_hours_once_and_preserves_raw_work(attendance_context):
    db, employee, device, _ = attendance_context
    start, session, request = _offday_recovery_context(attendance_context)
    raw = (session.active_seconds, session.idle_seconds, session.started_at, session.ended_at)
    row, timeline = calculate_daily_attendance(db, employee=employee, work_date=start.date(),
        now=start + timedelta(hours=7))
    assert timeline["worked_seconds"] == 7200
    assert timeline["manual_seconds"] == 18000
    assert timeline["intervals"][0]["type"] == "manual"
    assert timeline["intervals"][0]["source"] == "overtime_recovery"
    assert row.normal_worked_seconds == row.approved_manual_seconds == 0
    assert row.recorded_overtime_seconds == row.approved_overtime_seconds == row.total_payable_seconds == 25200
    assert row.unapproved_overtime_seconds == 0
    assert row.calculation_sources["approved_manual_overtime_seconds"] == 18000
    from app.services.timesheets import timesheet_rows
    result = timesheet_rows(db, employee.company_id, start.date(), start.date(), employee.id,
                           device_id=device.id)[0]
    assert result["active_seconds"] == result["payable_seconds"] == 25200
    assert result["adjustment_seconds"] == 18000
    assert (session.active_seconds, session.idle_seconds, session.started_at, session.ended_at) == raw
    assert request.approved_seconds == 25200


@pytest.mark.parametrize("status,seconds,kind,bounds", [
    ("pending", None, "overtime_recovery", True),
    ("rejected", None, "overtime_recovery", True),
    ("approved", 0, "overtime_recovery", True),
    ("approved", 25200, "manual_time", True),
    ("approved", 25200, "overtime_recovery", False),
])
def test_offday_work_is_not_paid_from_unapproved_unbounded_or_legacy_requests(
    attendance_context, status, seconds, kind, bounds,
):
    db, employee, _, _ = attendance_context
    start, _, _ = _offday_recovery_context(attendance_context, status=status,
        approved_seconds=seconds, request_type=kind, bounds=bounds)
    row, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(),
        now=start + timedelta(hours=7))
    assert row.total_payable_seconds == row.approved_overtime_seconds == 0


def test_late_work_and_overlapping_approvals_cannot_double_offday_recovery(attendance_context):
    db, employee, device, admin = attendance_context
    start, original, request = _offday_recovery_context(attendance_context)
    db.add(OvertimeRecord(company_id=employee.company_id, employee_id=employee.id,
        work_session_id=original.id, work_date=start.date(), recorded_extra_seconds=7200,
        approved_seconds=7200, status="approved", overtime_enabled_snapshot=True))
    db.add(TimeAdjustmentRequest(company_id=employee.company_id, employee_id=employee.id,
        device_id=device.id, requested_date=start.date(), request_type="overtime_recovery",
        requested_seconds=25200, approved_seconds=25200, status="approved",
        source_start_at=start, source_end_at=start + timedelta(hours=7), reason="Overlapping approval",
        reviewed_by_admin_user_id=admin.id, reviewed_at=start + timedelta(hours=7)))
    # A genuine one-hour checkpoint arrives after review. Its work stays raw;
    # the approved missing part shrinks from five hours to four.
    _session(db, employee, device, start, start + timedelta(hours=1)); db.commit()
    row, timeline = calculate_daily_attendance(db, employee=employee, work_date=start.date(),
        now=start + timedelta(hours=7))
    assert timeline["worked_seconds"] == 10800
    assert row.approved_overtime_seconds == row.recorded_overtime_seconds == row.total_payable_seconds == 25200
    assert row.unapproved_overtime_seconds == 0
    assert row.calculation_sources["approved_manual_overtime_seconds"] == 14400
    assert row.calculation_sources["recovered_recorded_overtime_seconds"] == 3600
    assert request.approved_seconds == 25200
    from app.services.timesheets import timesheet_rows
    result = timesheet_rows(db, employee.company_id, start.date(), start.date(), employee.id,
                           device_id=device.id)[0]
    assert result["active_seconds"] == 25200 and result["adjustment_seconds"] == 14400


def test_offday_recovery_honors_exclusions_and_device_ownership(attendance_context):
    db, employee, device, admin = attendance_context
    start, _, _ = _offday_recovery_context(attendance_context)
    db.add(AttendanceCorrection(company_id=employee.company_id, employee_id=employee.id,
        work_date=start.date(), reason="Approved exclusion", updated_by_admin_user_id=admin.id, excluded_intervals=[{
            "start_at": start.isoformat(), "end_at": (start + timedelta(hours=1)).isoformat()}]))
    other = Device(company_id=employee.company_id, employee_id=employee.id, device_name="Other device",
        installation_id="unrelated-recovery-device", operating_system="Windows", agent_version="2.0.15")
    db.add(other); db.commit()
    row, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(),
        now=start + timedelta(hours=7), device_id=device.id)
    assert row.total_payable_seconds == 21600
    other_row, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(),
        now=start + timedelta(hours=7), device_id=other.id)
    assert other_row.total_payable_seconds == other_row.recorded_overtime_seconds == 0


def test_offday_recovery_without_sensor_sessions_is_an_approved_credit_only(attendance_context):
    db, employee, device, _ = attendance_context
    start, session, _ = _offday_recovery_context(attendance_context)
    db.delete(session); db.commit()
    from app.services.timesheets import timesheet_rows
    result = timesheet_rows(db, employee.company_id, start.date(), start.date(), employee.id,
                           device_id=device.id)[0]
    assert result["active_seconds"] == result["adjustment_seconds"] == result["payable_seconds"] == 25200
    assert db.scalar(select(WorkSession.id).where(WorkSession.employee_id == employee.id)) is None


@pytest.mark.parametrize("constraint", ["no_review", "overtime_disabled", "scheduled_day"])
def test_offday_recovery_does_not_bypass_review_or_schedule_policy(attendance_context, constraint):
    db, employee, _, _ = attendance_context
    start, _, request = _offday_recovery_context(attendance_context)
    profile = db.scalar(select(EmployeeWorkProfile).where(EmployeeWorkProfile.employee_id == employee.id))
    if constraint == "no_review": request.reviewed_by_admin_user_id = None
    if constraint == "overtime_disabled": profile.overtime_enabled = False
    if constraint == "scheduled_day": profile.working_days = list(range(7)); profile.weekly_off_days = []
    db.commit()
    row, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(),
        now=start + timedelta(hours=7))
    assert row.approved_overtime_seconds == 0
    assert row.calculation_sources["approved_manual_overtime_seconds"] == 0


def test_offday_recovery_never_credits_future_time_and_reaches_payroll(attendance_context):
    db, employee, _, _ = attendance_context
    start, _, _ = _offday_recovery_context(attendance_context)
    before, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(),
        now=start + timedelta(hours=5))
    assert before.total_payable_seconds == 18000
    after, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(),
        now=start + timedelta(hours=7))
    assert after.total_payable_seconds == 25200
    profile = db.scalar(select(EmployeeWorkProfile).where(EmployeeWorkProfile.employee_id == employee.id))
    metrics = calculate_employee_metrics(db, company_id=employee.company_id, employee=employee,
        profile=profile, first=start.date(), last=start.date(), overrides=[])
    assert metrics["approved_overtime_seconds"] == 25200


def test_overtime_recovery_allocation_respects_the_employee_local_midnight():
    from app.domain.timekeeping.manual_overtime import allocate_overtime_recovery
    from zoneinfo import ZoneInfo
    start = datetime(2026, 11, 28, tzinfo=ZoneInfo("Africa/Cairo"))
    credits = allocate_overtime_recovery([
        ("one", start - timedelta(hours=1), start + timedelta(hours=2), 10800),
        ("duplicate-window", start - timedelta(hours=1), start + timedelta(hours=2), 10800),
    ], lower=start, upper=start + timedelta(days=1), blocked=[])
    assert sum(int((end - begin).total_seconds()) for spans in credits.values() for begin, end in spans) == 7200


def test_reviewed_recovery_marks_only_its_approved_part_of_a_gap_as_manual():
    from app.domain.timekeeping.manual_overtime import mark_overtime_recovery
    start = datetime(2026,11,28,10,tzinfo=UTC)
    timeline = {"worked_seconds":420,"manual_seconds":0,"untracked_seconds":180,"intervals":[
        {"type":"worked","source":"activity","started_at":start.isoformat(),
         "ended_at":(start+timedelta(minutes=2)).isoformat(),"duration_seconds":120,"is_current":False},
        {"type":"untracked","source":"agent_restart","started_at":(start+timedelta(minutes=2)).isoformat(),
         "ended_at":(start+timedelta(minutes=5)).isoformat(),"duration_seconds":180,"is_current":False},
        {"type":"worked","source":"activity","started_at":(start+timedelta(minutes=5)).isoformat(),
         "ended_at":(start+timedelta(minutes=10)).isoformat(),"duration_seconds":300,"is_current":False},
    ]}
    result = mark_overtime_recovery(timeline,{"reviewed-request":[(start+timedelta(minutes=2),start+timedelta(minutes=4))]},
        worked=[(start,start+timedelta(minutes=2)),(start+timedelta(minutes=5),start+timedelta(minutes=10))],
        manual_seconds=120,now=start+timedelta(minutes=10))
    assert result["worked_seconds"] == timeline["worked_seconds"] == 420
    assert result["manual_seconds"] == 120 and result["untracked_seconds"] == 60
    assert [item["source"] for item in result["intervals"] if item["type"]=="untracked"] == ["agent_restart"]
    assert timeline["untracked_seconds"] == 180


@pytest.mark.parametrize("pause_event", ["idle_started", "manual_pause_started", "screen_locked", "system_suspended"])
@pytest.mark.parametrize("version", ["2.0.7", "2.0.10"])
def test_active_heartbeat_recovers_only_an_unmatched_automatic_idle(attendance_context, pause_event, version):
    db, employee, device, _ = attendance_context
    started = datetime(2026, 7, 21, 9, tzinfo=UTC)
    session = _session(db, employee, device, started, started + timedelta(hours=3))
    session.active_seconds = 2 * 3600
    session.idle_seconds = 3600
    db.add(ActivityEvent(company_id=employee.company_id, employee_id=employee.id,
        device_id=device.id, session_id=session.id, event_type=pause_event,
        event_timestamp=started, payload={}, idempotency_key=str(uuid4())))
    for minutes, active, idle, status in [(59, 0, 3540, "idle"), (60, 20, 3580, "active"),
                                         (61, 80, 3580, "active"), (180, 7220, 3580, "active")]:
        db.add(ActivityEvent(company_id=employee.company_id, employee_id=employee.id,
            device_id=device.id, session_id=session.id, event_type="heartbeat",
            event_timestamp=started + timedelta(minutes=minutes),
            payload={"status": status, "active_seconds": active, "idle_seconds": idle,
                     "agent_version": version}, idempotency_key=str(uuid4())))
    db.commit()
    timeline = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
        timezone_name="UTC", target_date=started.date(), now=session.ended_at)
    batch = build_workday_timelines(db, company_id=employee.company_id,
        requests=[(employee.id, "UTC", started.date())], now=session.ended_at)
    assert batch[(employee.id, started.date())] == timeline
    if pause_event == "idle_started":
        assert timeline["first_started_at"] == (started + timedelta(minutes=60, seconds=-20)).isoformat()
        assert timeline["worked_seconds"] == 2 * 3600 + 20
        assert timeline["idle_seconds"] == 3580
    else:
        assert timeline["worked_seconds"] == 0
    assert db.scalar(select(ActivityEvent.id).where(ActivityEvent.session_id == session.id,
        ActivityEvent.event_type == "idle_ended")) is None


def test_recovered_idle_return_preserves_later_real_idle_and_uses_work_time(attendance_context):
    db, employee, device, _ = attendance_context
    started = datetime(2026, 7, 21, 9, tzinfo=UTC)
    session = _session(db, employee, device, started, started + timedelta(hours=4))
    rows = [("idle_started", 0, {}),
            ("heartbeat", 59, {"status": "idle", "active_seconds": 0, "idle_seconds": 3540}),
            ("heartbeat", 60, {"status": "active", "active_seconds": 30, "idle_seconds": 3570}),
            ("heartbeat", 61, {"status": "active", "active_seconds": 90, "idle_seconds": 3570}),
            ("idle_started", 120, {}),
            ("heartbeat", 121, {"status": "idle", "active_seconds": 3630, "idle_seconds": 3630}),
            ("idle_ended", 180, {}),
            ("heartbeat", 240, {"status": "active", "active_seconds": 7230, "idle_seconds": 7170})]
    for event_type, minutes, payload in rows:
        db.add(ActivityEvent(company_id=employee.company_id, employee_id=employee.id,
            device_id=device.id, session_id=session.id, event_type=event_type,
            event_timestamp=started + timedelta(minutes=minutes),
            created_at=started + timedelta(days=1),
            payload={**payload, "agent_version": "2.0.10"}, idempotency_key=str(uuid4())))
    db.commit()
    attendance, timeline = calculate_daily_attendance(db, employee=employee, work_date=started.date(),
        now=session.ended_at, persist=False)
    assert timeline["worked_seconds"] == 2 * 3600 + 30
    assert timeline["idle_seconds"] == 2 * 3600 - 30
    assert attendance.actual_first_activity_at == started + timedelta(minutes=59, seconds=30)
    assert session.active_seconds == 4 * 3600


@pytest.mark.parametrize("version,active", [("1.0.0", 20), ("2.0.10", 0), ("2.0.10", None)])
def test_idle_recovery_requires_supported_advancing_work_counters(attendance_context, version, active):
    db, employee, device, _ = attendance_context
    started = datetime(2026, 7, 21, 9, tzinfo=UTC)
    session = _session(db, employee, device, started, started + timedelta(hours=2))
    for event_type, minutes, payload in [
        ("idle_started", 0, {}),
        ("heartbeat", 59, {"status": "idle", "active_seconds": 0}),
        ("heartbeat", 60, {"status": "active", "active_seconds": active}),
    ]:
        db.add(ActivityEvent(company_id=employee.company_id, employee_id=employee.id,
            device_id=device.id, session_id=session.id, event_type=event_type,
            event_timestamp=started + timedelta(minutes=minutes),
            payload={**payload, "agent_version": version}, idempotency_key=str(uuid4())))
    db.commit()
    timeline = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
        timezone_name="UTC", target_date=started.date(), now=session.ended_at)
    assert timeline["worked_seconds"] == 0


def test_idle_return_after_missing_heartbeats_does_not_credit_the_silent_gap(attendance_context):
    db, employee, device, _ = attendance_context
    started = datetime(2026, 7, 21, 9, tzinfo=UTC)
    session = _session(db, employee, device, started, started + timedelta(hours=2))
    for event_type, minutes, payload in [
        ("idle_started", 0, {}),
        ("heartbeat", 1, {"status": "idle", "active_seconds": 0, "idle_seconds": 60}),
        ("heartbeat", 60, {"status": "active", "active_seconds": 3540, "idle_seconds": 60}),
        ("heartbeat", 61, {"status": "active", "active_seconds": 3600, "idle_seconds": 60}),
        ("heartbeat", 120, {"status": "active", "active_seconds": 7140, "idle_seconds": 60}),
    ]:
        db.add(ActivityEvent(company_id=employee.company_id, employee_id=employee.id,
            device_id=device.id, session_id=session.id, event_type=event_type,
            event_timestamp=started + timedelta(minutes=minutes),
            payload={**payload, "agent_version": "2.0.10"}, idempotency_key=str(uuid4())))
    db.commit()
    timeline = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
        timezone_name="UTC", target_date=started.date(), now=session.ended_at)
    assert timeline["worked_seconds"] == 3600
    assert timeline["intervals"][-1]["started_at"] == (started + timedelta(hours=1)).isoformat()


@pytest.mark.parametrize("sustained", [False, True])
def test_idle_recovery_rejects_a_single_stale_active_echo_and_stops_at_idle_evidence(attendance_context, sustained):
    db, employee, device, _ = attendance_context
    started = datetime(2026, 7, 21, 9, tzinfo=UTC)
    session = _session(db, employee, device, started, started + timedelta(hours=2))
    samples = [(59, 0, 3540, "idle"), (60, 20, 3580, "active")]
    if sustained:
        samples += [(61, 80, 3580, "active"), (62, 80, 3640, "idle"), (120, 80, 7120, "idle")]
    else:
        samples += [(61, 0, 3660, "idle"), (120, 0, 7200, "idle")]
    db.add(ActivityEvent(company_id=employee.company_id, employee_id=employee.id,
        device_id=device.id, session_id=session.id, event_type="idle_started",
        event_timestamp=started, payload={}, idempotency_key=str(uuid4())))
    for minutes, active, idle, status in samples:
        db.add(ActivityEvent(company_id=employee.company_id, employee_id=employee.id,
            device_id=device.id, session_id=session.id, event_type="heartbeat",
            event_timestamp=started + timedelta(minutes=minutes),
            payload={"status": status,"active_seconds":active,"idle_seconds":idle,
                     "agent_version":"2.0.10"},idempotency_key=str(uuid4())))
    db.commit()
    timeline=build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
        timezone_name="UTC", target_date=started.date(), now=session.ended_at)
    assert timeline["worked_seconds"] == (80 if sustained else 0)


def _live_day(ctx):
    db, employee, device, _ = ctx
    start = datetime(2026, 7, 21, 9, tzinfo=UTC)
    contact = start + timedelta(hours=1)
    session = WorkSession(company_id=employee.company_id, employee_id=employee.id,
                          device_id=device.id, started_at=start, updated_at=contact, status="active")
    db.add(session)
    db.flush()
    db.add(ActivityEvent(
        company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
        session_id=session.id, event_type="heartbeat", event_timestamp=contact,
        created_at=contact, payload={}, idempotency_key=str(uuid4()),
    ))
    db.commit()
    row, _ = calculate_daily_attendance(
        db, employee=employee, work_date=start.date(), now=contact + timedelta(seconds=30)
    )
    row.calculated_at = contact + timedelta(seconds=30)
    db.commit()
    assert row.calculation_sources["is_running"]
    assert row.normal_worked_seconds == 3630
    return row, session, contact


def test_disconnect_rechecks_shift_end_then_late_sync_without_closing_session(attendance_context):
    db, employee, device, _ = attendance_context
    row, session, contact = _live_day(attendance_context)
    assert refresh_tracking_page(db, now=contact + timedelta(minutes=3)) == (None, 0)
    cursor, n = refresh_tracking_page(db, now=contact + timedelta(minutes=10))
    assert n == 1
    db.commit()
    assert not row.calculation_sources["is_running"]
    assert row.normal_worked_seconds == 3600
    assert row.early_leave_seconds == 0
    assert session.ended_at is None
    evening = contact + timedelta(hours=8)
    assert refresh_tracking_page(db, now=evening, after=cursor) == (None, 0)
    assert refresh_tracking_page(db, now=evening)[1] == 1
    db.commit()
    assert row.early_leave_seconds == 7 * 3600
    assert refresh_tracking_page(db, now=evening + timedelta(minutes=10))[1] == 0
    # The device reconnects tomorrow and supplies another minute of work.
    tomorrow = contact + timedelta(days=1)
    session.ended_at = contact + timedelta(minutes=1)
    session.updated_at, session.status = tomorrow, "ended"
    db.commit()
    assert refresh_tracking_page(db, now=tomorrow + timedelta(minutes=5))[1] == 1
    db.commit()
    assert row.normal_worked_seconds == 3660
    assert row.early_leave_seconds == 7 * 3600 - 60
    assert refresh_tracking_page(db, now=tomorrow + timedelta(minutes=12))[1] == 0


def test_historical_live_cache_expires_even_without_new_signals(attendance_context):
    db, employee, _, _ = attendance_context
    row, _, contact = _live_day(attendance_context)
    result, timeline = cached_daily_attendance(
        db, employee=employee, work_date=contact.date(), now=contact + timedelta(days=1)
    )
    assert result.id == row.id
    assert not timeline["is_running"]
    assert result.normal_worked_seconds == 3600


def test_refresh_yields_to_concurrent_snapshot_write(attendance_context, monkeypatch):
    import app.services.attendance_refresh as service

    db, _, _, _ = attendance_context
    row, _, contact = _live_day(attendance_context)
    compute = service.calculate_daily_attendance_bulk

    def concurrent_refresh(*args, **kwargs):
        result = compute(*args, **kwargs)
        table = row.__table__
        db.execute(table.update().where(table.c.id == row.id).values(
            calculated_at=contact + timedelta(minutes=11), normal_worked_seconds=3650
        ))
        return result

    monkeypatch.setattr(service, "calculate_daily_attendance_bulk", concurrent_refresh)
    assert refresh_tracking_page(db, now=contact + timedelta(minutes=10))[1] == 0
    db.commit()
    db.refresh(row)
    assert row.normal_worked_seconds == 3650


def test_refresh_replays_an_event_received_after_signout(attendance_context):
    db, employee, device, _ = attendance_context
    start = datetime(2026, 7, 21, 9, tzinfo=UTC)
    end = start + timedelta(hours=1)
    session = _session(db, employee, device, start, end)
    session.updated_at = end
    db.commit()
    row, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(), now=end)
    row.calculated_at = end
    db.commit()
    assert row.normal_worked_seconds == 3600
    db.add(ActivityEvent(
        company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
        session_id=session.id, event_type="idle_started", event_timestamp=end - timedelta(minutes=20),
        created_at=end + timedelta(minutes=8), payload={}, idempotency_key=str(uuid4()),
    ))
    db.commit()
    assert refresh_tracking_page(db, now=end + timedelta(minutes=10))[1] == 1
    db.commit()
    assert row.normal_worked_seconds == 2400
    assert row.calculation_sources["observed_idle_seconds"] == 1200
    assert refresh_tracking_page(db, now=end + timedelta(minutes=20))[1] == 0


@pytest.mark.parametrize("guard", ["legacy", "locked", "correction", "fresh", "archived"])
def test_background_refresh_respects_protected_days(attendance_context, guard):
    db, employee, device, admin = attendance_context
    row, session, contact = _live_day(attendance_context)
    at = contact + timedelta(minutes=10)
    if guard == "legacy":
        row.calculation_sources = {"is_running": True}
    elif guard == "locked":
        db.add(PayrollRun(company_id=employee.company_id, month=contact.date().replace(day=1),
                          status="locked", created_by_admin_user_id=admin.id))
    elif guard == "correction":
        db.add(AttendanceCorrection(company_id=employee.company_id, employee_id=employee.id,
                                    work_date=contact.date(), updated_by_admin_user_id=admin.id,
                                    payable_seconds_delta=60, reason="HR review"))
    elif guard == "archived":
        employee.status = "archived"
    else:
        db.add(ActivityEvent(
            company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
            session_id=session.id, event_type="heartbeat", event_timestamp=at,
            created_at=at, payload={}, idempotency_key=str(uuid4()),
        ))
    db.commit()
    assert refresh_tracking_page(db, now=at)[1] == 0
    db.commit()
    assert row.calculation_sources["is_running"]
    assert row.normal_worked_seconds == 3630


def test_historical_cache_refreshes_when_offline_session_arrives(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    first = _session(
        db, employee, device,
        datetime(2026, 7, 21, 9, tzinfo=UTC),
        datetime(2026, 7, 21, 12, tzinfo=UTC),
    )
    first.updated_at = datetime(2026, 7, 21, 12, tzinfo=UTC)
    row, _ = calculate_daily_attendance(db, employee=employee, work_date=work_date)
    row.calculated_at = datetime(2026, 7, 22, tzinfo=UTC)
    db.commit()
    assert row.actual_sign_out_at.hour == 12
    partial_seconds = row.normal_worked_seconds

    later = _session(
        db, employee, device,
        datetime(2026, 7, 21, 12, 30, tzinfo=UTC),
        datetime(2026, 7, 21, 17, tzinfo=UTC),
    )
    later.updated_at = datetime(2026, 7, 22, 8, tzinfo=UTC)
    db.commit()
    refreshed, timeline = cached_daily_attendance(
        db, employee=employee, work_date=work_date,
        now=datetime(2026, 7, 22, 9, tzinfo=UTC),
    )
    assert timeline is not None
    assert refreshed.id == row.id
    assert refreshed.actual_sign_out_at.hour == 17
    assert refreshed.normal_worked_seconds > partial_seconds
    assert first.ended_at.hour == 12
    assert later.ended_at.hour == 17

    _, unchanged_timeline = cached_daily_attendance(
        db, employee=employee, work_date=work_date,
        now=datetime(2026, 7, 22, 9, tzinfo=UTC),
    )
    assert unchanged_timeline is None


@pytest.mark.parametrize("inside_session", [True, False])
def test_historical_cache_checks_event_receipt_and_session_bounds(
    attendance_context, inside_session,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db, employee, device,
        datetime(2026, 7, 21, 9, tzinfo=UTC),
        datetime(2026, 7, 21, 17, tzinfo=UTC),
    )
    session.updated_at = datetime(2026, 7, 21, 17, tzinfo=UTC)
    row, _ = calculate_daily_attendance(db, employee=employee, work_date=work_date)
    row.calculated_at = datetime(2026, 7, 22, tzinfo=UTC)
    db.commit()
    # Historical imported events can arrive without changing a session's
    # counters. Out-of-bounds corrupt evidence must still be ignored.
    db.add(ActivityEvent(
        company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
        session_id=session.id, event_type="idle_started",
        event_timestamp=datetime(2026, 7, 21, 15 if inside_session else 18, tzinfo=UTC),
        created_at=datetime(2026, 7, 22, 8, tzinfo=UTC),
        idempotency_key=f"late-event-{inside_session}",
    ))
    db.commit()
    assert attendance_with_new_tracking(db, [row]) == ({row.id} if inside_session else set())


def test_tracking_freshness_uses_each_snapshots_local_day_and_device(attendance_context):
    db, employee, device, _ = attendance_context
    employee.timezone = "Africa/Cairo"
    rows = [
        calculate_daily_attendance(db, employee=employee, work_date=date(2026, 7, day))[0]
        for day in (21, 22)
    ]
    for row in rows:
        row.calculated_at = datetime(2026, 7, 23, tzinfo=UTC)
    db.commit()
    # This UTC evening belongs to July 22 in Cairo, not July 21.
    session = _session(
        db, employee, device,
        datetime(2026, 7, 21, 22, tzinfo=UTC),
        datetime(2026, 7, 21, 23, tzinfo=UTC),
    )
    session.updated_at = datetime(2026, 7, 23, 8, tzinfo=UTC)
    db.commit()
    assert attendance_with_new_tracking(db, rows) == {rows[1].id}
    assert attendance_with_new_tracking(db, rows, device_id=device.id) == {rows[1].id}
    assert attendance_with_new_tracking(db, rows, device_id=uuid4()) == set()


def test_multiple_sessions_keep_raw_lateness_and_unapproved_overtime_separate(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    first = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 20, tzinfo=UTC),
        datetime(2026, 7, 21, 12, 0, tzinfo=UTC),
    )
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 12, 30, tzinfo=UTC),
        datetime(2026, 7, 21, 18, 0, tzinfo=UTC),
    )
    overtime = OvertimeRecord(
        company_id=employee.company_id,
        employee_id=employee.id,
        work_session_id=first.id,
        work_date=work_date,
        overtime_enabled_snapshot=True,
        recorded_extra_seconds=3600,
        approved_seconds=0,
        status="recorded",
    )
    db.add(overtime)
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert len({item["session_id"] for item in timeline["intervals"] if item["session_id"]}) == 2
    assert row.raw_late_seconds == 20 * 60
    assert row.deductible_late_seconds == 5 * 60
    assert row.normal_worked_seconds == 7 * 3600 + 10 * 60
    assert row.paid_break_seconds == 30 * 60
    assert row.recorded_overtime_seconds == 3600
    assert row.approved_overtime_seconds == 0
    assert row.unapproved_overtime_seconds == 3600
    assert {issue["code"] for issue in row.issues} >= {"overtime_pending"}
    assert row.total_payable_seconds == 7 * 3600 + 40 * 60
    assert row.actual_sign_out_at.replace(tzinfo=UTC) == datetime(2026, 7, 21, 18, 0, tzinfo=UTC)

    overtime.status = "approved"
    overtime.approved_seconds = 3600
    db.commit()
    approved, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )
    assert approved.approved_overtime_seconds == 3600
    assert not any(issue["code"].startswith("overtime_") for issue in approved.issues)
    assert approved.total_payable_seconds == 8 * 3600 + 40 * 60


def test_rejected_overtime_is_not_reported_as_pending(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 18, 0, tzinfo=UTC),
    )
    db.add(
        OvertimeRecord(
            company_id=employee.company_id,
            employee_id=employee.id,
            work_session_id=session.id,
            work_date=work_date,
            overtime_enabled_snapshot=True,
            recorded_extra_seconds=3600,
            approved_seconds=0,
            status="rejected",
        )
    )
    db.commit()

    row, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.unapproved_overtime_seconds == 3600
    assert {issue["code"] for issue in row.issues} >= {"overtime_rejected"}
    assert not any(issue["code"] == "overtime_pending" for issue in row.issues)


def test_unscheduled_work_is_pending_review_and_not_reported_as_rejected(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 25)  # Saturday is an off day in the fixture.
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 25, 11, 45, tzinfo=UTC),
        datetime(2026, 7, 25, 16, 35, tzinfo=UTC),
    )
    db.commit()

    row, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 26, tzinfo=UTC),
    )

    assert row.status == "worked_off_day"
    assert row.recorded_overtime_seconds == 4 * 3600 + 50 * 60
    assert row.approved_overtime_seconds == 0
    assert row.unapproved_overtime_seconds == 4 * 3600 + 50 * 60
    assert {issue["code"] for issue in row.issues} >= {"overtime_pending"}
    assert not any(issue["code"] == "overtime_rejected" for issue in row.issues)


def test_shift_override_keeps_explicit_weekly_off_work_as_overtime(attendance_context):
    db, employee, device, admin = attendance_context
    work_date = date(2026, 7, 25)  # Saturday is an explicit weekly off.
    override = WorkScheduleOverride(
        company_id=employee.company_id,
        employee_id=employee.id,
        scope="employee",
        override_type="shift",
        effective_date=work_date,
        permanent=False,
        shift_start=time(10, 0),
        shift_end=time(18, 0),
        reason="Coverage hours on weekly off",
        created_by_admin_user_id=admin.id,
    )
    db.add(override)
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 25, 11, 0, tzinfo=UTC),
        datetime(2026, 7, 25, 14, 0, tzinfo=UTC),
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 26, tzinfo=UTC),
    )

    assert row.status == "worked_off_day"
    assert row.scheduled_start_at is None
    assert row.scheduled_end_at is None
    assert row.normal_worked_seconds == 0
    assert row.recorded_overtime_seconds == 3 * 3600
    assert row.calculation_sources["schedule_override_id"] == str(override.id)
    assert timeline["worked_seconds"] == 3 * 3600
    assert all(
        interval.get("work_category") == "extra"
        for interval in timeline["intervals"]
        if interval["type"] == "worked"
    )


def test_weekly_off_profile_change_does_not_reclassify_a_closed_past_day(
    attendance_context,
):
    db, employee, device, admin = attendance_context
    work_date = date(2026, 7, 24)  # Friday was the weekly off before the change.
    profile = db.scalar(
        select(EmployeeWorkProfile).where(EmployeeWorkProfile.employee_id == employee.id)
    )
    profile.working_days = [0, 1, 2, 3, 4, 5]
    profile.weekly_off_days = [6]
    db.add(
        AuditLog(
            company_id=employee.company_id,
            admin_user_id=admin.id,
            action="updated",
            entity_type="employee_work_profile",
            entity_id=employee.id,
            entity_name=employee.email,
            details={
                "old": {
                    "working_days": [0, 1, 2, 3, 5, 6],
                    "weekly_off_days": [4],
                },
                "new": {
                    "working_days": [0, 1, 2, 3, 4, 5],
                    "weekly_off_days": [6],
                },
            },
            created_at=datetime(2026, 7, 26, 10, 0, tzinfo=UTC),
        )
    )
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 24, 11, 0, tzinfo=UTC),
        datetime(2026, 7, 24, 14, 0, tzinfo=UTC),
    )
    db.commit()

    row, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 27, tzinfo=UTC),
    )

    assert row.status == "worked_off_day"
    assert row.scheduled_start_at is None
    assert row.normal_worked_seconds == 0
    assert row.recorded_overtime_seconds == 3 * 60 * 60


def test_attendance_starts_at_work_resumed_after_a_false_start(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 4, tzinfo=UTC),
        datetime(2026, 7, 21, 12, 35, tzinfo=UTC),
    )
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="session_started",
                event_timestamp=datetime(2026, 7, 21, 9, 4, tzinfo=UTC),
                idempotency_key="false-start-session",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_started",
                event_timestamp=datetime(2026, 7, 21, 9, 14, tzinfo=UTC),
                idempotency_key="false-start-idle",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_ended",
                event_timestamp=datetime(2026, 7, 21, 11, 17, tzinfo=UTC),
                idempotency_key="false-start-resumed",
            ),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert timeline["first_started_at"] == datetime(2026, 7, 21, 11, 17, tzinfo=UTC).isoformat()
    assert timeline["first_signal_at"] == datetime(2026, 7, 21, 9, 4, tzinfo=UTC).isoformat()
    assert row.actual_first_activity_at.replace(tzinfo=UTC) == datetime(
        2026, 7, 21, 11, 17, tzinfo=UTC
    )
    assert row.raw_late_seconds == 2 * 3600 + 17 * 60


def test_stale_session_closed_days_later_does_not_fill_the_offline_gap(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    stale = WorkSession(
        company_id=employee.company_id,
        employee_id=employee.id,
        device_id=device.id,
        started_at=datetime(2026, 7, 23, 8, 2, tzinfo=UTC),
        ended_at=datetime(2026, 7, 25, 10, 6, tzinfo=UTC),
        status="ended",
        active_seconds=5 * 3600,
        idle_seconds=0,
    )
    db.add(stale)
    db.flush()
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=stale.id,
                event_type="session_started",
                event_timestamp=datetime(2026, 7, 23, 8, 2, tzinfo=UTC),
                idempotency_key="stale-session-started",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=stale.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 23, 13, 2, tzinfo=UTC),
                idempotency_key="stale-session-last-heartbeat",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=stale.id,
                event_type="session_ended",
                event_timestamp=datetime(2026, 7, 25, 10, 6, tzinfo=UTC),
                idempotency_key="stale-session-ended",
            ),
        ]
    )
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 25, 10, 6, tzinfo=UTC),
        datetime(2026, 7, 25, 11, 44, tzinfo=UTC),
    )
    db.commit()

    timeline = build_workday_timeline(
        db,
        company_id=employee.company_id,
        employee_id=employee.id,
        timezone_name="UTC",
        target_date=date(2026, 7, 25),
        now=datetime(2026, 7, 25, 12, 0, tzinfo=UTC),
    )

    assert timeline["first_started_at"] == datetime(2026, 7, 25, 10, 6, tzinfo=UTC).isoformat()
    assert timeline["worked_seconds"] == 98 * 60
    assert len(timeline["intervals"]) == 1
    assert timeline["intervals"][0]["started_at"] == timeline["first_started_at"]

    historical_attendance, historical_timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=date(2026, 7, 23),
        now=datetime(2026, 7, 25, 12, 0, tzinfo=UTC),
    )

    assert (
        historical_timeline["last_ended_at"] == datetime(2026, 7, 23, 13, 2, tzinfo=UTC).isoformat()
    )
    assert historical_attendance.actual_sign_out_at == datetime(2026, 7, 23, 13, 2, tzinfo=UTC)


def test_agent_restart_gap_inside_one_session_is_not_counted_as_work(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    session = WorkSession(
        company_id=employee.company_id,
        employee_id=employee.id,
        device_id=device.id,
        started_at=datetime(2026, 7, 21, 11, 9, tzinfo=UTC),
        status="active",
        active_seconds=8_463,
        idle_seconds=0,
    )
    db.add(session)
    db.flush()
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 11, 45, tzinfo=UTC),
                payload={"status": "active", "active_seconds": 2_160},
                idempotency_key="restart-gap-before",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 13, 36, tzinfo=UTC),
                payload={"status": "active", "active_seconds": 2_163},
                idempotency_key="restart-gap-after",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 15, 21, tzinfo=UTC),
                payload={"status": "active", "active_seconds": 8_463},
                idempotency_key="restart-gap-current",
            ),
        ]
    )
    db.commit()

    timeline = build_workday_timeline(
        db,
        company_id=employee.company_id,
        employee_id=employee.id,
        timezone_name="UTC",
        target_date=date(2026, 7, 21),
        now=datetime(2026, 7, 21, 15, 21, tzinfo=UTC),
    )

    assert timeline["worked_seconds"] == 8_463
    assert timeline["untracked_seconds"] == 6_657
    assert [item["type"] for item in timeline["intervals"]] == [
        "worked",
        "untracked",
        "worked",
    ]
    assert (
        timeline["intervals"][0]["ended_at"]
        == datetime(2026, 7, 21, 11, 45, tzinfo=UTC).isoformat()
    )
    assert (
        timeline["intervals"][1]["started_at"]
        == datetime(2026, 7, 21, 11, 45, tzinfo=UTC).isoformat()
    )
    assert (
        timeline["intervals"][1]["ended_at"]
        == datetime(2026, 7, 21, 13, 35, 57, tzinfo=UTC).isoformat()
    )
    assert (
        timeline["intervals"][2]["started_at"]
        == datetime(2026, 7, 21, 13, 35, 57, tzinfo=UTC).isoformat()
    )


def test_network_only_heartbeat_gap_keeps_locally_observed_work(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 12, 0, tzinfo=UTC),
    )
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 9, 30, tzinfo=UTC),
                payload={"status": "active", "active_seconds": 1_800},
                idempotency_key="network-gap-before",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 11, 30, tzinfo=UTC),
                payload={"status": "active", "active_seconds": 9_000},
                idempotency_key="network-gap-after",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 12, 0, tzinfo=UTC),
                payload={"status": "active", "active_seconds": 10_800},
                idempotency_key="network-gap-last",
            ),
        ]
    )
    db.commit()

    timeline = build_workday_timeline(
        db,
        company_id=employee.company_id,
        employee_id=employee.id,
        timezone_name="UTC",
        target_date=date(2026, 7, 21),
        now=datetime(2026, 7, 21, 12, 0, tzinfo=UTC),
    )

    assert timeline["worked_seconds"] == 3 * 3600
    assert len(timeline["intervals"]) == 1


def test_active_reconnected_session_clears_an_earlier_sign_out(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 10, 0, tzinfo=UTC),
    )
    active = WorkSession(
        company_id=employee.company_id,
        employee_id=employee.id,
        device_id=device.id,
        started_at=datetime(2026, 7, 21, 10, 5, tzinfo=UTC),
        status="active",
        active_seconds=55 * 60,
        idle_seconds=0,
    )
    db.add(active)
    db.flush()
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=active.id,
                event_type="session_started",
                event_timestamp=datetime(2026, 7, 21, 10, 5, tzinfo=UTC),
                idempotency_key="reconnected-session-started",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=active.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 11, 0, tzinfo=UTC),
                idempotency_key="reconnected-session-heartbeat",
            ),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 21, 11, 0, tzinfo=UTC),
    )

    assert timeline["is_running"] is True
    assert row.actual_sign_out_at is None
    assert row.early_leave_seconds == 0
    assert row.status == "present"
    assert serialize_daily_attendance(row, timeline=timeline)["is_running"] is True
    assert serialize_daily_attendance(row)["is_running"] is True


def test_closed_session_does_not_show_early_leave_before_shift_ends(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 14, 0, tzinfo=UTC),
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 21, 14, 30, tzinfo=UTC),
    )

    assert timeline["is_running"] is False
    assert row.early_leave_seconds == 0
    assert row.status == "present"


def test_session_continued_from_previous_day_keeps_daily_boundary_and_real_start(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session_start = datetime(2026, 7, 20, 23, 30, tzinfo=UTC)
    now = datetime(2026, 7, 21, 10, 0, tzinfo=UTC)
    active = WorkSession(
        company_id=employee.company_id,
        employee_id=employee.id,
        device_id=device.id,
        started_at=session_start,
        status="active",
        active_seconds=10 * 3600 + 30 * 60,
        idle_seconds=0,
    )
    db.add(active)
    db.flush()
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=active.id,
                event_type="session_started",
                event_timestamp=session_start,
                idempotency_key="continued-session-started",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=active.id,
                event_type="heartbeat",
                event_timestamp=now,
                idempotency_key="continued-session-heartbeat",
            ),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=now,
    )

    assert row.actual_first_activity_at.replace(tzinfo=UTC) == datetime(
        2026, 7, 21, 0, 0, tzinfo=UTC
    )
    assert timeline["continued_from_previous_day"] is True
    assert timeline["continued_session_started_at"] == session_start.isoformat()

    live_payload = serialize_daily_attendance(row, timeline=timeline)
    assert live_payload["continued_from_previous_day"] is True
    assert live_payload["continued_session_started_at"] == session_start.isoformat()

    cached_payload = serialize_daily_attendance(row)
    assert cached_payload["continued_from_previous_day"] is True
    assert cached_payload["continued_session_started_at"] == session_start.isoformat()


def test_late_grace_only_counts_time_after_the_first_fifteen_minutes(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    profile = db.scalar(
        select(EmployeeWorkProfile).where(EmployeeWorkProfile.employee_id == employee.id)
    )
    profile.shift_start = time(10, 0)
    profile.shift_end = time(18, 0)
    profile.late_grace_minutes = 15
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 10, 16, tzinfo=UTC),
        datetime(2026, 7, 21, 18, 0, tzinfo=UTC),
    )
    db.commit()

    row, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=date(2026, 7, 21),
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.raw_late_seconds == 16 * 60
    assert row.deductible_late_seconds == 60
    assert row.status == "late"


def test_shift_end_stops_normal_pay_even_when_late_employee_has_not_completed_target(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    profile = db.scalar(
        select(EmployeeWorkProfile).where(EmployeeWorkProfile.employee_id == employee.id)
    )
    profile.shift_start = time(10, 0)
    profile.shift_end = time(18, 0)
    profile.late_grace_minutes = 0
    profile.overtime_enabled = False
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 11, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 19, 0, tzinfo=UTC),
    )
    overtime = OvertimeRecord(
        company_id=employee.company_id,
        employee_id=employee.id,
        work_session_id=session.id,
        work_date=date(2026, 7, 21),
        overtime_enabled_snapshot=False,
        recorded_extra_seconds=3600,
        approved_seconds=0,
        status="recorded_not_counted",
    )
    db.add(overtime)
    db.commit()

    recorded, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=date(2026, 7, 21),
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )
    assert recorded.raw_late_seconds == 3600
    assert recorded.normal_worked_seconds == 6 * 3600 + 30 * 60
    assert recorded.paid_break_seconds == 30 * 60
    assert recorded.recorded_overtime_seconds == 3600
    assert recorded.approved_overtime_seconds == 0
    assert {issue["code"] for issue in recorded.issues} >= {"overtime_recorded_only"}
    assert not any(issue["code"] == "overtime_pending" for issue in recorded.issues)
    assert recorded.total_payable_seconds == 7 * 3600

    overtime.status = "approved"
    overtime.approved_seconds = 3600
    db.commit()
    approved, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=date(2026, 7, 21),
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )
    assert approved.normal_worked_seconds == 6 * 3600 + 30 * 60
    assert approved.paid_break_seconds == 30 * 60
    assert approved.approved_overtime_seconds == 3600
    assert approved.total_payable_seconds == 8 * 3600


def test_attendance_uses_session_timezone_instead_of_stale_employee_profile(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    employee.timezone = "Africa/Cairo"
    profile = db.scalar(
        select(EmployeeWorkProfile).where(EmployeeWorkProfile.employee_id == employee.id)
    )
    profile.shift_start = time(10, 0)
    profile.shift_end = time(18, 0)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
    )
    session.timezone = "Europe/London"
    db.commit()

    row, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=date(2026, 7, 21),
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.timezone == "Europe/London"
    assert row.scheduled_start_at.replace(tzinfo=UTC) == datetime(2026, 7, 21, 9, 0, tzinfo=UTC)
    assert row.scheduled_end_at.replace(tzinfo=UTC) == datetime(2026, 7, 21, 17, 0, tzinfo=UTC)


def test_approved_leave_counts_real_work_as_overtime_and_other_time_as_leave(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 10, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 12, 0, tzinfo=UTC),
    )
    db.add(
        LeaveRequest(
            company_id=employee.company_id,
            employee_id=employee.id,
            start_date=work_date,
            end_date=work_date,
            requested_days=1,
            leave_type="annual",
            status="approved",
        )
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.status == "approved_leave"
    assert row.normal_worked_seconds == 0
    assert row.idle_seconds == 0
    assert row.recorded_overtime_seconds == 2 * 3600
    assert row.approved_overtime_seconds == 0
    assert row.total_payable_seconds == 8 * 3600
    assert timeline["approved_leave"] is True
    assert timeline["idle_seconds"] == 0
    assert timeline["leave_seconds"] == 0
    assert timeline["intervals"][0]["work_category"] == "extra"


def test_paid_break_is_not_idle_or_double_counted(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
    )
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_started",
                event_timestamp=datetime(2026, 7, 21, 11, 50, tzinfo=UTC),
                idempotency_key="idle-start",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_ended",
                event_timestamp=datetime(2026, 7, 21, 12, 40, tzinfo=UTC),
                idempotency_key="idle-end",
            ),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.idle_seconds == 5 * 60
    assert row.paid_break_seconds == 30 * 60
    assert row.normal_worked_seconds == 7 * 3600 + 10 * 60
    assert row.total_payable_seconds == 7 * 3600 + 55 * 60
    assert row.calculation_sources["raw_idle_seconds"] == 20 * 60
    assert row.calculation_sources["observed_idle_seconds"] == 20 * 60
    assert row.calculation_sources["paid_idle_grace_seconds"] == 15 * 60
    serialized = serialize_daily_attendance(row, timeline=timeline)
    assert serialized["recorded_idle_seconds"] == 20 * 60
    assert serialized["paid_idle_grace_seconds"] == 15 * 60
    assert serialized["idle_seconds"] == 5 * 60
    assert timeline["break_seconds"] == 30 * 60
    assert timeline["idle_seconds"] == 20 * 60
    assert [item["type"] for item in timeline["intervals"]].count("break") == 1


def test_approved_idle_request_moves_time_from_idle_to_manual(attendance_context):
    db, employee, device, admin = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
    )
    idle_start = datetime(2026, 7, 21, 10, 0, tzinfo=UTC)
    idle_end = datetime(2026, 7, 21, 10, 30, tzinfo=UTC)
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_started",
                event_timestamp=idle_start,
                idempotency_key="approved-idle-start",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_ended",
                event_timestamp=idle_end,
                idempotency_key="approved-idle-end",
            ),
            TimeAdjustmentRequest(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                work_session_id=session.id,
                request_type="idle_time",
                requested_date=work_date,
                source_start_at=idle_start,
                source_end_at=idle_end,
                requested_seconds=20 * 60,
                approved_seconds=15 * 60,
                reason="Approved customer meeting during the detected idle period.",
                status="approved",
                reviewed_by_admin_user_id=admin.id,
            ),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert timeline["idle_seconds"] == 15 * 60
    assert timeline["manual_seconds"] == 15 * 60
    assert any(item["type"] == "manual" for item in timeline["intervals"])
    assert row.approved_manual_seconds == 15 * 60
    assert row.calculation_sources["raw_idle_seconds"] == 15 * 60
    assert row.calculation_sources["approved_idle_seconds_removed"] == 15 * 60
    assert row.idle_seconds == 0
    assert row.total_payable_seconds == 8 * 3600


def test_live_idle_during_scheduled_break_is_on_break(attendance_context):
    db, employee, device, _ = attendance_context
    session = WorkSession(
        company_id=employee.company_id,
        employee_id=employee.id,
        device_id=device.id,
        started_at=datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        status="idle",
        active_seconds=0,
        idle_seconds=0,
    )
    db.add(session)
    db.flush()
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_started",
                event_timestamp=datetime(2026, 7, 21, 11, 40, tzinfo=UTC),
                idempotency_key="live-break-idle-start",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 12, 9, tzinfo=UTC),
                idempotency_key="live-break-heartbeat",
            ),
        ]
    )
    db.commit()

    assert (
        current_idle_context(
            db,
            employee=employee,
            now=datetime(2026, 7, 21, 12, 10, tzinfo=UTC),
        )
        == "on_break"
    )


def test_work_during_part_of_a_scheduled_break_is_distinguished(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
    )
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_started",
                event_timestamp=datetime(2026, 7, 21, 11, 50, tzinfo=UTC),
                idempotency_key="partial-break-idle-start",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_ended",
                event_timestamp=datetime(2026, 7, 21, 12, 15, tzinfo=UTC),
                idempotency_key="partial-break-idle-end",
            ),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    scheduled_break = next(item for item in timeline["intervals"] if item["type"] == "break")
    worked_during_break = next(
        item
        for item in timeline["intervals"]
        if item["type"] == "worked" and item.get("work_category") == "break_work"
    )

    assert scheduled_break["duration_seconds"] == 15 * 60
    assert scheduled_break["source"] == "scheduled_break"
    assert worked_during_break["duration_seconds"] == 15 * 60
    assert worked_during_break["source"] == "activity"
    assert worked_during_break["break_name"] == "Lunch"
    assert worked_during_break["break_paid"] is True
    assert timeline["break_seconds"] == 15 * 60
    assert timeline["worked_seconds"] == 7 * 3600 + 35 * 60
    assert row.normal_worked_seconds == 7 * 3600 + 20 * 60
    assert row.paid_break_seconds == 30 * 60


def test_idle_crossing_break_end_is_visible_immediately_after_break(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 13, 0, tzinfo=UTC),
    )
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_started",
                event_timestamp=datetime(2026, 7, 21, 12, 3, tzinfo=UTC),
                idempotency_key="break-end-idle-start",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 12, 3, tzinfo=UTC),
                payload={
                    "status": "idle",
                    "active_seconds": 10_000,
                    "idle_seconds": 0,
                },
                idempotency_key="break-end-idle-heartbeat-start",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_ended",
                event_timestamp=datetime(2026, 7, 21, 12, 36, tzinfo=UTC),
                idempotency_key="break-end-idle-end",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=datetime(2026, 7, 21, 12, 36, tzinfo=UTC),
                payload={
                    "status": "active",
                    "active_seconds": 10_000,
                    "idle_seconds": 33 * 60,
                },
                idempotency_key="break-end-idle-heartbeat-end",
            ),
        ]
    )
    db.commit()

    _, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    crossing = [
        (
            item["type"],
            item.get("work_category"),
            item["started_at"],
            item["ended_at"],
        )
        for item in timeline["intervals"]
        if item["started_at"] < datetime(2026, 7, 21, 12, 36, tzinfo=UTC).isoformat()
        and (item["ended_at"] or "") > datetime(2026, 7, 21, 12, 0, tzinfo=UTC).isoformat()
    ]

    assert crossing == [
        (
            "worked",
            "break_work",
            datetime(2026, 7, 21, 12, 0, tzinfo=UTC).isoformat(),
            datetime(2026, 7, 21, 12, 3, tzinfo=UTC).isoformat(),
        ),
        (
            "break",
            None,
            datetime(2026, 7, 21, 12, 3, tzinfo=UTC).isoformat(),
            datetime(2026, 7, 21, 12, 30, tzinfo=UTC).isoformat(),
        ),
        (
            "idle",
            None,
            datetime(2026, 7, 21, 12, 30, tzinfo=UTC).isoformat(),
            datetime(2026, 7, 21, 12, 36, tzinfo=UTC).isoformat(),
        ),
    ]
    assert timeline["idle_seconds"] == 6 * 60


def test_idle_outside_shift_is_not_deductible_or_paid_idle(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 18, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 22, 0, tzinfo=UTC),
    )
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_started",
                event_timestamp=datetime(2026, 7, 21, 19, 0, tzinfo=UTC),
                idempotency_key="outside-shift-idle-start",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_ended",
                event_timestamp=datetime(2026, 7, 21, 20, 0, tzinfo=UTC),
                idempotency_key="outside-shift-idle-end",
            ),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.idle_seconds == 0
    assert row.calculation_sources["raw_idle_seconds"] == 0
    assert row.recorded_overtime_seconds == 3 * 3600
    assert row.raw_late_seconds == 0
    assert row.early_leave_seconds == 0
    assert timeline["idle_seconds"] == 0
    assert timeline["worked_seconds"] == 3 * 3600
    assert all(item["work_category"] == "extra" for item in timeline["intervals"])


def test_only_outside_shift_idle_does_not_create_attendance_or_timeline(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 0, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 0, 16, tzinfo=UTC),
    )
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_started",
                event_timestamp=datetime(2026, 7, 21, 0, 0, tzinfo=UTC),
                idempotency_key="before-shift-idle-start",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="idle_ended",
                event_timestamp=datetime(2026, 7, 21, 0, 16, tzinfo=UTC),
                idempotency_key="before-shift-idle-end",
            ),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.status == "absent"
    assert row.idle_seconds == 0
    assert row.raw_late_seconds == 0
    assert row.early_leave_seconds == 0
    assert row.recorded_overtime_seconds == 0
    assert row.actual_first_activity_at is None
    assert row.actual_last_activity_at is None
    assert timeline["worked_seconds"] == 0
    assert timeline["idle_seconds"] == 0
    assert timeline["intervals"] == []


def test_idle_only_device_liveness_does_not_create_shift_attendance(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    started_at = datetime(2026, 7, 21, 10, 0, tzinfo=UTC)
    ended_at = started_at + timedelta(hours=1)
    session = _session(db, employee, device, started_at, ended_at)
    db.add(
        ActivityEvent(
            company_id=employee.company_id,
            employee_id=employee.id,
            device_id=device.id,
            session_id=session.id,
            event_type="idle_started",
            event_timestamp=started_at,
            idempotency_key="inside-shift-idle-only",
        )
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.status == "absent"
    assert row.actual_first_activity_at is None
    assert row.actual_last_activity_at is None
    assert timeline["worked_seconds"] == 0
    assert timeline["idle_seconds"] == 60 * 60


def test_only_outside_shift_work_is_overtime_not_shift_attendance(
    attendance_context,
):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 0, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 0, 16, tzinfo=UTC),
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.status == "absent"
    assert row.idle_seconds == 0
    assert row.raw_late_seconds == 0
    assert row.early_leave_seconds == 0
    assert row.recorded_overtime_seconds == 16 * 60
    assert row.pre_shift_extra_seconds == 16 * 60
    assert row.post_shift_extra_seconds == 0
    assert timeline["worked_seconds"] == 16 * 60
    assert timeline["idle_seconds"] == 0
    assert len(timeline["intervals"]) == 1
    assert timeline["intervals"][0]["work_category"] == "extra"


def test_manual_pause_does_not_consume_paid_idle_grace(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
    )
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="manual_pause_started",
                event_timestamp=datetime(2026, 7, 21, 10, 0, tzinfo=UTC),
                idempotency_key="manual-pause-start",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="manual_pause_ended",
                event_timestamp=datetime(2026, 7, 21, 10, 10, tzinfo=UTC),
                idempotency_key="manual-pause-end",
            ),
        ]
    )
    db.commit()

    row, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.idle_seconds == 10 * 60
    assert row.calculation_sources["manual_pause_seconds"] == 10 * 60
    assert row.calculation_sources["paid_idle_grace_seconds"] == 0


def test_attendance_correction_preserves_raw_evidence_and_adjusts_payable_time(
    attendance_context,
):
    db, employee, device, admin = attendance_context
    work_date = date(2026, 7, 21)
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 30, tzinfo=UTC),
        datetime(2026, 7, 21, 16, 30, tzinfo=UTC),
    )
    db.add(
        AttendanceCorrection(
            company_id=employee.company_id,
            employee_id=employee.id,
            work_date=work_date,
            corrected_start_at=datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
            corrected_end_at=datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
            payable_seconds_delta=3600,
            reason="Approved customer call from another device",
            updated_by_admin_user_id=admin.id,
        )
    )
    db.commit()

    row, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.actual_first_activity_at.replace(tzinfo=UTC) == datetime(
        2026, 7, 21, 9, 0, tzinfo=UTC
    )
    assert row.actual_last_activity_at.replace(tzinfo=UTC) == datetime(
        2026, 7, 21, 17, 0, tzinfo=UTC
    )
    assert row.total_payable_seconds == 8 * 3600
    assert row.calculation_sources["raw_first_activity_at"].startswith("2026-07-21T09:30:00")
    assert row.calculation_sources["raw_last_activity_at"].startswith("2026-07-21T16:30:00")
    assert row.calculation_sources["attendance_adjustment_seconds"] == 3600


@pytest.mark.parametrize("overtime_status", ["recorded_not_counted", "pending", "approved"])
@pytest.mark.parametrize("corrected_hour", [13, 14])
def test_corrected_arrival_excludes_false_overnight_work_from_every_projection(
    attendance_context, overtime_status, corrected_hour,
):
    from app.api.v1.employee_portal import reconcile_today_summary_with_timeline
    from app.api.v1.timesheets import timesheet_rows
    from app.services.session_tracking import sync_session_time_buckets, workday_state_payload

    db, employee, device, admin = attendance_context
    work_date = date(2026, 7, 24)
    profile = employee.work_profile
    profile.working_days = [0, 1, 2, 3, 5, 6]
    profile.weekly_off_days = [4]
    profile.overtime_enabled = overtime_status != "recorded_not_counted"
    start = datetime(2026, 7, 24, tzinfo=UTC)
    end = start + timedelta(hours=14)
    expected_worked = (14 - corrected_hour) * 3600
    session = _session(db, employee, device, start, end)
    overtime = OvertimeRecord(
        company_id=employee.company_id, employee_id=employee.id,
        work_session_id=session.id, work_date=work_date,
        recorded_extra_seconds=14 * 3600,
        approved_seconds=14 * 3600 if overtime_status == "approved" else 0,
        overtime_enabled_snapshot=profile.overtime_enabled, status=overtime_status,
    )
    db.add_all([overtime, AttendanceCorrection(
        company_id=employee.company_id, employee_id=employee.id, work_date=work_date,
        corrected_start_at=start + timedelta(hours=corrected_hour),
        payable_seconds_delta=0, reason="Confirmed 13:00 arrival after blind-probe incident",
        updated_by_admin_user_id=admin.id,
    )])
    db.commit()

    row, timeline = calculate_daily_attendance(db, employee=employee, work_date=work_date, now=end)
    single = build_workday_timeline(
        db, company_id=employee.company_id, employee_id=employee.id,
        timezone_name="UTC", target_date=work_date, now=end,
    )
    batch = build_workday_timelines(
        db, company_id=employee.company_id, requests=[(employee.id, "UTC", work_date)], now=end,
    )[(employee.id, work_date)]
    assert single == batch
    assert timeline["worked_seconds"] == single["worked_seconds"] == expected_worked
    assert row.recorded_overtime_seconds == expected_worked
    assert row.approved_overtime_seconds == (expected_worked if overtime_status == "approved" else 0)
    assert row.total_payable_seconds == (expected_worked if overtime_status == "approved" else 0)
    if expected_worked:
        assert timeline["first_started_at"].startswith("2026-07-24T13:00:00")
    else:
        assert timeline["first_started_at"] is None
    assert row.calculation_sources["raw_first_activity_at"].startswith("2026-07-24T00:00:00")
    assert all(item["seconds"] <= expected_worked for item in row.issues if "seconds" in item)
    rows = timesheet_rows(
        db, employee.company_id, work_date, work_date, employee.id, device_id=device.id,
    )
    assert rows[0]["active_seconds"] == expected_worked
    summary = reconcile_today_summary_with_timeline(
        {"tracked_active_seconds": 14 * 3600}, timeline,
    )
    assert summary["tracked_active_seconds"] == expected_worked

    sync_session_time_buckets(db, session, at=end)
    assert workday_state_payload(db, session)["extra_seconds"] == expected_worked
    db.refresh(session)
    assert session.started_at.replace(tzinfo=UTC) == start
    assert session.ended_at.replace(tzinfo=UTC) == end
    assert session.active_seconds == 14 * 3600

    correction = db.scalar(select(AttendanceCorrection).where(
        AttendanceCorrection.employee_id == employee.id,
        AttendanceCorrection.work_date == work_date,
    ))
    db.delete(correction)
    db.flush()
    restored = build_workday_timeline(
        db, company_id=employee.company_id, employee_id=employee.id,
        timezone_name="UTC", target_date=work_date, now=end,
    )
    assert restored["worked_seconds"] == 14 * 3600, "the raw ledger remains recoverable"


@pytest.mark.parametrize("status", ["pending", "approved"])
def test_reviewed_interior_gap_preserves_evening_ticket_and_bounds_overtime(attendance_context, status):
    db, employee, device, admin = attendance_context
    employee.timezone = "Africa/Cairo"
    profile = employee.work_profile
    profile.shift_start, profile.shift_end = time(10), time(18)
    profile.working_days, profile.weekly_off_days, profile.break_rules = list(range(7)), [], []
    start, end = datetime(2026, 11, 28, 9, tzinfo=UTC), datetime(2026, 11, 28, 22, tzinfo=UTC)
    session = _session(db, employee, device, start, end)
    correction = AttendanceCorrection(company_id=employee.company_id, employee_id=employee.id,
        work_date=start.date(), updated_by_admin_user_id=admin.id, payable_seconds_delta=0,
        reason="Employee confirmed leaving 18:10 and returning for a ticket at 22:13 Cairo",
        excluded_intervals=[{"start_at": "2026-11-28T16:10:00+00:00", "end_at": "2026-11-28T20:13:00+00:00"}])
    overtime = OvertimeRecord(company_id=employee.company_id, employee_id=employee.id,
        work_session_id=session.id, work_date=start.date(), recorded_extra_seconds=21600,
        approved_seconds=21600 if status == "approved" else 0, status=status,
        overtime_enabled_snapshot=True)
    db.add_all([correction, overtime]); db.commit()
    row, timeline = calculate_daily_attendance(db, employee=employee, work_date=start.date(), now=end)
    assert timeline["worked_seconds"] == 32220
    assert timeline["untracked_seconds"] == 14580
    assert row.normal_worked_seconds == 25200
    assert row.recorded_overtime_seconds == 7020
    assert row.approved_overtime_seconds == (7020 if status == "approved" else 0)
    assert any(i["type"] == "worked" and i["started_at"].startswith("2026-11-28T20:13:00")
               for i in timeline["intervals"]), "the real evening ticket remains recorded"
    single = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
        timezone_name="Africa/Cairo", target_date=start.date(), now=end)
    batch = build_workday_timelines(db, company_id=employee.company_id,
        requests=[(employee.id, "Africa/Cairo", start.date())], now=end)[(employee.id, start.date())]
    assert single == batch
    assert session.active_seconds == 46800 and overtime.recorded_extra_seconds == 21600
    assert timeline["session_counters"] == {str(session.id):46800}
    correction.excluded_intervals = []
    db.flush()
    restored = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
        timezone_name="Africa/Cairo", target_date=start.date(), now=end)
    assert restored["worked_seconds"] == 46800, "removing the overlay restores the immutable evidence"


def test_excluded_interval_api_validation_requires_aware_ordered_bounds():
    from pydantic import ValidationError
    from app.api.v1.attendance import AttendanceCorrectionUpdate
    for start, end in [("2026-11-28T16:10:00", "2026-11-28T20:13:00"),
                       ("2026-11-28T20:13:00Z", "2026-11-28T16:10:00Z")]:
        with pytest.raises(ValidationError):
            AttendanceCorrectionUpdate(reason="Verified work gap", excluded_intervals=[{"start_at": start,"end_at": end}])
    assert AttendanceCorrectionUpdate(reason="Clear the reviewed exclusion", excluded_intervals=[]).excluded_intervals == []


def test_interval_correction_endpoint_reconciles_overtime_and_audits_it(attendance_context):
    from starlette.requests import Request
    from app.api.v1.attendance import AttendanceCorrectionUpdate, update_employee_day_correction
    db, employee, device, admin = attendance_context
    profile = employee.work_profile
    profile.working_days, profile.weekly_off_days, profile.break_rules = list(range(7)), [], []
    start, end = datetime(2026, 11, 28, 9, tzinfo=UTC), datetime(2026, 11, 28, 23, tzinfo=UTC)
    session = _session(db, employee, device, start, end)
    overtime = OvertimeRecord(company_id=employee.company_id, employee_id=employee.id,
        work_session_id=session.id, work_date=start.date(), recorded_extra_seconds=21600,
        approved_seconds=0, status="pending", overtime_enabled_snapshot=True)
    db.add(overtime); db.commit()
    payload = AttendanceCorrectionUpdate(reason="Employee confirmed absence and later ticket work",
        excluded_intervals=[{"start_at": "2026-11-28T17:10:00Z", "end_at": "2026-11-28T21:13:00Z"}])
    response = update_employee_day_correction(employee_id=employee.id, work_date=start.date(),
        payload=payload, request=Request({"type":"http","headers":[],"client":("127.0.0.1",1)}),
        current_admin=admin, db=db)
    assert response["success"] is True
    assert overtime.recorded_extra_seconds == 7020
    assert session.active_seconds == 50400
    audit = db.scalar(select(AuditLog).where(AuditLog.action=="attendance_correction_saved"))
    assert audit.details["overtime_changes"][0]["before"]["recorded"] == 21600
    assert audit.details["overtime_changes"][0]["after"]["recorded"] == 7020


@pytest.mark.parametrize("removal", ["delete", "clear", "bounds", "zero_bounds"])
@pytest.mark.parametrize("decision", ["pending", "rejected"])
def test_correction_removal_restores_materialized_overtime_without_approving_it(attendance_context, removal, decision):
    from starlette.requests import Request
    from app.api.v1.attendance import (
        AttendanceCorrectionUpdate, update_employee_day_correction, delete_employee_day_correction,
    )
    db, employee, device, admin = attendance_context
    profile = employee.work_profile
    profile.working_days, profile.weekly_off_days, profile.break_rules = list(range(7)), [], []
    start, end = datetime(2026, 11, 28, 9, tzinfo=UTC), datetime(2026, 11, 28, 23, tzinfo=UTC)
    session = _session(db, employee, device, start, end)
    db.add(OvertimeRecord(company_id=employee.company_id,employee_id=employee.id,
        work_session_id=session.id,work_date=start.date(),recorded_extra_seconds=21600,
        approved_seconds=0,status=decision,overtime_enabled_snapshot=True))
    db.commit()
    request = Request({"type":"http","headers":[],"client":("127.0.0.1",1)})
    common = dict(employee_id=employee.id,work_date=start.date(),request=request,current_admin=admin,db=db)
    bounds = removal in {"bounds", "zero_bounds"}
    payload = AttendanceCorrectionUpdate(reason="Reviewed temporary correction",
        end_time=(time(17) if removal == "zero_bounds" else time(18)) if bounds else None,
        excluded_intervals=None if bounds else [{"start_at":"2026-11-28T17:10:00Z","end_at":"2026-11-28T21:13:00Z"}])
    update_employee_day_correction(payload=payload,**common)
    overtime=db.scalar(select(OvertimeRecord).where(OvertimeRecord.work_session_id==session.id))
    assert overtime is not None
    assert overtime.recorded_extra_seconds == (0 if removal == "zero_bounds" else 3600 if bounds else 7020)
    if decision == "rejected":
        assert overtime.status == "rejected"
    if removal == "clear":
        response=update_employee_day_correction(payload=AttendanceCorrectionUpdate(
            reason="Remove the temporary exclusion",excluded_intervals=[]),**common)
    else:
        response=delete_employee_day_correction(**common)
    assert response["data"]["recorded_overtime_seconds"] == 21600
    assert overtime.recorded_extra_seconds == 21600
    assert overtime.approved_seconds == 0
    assert overtime.status == decision
    assert session.active_seconds == 50400
    if removal != "clear":
        audit=db.scalar(select(AuditLog).where(AuditLog.action=="attendance_correction_removed"))
        assert audit.details["overtime_changes"]
        assert "excluded_intervals" in audit.details["before"]


def test_interval_correction_endpoint_rejects_a_gap_outside_the_employee_day(attendance_context):
    from starlette.requests import Request
    from app.api.v1.attendance import AttendanceCorrectionUpdate, update_employee_day_correction
    from app.core.exceptions import ApiError
    db, employee, _, admin = attendance_context
    payload = AttendanceCorrectionUpdate(reason="Invalid day", excluded_intervals=[
        {"start_at":"2026-11-27T23:00:00Z","end_at":"2026-11-28T01:00:00Z"}])
    with pytest.raises(ApiError):
        update_employee_day_correction(employee_id=employee.id, work_date=date(2026,11,28),
            payload=payload, request=Request({"type":"http","headers":[]}), current_admin=admin, db=db)


def test_corrected_end_bounds_work_without_closing_a_live_session(attendance_context):
    db, employee, device, admin = attendance_context
    start = datetime(2026, 11, 27, 9, tzinfo=UTC)
    now = start + timedelta(hours=5)
    session = WorkSession(
        company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
        started_at=start, status="active", active_seconds=5 * 3600, idle_seconds=0,
        updated_at=now,
    )
    db.add(session)
    db.add(AttendanceCorrection(
        company_id=employee.company_id, employee_id=employee.id, work_date=start.date(),
        corrected_end_at=start + timedelta(hours=3), payable_seconds_delta=0,
        reason="Verified work ended at noon; device still running",
        updated_by_admin_user_id=admin.id,
    ))
    db.commit()
    timeline = build_workday_timeline(
        db, company_id=employee.company_id, employee_id=employee.id,
        timezone_name="UTC", target_date=start.date(), now=now,
    )
    assert timeline["worked_seconds"] == 3 * 3600
    assert timeline["is_running"] is True
    assert timeline["last_ended_at"] is None
    assert not any(item["is_current"] for item in timeline["intervals"])
    db.refresh(session)
    assert session.ended_at is None
    assert session.active_seconds == 5 * 3600


def test_one_day_employee_override_changes_only_selected_date(attendance_context):
    db, employee, device, admin = attendance_context
    work_date = date(2026, 7, 21)
    db.add(
        WorkScheduleOverride(
            company_id=employee.company_id,
            employee_id=employee.id,
            scope="employee",
            override_type="shift",
            effective_date=work_date,
            permanent=False,
            shift_start=time(10, 0),
            shift_end=time(18, 0),
            reason="One-day late shift",
            created_by_admin_user_id=admin.id,
        )
    )
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 10, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 18, 0, tzinfo=UTC),
    )
    db.commit()

    selected, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )
    following, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=date(2026, 7, 22),
        now=datetime(2026, 7, 22, 12, tzinfo=UTC),
    )

    assert selected.scheduled_start_at.hour == 10
    assert selected.scheduled_end_at.hour == 18
    assert following.scheduled_start_at.hour == 9
    assert following.scheduled_end_at.hour == 17


def test_early_leave_is_stored_and_approved_permission_excuses_it(attendance_context):
    db, employee, device, admin = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 16, 0, tzinfo=UTC),
    )
    db.commit()

    unexcused, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )
    assert unexcused.early_leave_seconds == 3600
    assert unexcused.status == "left_early"
    assert {issue["code"] for issue in unexcused.issues} >= {"early_leave"}

    db.add(
        TimeAdjustmentRequest(
            company_id=employee.company_id,
            employee_id=employee.id,
            device_id=device.id,
            work_session_id=session.id,
            request_type="early_leave",
            requested_date=work_date,
            source_start_at=datetime(2026, 7, 21, 16, 0, tzinfo=UTC),
            source_end_at=datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
            requested_seconds=3600,
            approved_seconds=3600,
            reason="Approved appointment",
            status="approved",
            reviewed_by_admin_user_id=admin.id,
        )
    )
    db.commit()

    excused, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )
    assert excused.early_leave_seconds == 0
    assert excused.total_payable_seconds == 8 * 3600
    assert excused.calculation_sources["approved_early_leave_seconds"] == 3600


def test_late_arrival_and_early_leave_preserve_both_status_signals(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 10, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 15, 0, tzinfo=UTC),
    )
    db.commit()

    row, _ = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )

    assert row.status == "late"
    assert row.deductible_late_seconds == 45 * 60
    assert row.early_leave_seconds == 2 * 60 * 60
    assert {issue["code"] for issue in row.issues} >= {"late", "early_leave"}


def test_locked_windows_time_is_not_worked_or_idle(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
    )
    db.add_all(
        [
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="screen_locked",
                event_timestamp=datetime(2026, 7, 21, 10, 0, tzinfo=UTC),
                idempotency_key="screen-locked",
            ),
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=device.id,
                session_id=session.id,
                event_type="screen_unlocked",
                event_timestamp=datetime(2026, 7, 21, 11, 0, tzinfo=UTC),
                idempotency_key="screen-unlocked",
            ),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )
    assert timeline["locked_seconds"] == 3600
    assert row.idle_seconds == 0
    assert row.normal_worked_seconds == 6 * 3600 + 30 * 60
    assert row.paid_break_seconds == 30 * 60


def test_overlapping_restart_sessions_do_not_duplicate_time(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 12, 0, tzinfo=UTC),
    )
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 10, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 11, 0, tzinfo=UTC),
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )
    assert timeline["worked_seconds"] == 3 * 3600
    assert row.normal_worked_seconds == 3 * 3600


def test_monthly_payroll_aggregates_canonical_daily_attendance(attendance_context):
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
    )
    db.commit()
    calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=datetime(2026, 7, 22, tzinfo=UTC),
    )
    db.commit()

    metrics = calculate_employee_metrics(
        db,
        company_id=employee.company_id,
        employee=employee,
        profile=employee.work_profile,
        first=work_date,
        last=work_date,
        overrides=[],
    )

    assert metrics["expected_work_days"] == 1
    assert metrics["worked_days"] == 1
    assert metrics["worked_seconds"] == 7 * 3600 + 30 * 60
    assert metrics["paid_break_seconds"] == 30 * 60
    assert metrics["normal_seconds"] == 8 * 3600
    assert metrics["total_payable_seconds"] == 8 * 3600


def test_screenshot_deduction_reduces_canonical_payable_time(attendance_context):
    # W3: a screenshot deletion (WorkSession.deducted_seconds) must reduce the
    # canonical attendance worked/payable time, not be silently restored by the
    # attendance projection. Recomputing is idempotent (no double deduction).
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 9, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
    )
    db.commit()
    now = datetime(2026, 7, 22, tzinfo=UTC)

    before, _ = calculate_daily_attendance(
        db, employee=employee, work_date=work_date, now=now
    )
    base_worked = before.normal_worked_seconds
    base_payable = before.total_payable_seconds
    assert base_worked > 600

    # Simulate the ledger effect of deleting a screenshot worth 600 seconds.
    session.deducted_seconds = 600
    db.commit()

    after, _ = calculate_daily_attendance(
        db, employee=employee, work_date=work_date, now=now
    )
    assert after.normal_worked_seconds == base_worked - 600
    assert after.total_payable_seconds == base_payable - 600

    # Recomputing again with the same ledger value must not deduct twice.
    again, _ = calculate_daily_attendance(
        db, employee=employee, work_date=work_date, now=now
    )
    assert again.normal_worked_seconds == base_worked - 600
    assert again.total_payable_seconds == base_payable - 600


def test_screenshot_deduction_reduces_overtime_only_pay(attendance_context):
    # W3: a deduction on overtime-only work must reduce approved-overtime pay,
    # not be restored by the overtime record.
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 21)
    session = _session(
        db,
        employee,
        device,
        datetime(2026, 7, 21, 17, 0, tzinfo=UTC),
        datetime(2026, 7, 21, 18, 0, tzinfo=UTC),
    )
    db.add(
        OvertimeRecord(
            company_id=employee.company_id,
            employee_id=employee.id,
            work_session_id=session.id,
            work_date=work_date,
            overtime_enabled_snapshot=True,
            recorded_extra_seconds=3600,
            approved_seconds=3600,
            status="approved",
        )
    )
    db.commit()
    now = datetime(2026, 7, 22, tzinfo=UTC)

    before, _ = calculate_daily_attendance(
        db, employee=employee, work_date=work_date, now=now
    )
    assert before.normal_worked_seconds == 0
    assert before.approved_overtime_seconds == 3600
    assert before.total_payable_seconds == 3600

    session.deducted_seconds = 600
    db.commit()

    after, _ = calculate_daily_attendance(
        db, employee=employee, work_date=work_date, now=now
    )
    assert after.approved_overtime_seconds == 3000
    assert after.total_payable_seconds == 3000

    again, _ = calculate_daily_attendance(
        db, employee=employee, work_date=work_date, now=now
    )
    assert again.approved_overtime_seconds == 3000
    assert again.total_payable_seconds == 3000


def _activity_event(session, event_type, event_timestamp):
    return ActivityEvent(
        company_id=session.company_id,
        employee_id=session.employee_id,
        device_id=session.device_id,
        session_id=session.id,
        event_type=event_type,
        event_timestamp=event_timestamp,
        payload=None,
        idempotency_key=str(uuid4()),
    )


def test_off_day_worked_seconds_reconciles_low_counter_and_is_stable(
    attendance_context,
):
    """D7: on an off day the interval-reconstructed worked total is the single
    authoritative figure. It is persisted on the attendance row, drives overtime,
    and does not depend on (nor get dragged down by) an under-reporting session
    counter — and repeat reads with the same frozen clock never drift.
    """
    db, employee, device, _ = attendance_context
    work_date = date(2026, 7, 25)  # Saturday -> weekly off day
    start = datetime(2026, 7, 25, 10, 0, tzinfo=UTC)
    now = start + timedelta(minutes=30)
    # The session counter under-reports (only 120s active) while the activity
    # events prove 660s of worked time: worked 10:00-10:10 (600s), idle
    # 10:10-10:25, worked 10:25-10:26 (60s), idle 10:26-10:30.
    session = WorkSession(
        company_id=employee.company_id,
        employee_id=employee.id,
        device_id=device.id,
        started_at=start,
        ended_at=None,
        status="idle",
        active_seconds=120,
        idle_seconds=20 * 60,
    )
    db.add(session)
    db.flush()
    db.add_all(
        [
            _activity_event(session, "idle_started", start + timedelta(minutes=10)),
            # Deliberately out of order relative to the idle_ended below.
            _activity_event(session, "idle_started", start + timedelta(minutes=26)),
            _activity_event(session, "idle_ended", start + timedelta(minutes=25)),
        ]
    )
    db.commit()

    row, timeline = calculate_daily_attendance(
        db, employee=employee, work_date=work_date, now=now
    )
    worked = int(timeline["worked_seconds"])
    assert worked == 660, "600s + 60s of worked intervals"
    # The authoritative worked total is persisted for counter reconciliation.
    assert row.calculation_sources["worked_seconds"] == 660
    # Off-day work is entirely post-shift extra / overtime; idle is excluded.
    assert row.normal_worked_seconds == 0
    assert row.post_shift_extra_seconds == 660
    assert row.recorded_overtime_seconds == 660
    assert row.idle_seconds == 0

    # A repeat read at the same frozen clock, reusing the stored row, must not
    # drift the worked/overtime figures.
    row_again, timeline_again = calculate_daily_attendance(
        db,
        employee=employee,
        work_date=work_date,
        now=now,
        existing_attendance=row,
    )
    assert int(timeline_again["worked_seconds"]) == 660
    assert row_again.calculation_sources["worked_seconds"] == 660
    assert row_again.recorded_overtime_seconds == 660
