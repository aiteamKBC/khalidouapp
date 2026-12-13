"""Time release gate through real HTTP routes, optionally on a migrated scratch PG DB."""

import os
from datetime import UTC, datetime, timedelta, time
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.security import create_device_token, create_jwt_token, hash_token
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models import ActivityEvent, AdminUser, AttendanceCorrection, Company, DailyAttendance, Device, DeviceToken, Employee, EmployeeWorkProfile, WorkSession


def _utc(value):
    # SQLite returns naive values; PostgreSQL returns aware values in its own
    # configured zone. Relabelling an aware Cairo value as UTC adds two hours.
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


@pytest.fixture()
def time_http():
    url = os.environ.get("KHALIDUO_TIME_TEST_DATABASE_URL")
    if url:
        # Never point this fixture at the production database. PostgreSQL tests
        # use a separately created/migrated database destroyed by the runner.
        assert make_url(url).database.startswith("khaliduo_time_test_")
        engine = create_engine(url)
    else:
        engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    def override_db():
        with factory() as db:
            yield db

    previous = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = override_db
    with factory() as db:
        company = Company(name=f"Isolated time HTTP test {uuid4().hex}", status="active")
        db.add(company)
        db.flush()
        employee = Employee(
            company_id=company.id, name="Time test", email=f"{uuid4()}@example.com",
            employee_code=uuid4().hex, timezone="Africa/Cairo", status="active",
        )
        db.add(employee)
        db.flush()
        device = Device(
            company_id=company.id, employee_id=employee.id, device_name="Test only",
            installation_id=str(uuid4()), operating_system="Windows 11",
            timezone="Africa/Cairo", country_code="EG", timezone_source="ip_geolocation",
            timezone_checked_at=datetime.now(UTC), agent_version="9.9.9", status="active",
        )
        admin = AdminUser(
            company_id=company.id, name="Test HR", email=f"{uuid4()}@example.com",
            password_hash="unused", role="general_admin", status="active", data_scope="company",
        )
        db.add_all([device, admin])
        db.flush()
        token = create_device_token(device_id=device.id, company_id=company.id, employee_id=employee.id)
        db.add(DeviceToken(company_id=company.id, device_id=device.id, token_hash=hash_token(token)))
        db.commit()
        admin_token = create_jwt_token(
            subject=admin.id, company_id=company.id, token_type="access",
            expires_delta=timedelta(minutes=15), extra_claims={"role": admin.role},
        )
        data = {
            "factory": factory, "device_id": device.id, "employee_id": employee.id,
            "device_headers": {"Authorization": f"Bearer {token}"},
            "admin_headers": {"Authorization": f"Bearer {admin_token}"},
        }
    try:
        # No lifespan worker: all DB operations use the dependency above and no
        # screenshot retention/background processing runs during these tests.
        client = TestClient(app, raise_server_exceptions=True)
        yield client, data
        client.close()
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)
        if not url:
            Base.metadata.drop_all(engine)
        engine.dispose()


def _post(client, path, headers, body):
    response = client.post(f"/api/v1/{path}", headers=headers, json=body)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def test_capture_initiation_retries_are_idempotent_under_postgres_concurrency(time_http):
    from concurrent.futures import ThreadPoolExecutor
    from app.models import Screenshot, ScreenshotCaptureEvent
    client, data = time_http
    body = {"screenshot_id": str(uuid4()), "captured_at": datetime.now(UTC).isoformat(),
        "width": 1920, "height": 1080, "file_size": 1000, "mime_type": "image/jpeg",
        "checksum": "a" * 64, "display_count": 1, "power_source": "ac"}

    def initiate(_):
        return _post(client, "agent/screenshots/initiate", data["device_headers"], body)

    # The migrated PostgreSQL gate exercises actual row-lock concurrency.
    # SQLite's shared in-memory connection does not support FOR UPDATE.
    with data["factory"]() as db:
        postgres = db.get_bind().dialect.name == "postgresql"
    if postgres:
        with ThreadPoolExecutor(max_workers=4) as pool:
            responses = list(pool.map(initiate, range(8)))
    else:
        responses = [initiate(i) for i in range(8)]
    assert sum(not row["duplicate"] for row in responses) == 1
    assert {row["screenshot"]["id"] for row in responses} == {body["screenshot_id"]}
    with data["factory"]() as db:
        assert db.scalar(select(func.count()).select_from(Screenshot).where(
            Screenshot.id == UUID(body["screenshot_id"]))) == 1
        assert db.scalar(select(func.count()).select_from(ScreenshotCaptureEvent).where(
            ScreenshotCaptureEvent.screenshot_id == UUID(body["screenshot_id"]))) == 1


def test_agent_summary_reads_overlapping_periods_once_without_mixing_dates(time_http, monkeypatch):
    from app.api.v1 import agent
    from datetime import date
    client, data = time_http
    monkeypatch.setattr(agent, "local_today", lambda _zone, _now=None: date(2026, 5, 1))
    calls = []
    original = agent.timesheet_rows

    def counted(*args, **kwargs):
        calls.append((args[2], args[3], kwargs.get("device_id")))
        return original(*args, **kwargs)

    monkeypatch.setattr(agent, "timesheet_rows", counted)
    with data["factory"]() as db:
        device = db.get(Device, data["device_id"])
        for day, seconds in [(25, 30), (26, 60), (27, 120)]:
            start = datetime(2026, 4, day, 9, tzinfo=UTC)
            db.add(WorkSession(company_id=device.company_id, employee_id=device.employee_id,
                device_id=device.id, timezone="Africa/Cairo", started_at=start,
                ended_at=start + timedelta(seconds=seconds), status="ended",
                active_seconds=seconds, idle_seconds=0))
        for day, seconds in [(1, 180), (3, 240), (4, 300), (25, 360), (26, 420)]:
            start = datetime(2026, 5, day, 9, tzinfo=UTC)
            db.add(WorkSession(company_id=device.company_id, employee_id=device.employee_id,
                device_id=device.id, timezone="Africa/Cairo", started_at=start,
                ended_at=start + timedelta(seconds=seconds), status="ended",
                active_seconds=seconds, idle_seconds=0))
        db.commit()
    response = client.get("/api/v1/agent/summary", headers=data["device_headers"])
    assert response.status_code == 200, response.text
    body = response.json()["data"]
    assert calls == [(date(2026, 4, 26), date(2026, 5, 25), data["device_id"])]
    assert body["today"]["active_seconds"] == 180
    assert body["week"]["active_seconds"] == 540
    assert body["month"]["active_seconds"] == 1260


