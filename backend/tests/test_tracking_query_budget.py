"""Keep repeated checkpoint classification bounded without changing time credit."""

from datetime import UTC, datetime, time, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import event, select

from app.models import ActivityEvent, Device, EmployeeWorkProfile, OvertimeRecord, WorkSession
from app.services.session_tracking import sync_session_time_buckets
from test_session_tracking import tracking_context  # noqa: F401


@pytest.mark.parametrize("session_count", [1, 12, 32])
def test_checkpoint_overtime_reads_are_bounded_and_preserve_review(tracking_context, session_count):
    db, device = tracking_context
    start = datetime(2026, 12, 7, 10, tzinfo=UTC)
    profile = EmployeeWorkProfile(
        company_id=device.company_id, employee_id=device.employee_id,
        shift_start=time(10), shift_end=time(12), required_daily_minutes=120,
        working_days=list(range(7)), weekly_off_days=[], break_rules=[],
        overtime_enabled=True,
    )
    db.add(profile)
    sessions = []
    for index in range(session_count):
        began = start + timedelta(minutes=15 * index)
        ended = began + timedelta(minutes=5)
        session = WorkSession(
            company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
            timezone="UTC", started_at=began, ended_at=ended, status="ended",
            active_seconds=300, idle_seconds=0,
        )
        db.add(session)
        db.flush()
        for kind, at, payload in (
            ("session_started", began, {}),
            ("heartbeat", ended, {"agent_version": "2.0.20", "active_seconds": 300, "idle_seconds": 0}),
        ):
            db.add(ActivityEvent(
                company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
                session_id=session.id, event_type=kind, event_timestamp=at,
                idempotency_key=str(uuid4()), payload=payload,
            ))
        sessions.append(session)
    # A reviewed amount must remain capped at the evidence; rejected decisions
    # must survive reclassification. A now-normal session loses stale overtime.
    stale = OvertimeRecord(
        company_id=device.company_id, employee_id=device.employee_id,
        work_session_id=sessions[0].id, work_date=start.date(),
        recorded_extra_seconds=900, approved_seconds=900, status="approved",
    )
    db.add(stale)
    if session_count > 8:
        reviewed = OvertimeRecord(
            company_id=device.company_id, employee_id=device.employee_id,
            work_session_id=sessions[-1].id, work_date=start.date(),
            recorded_extra_seconds=900, approved_seconds=200, status="rejected",
        )
        db.add(reviewed)
    other_device = Device(
        company_id=device.company_id, employee_id=device.employee_id,
        device_name="Other device", installation_id=str(uuid4()), status="active",
        operating_system="Windows 11", agent_version="2.0.20",
    )
    db.add(other_device)
    db.flush()
    unrelated = WorkSession(
        company_id=device.company_id, employee_id=device.employee_id, device_id=other_device.id,
        timezone="UTC", started_at=start, ended_at=start + timedelta(minutes=5),
        status="ended", active_seconds=300, normal_seconds=123, extra_seconds=177,
    )
    db.add(unrelated)
    db.commit()
    statements = []
    def observe(_conn, _cursor, statement, _parameters, _context, _many):
        statements.append(statement.lower())
    event.listen(db.bind, "before_cursor_execute", observe)
    try:
        sync_session_time_buckets(db, sessions[-1], at=start + timedelta(hours=8))
        db.commit()
    finally:
        event.remove(db.bind, "before_cursor_execute", observe)

    for index, session in enumerate(sessions):
        assert (session.normal_seconds, session.extra_seconds) == ((300, 0) if index < 8 else (0, 300))
    assert (unrelated.normal_seconds, unrelated.extra_seconds) == (123, 177)
    assert (stale.recorded_extra_seconds, stale.approved_seconds, stale.status) == (0, 0, "recorded_not_counted")
    records = db.scalars(select(OvertimeRecord).where(OvertimeRecord.work_session_id.in_([s.id for s in sessions[8:]]))).all()
    assert len(records) == max(0, session_count - 8)
    for record in records:
        assert record.recorded_extra_seconds == 300
        assert (record.status, record.approved_seconds) == (("rejected", 200) if record.work_session_id == sessions[-1].id else ("pending", 0))
    overtime_reads = [sql for sql in statements if "from overtime_records" in sql]
    flag_reads = [sql for sql in statements if "select employee_work_profiles.overtime_enabled" in sql]
    assert len(overtime_reads) <= 1, "checkpoint cost must not add a query for every task switch"
    assert len(flag_reads) <= 1, "the same employee policy is read once per checkpoint"
