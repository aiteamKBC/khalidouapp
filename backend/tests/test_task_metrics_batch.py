"""Canonical task idle attribution with a bounded historical read budget."""

from datetime import UTC, datetime, time, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import delete, event, select

from app.models import ActivityEvent, WorkSession
from app.services.projects import employee_task_time_totals
from app.services import task_time
from app.services.work_profiles import get_or_create_work_profile
from test_team_authorization import team_client  # noqa: F401


def _prepare(db, data, *, zone="UTC"):
    employee = db.get(type(data["employee_a"]), data["employee_a"].id)
    employee.timezone = zone
    db.execute(delete(ActivityEvent).where(ActivityEvent.employee_id == employee.id))
    db.execute(delete(WorkSession).where(WorkSession.employee_id == employee.id))
    profile = get_or_create_work_profile(db, employee)
    profile.shift_start, profile.shift_end = time(10), time(18)
    profile.working_days = list(range(7))
    profile.weekly_off_days = []
    profile.break_rules = [
        {"name": "Lunch", "minutes": 30, "paid": True, "start_time": "13:00", "end_time": "13:30"},
        {"name": "Short", "minutes": 15, "paid": True, "start_time": "16:45", "end_time": "17:00"},
    ]
    profile.late_grace_minutes = 15
    return employee


def _session(db, data, employee, *, start, end, active, idle, transitions):
    session = WorkSession(
        company_id=employee.company_id,
        employee_id=employee.id,
        device_id=data["session_a"].device_id,
        team_id=data["team_a"].id,
        project_id=data["project_a"].id,
        task_id=data["task_a"].id,
        timezone=employee.timezone,
        started_at=start,
        ended_at=end,
        status="ended",
        active_seconds=active,
        idle_seconds=idle,
        deducted_seconds=0,
    )
    db.add(session)
    db.flush()
    for kind, at in [("session_started", start), *transitions, ("session_ended", end)]:
        db.add(
            ActivityEvent(
                company_id=employee.company_id,
                employee_id=employee.id,
                device_id=session.device_id,
                session_id=session.id,
                event_type=kind,
                event_timestamp=at,
                payload={},
                idempotency_key=str(uuid4()),
            )
        )


@pytest.mark.parametrize("days", [1, 20, 40])
def test_task_idle_history_queries_grow_by_month_not_by_employee_day(team_client, days):
    _client, data = team_client
    with data["session_factory"]() as db:
        employee = _prepare(db, data)
        for index in range(days):
            start = datetime(2026, 8, 1, 10, tzinfo=UTC) + timedelta(days=index)
            _session(
                db,
                data,
                employee,
                start=start,
                end=start + timedelta(minutes=20),
                active=600,
                idle=600,
                transitions=[("idle_started", start + timedelta(minutes=10))],
            )
        db.commit()
        queries = []
        engine = db.get_bind()

        def count(_conn, _cursor, statement, *_args):
            queries.append(statement)

        event.listen(engine, "before_cursor_execute", count)
        try:
            totals = employee_task_time_totals(
                db,
                company_id=employee.company_id,
                employee_id=employee.id,
                task_ids=[data["task_a"].id],
            )
        finally:
            event.remove(engine, "before_cursor_execute", count)
        assert totals == {
            data["task_a"].id: {
                "active_seconds": days * 600,
                "idle_seconds": days * 600,
                "tracked_seconds": days * 1200,
            }
        }
        assert len(queries) <= (25 if days <= 31 else 35), len(queries)