def test_authenticated_delayed_history_is_idempotent_and_never_reopens_a_closed_session(time_http):
    client, data = time_http
    start = datetime.now(UTC) - timedelta(minutes=20)
    with data["factory"]() as db:
        device = db.get(Device, data["device_id"])
        session = WorkSession(company_id=device.company_id, employee_id=device.employee_id,
            device_id=device.id, started_at=start, timezone="Africa/Cairo", status="idle",
            active_seconds=600, idle_seconds=0)
        db.add(session)
        db.flush()
        session_id = session.id
        for minute, active in [(5, 300), (20, 600)]:
            db.add(ActivityEvent(company_id=device.company_id, employee_id=device.employee_id,
                device_id=device.id, session_id=session.id, event_type="heartbeat",
                event_timestamp=start + timedelta(minutes=minute), idempotency_key=str(uuid4()),
                payload={"status": "idle", "active_seconds": active, "idle_seconds": 0, "agent_version": "2.0.14"}))
        db.commit()
    path = f"agent/sessions/{session_id}/heartbeats/replay"
    body = {"heartbeats": [{"event_id": str(uuid4()), "timestamp": (start + timedelta(minutes=10)).isoformat(),
                           "status": "idle", "active_seconds": 600, "idle_seconds": 0, "agent_version": "2.0.14"}]}
    assert client.post(f"/api/v1/{path}", json=body).status_code == 401
    accepted = _post(client, path, data["device_headers"], body)
    assert accepted["accepted_event_ids"] == [body["heartbeats"][0]["event_id"]]
    assert _post(client, path, data["device_headers"], body) == accepted
    with data["factory"]() as db:
        assert db.scalar(select(func.count(ActivityEvent.id)).where(ActivityEvent.session_id == session_id)) == 3
        session = db.get(WorkSession, session_id)
        assert (session.active_seconds, session.idle_seconds, session.status) == (600, 0, "idle")
        session.ended_at = start + timedelta(minutes=20)
        session.status = "ended"
        db.commit()
    body["heartbeats"][0]["event_id"] = str(uuid4())
    retained = _post(client, path, data["device_headers"], body)
    assert retained["accepted_event_ids"] == []
    assert retained["retained"][0]["reason"] == "closed_session_is_immutable"


def test_reviewed_offday_recovery_reaches_payable_overtime_without_rewriting_sessions(time_http):
    from app.models import TimeAdjustmentRequest
    from app.services.attendance import calculate_daily_attendance
    client, data = time_http
    start = datetime(2026, 11, 28, 8, 30, tzinfo=UTC)
    with data["factory"]() as db:
        employee = db.get(Employee, data["employee_id"])
        db.add(EmployeeWorkProfile(company_id=employee.company_id, employee_id=employee.id,
            shift_start=time(10), shift_end=time(18), working_days=[0,1,2,3,4], weekly_off_days=[5,6],
            required_daily_minutes=480, overtime_enabled=True))
        session = WorkSession(company_id=employee.company_id, employee_id=employee.id, device_id=data["device_id"],
            timezone="Africa/Cairo", started_at=start + timedelta(hours=2), ended_at=start + timedelta(hours=4),
            status="ended", active_seconds=7200, idle_seconds=0)
        request = TimeAdjustmentRequest(company_id=employee.company_id, employee_id=employee.id,
            device_id=data["device_id"], request_type="overtime_recovery", requested_date=start.date(),
            source_start_at=start, source_end_at=start + timedelta(hours=7), requested_seconds=25200,
            status="pending", reason="Explicit owner-approved offday recovery")
        db.add_all([session,request]); db.commit()
        session_id, request_id = session.id, request.id
    response = client.patch(f"/api/v1/time-adjustment-requests/{request_id}", headers=data["admin_headers"],
        json={"status":"approved","admin_note":"Approve this bounded recovery as overtime."})
    assert response.status_code == 200, response.text
    assert response.json()["data"]["approved_seconds"] == 25200
    with data["factory"]() as db:
        employee = db.get(Employee, data["employee_id"])
        row, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(), persist=False)
        assert row.approved_overtime_seconds == row.total_payable_seconds == 25200
        raw = db.get(WorkSession,session_id)
        assert (raw.active_seconds,raw.idle_seconds,raw.status)==(7200,0,"ended")


