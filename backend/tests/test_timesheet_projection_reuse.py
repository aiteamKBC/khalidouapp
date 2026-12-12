"""An explicitly scoped same-request projection must equal a fresh calculation."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from app.models import ActivityEvent, AttendanceCorrection, DailyAttendance, WorkSession
from app.services import timesheets
from app.services.attendance import calculate_daily_attendance
from app.services.timesheets import TimesheetAttendanceProjection, timesheet_rows
from test_daily_attendance import attendance_context  # noqa: F401


def prepared_projection(context, scenario="worked"):
    db, employee, device, admin = context
    start = datetime(2026, 12, 7, 9, tzinfo=UTC)
    now = start + timedelta(hours=1)
    profile = employee.work_profile
    if scenario == "weekly_off":
        profile.weekly_off_days = [0]
    elif scenario == "flexible":
        profile.schedule_type = "flexible"
        profile.required_daily_minutes = 60
    session = WorkSession(
        company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
        timezone="UTC", started_at=start, ended_at=start + timedelta(minutes=20),
        status="ended", active_seconds=1200, idle_seconds=0,
    )
    db.add(session)
    db.flush()
    for kind, at, payload in (
        ("session_started", start, {}),
        ("heartbeat", session.ended_at, {"agent_version": "2.0.20", "active_seconds": 1200, "idle_seconds": 0}),
    ):
        db.add(ActivityEvent(
            company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
            session_id=session.id, event_type=kind, event_timestamp=at,
            idempotency_key=str(uuid4()), payload=payload,
        ))
    if scenario in {"excluded", "zero"}:
        db.add(AttendanceCorrection(
            company_id=employee.company_id, employee_id=employee.id, work_date=start.date(),
            excluded_intervals=[{
                "start_at": (start + timedelta(minutes=5) if scenario == "excluded" else start).isoformat(),
                "end_at": (start + timedelta(minutes=10) if scenario == "excluded" else session.ended_at).isoformat(),
            }], reason="Synthetic reviewed exclusion", updated_by_admin_user_id=admin.id,
        ))
    db.commit()
    attendance, timeline = calculate_daily_attendance(
        db, employee=employee, work_date=start.date(), now=now,
        device_id=device.id, timezone_name="UTC", persist=False, profile=profile,
    )
    supplied = TimesheetAttendanceProjection(
        company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
        work_date=start.date(), timezone="UTC", observed_at=now,
        attendance=attendance, timeline=timeline,
    )
    return supplied, dict(db=db, company_id=employee.company_id, employee_id=employee.id,
                         device_id=device.id, start_day=start.date(), end_day=start.date(), now=now)


@pytest.mark.parametrize("scenario,expected_work", [
    ("worked", 1200), ("excluded", 900), ("zero", 0), ("weekly_off", 1200), ("flexible", 1200),
])
def test_reuse_preserves_exact_projection_and_real_zero(attendance_context, monkeypatch, scenario, expected_work):
    supplied, kwargs = prepared_projection(attendance_context, scenario)
    expected = timesheet_rows(**kwargs)
    assert expected[0]["active_seconds"] == expected_work
    calls = []
    original = timesheets.cached_daily_attendance
    def observe(*args, **options):
        calls.append(True)
        return original(*args, **options)
    monkeypatch.setattr(timesheets, "cached_daily_attendance", observe)
    actual = timesheet_rows(**kwargs, current_projection=supplied)
    assert actual == expected
    assert len(calls) == (1 if scenario in {"excluded", "zero"} else 0), "corrected days deliberately re-read authoritative facts"
    db = kwargs["db"]
    assert db.scalar(select(func.count()).select_from(DailyAttendance)) == 0, "a partial device projection must never replace employee attendance"


@pytest.mark.parametrize("mismatch", ["company", "employee", "device", "date", "timezone", "observation"])
def test_incompatible_projection_is_ignored(attendance_context, monkeypatch, mismatch):
    supplied, kwargs = prepared_projection(attendance_context)
    changes = {
        "company": {"company_id": uuid4()}, "employee": {"employee_id": uuid4()},
        "device": {"device_id": uuid4()}, "date": {"work_date": supplied.work_date - timedelta(days=1)},
        "timezone": {"timezone": "Etc/UTC"}, "observation": {"observed_at": supplied.observed_at - timedelta(seconds=1)},
    }[mismatch]
    calls = []
    original = timesheets.cached_daily_attendance
    def observe(*args, **options):
        calls.append(True)
        return original(*args, **options)
    monkeypatch.setattr(timesheets, "cached_daily_attendance", observe)
    actual = timesheet_rows(**kwargs, current_projection=replace(supplied, **changes))
    assert actual[0]["active_seconds"] == 1200
    assert len(calls) == 1


@pytest.mark.parametrize("change,expected_work", [("insert", 0), ("update", 0), ("delete", 1200)])
def test_correction_changes_cannot_reuse_an_older_projection(attendance_context, change, expected_work):
    supplied, kwargs = prepared_projection(attendance_context, "worked" if change == "insert" else "excluded")
    db, employee, _device, admin = attendance_context
    correction = db.scalar(select(AttendanceCorrection).where(AttendanceCorrection.employee_id == employee.id))
    if change == "insert":
        correction = AttendanceCorrection(
            company_id=employee.company_id, employee_id=employee.id, work_date=supplied.work_date,
            reason="New authoritative correction", updated_by_admin_user_id=admin.id,
        )
        db.add(correction)
    if change == "delete":
        db.delete(correction)
    else:
        start = datetime(2026, 12, 7, 9, tzinfo=UTC)
        correction.excluded_intervals = [{"start_at": start.isoformat(), "end_at": (start + timedelta(minutes=20)).isoformat()}]
    db.commit()
    # Identical observed_at does not imply identical correction facts.
    actual = timesheet_rows(**kwargs, current_projection=supplied)
    assert actual[0]["active_seconds"] == expected_work