@pytest.mark.parametrize("zone", ["UTC", "Africa/Cairo"])
def test_task_idle_keeps_paid_breaks_and_outside_shift_out_of_idle(team_client, zone):
    _client, data = team_client
    with data["session_factory"]() as db:
        employee = _prepare(db, data, zone=zone)

        def at(hour, minute=0):
            return datetime(2026, 11, 2, hour, minute, tzinfo=ZoneInfo(zone)).astimezone(UTC)

        _session(
            db,
            data,
            employee,
            start=at(9),
            end=at(19),
            active=490 * 60,
            idle=110 * 60,
            transitions=[
                ("idle_started", at(10)),
                ("idle_ended", at(10, 30)),
                ("idle_started", at(12, 55)),
                ("idle_ended", at(13, 35)),
                ("idle_started", at(16, 40)),
                ("idle_ended", at(17, 5)),
                ("idle_started", at(18, 30)),
                ("idle_ended", at(18, 45)),
            ],
        )
        db.commit()
        totals = employee_task_time_totals(
            db,
            company_id=employee.company_id,
            employee_id=employee.id,
            task_ids=[data["task_a"].id],
        )
        # 30 ordinary minutes + 5 either side of each paid break. The 15
        # minutes after the shift do not become shift idle. Raw work is retained.
        assert totals[data["task_a"].id] == {
            "active_seconds": 490 * 60,
            "idle_seconds": 50 * 60,
            "tracked_seconds": 540 * 60,
        }


@pytest.mark.parametrize("zone", ["UTC", "Africa/Cairo"])
def test_task_idle_history_keeps_the_next_local_day_of_an_overnight_session(team_client, zone):
    _client, data = team_client
    with data["session_factory"]() as db:
        employee = _prepare(db, data, zone=zone)
        start = datetime(2026, 11, 2, 23, tzinfo=ZoneInfo(zone)).astimezone(UTC)
        _session(
            db,
            data,
            employee,
            start=start,
            end=start + timedelta(hours=13),
            active=2 * 3600,
            idle=11 * 3600,
            transitions=[
                ("idle_started", start + timedelta(hours=1)),
                ("idle_ended", start + timedelta(hours=12)),
            ],
        )
        db.commit()
        totals = employee_task_time_totals(
            db,
            company_id=employee.company_id,
            employee_id=employee.id,
            task_ids=[data["task_a"].id],
        )
        # 10:00-11:00 on the next local day is idle within its own shift.
        # Midnight-10:00 remains outside the paid shift, without double counting.
        assert totals[data["task_a"].id] == {
            "active_seconds": 2 * 3600,
            "idle_seconds": 3600,
            "tracked_seconds": 3 * 3600,
        }


def test_stale_open_task_session_ends_at_observed_evidence_instead_of_today(team_client):
    _client, data = team_client
    with data["session_factory"]() as db:
        employee = _prepare(db, data)
        start = datetime(2026, 8, 1, 23, tzinfo=UTC)
        _session(
            db,
            data,
            employee,
            start=start,
            end=start + timedelta(hours=1),
            active=3600,
            idle=3600,
            transitions=[],
        )
        db.flush()
        session = db.scalars(
            select(WorkSession).where(WorkSession.employee_id == employee.id)
        ).one()
        session.ended_at, session.status = None, "active"
        session.updated_at = start + timedelta(hours=1)
        db.commit()
        totals = employee_task_time_totals(
            db,
            company_id=employee.company_id,
            employee_id=employee.id,
            task_ids=[data["task_a"].id],
        )
        assert totals[data["task_a"].id] == {
            "active_seconds": 3600,
            "idle_seconds": 0,
            "tracked_seconds": 3600,
        }


@pytest.mark.parametrize("read_hour", [9, 11])
def test_task_time_read_retains_accepted_closed_facts_before_and_after_their_recorded_clock_time(
    team_client,
    monkeypatch,
    read_hour,
):
    _client, data = team_client
    fixed_now = datetime(2026, 11, 2, read_hour, tzinfo=UTC)

    class ReadClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed_now if tz else fixed_now.replace(tzinfo=None)

    monkeypatch.setattr(task_time, "datetime", ReadClock)
    with data["session_factory"]() as db:
        employee = _prepare(db, data)
        start = datetime(2026, 11, 2, 10, tzinfo=UTC)
        _session(
            db,
            data,
            employee,
            start=start,
            end=start + timedelta(minutes=20),
            active=600,
            idle=600,
            transitions=[("idle_started", start + timedelta(minutes=10))],
        )
        db.commit()
        totals = employee_task_time_totals(
            db,
            company_id=employee.company_id,
            employee_id=employee.id,
            task_ids=[data["task_a"].id],
        )
        assert totals[data["task_a"].id] == {
            "active_seconds": 600,
            "idle_seconds": 600,
            "tracked_seconds": 1200,
        }