@pytest.mark.parametrize("selected", ["2026-10-22", "2026-10-26", "2026-11-01"])
def test_employee_summary_keeps_independent_period_totals_with_a_bounded_query_budget(time_http, monkeypatch, selected, record_property):
    from datetime import date
    from app.api.v1 import employee_portal
    from app.services.reporting_periods import reporting_month_bounds
    client, data = time_http
    today = date.fromisoformat(selected)
    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)
    month_start, month_end = reporting_month_bounds(today)
    days = sorted({month_start, week_start, today, today + timedelta(days=1), month_end})
    monkeypatch.setattr(employee_portal, "local_today", lambda _zone: today)
    with data["factory"]() as db:
        employee = db.get(Employee, data["employee_id"])
        company_id = employee.company_id
        db.add(EmployeeWorkProfile(company_id=company_id, employee_id=employee.id,
            shift_start=time(0), shift_end=time(23,59), working_days=list(range(7)), weekly_off_days=[],
            required_daily_minutes=480, overtime_enabled=True, break_rules=[], late_grace_minutes=0))
        for day in days:
            at = datetime.combine(day, time(8), tzinfo=UTC)
            db.add(WorkSession(company_id=company_id, employee_id=employee.id, device_id=data["device_id"],
                timezone="Africa/Cairo", started_at=at, ended_at=at+timedelta(hours=2), status="ended", active_seconds=7200, idle_seconds=0))
        db.commit()
    token = create_jwt_token(subject=data["employee_id"],company_id=company_id,token_type="employee_access",expires_delta=timedelta(minutes=15))
    headers = {"Authorization":"Bearer "+token}
    assert client.get("/api/v1/employee-portal/summary",headers=headers).status_code == 200
    statements = []
    def capture(_conn,_cursor,statement,_parameters,_context,_many):
        if statement.lstrip().upper().startswith("SELECT"):statements.append(statement)
    engine = data["factory"].kw["bind"]
    event.listen(engine,"before_cursor_execute",capture)
    try: response = client.get("/api/v1/employee-portal/summary",headers=headers)
    finally:event.remove(engine,"before_cursor_execute",capture)
    assert response.status_code == 200,response.text
    body = response.json()["data"]
    assert body["today"]["active_seconds"] == 7200
    assert body["week"]["active_seconds"] == 7200*sum(week_start <= day <= week_end for day in days)
    assert body["month"]["active_seconds"] == 7200*sum(month_start <= day <= month_end for day in days)
    assert {row["date"] for row in body["days"]} == {day.isoformat() for day in days}
    assert body["daily_attendance"]["normal_worked_seconds"] == 7200
    record_property("select_count",len(statements))
    assert len(statements) <= 40, f"one employee summary issued {len(statements)} SELECTs"


@pytest.mark.parametrize("enabled", [False, True])
def test_personal_day_ribbon_rollout_defaults_off_and_never_accepts_another_company(time_http, monkeypatch, enabled):
    from app.core.config import Settings, settings
    client, data = time_http
    assert Settings.model_fields["employee_day_ribbon_enabled"].default is False
    monkeypatch.setattr(settings, "employee_day_ribbon_enabled", enabled)
    with data["factory"]() as db: company_id = db.get(Employee, data["employee_id"]).company_id
    def headers(company):
        token = create_jwt_token(subject=data["employee_id"], company_id=company, token_type="employee_access", expires_delta=timedelta(minutes=15))
        return {"Authorization":"Bearer "+token}
    response = client.get("/api/v1/employee-portal/summary", headers=headers(company_id))
    assert response.status_code == 200,response.text
    assert response.json()["data"]["features"]["day_ribbon"] is enabled
    assert client.get("/api/v1/employee-portal/summary", headers=headers(uuid4())).status_code == 401


@pytest.mark.parametrize(("selected", "hours"), [("2026-04-24",23),("2026-10-29",25),("2026-11-29",24)])
def test_personal_day_exposes_actual_midnight_bounds_across_cairo_dst(time_http, selected, hours):
    client, data = time_http
    with data["factory"]() as db: company_id = db.get(Employee,data["employee_id"]).company_id
    token = create_jwt_token(subject=data["employee_id"],company_id=company_id,token_type="employee_access",expires_delta=timedelta(minutes=15))
    response = client.get("/api/v1/employee-portal/day",params={"day":selected},headers={"Authorization":"Bearer "+token})
    assert response.status_code == 200,response.text
    timeline = response.json()["data"]["timeline"]
    assert timeline["date"] == selected
    assert timeline["timezone"] == "Africa/Cairo"
    assert (datetime.fromisoformat(timeline["day_ended_at"])-datetime.fromisoformat(timeline["day_started_at"])).total_seconds() == hours*3600


@pytest.mark.parametrize("zone_name", ["UTC", "Africa/Cairo"])
@pytest.mark.parametrize("after_midnight", ["worked", "idle"])
def test_timesheet_splits_one_overnight_session_at_each_local_midnight_without_lost_or_doubled_work(time_http, zone_name, after_midnight):
    from zoneinfo import ZoneInfo
    client, data = time_http
    with data["factory"]() as db:
        employee=db.get(Employee,data["employee_id"]);employee.timezone=zone_name
        device=db.get(Device,data["device_id"]);device.timezone=zone_name
        db.add(EmployeeWorkProfile(company_id=employee.company_id,employee_id=employee.id,
            shift_start=time(0),shift_end=time(23,59),working_days=list(range(7)),weekly_off_days=[],
            required_daily_minutes=480,overtime_enabled=True,break_rules=[],late_grace_minutes=0))
        start=datetime(2026,11,28,23,tzinfo=ZoneInfo(zone_name)).astimezone(UTC)
        work = 7200 if after_midnight == "worked" else 3600
        session = WorkSession(company_id=employee.company_id,employee_id=employee.id,device_id=device.id,
            timezone=zone_name,started_at=start,ended_at=start+timedelta(hours=2),status="ended",active_seconds=work,idle_seconds=7200-work)
        db.add(session);db.flush()
        if after_midnight == "idle":
            for second in range(0,7201,60):
                db.add(ActivityEvent(company_id=employee.company_id,employee_id=employee.id,device_id=device.id,
                    session_id=session.id,event_type="heartbeat",event_timestamp=start+timedelta(seconds=second),idempotency_key=str(uuid4()),
                    payload={"status":"active" if second<3600 else "idle","active_seconds":min(second,3600),"idle_seconds":max(0,second-3600),"agent_version":"2.0.11"}))
        db.commit()
    response=client.get(f"/api/v1/timesheets/employee/{data['employee_id']}",params={"start_date":"2026-11-28","end_date":"2026-11-29"},headers=data["admin_headers"])
    assert response.status_code==200,response.text
    rows={row["date"]:row for row in response.json()["data"]}
    assert set(rows)=={"2026-11-28","2026-11-29"}
    assert rows["2026-11-28"]["active_seconds"]==3600
    assert rows["2026-11-29"]["active_seconds"]==(3600 if after_midnight=="worked" else 0)
    assert sum(row["active_seconds"] for row in rows.values())==work
    assert rows["2026-11-29"]["observed_idle_seconds"]==7200-work
    for day in rows:
        daily=client.get("/api/v1/timesheets/daily",params={"day":day},headers=data["admin_headers"])
        item=next(r for r in daily.json()["data"] if r["employee_id"]==str(data["employee_id"]))
        assert item["active_seconds"]==rows[day]["active_seconds"]
        assert item["last_signal_at"] is not None


@pytest.mark.parametrize("excluded_seconds", [900, 5400])
@pytest.mark.parametrize("cache_state", ["fresh", "missing", "stale"])
def test_exclusion_only_correction_is_authoritative_in_timesheets(time_http, excluded_seconds, cache_state):
    from app.services.timesheets import timesheet_rows
    from app.services.attendance import calculate_daily_attendance
    client, data = time_http
    start = datetime(2026, 11, 27, 9, tzinfo=UTC)
    with data["factory"]() as db:
        employee = db.get(Employee, data["employee_id"])
        employee.timezone = "UTC"
        db.add(EmployeeWorkProfile(company_id=employee.company_id, employee_id=employee.id,
            shift_start=time(9), shift_end=time(17), working_days=list(range(7)),
            weekly_off_days=[], break_rules=[], late_grace_minutes=0))
        db.add(WorkSession(company_id=employee.company_id, employee_id=employee.id,
            device_id=data["device_id"], timezone="UTC", status="ended", started_at=start,
            ended_at=start+timedelta(minutes=90), active_seconds=5400, idle_seconds=0))
        db.flush()
        if cache_state == "stale":
            calculate_daily_attendance(db, employee=employee, work_date=start.date(), now=start+timedelta(hours=9))
            db.commit()
        db.add(AttendanceCorrection(company_id=employee.company_id, employee_id=employee.id,
            work_date=start.date(), corrected_start_at=None, corrected_end_at=None,
            updated_by_admin_user_id=db.scalar(select(AdminUser).where(AdminUser.company_id == employee.company_id)).id,
            payable_seconds_delta=0, excluded_intervals=[{
                "start_at": start.isoformat(), "end_at": (start+timedelta(seconds=excluded_seconds)).isoformat(),
            }], reason="Approved exclusion; no change to attendance bounds"))
        db.commit()
        if cache_state == "fresh":
            calculate_daily_attendance(db, employee=employee, work_date=start.date(), now=start+timedelta(hours=9))
            db.commit()
        result = timesheet_rows(db, employee.company_id, start.date(), start.date(), employee_id=employee.id, refresh_current_attendance=False)
        assert sum(row["active_seconds"] for row in result) == 5400-excluded_seconds
    response = client.patch(f'/api/v1/attendance/employee/{data["employee_id"]}/{start.date().isoformat()}/correction',
        headers=data['admin_headers'],json={'start_time':None,'end_time':None,'payable_minutes_delta':0,
        'reason':'Approved exclusion with unchanged arrival and departure','excluded_intervals':[{
            'start_at':start.isoformat(),'end_at':(start+timedelta(seconds=excluded_seconds)).isoformat()}]})
    assert response.status_code==200,response.text
    response=client.get(f'/api/v1/timesheets/employee/{data["employee_id"]}',headers=data['admin_headers'],
        params={'start_date':str(start.date()),'end_date':str(start.date())})
    assert response.status_code==200,response.text
    assert sum(row['active_seconds'] for row in response.json()['data']) == 5400-excluded_seconds


@pytest.mark.parametrize("zone_name", ["UTC", "Africa/Cairo"])
def test_overnight_timesheets_keep_device_scope(time_http, zone_name):
    from zoneinfo import ZoneInfo
    from app.services.timesheets import timesheet_rows
    client, data = time_http
    start = datetime(2026, 11, 27, 23, 30, tzinfo=ZoneInfo(zone_name)).astimezone(UTC)
    with data["factory"]() as db:
        employee = db.get(Employee, data["employee_id"])
        employee.timezone = zone_name
        second = Device(company_id=employee.company_id, employee_id=employee.id,
            device_name="Other computer", installation_id=str(uuid4()), operating_system="Test", agent_version="9.9.9", status="active")
        db.add(second); db.flush()
        for device_id, at, seconds in [(data["device_id"], start, 3600), (second.id, start+timedelta(hours=2), 1800)]:
            db.add(WorkSession(company_id=employee.company_id, employee_id=employee.id,
                device_id=device_id, timezone=zone_name, status="ended", started_at=at,
                ended_at=at+timedelta(seconds=seconds), active_seconds=seconds, idle_seconds=0))
        db.commit()
        local_day = start.astimezone(ZoneInfo(zone_name)).date()
        scoped = timesheet_rows(db, employee.company_id, local_day, local_day+timedelta(days=1),
            employee_id=employee.id, device_id=data["device_id"])
        assert sum(row["active_seconds"] for row in scoped) == 3600
        whole = timesheet_rows(db, employee.company_id, local_day, local_day+timedelta(days=1), employee_id=employee.id)
        assert sum(row["active_seconds"] for row in whole) == 5400


def _two_computer_day(data):
    from app.services.attendance import calculate_daily_attendance
    start = datetime(2026, 4, 24, 8, tzinfo=UTC)
    end = start + timedelta(minutes=90)
    with data["factory"]() as db:
        employee = db.get(Employee, data["employee_id"])
        other = Device(company_id=employee.company_id, employee_id=employee.id, device_name="Other isolated computer",
            installation_id=str(uuid4()), operating_system="Test only", timezone="Africa/Cairo", agent_version="2.0.11", status="active")
        db.add(other); db.flush()
        db.add(EmployeeWorkProfile(company_id=employee.company_id, employee_id=employee.id,
            shift_start=time(0), shift_end=time(23, 59), working_days=list(range(7)), weekly_off_days=[],
            required_daily_minutes=480, overtime_enabled=True, break_rules=[]))
        for device_id, at, seconds in [(other.id, start, 3600), (data["device_id"], start + timedelta(hours=1), 1800)]:
            db.add(WorkSession(company_id=employee.company_id, employee_id=employee.id, device_id=device_id,
                timezone="Africa/Cairo", started_at=at, ended_at=at + timedelta(seconds=seconds),
                status="ended", active_seconds=seconds, idle_seconds=0))
        db.commit()
        row, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(), now=end)
        assert row.normal_worked_seconds == 5400
        before = {key: getattr(row, key) for key in ["id", "total_payable_seconds", "calculated_at"]}
        db.commit()
    return start, end, before


def test_legacy_sync_ownership_only_proves_the_authenticated_employee_device_and_company(time_http):
    from app.models import Screenshot
    client, data = time_http
    start = datetime(2026, 11, 27, 9, tzinfo=UTC)
    with data["factory"]() as db:
        current = db.get(Device, data["device_id"])
        company = Company(name="Other ownership scope", status="active")
        db.add(company); db.flush()
        employee = Employee(company_id=company.id, name="Other test", email=f"{uuid4()}@example.com", employee_code="OTHER", timezone="UTC", status="active")
        db.add(employee); db.flush()
        other_device = Device(company_id=company.id, employee_id=employee.id, device_name="Other owner", installation_id=str(uuid4()), operating_system="Test", agent_version="9.9.9", status="active")
        same_employee_device = Device(company_id=current.company_id, employee_id=current.employee_id, device_name="Same employee other computer", installation_id=str(uuid4()), operating_system="Test", agent_version="9.9.9", status="active")
        db.add_all([other_device, same_employee_device]); db.flush()
        sessions=[]
        for device in [current, same_employee_device, other_device]:
            row=WorkSession(company_id=device.company_id, employee_id=device.employee_id, device_id=device.id, timezone="UTC", started_at=start, ended_at=start+timedelta(minutes=5), status="ended", active_seconds=300, idle_seconds=0)
            db.add(row); sessions.append(row)
        captures=[]
        for device in [current, same_employee_device, other_device]:
            row=Screenshot(company_id=device.company_id,employee_id=device.employee_id,device_id=device.id,
                captured_at=start,storage_path=f"test/{uuid4()}.jpg",mime_type="image/jpeg",width=20,height=20,
                file_size=10,checksum="a"*64,status="initiated")
            db.add(row); captures.append(row)
        db.flush()
        ids=[str(row.id) for row in sessions];shot_ids=[str(row.id) for row in captures];db.commit()
    response=client.post('/api/v1/agent/sync/ownership',headers=data['device_headers'],json={'session_ids':ids+[str(uuid4())],'screenshot_ids':shot_ids+[str(uuid4())]})
    assert response.status_code==200,response.text
    assert response.json()['data']=={'session_ids':[ids[0]],'screenshot_ids':[shot_ids[0]]}
    assert client.post('/api/v1/agent/sync/ownership',headers=data['device_headers'],json={'session_ids':[str(uuid4()) for _ in range(101)]}).status_code==422
    assert client.post('/api/v1/agent/sync/ownership',json={'session_ids':ids}).status_code==401


@pytest.mark.parametrize("with_cleanup", [False, True])
def test_sync_storage_health_is_metadata_and_never_work_credit(time_http, with_cleanup):
    client, data = time_http
    start = datetime.now(UTC)-timedelta(minutes=2)
    started = _post(client, 'agent/sessions/start', data['device_headers'], {'started_at': start.isoformat()})
    sid = started['session']['id']
    health = {'database_ready': True, 'pending_events': 10000, 'pending_screenshots': 20000, 'pending_sessions': 30000, 'retained_records': 40000}
    if with_cleanup:
        health['screenshot_cleanup'] = {'retention_days':30,'checked_at':start.isoformat().replace('+00:00', 'Z'),'removed_screenshots':83,
            'removed_bytes':12000000,'removed_queue_rows':83,'failures':0,'unknown_age':0,'complete':True}
    _post(client, f'agent/sessions/{sid}/heartbeat', data['device_headers'], {
        'event_id':str(uuid4()),'timestamp':(start+timedelta(seconds=60)).isoformat(),'status':'active',
        'active_seconds':60,'idle_seconds':0,'agent_version':'2.0.12','sync_health':health,
    })
    with data['factory']() as db:
        assert db.get(WorkSession, UUID(sid)).active_seconds == 60
        event=db.scalar(select(ActivityEvent).where(ActivityEvent.session_id==UUID(sid),ActivityEvent.event_type=='heartbeat'))
        assert event.payload['sync_health']==health
    invalid = {**health, 'device_token':'never-store-credentials'}
    response=client.post(f'/api/v1/agent/sessions/{sid}/heartbeat',headers=data['device_headers'],json={
        'event_id':str(uuid4()),'timestamp':(start+timedelta(seconds=60)).isoformat(),'status':'active',
        'active_seconds':60,'idle_seconds':0,'agent_version':'2.0.12','sync_health':invalid,
    })
    assert response.status_code==422


@pytest.mark.parametrize("cache_present", [True, False], ids=["existing-cache", "first-summary"])
def test_device_summary_metadata_commit_cannot_overwrite_the_employee_day(time_http, monkeypatch, cache_present):
    from app.api.v1 import agent
    client, data = time_http
    start, _, before = _two_computer_day(data)
    if not cache_present:
        with data["factory"]() as db:
            db.delete(db.get(DailyAttendance, before["id"]))
            db.commit()
    monkeypatch.setattr(agent, "local_today", lambda _zone, _now=None: start.date())
    response = client.get("/api/v1/agent/summary", headers=data["device_headers"])
    assert response.status_code == 200, response.text
    assert response.json()["data"]["today_timeline"]["worked_seconds"] == 1800
    with data["factory"]() as db:
        stored = db.scalar(select(DailyAttendance).where(
            DailyAttendance.employee_id == data["employee_id"], DailyAttendance.work_date == start.date()))
        assert stored.normal_worked_seconds == 5400, "one device cannot erase work from another computer"
        assert stored.total_payable_seconds == before["total_payable_seconds"]
        if cache_present:
            assert stored.id == before["id"]
            assert _utc(stored.calculated_at) == _utc(before["calculated_at"])


@pytest.mark.parametrize("scope", ["employee_read_only", "device_read_only", "device_persist_requested"])
def test_read_only_attendance_does_not_flush_with_an_unrelated_metadata_commit(time_http, scope):
    from app.services.attendance import calculate_daily_attendance
    _, data = time_http
    start, end, before = _two_computer_day(data)
    with data["factory"]() as db:
        employee = db.get(Employee, data["employee_id"])
        stored = db.get(DailyAttendance, before["id"])
        projection, _ = calculate_daily_attendance(db, employee=employee, work_date=start.date(), now=end,
            persist=scope == "device_persist_requested",
            device_id=data["device_id"] if scope.startswith("device") else None)
        assert projection.normal_worked_seconds == (1800 if scope.startswith("device") else 5400)
        assert projection is not stored
        assert not db.is_modified(stored)
        db.get(Device, data["device_id"]).device_name = "A real unrelated metadata change"
        db.commit()
    with data["factory"]() as db:
        stored = db.get(DailyAttendance, before["id"])
        assert stored.normal_worked_seconds == 5400
        assert stored.total_payable_seconds == before["total_payable_seconds"]
        assert _utc(stored.calculated_at) == _utc(before["calculated_at"])


def test_explicit_bulk_attendance_write_updates_one_existing_day_without_duplicates(time_http):
    from app.services.attendance import calculate_daily_attendance_bulk
    _, data = time_http
    start, end, before = _two_computer_day(data)
    with data["factory"]() as db:
        employee = db.get(Employee, data["employee_id"])
        db.add(WorkSession(company_id=employee.company_id, employee_id=employee.id, device_id=data["device_id"],
            timezone="Africa/Cairo", started_at=end, ended_at=end + timedelta(seconds=60),
            status="ended", active_seconds=60, idle_seconds=0))
        db.commit()
        for _ in range(2):
            result = calculate_daily_attendance_bulk(db, company_id=employee.company_id,
                requests=[(employee, start.date())], now=end + timedelta(seconds=60), persist=True)
            assert result[(employee.id, start.date())][0].normal_worked_seconds == 5460
            db.commit()
        assert db.scalar(select(func.count(DailyAttendance.id)).where(
            DailyAttendance.employee_id == employee.id, DailyAttendance.work_date == start.date())) == 1
        assert db.get(DailyAttendance, before["id"]).normal_worked_seconds == 5460


@pytest.mark.parametrize("state", ["idle", "locked", "sleeping", "manual"])
def test_complete_checkpoint_repairs_missing_start_and_return_in_the_accepting_response(time_http, state):
    """Independent clock: work 137s, stop 126s, work 97s = 234s."""
    client, data = time_http
    headers = data["device_headers"]
    start = datetime(2026, 4, 24, 8, tzinfo=UTC)
    sid = _post(client, "agent/sessions/start", headers, {"started_at": start.isoformat()})["session"]["id"]
    for second in [60, 120, 180, 240, 300, 360]:
        stopped = 137 <= second < 263
        active = min(second, 137) + max(0, second - 263)
        idle = min(126, max(0, second - 137)) if state == "idle" else 0
        payload = {"event_id": str(uuid4()), "timestamp": (start + timedelta(seconds=second)).isoformat(),
            "status": "idle" if stopped and state == "manual" else state if stopped else "active",
            "active_seconds": active, "idle_seconds": idle, "agent_version": "2.0.11",
            "state_snapshot": {"schema_version": 1, "session_id": sid,
                "manual_pause_active": stopped and state == "manual",
                "screen_locked": stopped and state == "locked", "system_sleeping": stopped and state == "sleeping"}}
        response = _post(client, f"agent/sessions/{sid}/heartbeat", headers, payload)
        projected = response["session"]["normal_seconds"] + response["session"]["extra_seconds"]
        assert projected == active, (state, second, response)
    duplicate = _post(client, f"agent/sessions/{sid}/heartbeat", headers, payload)
    assert duplicate["duplicate"] is True
    assert duplicate["session"]["normal_seconds"] + duplicate["session"]["extra_seconds"] == 234


@pytest.mark.parametrize("invalid", ["scope", "boolean", "manual_status", "lock_status", "hidden_lock", "sleep_status"])
def test_invalid_state_checkpoint_cannot_modify_the_accepted_ledger(time_http, invalid):
    client, data = time_http
    headers = data["device_headers"]
    start = datetime(2026, 4, 24, 8, tzinfo=UTC)
    sid = _post(client, "agent/sessions/start", headers, {"started_at": start.isoformat()})["session"]["id"]
    frame = {"schema_version": 1, "session_id": sid, "manual_pause_active": False,
             "screen_locked": False, "system_sleeping": False}
    status = "active"
    if invalid == "scope": frame["session_id"] = str(uuid4())
    if invalid == "boolean": frame["manual_pause_active"] = "false"
    if invalid == "manual_status": frame["manual_pause_active"] = True
    if invalid == "lock_status": status = "locked"
    if invalid == "hidden_lock": frame["screen_locked"] = True
    if invalid == "sleep_status": frame["system_sleeping"] = True
    with data["factory"]() as db:
        before = db.scalar(select(func.count(ActivityEvent.id)).where(ActivityEvent.session_id == UUID(sid)))
    response = client.post(f"/api/v1/agent/sessions/{sid}/heartbeat", headers=headers, json={
        "event_id": str(uuid4()), "timestamp": (start + timedelta(seconds=60)).isoformat(), "status": status,
        "active_seconds": 60, "idle_seconds": 0, "agent_version": "2.0.11", "state_snapshot": frame})
    assert response.status_code == 422, response.text
    with data["factory"]() as db:
        assert db.scalar(select(func.count(ActivityEvent.id)).where(ActivityEvent.session_id == UUID(sid))) == before
        assert db.get(WorkSession, UUID(sid)).active_seconds == 0


def test_confirming_heartbeat_response_includes_the_work_it_just_accepted(time_http):
    client, data = time_http
    headers = data["device_headers"]
    started = datetime(2026, 4, 24, 2, tzinfo=UTC)
    sid = _post(client, "agent/sessions/start", headers, {"started_at": started.isoformat()})["session"]["id"]
    _post(client, f"agent/sessions/{sid}/events", headers, {
        "event_id": str(uuid4()), "event_type": "idle_started",
        "event_timestamp": (started + timedelta(minutes=1)).isoformat(),
        "payload": {"status": "idle", "active_seconds": 60, "idle_seconds": 0,
                    "counter_session_id": sid, "agent_version": "2.0.10"}})
    for minutes, status, active, idle, expected in [
        (2, "idle", 60, 60, 60), (3, "active", 90, 90, 60), (4, "active", 150, 90, 150),
    ]:
        payload = {"event_id": str(uuid4()), "timestamp": (started + timedelta(minutes=minutes)).isoformat(),
                   "status": status, "active_seconds": active, "idle_seconds": idle, "agent_version": "2.0.10"}
        response = _post(client, f"agent/sessions/{sid}/heartbeat", headers, payload)
        assert response["session"]["normal_seconds"] + response["session"]["extra_seconds"] == expected
    duplicate = _post(client, f"agent/sessions/{sid}/heartbeat", headers, payload)
    assert duplicate["duplicate"] is True
    assert duplicate["session"]["normal_seconds"] + duplicate["session"]["extra_seconds"] == 150
    with data["factory"]() as db:
        assert db.scalar(select(func.count(ActivityEvent.id)).where(ActivityEvent.session_id == UUID(sid),
            ActivityEvent.event_type == "idle_ended")) == 0


@pytest.mark.parametrize("reported_counter", [10,999999])
def test_pause_summary_does_not_double_count_work_proven_between_heartbeats(time_http, monkeypatch, reported_counter):
    from app.api.v1 import agent
    from zoneinfo import ZoneInfo
    client,data=time_http
    start=datetime.now(UTC).replace(microsecond=0)-timedelta(minutes=5)
    day=start.astimezone(ZoneInfo("Africa/Cairo")).date()
    monkeypatch.setattr(agent,"local_today",lambda _zone, _now=None:day)
    started=_post(client,"agent/sessions/start",data["device_headers"],{"started_at":start.isoformat()})
    sid=started["session"]["id"]
    assert started["session"]["active_seconds"]==0
    paused=_post(client,f"agent/sessions/{sid}/events",data["device_headers"],{
        "event_id":str(uuid4()),"event_type":"manual_pause_started",
        "event_timestamp":(start+timedelta(seconds=10)).isoformat(),
        "payload":{"status":"idle","active_seconds":reported_counter,"counter_session_id":sid,"idle_seconds":0}})
    assert paused["session"]["active_seconds"]==0,"the raw ledger remains unchanged"
    response=client.get("/api/v1/agent/summary",headers=data["device_headers"])
    assert response.status_code==200,response.text
    body=response.json()["data"]
    assert body["today_timeline"]["worked_seconds"]==10
    assert body["session_counters"][sid]==10,"state checkpoints are bounded by their event timestamp"


def test_live_summary_counter_includes_the_same_live_tail_as_its_projection(time_http):
    client,data=time_http
    start=datetime.now(UTC)-timedelta(seconds=10)
    started=_post(client,"agent/sessions/start",data["device_headers"],{"started_at":start.isoformat()})
    sid=started["session"]["id"]
    response=client.get("/api/v1/agent/summary",headers=data["device_headers"])
    assert response.status_code==200,response.text
    body=response.json()["data"]
    worked=body["today_timeline"]["worked_seconds"]
    assert worked>=10
    assert body["session_counters"][sid]==worked,"the desktop must not add the projected live tail twice"
    with data["factory"]() as db:
        assert db.get(WorkSession,UUID(sid)).active_seconds==0


def test_corrected_summary_pairs_projected_work_with_own_device_raw_counters(time_http, monkeypatch):
    from app.api.v1 import agent
    client, data = time_http
    day = datetime(2026, 11, 28, tzinfo=UTC).date()
    monkeypatch.setattr(agent, "local_today", lambda _zone, _now=None: day)
    with data["factory"]() as db:
        device = db.get(Device, data["device_id"])
        admin = db.scalar(select(AdminUser).where(AdminUser.company_id==device.company_id))
        other = Device(company_id=device.company_id,employee_id=device.employee_id,
            device_name="Other endpoint",installation_id=str(uuid4()),operating_system="Windows 11",
            timezone="Africa/Cairo",agent_version="9.9.9",status="active")
        db.add(other);db.flush()
        sessions=[]
        for endpoint in [device,other]:
            session=WorkSession(company_id=device.company_id,employee_id=device.employee_id,
                device_id=endpoint.id,timezone="Africa/Cairo",status="ended",
                started_at=datetime(2026,11,28,9,tzinfo=UTC),ended_at=datetime(2026,11,28,21,tzinfo=UTC),
                active_seconds=43200,idle_seconds=0)
            db.add(session);sessions.append(session)
        db.add(AttendanceCorrection(company_id=device.company_id,employee_id=device.employee_id,
            work_date=day,updated_by_admin_user_id=admin.id,reason="Confirmed two-hour absence",
            payable_seconds_delta=0,excluded_intervals=[{
                "start_at":"2026-11-28T17:00:00Z","end_at":"2026-11-28T19:00:00Z"}]))
        db.commit()
        own_id=str(sessions[0].id)
    response=client.get("/api/v1/agent/summary",headers=data["device_headers"])
    assert response.status_code==200,response.text
    body=response.json()["data"]
    assert body["today"]["tracked_active_seconds"]==36000
    assert body["today_timeline"]["worked_seconds"]==36000
    assert body["session_counters"]=={own_id:43200}


@pytest.mark.parametrize("status", ["idle", "locked", "sleeping", "offline"])
def test_overnight_idle_and_active_return_over_http(time_http, status):
    client, data = time_http
    headers = data["device_headers"]
    # Cairo's DST begins at this boundary: midnight jumps directly to 01:00.
    start = "2026-04-23T21:00:00+00:00"
    last_work = "2026-04-23T21:30:00+00:00"
    arrival = "2026-04-24T02:00:00+00:00"
    session_id = _post(client, "agent/sessions/start", headers, {"started_at": start})["session"]["id"]
    path = f"agent/sessions/{session_id}/heartbeat"
    _post(client, path, headers, {
        "event_id": str(uuid4()), "timestamp": last_work, "status": "active",
        "active_seconds": 1800, "idle_seconds": 0, "agent_version": "9.9.9",
        "timezone": "Europe/London",  # wrong Windows zone must not displace verified EG
    })
    payload = {
        "event_id": str(uuid4()), "timestamp": arrival, "status": status,
        "active_seconds": 999999, "idle_seconds": 999999, "agent_version": "9.9.9",
    }
    result = _post(client, path, headers, payload)
    assert result["ignored"] is True
    assert result["session"]["ended_at"] == last_work
    assert result.get("restarted") is not True
    _post(client, path, headers, payload)
    resumed = _post(client, path, headers, {**payload, "event_id": str(uuid4()), "status": "active"})
    assert resumed["restarted"] is True
    assert resumed["session"]["id"] != session_id
    assert resumed["session"]["started_at"] == arrival
    assert resumed["session"]["active_seconds"] == 0
    assert resumed["session"]["timezone"] == "Africa/Cairo"
    with data["factory"]() as db:
        assert db.scalar(select(func.count()).select_from(WorkSession).where(
            WorkSession.device_id == data["device_id"], WorkSession.ended_at.is_(None),
        )) == 1


def test_long_admin_reason_closes_and_late_replay_cannot_rewrite_ledger_over_http(time_http):
    client, data = time_http
    headers = data["device_headers"]
    started = _post(client, "agent/sessions/start", headers, {"started_at": "2026-11-26T10:00:00Z"})
    session_id = started["session"]["id"]
    reason = "\u0642" * 2000
    path = f"attendance/employee/{data['employee_id']}/sessions/close"
    closed = _post(client, path, data["admin_headers"], {
        "ended_at": "2026-11-26T10:30:00Z", "reason": reason,
    })
    assert closed["closed"] is True
    assert _post(client, path, data["admin_headers"], {"reason": reason})["closed"] is False
    replay = _post(client, f"agent/sessions/{session_id}/heartbeat", headers, {
        "event_id": str(uuid4()), "timestamp": "2026-11-26T10:20:00Z", "status": "active",
        "active_seconds": 999999, "idle_seconds": 999999, "agent_version": "9.9.9",
    })
    assert replay["ignored"] is True
    assert replay.get("restarted") is not True
    with data["factory"]() as db:
        event = db.scalar(select(ActivityEvent).where(
            ActivityEvent.device_id == data["device_id"], ActivityEvent.event_type == "session_ended",
        ))
        assert event.payload["reason"] == f"Administrative close: {reason}"
        assert len(event.idempotency_key) <= 120


def test_offline_duplicate_and_return_preserve_bounded_non_working_tail_over_http(time_http):
    client, data = time_http
    headers = data["device_headers"]
    session_id = _post(client, "agent/sessions/start", headers, {"started_at": "2026-11-26T10:00:00Z"})["session"]["id"]
    path = f"agent/sessions/{session_id}/heartbeat"
    payload = {"event_id": str(uuid4()), "timestamp": "2026-11-26T10:00:01Z", "status": "offline",
               "active_seconds": 0, "idle_seconds": 1, "agent_version": "9.9.9"}
    _post(client, path, headers, payload)
    duplicate = _post(client, path, headers, payload)
    assert duplicate["duplicate"] is True
    assert duplicate["session"]["ended_at"] is None
    returned = _post(client, path, headers, {**payload, "event_id": str(uuid4()), "status": "active"})
    assert returned["restarted"] is True
    with data["factory"]() as db:
        from uuid import UUID
        old = db.get(WorkSession, UUID(session_id))
        assert old.active_seconds == 0
        assert _utc(old.ended_at) == datetime(2026, 11, 26, 10, 0, 1, tzinfo=UTC)
        for event in db.scalars(select(ActivityEvent).where(ActivityEvent.session_id == old.id)):
            assert _utc(old.started_at) <= _utc(event.event_timestamp) <= _utc(old.ended_at)


def test_combined_report_snapshot_preserves_subminute_work_and_legacy_reads_over_http(time_http):
    client, data = time_http
    with data["factory"]() as db:
        employee = db.get(Employee, data["employee_id"])
        for minute in (0, 10):
            start = datetime(2026, 11, 26, 10, minute, tzinfo=UTC)
            db.add(WorkSession(company_id=employee.company_id, employee_id=employee.id,
                device_id=data["device_id"], started_at=start,
                ended_at=start + timedelta(seconds=30), status="ended",
                active_seconds=30, idle_seconds=0, timezone="Africa/Cairo"))
        db.commit()
    query = f"employee_id={data['employee_id']}&date_from=2026-11-26&date_to=2026-11-26"
    combined = client.get(f"/api/v1/reports/summary?include_employees=true&{query}", headers=data["admin_headers"])
    legacy = client.get(f"/api/v1/reports/summary?{query}", headers=data["admin_headers"])
    rows = client.get(f"/api/v1/reports/employees?{query}", headers=data["admin_headers"])
    assert combined.status_code == legacy.status_code == rows.status_code == 200
    result = combined.json()["data"]
    assert result["total_tracked_seconds"] == 60
    assert result["employees"] == rows.json()["data"]
    assert result["employees"][0]["active_seconds"] == 60
    assert "employees" not in legacy.json()["data"]
    assert legacy.json()["data"]["total_tracked_seconds"] == 60
    with data["factory"]() as db:
        saved = list(db.scalars(select(WorkSession).where(WorkSession.employee_id == data["employee_id"])))
        assert len(saved) == 2 and all(row.active_seconds == 30 and row.status == "ended" for row in saved)
