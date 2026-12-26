from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.base import Base
from app.core.exceptions import ApiError
from app.models import (
    ActivityEvent,
    Company,
    DailyAttendance,
    Device,
    Employee,
    EmployeeWorkProfile,
    OvertimeRecord,
    PauseBalance,
    PauseSession,
    WorkSession,
)
from app.schemas.session import (
    ActivityEventRequest,
    ClosedSessionRecoveryRequest,
    HeartbeatRequest,
    PauseStartRequest,
    SessionEndRequest,
    SessionStartRequest,
)
from app.services.session_tracking import (
    end_session,
    get_current_session,
    record_agent_event,
    record_heartbeat,
    resume_paid_pause,
    start_paid_pause,
    start_or_get_session,
    sync_session_time_buckets,
)
from app.services.activity_timeline import build_workday_timeline, session_observation_bounds
from app.services.closed_session_recovery import recover_closed_session
from app.services.heartbeat_replay import _checkpoint_window, replay_heartbeat_history
from app.schemas.session import HeartbeatHistoryRequest


@pytest.fixture()
def tracking_context():
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    testing_session = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )
    db: Session = testing_session()

    company = Company(name="Session Tracking Company", status="active")
    db.add(company)
    db.flush()
    employee = Employee(
        company_id=company.id,
        name="Tracked Employee",
        email="tracked@example.com",
        employee_code="TRACKED",
        timezone="UTC",
        status="active",
    )
    db.add(employee)
    db.flush()
    device = Device(
        company_id=company.id,
        employee_id=employee.id,
        device_name="Tracked Device",
        installation_id="tracked-installation",
        operating_system="Windows 11",
        agent_version="1.0.0",
        status="active",
    )
    db.add(device)
    db.commit()

    try:
        yield db, device
    finally:
        db.close()
        Base.metadata.drop_all(engine)
        engine.dispose()


def _delayed_checkpoint_context(db, device):
    start = datetime(2026, 11, 30, 10, tzinfo=UTC)
    device.agent_version = "2.0.15"
    session = WorkSession(
        company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
        timezone="UTC", started_at=start, status="idle", active_seconds=600, idle_seconds=600,
    )
    db.add(session)
    db.flush()
    db.add(ActivityEvent(
        company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
        session_id=session.id, event_type="session_started", event_timestamp=start,
        idempotency_key=str(uuid4()), payload={},
    ))
    db.add(ActivityEvent(
        company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
        session_id=session.id, event_type="idle_started", event_timestamp=start + timedelta(minutes=10),
        idempotency_key=str(uuid4()), payload={},
    ))
    for minute, active, status in ((5, 300, "active"), (20, 600, "idle")):
        db.add(ActivityEvent(
            company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
            session_id=session.id, event_type="heartbeat", event_timestamp=start + timedelta(minutes=minute),
            idempotency_key=str(uuid4()), payload={
                "status": status, "active_seconds": active, "idle_seconds": 0,
                "agent_version": "2.0.14",
            },
        ))
    db.commit()
    frames = [HeartbeatRequest(
        event_id=uuid4(), timestamp=start + timedelta(minutes=minute),
        status="active" if minute < 10 else "idle", active_seconds=min(minute * 60, 600),
        idle_seconds=0, agent_version="2.0.14",
    ) for minute in range(6, 20)]
    return start, session, frames


@pytest.mark.parametrize("first,last,expected", [
    (1, 2, [5]),
    (6, 8, [5, 9]),
    (6, 13, [5, 9, 12, 12, 20]),
    (12, 12, [9, 12, 12]),
    (15, 19, [12, 12, 20]),
    (21, 23, [20]),
])
def test_replay_fetches_only_batch_and_nearest_heartbeat_neighbors(
    tracking_context, first, last, expected,
):
    db, device = tracking_context
    start, session, _ = _delayed_checkpoint_context(db, device)
    for minute in [9, 12, 12]:
        db.add(ActivityEvent(
            company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
            session_id=session.id, event_type="heartbeat",
            event_timestamp=start + timedelta(minutes=minute),
            idempotency_key=str(uuid4()), payload={},
        ))
    db.commit()
    scope = (
        ActivityEvent.company_id == device.company_id,
        ActivityEvent.employee_id == device.employee_id,
        ActivityEvent.device_id == device.id,
        ActivityEvent.session_id == session.id,
    )
    window = _checkpoint_window(
        scope, start + timedelta(minutes=first), start + timedelta(minutes=last),
    )
    assert [at.minute for at, _ in db.execute(window)] == expected


def test_delayed_checkpoint_is_checked_against_the_next_saved_frame(tracking_context):
    db, device = tracking_context
    start, session, frames = _delayed_checkpoint_context(db, device)
    db.add(ActivityEvent(
        company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
        session_id=session.id, event_type="heartbeat",
        event_timestamp=start + timedelta(minutes=7),
        idempotency_key=str(uuid4()), payload={"active_seconds": 340, "idle_seconds": 0},
    ))
    db.commit()
    result = replay_heartbeat_history(db, device=device, session_id=session.id,
        payload=HeartbeatHistoryRequest(heartbeats=[frames[0]]))
    assert result["accepted_event_ids"] == []
    assert result["retained"][0]["reason"] == "counter_not_monotonic"


def test_owned_delayed_checkpoints_restore_a_network_gap_without_rewinding_live_state(tracking_context):
    db, device = tracking_context
    start, session, frames = _delayed_checkpoint_context(db, device)
    def timeline():
        return build_workday_timeline(
            db, company_id=device.company_id, employee_id=device.employee_id,
            device_id=device.id, timezone_name="UTC", target_date=start.date(),
            now=start + timedelta(minutes=20),
        )
    assert timeline()["untracked_seconds"] == 600
    db.refresh(session)
    before = (session.status, session.active_seconds, session.idle_seconds, session.started_at, session.ended_at)
    result = replay_heartbeat_history(db, device=device, session_id=session.id,
        payload=HeartbeatHistoryRequest(heartbeats=frames))
    assert len(result["accepted_event_ids"]) == 14
    assert result["retained"] == []
    assert timeline()["untracked_seconds"] == 0
    assert timeline()["worked_seconds"] == 600
    db.refresh(session)
    assert (session.status, session.active_seconds, session.idle_seconds, session.started_at, session.ended_at) == before
    again = replay_heartbeat_history(db, device=device, session_id=session.id,
        payload=HeartbeatHistoryRequest(heartbeats=frames))
    assert len(again["accepted_event_ids"]) == 14
    assert db.scalar(select(func.count(ActivityEvent.id)).where(
        ActivityEvent.session_id == session.id, ActivityEvent.event_type == "heartbeat")) == 16
    from app.models import AuditLog
    assert db.scalar(select(func.count(AuditLog.id)).where(
        AuditLog.entity_id == session.id, AuditLog.action == "heartbeat_history_replayed")) == 1


def test_history_replay_retains_closed_session_facts_without_reopening_them(tracking_context):
    db, device = tracking_context
    start, session, frames = _delayed_checkpoint_context(db, device)
    session.ended_at = start + timedelta(minutes=20)
    session.status = "ended"
    db.commit()
    result = replay_heartbeat_history(db, device=device, session_id=session.id,
        payload=HeartbeatHistoryRequest(heartbeats=frames))
    assert result["accepted_event_ids"] == []
    assert {item["reason"] for item in result["retained"]} == {"closed_session_is_immutable"}
    assert db.scalar(select(func.count(ActivityEvent.id)).where(
        ActivityEvent.session_id == session.id, ActivityEvent.event_type == "heartbeat")) == 2
    assert session.status == "ended"
    assert session.active_seconds == 600


@pytest.mark.parametrize("changes,reason", [
    ({"active_seconds": 299}, "counter_not_monotonic"),
    ({"active_seconds": 601}, "counter_exceeds_confirmed_bounds"),
    ({"active_seconds": None}, "untrusted_counter_checkpoint"),
    ({"agent_version": "1.1.95"}, "untrusted_counter_checkpoint"),
    ({"agent_version": "unknown"}, "untrusted_counter_checkpoint"),
    ({"timestamp": datetime(2026, 11, 30, 9, tzinfo=UTC)}, "outside_session_bounds"),
    ({"timestamp": datetime(2026, 11, 30, 10, 21, tzinfo=UTC)}, "not_historical_yet"),
])
def test_unprovable_history_is_retained_without_creating_work(tracking_context, changes, reason):
    db, device = tracking_context
    _start, session, frames = _delayed_checkpoint_context(db, device)
    frame = HeartbeatRequest.model_validate({**frames[0].model_dump(), **changes})
    result = replay_heartbeat_history(db, device=device, session_id=session.id,
        payload=HeartbeatHistoryRequest(heartbeats=[frame]))
    assert result["accepted_event_ids"] == []
    assert result["retained"][0]["reason"] == reason
    assert session.active_seconds == 600


def test_history_replay_cannot_claim_another_device_session(tracking_context):
    db, device = tracking_context
    start, _session, frames = _delayed_checkpoint_context(db, device)
    other = Device(company_id=device.company_id, employee_id=device.employee_id,
        device_name="Other", installation_id="other-history-device", operating_system="Windows", agent_version="2.0.15")
    db.add(other)
    db.flush()
    session = WorkSession(company_id=device.company_id, employee_id=device.employee_id,
        device_id=other.id, started_at=start, timezone="UTC", status="active")
    db.add(session)
    db.commit()
    with pytest.raises(ApiError) as failure:
        replay_heartbeat_history(db, device=device, session_id=session.id,
            payload=HeartbeatHistoryRequest(heartbeats=frames))
    assert failure.value.status_code == 404


@pytest.mark.parametrize("last_worked, arrival, continued", [
    ("2026-08-04T08:40:23+00:00", "2026-11-25T07:32:27+00:00", False),
    ("2026-11-24T15:04:45+00:00", "2026-11-25T07:32:27+00:00", False),
    ("2026-11-24T21:59:30+00:00", "2026-11-24T22:00:30+00:00", True),
])
def test_continuation_requires_fresh_work_across_cairo_midnight(
    tracking_context, last_worked, arrival, continued,
):
    db, device = tracking_context
    employee = db.get(Employee, device.employee_id)
    employee.timezone = "Africa/Cairo"
    last, now = datetime.fromisoformat(last_worked), datetime.fromisoformat(arrival)
    old = WorkSession(
        company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
        timezone="Africa/Cairo", started_at=last - timedelta(seconds=1),
        status="active", active_seconds=1, idle_seconds=0,
    )
    db.add(old)
    db.flush()
    db.add(ActivityEvent(
        company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
        session_id=old.id, event_type="heartbeat", event_timestamp=last,
        payload={"status": "active", "active_seconds": 1}, idempotency_key=str(uuid4()),
    ))
    db.commit()
    result = start_or_get_session(db, device, SessionStartRequest(started_at=now))
    assert result["session"]["active_seconds"] == 0
    assert result["session"]["started_at"] == now.isoformat()
    event = db.scalar(select(ActivityEvent).where(
        ActivityEvent.session_id == UUID(result["session"]["id"]),
        ActivityEvent.event_type == "session_started",
    ))
    assert bool(event.payload.get("continued_from_previous_day")) is continued
    assert old.status == "ended"
    assert old.ended_at.replace(tzinfo=UTC) == last


def recovery_payload(**overrides):
    start = datetime(2026, 8, 4, 8, 40, tzinfo=UTC)
    return ClosedSessionRecoveryRequest(**{
        "offline_recovery_id": uuid4(), "started_at": start,
        "ended_at": start + timedelta(minutes=10), "active_seconds": 600,
        "idle_seconds": 0, "agent_version": "2.0.2", **overrides,
    })


@pytest.mark.parametrize("zone,boundary", [
    ("Africa/Cairo", "2026-04-23T22:00:00+00:00"),
    ("Africa/Cairo", "2026-10-29T22:00:00+00:00"),
    ("Europe/London", "2026-03-30T00:00:00+01:00"),
    ("Europe/London", "2026-10-26T00:00:00+00:00"),
    ("America/New_York", "2026-03-09T00:00:00-04:00"),
    ("America/New_York", "2026-11-02T00:00:00-05:00"),
    ("Asia/Kolkata", "2026-11-26T00:00:00+05:30"),
    ("Asia/Kathmandu", "2026-11-26T00:00:00+05:45"),
    ("Pacific/Kiritimati", "2026-01-01T00:00:00+14:00"),
    ("Pacific/Pago_Pago", "2026-01-01T00:00:00-11:00"),
])
@pytest.mark.parametrize("status", ["idle", "locked", "sleeping", "offline"])
def test_country_midnight_non_working_return_duplicate_and_late_replay(
    tracking_context, zone, boundary, status,
):
    db, device = tracking_context
    employee = db.get(Employee, device.employee_id)
    employee.timezone = device.timezone = zone
    midnight = datetime.fromisoformat(boundary).astimezone(UTC)
    started_at = midnight - timedelta(hours=1)
    last_work = midnight - timedelta(minutes=10)
    arrival = midnight + timedelta(hours=2)
    started = start_or_get_session(db, device, SessionStartRequest(started_at=started_at))
    session_id = UUID(started["session"]["id"])
    record_heartbeat(db, device=device, session_id=session_id, payload=HeartbeatRequest(
        event_id=uuid4(), timestamp=last_work, status="active",
        active_seconds=3000, idle_seconds=0, agent_version="2.0.6",
    ))
    heartbeat = HeartbeatRequest(
        event_id=uuid4(), timestamp=arrival, status=status,
        active_seconds=999999, idle_seconds=999999, agent_version="2.0.6",
    )
    result = record_heartbeat(db, device=device, session_id=session_id, payload=heartbeat)
    assert result["ignored"] is True
    assert result.get("restarted") is not True
    old = db.get(WorkSession, session_id)
    assert old.status == "ended"
    assert old.ended_at.replace(tzinfo=UTC) == last_work
    snapshot = (old.started_at, old.ended_at, old.active_seconds, old.idle_seconds)
    timeline = build_workday_timeline(
        db, company_id=device.company_id, employee_id=device.employee_id,
        timezone_name=zone, target_date=arrival.astimezone(ZoneInfo(zone)).date(),
        now=arrival, device_id=device.id,
    )
    assert timeline["intervals"] == []
    assert timeline["is_running"] is False
    # A replayed overnight signal and late event cannot rewrite the closed day.
    record_heartbeat(db, device=device, session_id=session_id, payload=heartbeat)
    late = record_agent_event(db, device=device, session_id=session_id, payload=ActivityEventRequest(
        event_id=uuid4(), event_type="idle_ended", event_timestamp=arrival, payload={},
    ))
    assert late["ignored"] is True
    returned_at = arrival + timedelta(seconds=1)
    returned = record_heartbeat(db, device=device, session_id=session_id, payload=HeartbeatRequest(
        event_id=uuid4(), timestamp=returned_at, status="active",
        active_seconds=999999, idle_seconds=999999, agent_version="2.0.6",
    ))
    assert returned["restarted"] is True
    assert datetime.fromisoformat(returned["session"]["started_at"]) == returned_at
    assert returned["session"]["active_seconds"] == 0
    db.refresh(old)
    assert (old.started_at, old.ended_at, old.active_seconds, old.idle_seconds) == snapshot
    for session in db.scalars(select(WorkSession)).all():
        end = session.ended_at or returned_at
        duration = max(0, int((end.replace(tzinfo=UTC) - session.started_at.replace(tzinfo=UTC)).total_seconds()))
        assert session.active_seconds + session.idle_seconds <= duration
        for event in db.scalars(select(ActivityEvent).where(ActivityEvent.session_id == session.id)).all():
            assert session.started_at.replace(tzinfo=UTC) <= event.event_timestamp.replace(tzinfo=UTC) <= end.replace(tzinfo=UTC)
    assert db.scalar(select(func.count()).select_from(WorkSession).where(WorkSession.ended_at.is_(None))) == 1


def test_closed_archive_import_is_idempotent_and_cannot_take_over_today(tracking_context):
    db, device = tracking_context
    today = datetime(2026, 11, 25, 7, 32, tzinfo=UTC)
    live = start_or_get_session(db, device, SessionStartRequest(started_at=today))
    live_id = UUID(live["session"]["id"])
    payload = recovery_payload()
    recovered = recover_closed_session(db, device, payload)
    duplicate = recover_closed_session(db, device, payload)
    assert duplicate == {**recovered, "duplicate": True}
    assert get_current_session(db, device).id == live_id
    current = db.get(WorkSession, live_id)
    assert current.started_at.replace(tzinfo=UTC) == today
    assert current.active_seconds == 0
    assert current.ended_at is None
    archived = db.get(WorkSession, UUID(recovered["session_id"]))
    assert archived.status == "ended"
    assert archived.active_seconds == 600
    assert db.scalar(select(func.count()).select_from(WorkSession)) == 2
    timeline = build_workday_timeline(
        db, company_id=device.company_id, employee_id=device.employee_id,
        timezone_name="UTC", target_date=payload.started_at.date(),
    )
    assert timeline["worked_seconds"] == 600
    assert timeline["continued_from_previous_day"] is False
    assert timeline["is_running"] is False


def test_closed_recovery_preserves_idle_boundaries_and_clamps_counters(tracking_context):
    db, device = tracking_context
    payload = recovery_payload(active_seconds=300, idle_seconds=9999)
    payload.events = [ActivityEventRequest(
        event_id=uuid4(), event_type="idle_started",
        event_timestamp=payload.started_at + timedelta(minutes=5),
        payload={"continued_session_started_at": "2020-01-01T00:00:00Z"},
    )]
    result = recover_closed_session(db, device, payload)
    session = db.get(WorkSession, UUID(result["session_id"]))
    assert (session.active_seconds, session.idle_seconds) == (300, 300)
    timeline = build_workday_timeline(
        db, company_id=device.company_id, employee_id=device.employee_id,
        timezone_name="UTC", target_date=payload.started_at.date(),
    )
    assert timeline["worked_seconds"] == 300
    assert timeline["idle_seconds"] == 300
    assert timeline["continued_from_previous_day"] is False


def test_archive_import_keeps_later_work_on_the_same_day_classified(tracking_context):
    db, device = tracking_context
    payload = recovery_payload()
    later = WorkSession(
        company_id=device.company_id, employee_id=device.employee_id, device_id=device.id,
        timezone="UTC", started_at=payload.ended_at + timedelta(hours=1),
        ended_at=payload.ended_at + timedelta(hours=2), status="ended",
        active_seconds=3600, idle_seconds=0,
    )
    db.add(later)
    db.commit()
    recover_closed_session(db, device, payload)
    db.refresh(later)
    assert later.normal_seconds + later.extra_seconds == 3600
    assert later.active_seconds == 3600


def test_idle_only_archive_with_state_evidence_cannot_create_attendance(tracking_context):
    db, device = tracking_context
    payload = recovery_payload(active_seconds=0, idle_seconds=600)
    payload.events = [ActivityEventRequest(
        event_id=uuid4(), event_type="idle_started", event_timestamp=payload.started_at,
    )]
    recover_closed_session(db, device, payload)
    timeline = build_workday_timeline(
        db, company_id=device.company_id, employee_id=device.employee_id,
        timezone_name="UTC", target_date=payload.started_at.date(),
    )
    assert timeline["worked_seconds"] == 0
    attendance = db.scalar(select(DailyAttendance).where(
        DailyAttendance.employee_id == device.employee_id,
        DailyAttendance.work_date == payload.started_at.date(),
    ))
    assert attendance.actual_first_activity_at is None
    assert attendance.total_payable_seconds == 0


def test_cairo_midnight_archive_remains_entirely_in_its_own_day(tracking_context):
    db, device = tracking_context
    db.get(Employee, device.employee_id).timezone = "Africa/Cairo"
    db.commit()
    # Cairo is UTC+3 in August. 21:00Z is midnight, an inclusive session end.
    payload = recovery_payload(
        started_at=datetime(2026, 8, 4, 20, 0, tzinfo=UTC),
        ended_at=datetime(2026, 8, 4, 21, 0, tzinfo=UTC), active_seconds=3600,
    )
    recover_closed_session(db, device, payload)
    for day, expected in [(date(2026, 8, 4), 3600), (date(2026, 8, 5), 0)]:
        timeline = build_workday_timeline(
            db, company_id=device.company_id, employee_id=device.employee_id,
            timezone_name="Africa/Cairo", target_date=day,
        )
        assert timeline["worked_seconds"] == expected


@pytest.mark.parametrize("invalid", ["cross_day", "future", "out_of_bounds", "duplicate", "idle_only", "gap"])
def test_invalid_closed_recovery_never_writes_attendance(tracking_context, invalid):
    db, device = tracking_context
    payload = recovery_payload()
    if invalid == "cross_day":
        payload.ended_at += timedelta(days=1)
    elif invalid == "future":
        payload.started_at = datetime.now(UTC) + timedelta(days=1)
        payload.ended_at = payload.started_at + timedelta(minutes=10)
    elif invalid in {"out_of_bounds", "duplicate"}:
        event = ActivityEventRequest(
            event_id=uuid4(), event_type="idle_started",
            event_timestamp=payload.ended_at + (timedelta(seconds=1) if invalid == "out_of_bounds" else timedelta()),
        )
        payload.events = [event] if invalid == "out_of_bounds" else [event, event]
    elif invalid == "idle_only":
        payload.active_seconds, payload.idle_seconds = 0, 600
    else:
        payload.active_seconds = 1
    with pytest.raises(ApiError):
        recover_closed_session(db, device, payload)
    assert db.scalar(select(func.count()).select_from(WorkSession)) == 0


def test_closed_recovery_never_closes_a_partial_legacy_live_session(tracking_context):
    db, device = tracking_context
    payload = recovery_payload()
    legacy = start_or_get_session(db, device, SessionStartRequest(
        started_at=payload.started_at, offline_recovery=True,
        offline_recovery_id=payload.offline_recovery_id,
    ))
    with pytest.raises(ApiError, match="Legacy recovery is still open"):
        recover_closed_session(db, device, payload)
    assert get_current_session(db, device).id == UUID(legacy["session"]["id"])
    assert get_current_session(db, device).ended_at is None


def test_foreground_activity_is_reduced_to_safe_usage_metadata(tracking_context):
    db, device = tracking_context
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=datetime.now(UTC) - timedelta(minutes=1)),
    )
    event_id = uuid4()

    record_agent_event(
        db,
        device=device,
        session_id=UUID(started["session"]["id"]),
        payload=ActivityEventRequest(
            event_id=event_id,
            event_type="foreground_activity",
            event_timestamp=datetime.now(UTC),
            payload={
                "application_name": "  Google   Chrome ",
                "process_name": "chrome",
                "site_domain": "www.example.com",
                "ended_at": datetime.now(UTC).isoformat(),
                "duration_seconds": 9_999,
                "full_url": "https://example.com/private?secret=value",
                "window_title": "Sensitive page title",
            },
        ),
    )

    event = db.scalar(select(ActivityEvent).where(ActivityEvent.idempotency_key == str(event_id)))
    assert event is not None
    assert event.payload == {
        "application_name": "Google Chrome",
        "process_name": "chrome",
        "site_domain": "example.com",
        "ended_at": event.payload["ended_at"],
        "duration_seconds": 300,
    }
    assert "full_url" not in event.payload
    assert "window_title" not in event.payload


def test_heartbeat_cannot_credit_more_active_time_than_session_lifetime(
    tracking_context,
):
    db, device = tracking_context
    started_at = datetime.now(UTC) - timedelta(minutes=2)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=started_at),
    )
    session_id = UUID(started["session"]["id"])

    result = record_heartbeat(
        db,
        device=device,
        session_id=session_id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=started_at + timedelta(minutes=2),
            status="active",
            active_seconds=12 * 60 * 60,
            idle_seconds=0,
            agent_version="1.1.78",
        ),
    )

    assert result["session"]["active_seconds"] == 2 * 60


def test_future_heartbeat_timestamp_cannot_create_future_work(tracking_context):
    db, device = tracking_context
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=datetime.now(UTC)),
    )

    result = record_heartbeat(
        db,
        device=device,
        session_id=UUID(started["session"]["id"]),
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=datetime.now(UTC) + timedelta(hours=12),
            status="active",
            active_seconds=12 * 60 * 60,
            idle_seconds=0,
            agent_version="1.1.78",
        ),
    )

    assert result["session"]["active_seconds"] <= 1


def test_duplicate_session_end_keeps_original_end_state(tracking_context):
    db, device = tracking_context
    started_at = datetime.now(UTC) - timedelta(minutes=10)
    session = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=started_at,
        status="active",
        active_seconds=120,
        idle_seconds=10,
    )
    db.add(session)
    db.commit()

    first_event_id = uuid4()
    first_ended_at = datetime.now(UTC)
    original = end_session(
        db,
        device=device,
        session_id=session.id,
        payload=SessionEndRequest(
            event_id=first_event_id,
            ended_at=first_ended_at,
            active_seconds=321,
            idle_seconds=45,
            reason="Paused by employee",
        ),
    )["session"]

    retried = end_session(
        db,
        device=device,
        session_id=session.id,
        payload=SessionEndRequest(
            event_id=uuid4(),
            ended_at=first_ended_at + timedelta(hours=1),
            active_seconds=999,
            idle_seconds=888,
            reason="Late retry with different values",
        ),
    )["session"]

    assert retried["ended_at"] == original["ended_at"]
    assert retried["active_seconds"] == original["active_seconds"] == 321
    assert retried["idle_seconds"] == original["idle_seconds"] == 45
    assert retried["updated_at"] == original["updated_at"]
    assert (
        db.scalar(
            select(func.count())
            .select_from(ActivityEvent)
            .where(
                ActivityEvent.session_id == session.id,
                ActivityEvent.event_type == "session_ended",
            )
        )
        == 1
    )
    end_event = db.scalar(
        select(ActivityEvent).where(
            ActivityEvent.session_id == session.id,
            ActivityEvent.event_type == "session_ended",
        )
    )
    assert end_event is not None
    assert end_event.idempotency_key == str(first_event_id)


def test_update_installation_checkpoints_without_ending_session(tracking_context):
    db, device = tracking_context
    session = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=datetime.now(UTC) - timedelta(minutes=10),
        status="active",
        active_seconds=120,
        idle_seconds=10,
    )
    db.add(session)
    db.commit()

    checkpoint_at = datetime.now(UTC)
    response = end_session(
        db,
        device=device,
        session_id=session.id,
        payload=SessionEndRequest(
            event_id=uuid4(),
            ended_at=checkpoint_at,
            active_seconds=321,
            idle_seconds=45,
            reason="Khaliduo update installation",
        ),
    )["session"]

    db.refresh(session)
    db.refresh(device)
    assert response["id"] == str(session.id)
    assert response["status"] == "active"
    assert response["ended_at"] is None
    assert session.ended_at is None
    assert session.active_seconds == 321
    assert session.idle_seconds == 45
    assert device.last_seen_at is not None
    assert get_current_session(db, device).id == session.id
    assert (
        db.scalar(
            select(func.count())
            .select_from(ActivityEvent)
            .where(
                ActivityEvent.session_id == session.id,
                ActivityEvent.event_type == "session_ended",
            )
        )
        == 0
    )


def test_session_can_start_again_after_end(tracking_context):
    db, device = tracking_context
    first_started_at = datetime.now(UTC) - timedelta(minutes=5)
    first = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=first_started_at),
    )
    first_session_id = first["session"]["id"]
    assert first["created"] is True

    ended_at = datetime.now(UTC)
    current_session = get_current_session(db, device)
    assert current_session is not None
    ended = end_session(
        db,
        device=device,
        session_id=current_session.id,
        payload=SessionEndRequest(
            event_id=uuid4(),
            ended_at=ended_at,
            active_seconds=240,
            idle_seconds=30,
            reason="Pause before resume",
        ),
    )
    assert ended["session"]["status"] == "ended"
    assert get_current_session(db, device) is None

    restarted = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=ended_at + timedelta(seconds=1)),
    )

    assert restarted["created"] is True
    assert restarted["session"]["id"] != first_session_id
    assert restarted["session"]["status"] == "active"
    assert restarted["session"]["ended_at"] is None
    assert restarted["session"]["active_seconds"] == 0
    assert restarted["session"]["idle_seconds"] == 0
    assert str(get_current_session(db, device).id) == restarted["session"]["id"]


def test_offline_session_is_not_returned_as_current(tracking_context):
    db, device = tracking_context
    offline = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=datetime.now(UTC) - timedelta(hours=2),
        status="offline",
        active_seconds=3600,
        idle_seconds=0,
    )
    db.add(offline)
    db.commit()

    assert get_current_session(db, device) is None

    restarted = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=datetime.now(UTC)),
    )
    db.refresh(offline)

    assert restarted["created"] is True
    assert restarted["session"]["id"] != str(offline.id)
    assert offline.ended_at is not None
    assert offline.status == "ended"


def test_offline_recovery_resumes_same_unended_session(tracking_context):
    db, device = tracking_context
    started_at = datetime.now(UTC) - timedelta(minutes=20)
    offline = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=started_at,
        status="offline",
        active_seconds=15 * 60,
        idle_seconds=60,
    )
    db.add(offline)
    db.commit()

    recovered = start_or_get_session(
        db,
        device,
        SessionStartRequest(
            started_at=datetime.now(UTC) - timedelta(seconds=10),
            offline_recovery=True,
            offline_recovery_id=uuid4(),
        ),
    )
    db.refresh(offline)
    employee_sessions = db.scalars(
        select(WorkSession).where(
            WorkSession.employee_id == device.employee_id,
        )
    ).all()

    assert recovered["created"] is False
    assert recovered["session"]["id"] == str(offline.id)
    assert offline.status == "active"
    assert offline.ended_at is None
    assert offline.active_seconds == 15 * 60
    assert len(employee_sessions) == 1


def test_heartbeat_after_local_day_changes_restarts_session(tracking_context):
    db, device = tracking_context
    started_at = datetime(2026, 7, 16, 9, 0, tzinfo=UTC)
    heartbeat_at = datetime(2026, 7, 17, 10, 0, tzinfo=UTC)
    stale = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=started_at,
        status="active",
        active_seconds=3600,
        idle_seconds=0,
    )
    db.add(stale)
    db.commit()

    result = record_heartbeat(
        db,
        device=device,
        session_id=stale.id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=heartbeat_at,
            status="active",
            active_seconds=30 * 60 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )
    db.refresh(stale)

    assert result["restarted"] is True
    assert result["session"]["id"] != str(stale.id)
    assert result["session"]["started_at"] == heartbeat_at.isoformat()
    assert result["session"]["active_seconds"] == 0
    assert result["workday"]["work_date"] == heartbeat_at.date().isoformat()
    assert result["workday"]["normal_seconds"] == 0
    assert result["workday"]["extra_seconds"] == 0
    assert stale.status == "ended"
    # Nothing proves the employee worked past the session start, so the day ends
    # there rather than banking every unattended hour up to midnight.
    assert stale.ended_at.replace(tzinfo=UTC) == started_at
    next_session = get_current_session(db, device)
    assert next_session is not None
    started_event = db.scalar(
        select(ActivityEvent).where(
            ActivityEvent.session_id == next_session.id,
            ActivityEvent.event_type == "session_started",
        )
    )
    assert started_event is not None
    assert started_event.payload["source"] == "automatic_start"
    assert "continued_from_previous_day" not in started_event.payload
    assert "continued_session_started_at" not in started_event.payload

    timeline = build_workday_timeline(
        db,
        company_id=device.company_id,
        employee_id=device.employee_id,
        timezone_name="UTC",
        target_date=heartbeat_at.date(),
        now=heartbeat_at + timedelta(minutes=1),
        device_id=device.id,
    )
    assert timeline["continued_from_previous_day"] is False
    assert timeline["continued_session_started_at"] is None


def test_stale_open_session_does_not_continue_into_a_day_without_signals(
    tracking_context,
):
    db, device = tracking_context
    session_started_at = datetime(2026, 7, 16, 9, 30, tzinfo=UTC)
    last_heartbeat_at = datetime(2026, 7, 16, 20, 30, tzinfo=UTC)
    today = datetime(2026, 7, 17, 2, 0, tzinfo=UTC)
    session = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=session_started_at,
        status="active",
        active_seconds=6 * 60 * 60,
        idle_seconds=0,
    )
    db.add(session)
    db.flush()
    db.add(
        ActivityEvent(
            company_id=device.company_id,
            employee_id=device.employee_id,
            device_id=device.id,
            session_id=session.id,
            event_type="heartbeat",
            event_timestamp=last_heartbeat_at,
            payload={"status": "active"},
            idempotency_key="stale-before-midnight-heartbeat",
        )
    )
    db.commit()

    timeline = build_workday_timeline(
        db,
        company_id=device.company_id,
        employee_id=device.employee_id,
        timezone_name="UTC",
        target_date=today.date(),
        now=today,
        device_id=device.id,
    )

    assert timeline["intervals"] == []
    assert timeline["worked_seconds"] == 0
    assert timeline["idle_seconds"] == 0
    assert timeline["is_running"] is False
    assert timeline["continued_from_previous_day"] is False
    assert timeline["continued_session_started_at"] is None


def test_idle_gap_over_four_hours_starts_a_new_sign_in(tracking_context):
    db, device = tracking_context
    session_started_at = datetime(2026, 7, 21, 9, 0, tzinfo=UTC)
    idle_started_at = datetime(2026, 7, 21, 10, 0, tzinfo=UTC)
    returned_at = idle_started_at + timedelta(hours=4, seconds=1)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=session_started_at),
    )
    previous_session_id = UUID(started["session"]["id"])
    record_heartbeat(
        db,
        device=device,
        session_id=previous_session_id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=idle_started_at,
            status="active",
            active_seconds=60 * 60,
            idle_seconds=0,
            agent_version="1.1.85",
        ),
    )
    record_agent_event(
        db,
        device=device,
        session_id=previous_session_id,
        payload=ActivityEventRequest(
            event_id=uuid4(),
            event_type="idle_started",
            event_timestamp=idle_started_at,
            payload={"idle_seconds": 0},
        ),
    )
    previous_session = db.get(WorkSession, previous_session_id)

    return_event_id = uuid4()
    return_payload = ActivityEventRequest(
        event_id=return_event_id,
        event_type="idle_ended",
        event_timestamp=returned_at,
        payload={"idle_seconds": 4 * 60 * 60},
    )
    resumed = record_agent_event(
        db,
        device=device,
        session_id=previous_session_id,
        payload=return_payload,
    )

    db.refresh(previous_session)
    assert resumed["restarted"] is True
    assert resumed["restart_reason"] == "long_idle"
    assert resumed["session"]["id"] != str(previous_session_id)
    assert resumed["session"]["started_at"] == returned_at.isoformat()
    assert resumed["session"]["active_seconds"] == 0
    assert resumed["session"]["idle_seconds"] == 0
    assert previous_session.status == "ended"
    assert previous_session.ended_at.replace(tzinfo=UTC) == returned_at
    assert previous_session.active_seconds == 60 * 60
    assert previous_session.idle_seconds == 4 * 60 * 60 + 1
    assert get_current_session(db, device).id == UUID(resumed["session"]["id"])

    retried = record_agent_event(
        db,
        device=device,
        session_id=previous_session_id,
        payload=return_payload,
    )
    assert retried["duplicate"] is True
    assert retried["session"]["id"] == resumed["session"]["id"]


def test_idle_gap_of_exactly_four_hours_keeps_the_same_session(tracking_context):
    db, device = tracking_context
    session_started_at = datetime(2026, 7, 21, 9, 0, tzinfo=UTC)
    idle_started_at = datetime(2026, 7, 21, 10, 0, tzinfo=UTC)
    returned_at = idle_started_at + timedelta(hours=4)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=session_started_at),
    )
    session_id = UUID(started["session"]["id"])
    record_agent_event(
        db,
        device=device,
        session_id=session_id,
        payload=ActivityEventRequest(
            event_id=uuid4(),
            event_type="idle_started",
            event_timestamp=idle_started_at,
            payload={"idle_seconds": 0},
        ),
    )

    resumed = record_agent_event(
        db,
        device=device,
        session_id=session_id,
        payload=ActivityEventRequest(
            event_id=uuid4(),
            event_type="idle_ended",
            event_timestamp=returned_at,
            payload={"idle_seconds": 4 * 60 * 60},
        ),
    )

    assert resumed["session"]["id"] == str(session_id)
    assert resumed["session"]["status"] == "active"
    assert resumed["session"]["ended_at"] is None


def test_idle_heartbeat_after_midnight_closes_yesterday_without_starting_today(
    tracking_context,
):
    db, device = tracking_context
    session_started_at = datetime(2026, 7, 20, 22, 0, tzinfo=UTC)
    idle_started_at = datetime(2026, 7, 20, 23, 0, tzinfo=UTC)
    idle_heartbeat_at = datetime(2026, 7, 21, 2, 0, tzinfo=UTC)
    returned_at = datetime(2026, 7, 21, 3, 0, 1, tzinfo=UTC)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=session_started_at),
    )
    session_id = UUID(started["session"]["id"])
    record_agent_event(
        db,
        device=device,
        session_id=session_id,
        payload=ActivityEventRequest(
            event_id=uuid4(),
            event_type="idle_started",
            event_timestamp=idle_started_at,
            payload={"idle_seconds": 60},
        ),
    )

    idle_heartbeat = record_heartbeat(
        db,
        device=device,
        session_id=session_id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=idle_heartbeat_at,
            status="idle",
            active_seconds=3600,
            idle_seconds=3 * 60 * 60,
            agent_version="1.0.0",
        ),
    )
    assert idle_heartbeat.get("restarted") is not True
    assert idle_heartbeat["session"]["id"] == str(session_id)
    assert idle_heartbeat["ignored"] is True
    assert idle_heartbeat["ignore_reason"] == "new_workday_requires_active_input"

    previous_session = db.get(WorkSession, session_id)
    assert previous_session.status == "ended"
    assert previous_session.ended_at.replace(tzinfo=UTC) == idle_started_at

    today_timeline = build_workday_timeline(
        db,
        company_id=device.company_id,
        employee_id=device.employee_id,
        timezone_name="UTC",
        target_date=idle_heartbeat_at.date(),
        now=idle_heartbeat_at + timedelta(minutes=1),
        device_id=device.id,
    )
    assert today_timeline["intervals"] == []
    assert today_timeline["is_running"] is False

    resumed = record_agent_event(
        db,
        device=device,
        session_id=session_id,
        payload=ActivityEventRequest(
            event_id=uuid4(),
            event_type="idle_ended",
            event_timestamp=returned_at,
            payload={
                "idle_started_at": idle_started_at.isoformat(),
                "idle_gap_seconds": 4 * 60 * 60 + 1,
                "idle_seconds_before_gap": 60,
            },
        ),
    )

    assert resumed["ignored"] is True
    assert resumed["ignore_reason"] == "closed_session_is_immutable"
    db.refresh(previous_session)
    assert previous_session.ended_at.replace(tzinfo=UTC) == idle_started_at

    restarted = record_heartbeat(
        db,
        device=device,
        session_id=session_id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=returned_at,
            status="active",
            active_seconds=0,
            idle_seconds=0,
            agent_version="1.1.92",
        ),
    )
    assert restarted["restarted"] is True
    assert restarted["session"]["started_at"] == returned_at.isoformat()


def test_closed_session_rejects_late_events_without_mutating_status(tracking_context):
    db, device = tracking_context
    started_at = datetime.now(UTC) - timedelta(minutes=10)
    ended_at = started_at + timedelta(minutes=5)
    session = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        timezone="UTC",
        started_at=started_at,
        ended_at=ended_at,
        status="ended",
        active_seconds=5 * 60,
        idle_seconds=0,
    )
    db.add(session)
    db.commit()
    event_id = uuid4()

    result = record_agent_event(
        db,
        device=device,
        session_id=session.id,
        payload=ActivityEventRequest(
            event_id=event_id,
            event_type="manual_pause_started",
            event_timestamp=ended_at + timedelta(minutes=1),
            payload={"idle_seconds": 60},
        ),
    )

    db.refresh(session)
    assert result["ignored"] is True
    assert result["ignore_reason"] == "closed_session_is_immutable"
    assert session.status == "ended"
    assert session.ended_at.replace(tzinfo=UTC) == ended_at
    assert db.scalar(
        select(func.count(ActivityEvent.id)).where(
            ActivityEvent.idempotency_key == str(event_id)
        )
    ) == 0


def test_observation_bounds_ignore_historical_events_after_session_end(tracking_context):
    db, device = tracking_context
    started_at = datetime(2026, 8, 4, 9, 0, tzinfo=UTC)
    ended_at = started_at + timedelta(hours=1)
    session = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        timezone="UTC",
        started_at=started_at,
        ended_at=ended_at,
        status="ended",
        active_seconds=60 * 60,
        idle_seconds=0,
    )
    db.add(session)
    db.flush()
    db.add_all(
        [
            ActivityEvent(
                company_id=device.company_id,
                employee_id=device.employee_id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=ended_at,
                payload={"status": "active"},
                idempotency_key="valid-closing-heartbeat",
            ),
            # Simulates the production corruption generated before this guard.
            ActivityEvent(
                company_id=device.company_id,
                employee_id=device.employee_id,
                device_id=device.id,
                session_id=session.id,
                event_type="heartbeat",
                event_timestamp=ended_at + timedelta(days=1),
                payload={"status": "idle"},
                idempotency_key="invalid-post-close-heartbeat",
            ),
        ]
    )
    db.commit()

    observation = session_observation_bounds(
        db,
        company_id=device.company_id,
        sessions=[session],
        now=ended_at + timedelta(days=2),
    )[session.id]

    assert observation["last_signal_at"] == ended_at
    assert observation["effective_end_at"] == ended_at


def test_stale_heartbeat_cannot_close_a_newer_session_backwards(tracking_context):
    db, device = tracking_context
    started_at = datetime.now(UTC) - timedelta(minutes=5)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=started_at),
    )
    session_id = UUID(started["session"]["id"])
    event_id = uuid4()

    result = record_heartbeat(
        db,
        device=device,
        session_id=session_id,
        payload=HeartbeatRequest(
            event_id=event_id,
            timestamp=started_at - timedelta(days=1),
            status="active",
            active_seconds=8 * 60 * 60,
            idle_seconds=0,
            agent_version="1.1.92",
        ),
    )

    session = db.get(WorkSession, session_id)
    assert result["ignored"] is True
    assert result["ignore_reason"] == "event_precedes_session"
    assert session.ended_at is None
    assert session.status == "active"
    assert session.active_seconds == 0
    assert db.scalar(
        select(func.count(ActivityEvent.id)).where(
            ActivityEvent.idempotency_key == str(event_id)
        )
    ) == 0


def test_session_end_before_start_is_clamped_to_zero_duration(tracking_context):
    db, device = tracking_context
    started_at = datetime.now(UTC) - timedelta(minutes=5)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=started_at),
    )

    result = end_session(
        db,
        device=device,
        session_id=UUID(started["session"]["id"]),
        payload=SessionEndRequest(
            event_id=uuid4(),
            ended_at=started_at - timedelta(hours=2),
            active_seconds=999,
            idle_seconds=999,
            reason="Delayed stale close",
        ),
    )

    assert result["session"]["ended_at"] == started_at.isoformat()
    assert result["session"]["active_seconds"] == 0
    assert result["session"]["idle_seconds"] == 0


def test_replayed_offline_heartbeat_cannot_end_or_change_its_open_session(tracking_context):
    db, device = tracking_context
    start = datetime(2026, 9, 10, 10, tzinfo=UTC)
    started = start_or_get_session(db, device, SessionStartRequest(started_at=start))
    session_id = UUID(started["session"]["id"])
    payload = HeartbeatRequest(event_id=uuid4(), timestamp=start + timedelta(seconds=1),
                               status="offline", active_seconds=0, idle_seconds=1,
                               agent_version="9.9.9")
    first = record_heartbeat(db, device=device, session_id=session_id, payload=payload)
    replay = record_heartbeat(db, device=device, session_id=session_id, payload=payload)
    assert replay["duplicate"] is True
    assert replay["session"] == first["session"]
    assert replay["session"]["ended_at"] is None


def test_late_stop_cannot_backdate_an_end_before_accepted_activity(tracking_context):
    db, device = tracking_context
    start = datetime(2026, 9, 10, 10, tzinfo=UTC)
    started = start_or_get_session(db, device, SessionStartRequest(started_at=start))
    session_id = UUID(started["session"]["id"])
    record_heartbeat(db, device=device, session_id=session_id, payload=HeartbeatRequest(
        event_id=uuid4(), timestamp=start + timedelta(seconds=10), status="active",
        active_seconds=10, idle_seconds=0, agent_version="9.9.9",
    ))
    late = end_session(db, device=device, session_id=session_id, payload=SessionEndRequest(
        event_id=uuid4(), ended_at=start + timedelta(seconds=1), active_seconds=999,
        idle_seconds=999, reason="Delayed stop",
    ))
    assert late["ignored"] is True
    assert late["session"]["ended_at"] is None
    assert late["session"]["active_seconds"] == 10


def test_caught_up_active_counter_cannot_overlap_previously_inferred_idle(tracking_context):
    db, device = tracking_context
    start = datetime(2026, 9, 10, 10, tzinfo=UTC)
    started = start_or_get_session(db, device, SessionStartRequest(started_at=start))
    session_id = UUID(started["session"]["id"])
    for active in [0, 1]:
        response = record_heartbeat(db, device=device, session_id=session_id, payload=HeartbeatRequest(
            event_id=uuid4(), timestamp=start + timedelta(seconds=1), status="active",
            active_seconds=active, idle_seconds=0, agent_version="9.9.9",
        ))
    assert response["session"]["active_seconds"] == 1
    assert response["session"]["idle_seconds"] == 0


def test_offline_return_preserves_idle_evidence_without_paying_the_idle_tail(tracking_context):
    db, device = tracking_context
    start = datetime(2026, 9, 10, 10, tzinfo=UTC)
    started = start_or_get_session(db, device, SessionStartRequest(started_at=start))
    session_id = UUID(started["session"]["id"])
    for status in ["offline", "active"]:
        result = record_heartbeat(db, device=device, session_id=session_id, payload=HeartbeatRequest(
            event_id=uuid4(), timestamp=start + timedelta(seconds=1), status=status,
            active_seconds=0, idle_seconds=1, agent_version="9.9.9",
        ))
    assert result["restarted"] is True
    old = db.get(WorkSession, session_id)
    assert old.ended_at.replace(tzinfo=UTC) == start + timedelta(seconds=1)
    assert old.active_seconds == 0
    timeline = build_workday_timeline(db, company_id=device.company_id, employee_id=device.employee_id,
                                     timezone_name="UTC", target_date=start.date(), now=start + timedelta(seconds=1))
    assert timeline["worked_seconds"] == 0
    for event in db.scalars(select(ActivityEvent).where(ActivityEvent.session_id == old.id)):
        assert old.started_at.replace(tzinfo=UTC) <= event.event_timestamp.replace(tzinfo=UTC) <= old.ended_at.replace(tzinfo=UTC)


def test_stale_active_heartbeat_cannot_rewind_an_offline_sessions_counters(tracking_context):
    db, device = tracking_context
    start = datetime(2026, 9, 10, 10, tzinfo=UTC)
    started = start_or_get_session(db, device, SessionStartRequest(started_at=start))
    session_id = UUID(started["session"]["id"])
    for second, status, active in [(10, "active", 10), (20, "offline", 10)]:
        record_heartbeat(db, device=device, session_id=session_id, payload=HeartbeatRequest(
            event_id=uuid4(), timestamp=start + timedelta(seconds=second), status=status,
            active_seconds=active, idle_seconds=0, agent_version="9.9.9",
        ))
    late = record_heartbeat(db, device=device, session_id=session_id, payload=HeartbeatRequest(
        event_id=uuid4(), timestamp=start + timedelta(seconds=1), status="active",
        active_seconds=0, idle_seconds=0, agent_version="9.9.9",
    ))
    assert late["ignored"] is True
    assert late["session"]["ended_at"] is None
    assert late["session"]["active_seconds"] == 10


def test_overnight_session_ends_at_the_last_active_heartbeat(tracking_context):
    db, device = tracking_context
    started_at = datetime(2026, 7, 16, 9, 0, tzinfo=UTC)
    last_worked_at = datetime(2026, 7, 16, 17, 30, tzinfo=UTC)
    session = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=started_at,
        status="active",
        active_seconds=3600,
        idle_seconds=0,
    )
    db.add(session)
    db.commit()
    db.add(
        ActivityEvent(
            company_id=device.company_id,
            employee_id=device.employee_id,
            device_id=device.id,
            session_id=session.id,
            event_type="heartbeat",
            event_timestamp=last_worked_at,
            payload={"status": "active"},
            idempotency_key="worked-marker",
        )
    )
    db.commit()

    record_heartbeat(
        db,
        device=device,
        session_id=session.id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=datetime(2026, 7, 17, 10, 0, tzinfo=UTC),
            status="active",
            active_seconds=30 * 60 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )
    db.refresh(session)

    assert session.status == "ended"
    assert session.ended_at.replace(tzinfo=UTC) == last_worked_at


def test_idle_beyond_the_threshold_remains_recorded_while_agent_is_connected(
    tracking_context,
):
    db, device = tracking_context
    started_at = datetime(2026, 7, 16, 9, 0, tzinfo=UTC)
    session = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=started_at,
        status="active",
        active_seconds=600,
        idle_seconds=0,
    )
    db.add(session)
    db.commit()

    result = record_heartbeat(
        db,
        device=device,
        session_id=session.id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=started_at + timedelta(minutes=45),
            status="idle",
            active_seconds=600,
            idle_seconds=45 * 60,
            agent_version="1.0.0",
        ),
    )
    db.refresh(session)

    assert session.status == "idle"
    assert session.ended_at is None
    assert session.active_seconds == 600
    assert session.idle_seconds == 35 * 60
    assert "restarted" not in result


def test_heartbeat_accumulates_multiple_idle_episodes(tracking_context):
    db, device = tracking_context
    started_at = datetime(2026, 7, 16, 9, 0, tzinfo=UTC)
    session = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=started_at,
        status="active",
        active_seconds=0,
        idle_seconds=0,
    )
    db.add(session)
    db.commit()

    heartbeats = [
        (2, "active", 2 * 60, 0),
        (5, "idle", 2 * 60, 3 * 60),
        (9, "active", 6 * 60, 0),
        # The agent counter describes only this idle episode. The backend must
        # retain the first three minutes and derive six cumulative idle minutes.
        (12, "idle", 6 * 60, 3 * 60),
    ]
    for minute, status, active_seconds, idle_seconds in heartbeats:
        record_heartbeat(
            db,
            device=device,
            session_id=session.id,
            payload=HeartbeatRequest(
                event_id=uuid4(),
                timestamp=started_at + timedelta(minutes=minute),
                status=status,
                active_seconds=active_seconds,
                idle_seconds=idle_seconds,
                agent_version="1.1.75",
            ),
        )

    db.refresh(session)
    assert session.status == "idle"
    assert session.ended_at is None
    assert session.active_seconds == 6 * 60
    assert session.idle_seconds == 6 * 60


def test_idle_heartbeat_does_not_reopen_an_ended_session(tracking_context):
    db, device = tracking_context
    started_at = datetime(2026, 7, 16, 9, 0, tzinfo=UTC)
    ended = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=started_at,
        ended_at=started_at + timedelta(hours=8),
        status="ended",
        active_seconds=600,
        idle_seconds=0,
    )
    db.add(ended)
    db.commit()

    result = record_heartbeat(
        db,
        device=device,
        session_id=ended.id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=started_at + timedelta(hours=20),
            status="idle",
            active_seconds=600,
            idle_seconds=12 * 60 * 60,
            agent_version="1.0.0",
        ),
    )

    assert result["restarted"] is False
    assert result["session"]["id"] == str(ended.id)
    open_sessions = db.scalars(
        select(WorkSession).where(
            WorkSession.employee_id == device.employee_id,
            WorkSession.ended_at.is_(None),
        )
    ).all()
    assert open_sessions == []


def test_paid_pause_auto_resumes_and_consumes_daily_balance(tracking_context):
    db, device = tracking_context
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=datetime.now(UTC) - timedelta(minutes=5)),
    )
    session_id = started["session"]["id"]

    paused = start_paid_pause(
        db,
        device=device,
        session_id=UUID(session_id),
        payload=PauseStartRequest(requested_minutes=3, idempotency_key="pause-test"),
    )

    assert paused["pause"]["active_pause"] is not None
    assert paused["pause"]["remaining_seconds"] == 7 * 60

    pause = db.scalar(select(PauseSession).where(PauseSession.work_session_id == UUID(session_id)))
    assert pause is not None
    pause.scheduled_end_at = datetime.now(UTC) - timedelta(seconds=1)
    db.commit()

    heartbeat = record_heartbeat(
        db,
        device=device,
        session_id=UUID(session_id),
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=datetime.now(UTC),
            status="active",
            active_seconds=5 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )

    assert heartbeat["pause"]["active_pause"] is None
    assert heartbeat["pause"]["used_seconds"] == 3 * 60
    assert heartbeat["session"]["paid_pause_seconds"] == 3 * 60
    assert (
        db.scalar(
            select(func.count())
            .select_from(ActivityEvent)
            .where(
                ActivityEvent.session_id == UUID(session_id),
                ActivityEvent.event_type == "paid_pause_auto_resumed",
            )
        )
        == 1
    )


def test_paid_pause_rejects_requests_after_daily_balance_is_used(tracking_context):
    db, device = tracking_context
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=datetime.now(UTC) - timedelta(minutes=5)),
    )
    balance = db.scalar(
        select(PauseBalance).where(
            PauseBalance.employee_id == device.employee_id,
            PauseBalance.work_date == datetime.now(UTC).date(),
        )
    )
    assert balance is not None
    balance.used_seconds = 10 * 60
    db.commit()

    with pytest.raises(ApiError) as error:
        start_paid_pause(
            db,
            device=device,
            session_id=UUID(started["session"]["id"]),
            payload=PauseStartRequest(requested_minutes=1, idempotency_key="pause-exhausted"),
        )

    assert error.value.code == "PAUSE_BALANCE_EXHAUSTED"


def test_paid_pause_manual_resume_stays_resumed_and_uses_elapsed_time(tracking_context):
    db, device = tracking_context
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=datetime.now(UTC) - timedelta(minutes=5)),
    )
    session_id = UUID(started["session"]["id"])
    paused = start_paid_pause(
        db,
        device=device,
        session_id=session_id,
        payload=PauseStartRequest(requested_minutes=10, idempotency_key="manual-resume-test"),
    )
    pause_id = UUID(paused["pause"]["active_pause"]["id"])
    pause = db.get(PauseSession, pause_id)
    assert pause is not None
    pause.started_at = datetime.now(UTC) - timedelta(minutes=2)
    db.commit()

    resumed = resume_paid_pause(db, device=device, session_id=session_id)
    heartbeat = record_heartbeat(
        db,
        device=device,
        session_id=session_id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=datetime.now(UTC),
            status="active",
            active_seconds=5 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )
    db.refresh(pause)

    assert resumed["pause"]["active_pause"] is None
    assert heartbeat["pause"]["active_pause"] is None
    assert 119 <= pause.used_seconds <= 121
    assert resumed["pause"]["used_seconds"] == pause.used_seconds
    assert (
        db.scalar(
            select(func.count())
            .select_from(ActivityEvent)
            .where(
                ActivityEvent.session_id == session_id,
                ActivityEvent.event_type == "paid_pause_resumed",
            )
        )
        == 1
    )


def test_heartbeat_splits_normal_and_overtime_when_employee_is_eligible(tracking_context):
    db, device = tracking_context
    profile = EmployeeWorkProfile(
        company_id=device.company_id,
        employee_id=device.employee_id,
        shift_start=datetime.strptime("10:00", "%H:%M").time(),
        shift_end=datetime.strptime("18:00", "%H:%M").time(),
        required_daily_minutes=8 * 60,
        overtime_enabled=True,
    )
    db.add(profile)
    started_at = datetime(2026, 7, 21, 11, 0, tzinfo=UTC)
    heartbeat_at = datetime(2026, 7, 21, 19, 0, tzinfo=UTC)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=started_at),
    )
    db.commit()

    heartbeat = record_heartbeat(
        db,
        device=device,
        session_id=UUID(started["session"]["id"]),
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=heartbeat_at,
            status="active",
            active_seconds=8 * 60 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )

    overtime = db.scalar(
        select(OvertimeRecord).where(
            OvertimeRecord.work_session_id == UUID(started["session"]["id"])
        )
    )
    assert heartbeat["workday"]["normal_seconds"] == 7 * 60 * 60
    assert heartbeat["workday"]["extra_seconds"] == 60 * 60
    assert heartbeat["workday"]["extra_time_status"] == "pending_overtime"
    assert overtime is not None
    assert overtime.status == "pending"
    assert overtime.recorded_extra_seconds == 60 * 60


def test_time_before_and_after_shift_never_counts_as_normal_work(tracking_context):
    db, device = tracking_context
    profile = EmployeeWorkProfile(
        company_id=device.company_id,
        employee_id=device.employee_id,
        shift_start=datetime.strptime("10:00", "%H:%M").time(),
        shift_end=datetime.strptime("18:00", "%H:%M").time(),
        required_daily_minutes=8 * 60,
        overtime_enabled=False,
    )
    db.add(profile)
    started_at = datetime(2026, 7, 21, 9, 0, tzinfo=UTC)
    heartbeat_at = datetime(2026, 7, 21, 19, 0, tzinfo=UTC)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=started_at),
    )
    db.commit()

    heartbeat = record_heartbeat(
        db,
        device=device,
        session_id=UUID(started["session"]["id"]),
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=heartbeat_at,
            status="active",
            active_seconds=10 * 60 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )

    assert heartbeat["workday"]["normal_seconds"] == 8 * 60 * 60
    assert heartbeat["workday"]["extra_seconds"] == 2 * 60 * 60
    assert heartbeat["workday"]["extra_time_status"] == "recorded_not_counted"


def test_stale_active_counter_is_not_reclassified_as_overtime(tracking_context):
    db, device = tracking_context
    db.add(
        EmployeeWorkProfile(
            company_id=device.company_id,
            employee_id=device.employee_id,
            shift_start=datetime.strptime("10:00", "%H:%M").time(),
            shift_end=datetime.strptime("18:00", "%H:%M").time(),
            required_daily_minutes=8 * 60,
            overtime_enabled=False,
        )
    )
    started_at = datetime(2026, 7, 21, 12, 53, tzinfo=UTC)
    heartbeat_at = datetime(2026, 7, 21, 18, 20, tzinfo=UTC)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=started_at),
    )
    session_id = UUID(started["session"]["id"])
    record_heartbeat(
        db,
        device=device,
        session_id=session_id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=heartbeat_at,
            status="active",
            active_seconds=5 * 60 * 60 + 27 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )

    # Simulate a legacy client carrying nearly five hours from an earlier run.
    session = db.get(WorkSession, session_id)
    session.active_seconds = 10 * 60 * 60
    session.extra_seconds = 4 * 60 * 60 + 53 * 60
    db.add(session)
    db.commit()

    sync_session_time_buckets(db, session, at=heartbeat_at)
    db.commit()
    db.refresh(session)
    overtime = db.scalar(
        select(OvertimeRecord).where(OvertimeRecord.work_session_id == session_id)
    )

    assert session.normal_seconds == 5 * 60 * 60 + 7 * 60
    assert session.extra_seconds == 20 * 60
    assert overtime is not None
    assert overtime.recorded_extra_seconds == 20 * 60


def test_device_timezone_controls_shift_even_when_employee_profile_differs(
    tracking_context,
):
    db, device = tracking_context
    employee = db.get(Employee, device.employee_id)
    assert employee is not None
    employee.timezone = "Africa/Cairo"
    device.timezone = "Europe/London"
    device.timezone_source = "ip_geolocation"
    db.add(
        EmployeeWorkProfile(
            company_id=device.company_id,
            employee_id=device.employee_id,
            shift_start=datetime.strptime("10:00", "%H:%M").time(),
            shift_end=datetime.strptime("18:00", "%H:%M").time(),
            required_daily_minutes=8 * 60,
            overtime_enabled=False,
        )
    )
    # London is UTC+1 in July, so a 10:00-18:00 London shift is 09:00-17:00 UTC.
    started_at = datetime(2026, 7, 21, 9, 0, tzinfo=UTC)
    heartbeat_at = datetime(2026, 7, 21, 17, 0, tzinfo=UTC)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=started_at),
    )

    heartbeat = record_heartbeat(
        db,
        device=device,
        session_id=UUID(started["session"]["id"]),
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=heartbeat_at,
            status="active",
            active_seconds=8 * 60 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )

    assert heartbeat["session"]["timezone"] == "Europe/London"
    assert heartbeat["workday"]["normal_seconds"] == 8 * 60 * 60
    assert heartbeat["workday"]["extra_seconds"] == 0


def test_active_session_restarts_when_device_moves_to_another_timezone(
    tracking_context,
):
    db, device = tracking_context
    device.timezone = "Africa/Cairo"
    started_at = datetime(2026, 7, 21, 8, 0, tzinfo=UTC)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=started_at),
    )
    old_session_id = UUID(started["session"]["id"])

    device.timezone = "Europe/London"
    heartbeat_at = started_at + timedelta(hours=1)
    restarted = record_heartbeat(
        db,
        device=device,
        session_id=old_session_id,
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=heartbeat_at,
            status="active",
            active_seconds=60 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )

    old_session = db.get(WorkSession, old_session_id)
    assert old_session is not None
    assert restarted["restarted"] is True
    assert restarted["session"]["id"] != str(old_session_id)
    assert restarted["session"]["timezone"] == "Europe/London"
    assert old_session.timezone == "Africa/Cairo"
    assert old_session.ended_at is not None


def test_active_time_before_shift_is_extra_even_without_completed_shift_time(
    tracking_context,
):
    db, device = tracking_context
    db.add(
        EmployeeWorkProfile(
            company_id=device.company_id,
            employee_id=device.employee_id,
            shift_start=datetime.strptime("10:00", "%H:%M").time(),
            shift_end=datetime.strptime("18:00", "%H:%M").time(),
            required_daily_minutes=8 * 60,
            overtime_enabled=False,
        )
    )
    started_at = datetime(2026, 7, 21, 1, 0, tzinfo=UTC)
    heartbeat_at = datetime(2026, 7, 21, 2, 0, tzinfo=UTC)
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=started_at),
    )
    db.commit()

    heartbeat = record_heartbeat(
        db,
        device=device,
        session_id=UUID(started["session"]["id"]),
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=heartbeat_at,
            status="active",
            active_seconds=60 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )

    assert heartbeat["workday"]["normal_seconds"] == 0
    assert heartbeat["workday"]["extra_seconds"] == 60 * 60
    assert heartbeat["workday"]["extra_time_status"] == "recorded_not_counted"


def test_workday_totals_continue_across_restarted_sessions(tracking_context):
    db, device = tracking_context
    device.timezone = "Africa/Cairo"
    profile = EmployeeWorkProfile(
        company_id=device.company_id,
        employee_id=device.employee_id,
        shift_start=datetime.strptime("09:00", "%H:%M").time(),
        shift_end=datetime.strptime("17:00", "%H:%M").time(),
        required_daily_minutes=8 * 60,
        overtime_enabled=False,
    )
    db.add(profile)
    first_started_at = datetime(2026, 7, 21, 9, 0, tzinfo=UTC)
    first_ended_at = datetime(2026, 7, 21, 11, 0, tzinfo=UTC)
    first = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=first_started_at),
    )
    end_session(
        db,
        device=device,
        session_id=UUID(first["session"]["id"]),
        payload=SessionEndRequest(
            ended_at=first_ended_at,
            active_seconds=2 * 60 * 60,
            idle_seconds=0,
            reason="Application restarted",
        ),
    )
    first_session = db.get(WorkSession, UUID(first["session"]["id"]))
    first_session.timezone = "Asia/Riyadh"
    db.commit()
    second_started_at = datetime(2026, 7, 21, 12, 0, tzinfo=UTC)
    second = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=second_started_at),
    )

    heartbeat = record_heartbeat(
        db,
        device=device,
        session_id=UUID(second["session"]["id"]),
        payload=HeartbeatRequest(
            event_id=uuid4(),
            timestamp=second_started_at + timedelta(minutes=30),
            status="active",
            active_seconds=30 * 60,
            idle_seconds=0,
            agent_version="1.0.0",
        ),
    )

    assert heartbeat["workday"]["normal_seconds"] == 2 * 60 * 60 + 30 * 60
    assert heartbeat["workday"]["extra_seconds"] == 0


def test_offline_recovery_backdates_existing_session_idempotently(tracking_context):
    db, device = tracking_context
    original_started_at = datetime(2026, 7, 30, 8, 5, tzinfo=UTC)
    offline_started_at = original_started_at - timedelta(minutes=5)
    recovery_id = uuid4()
    started = start_or_get_session(
        db,
        device,
        SessionStartRequest(started_at=original_started_at),
    )

    recovered = start_or_get_session(
        db,
        device,
        SessionStartRequest(
            started_at=offline_started_at,
            offline_recovery=True,
            offline_recovery_id=recovery_id,
        ),
    )
    repeated = start_or_get_session(
        db,
        device,
        SessionStartRequest(
            started_at=offline_started_at,
            offline_recovery=True,
            offline_recovery_id=recovery_id,
        ),
    )

    session_id = UUID(started["session"]["id"])
    session = db.get(WorkSession, session_id)
    recovered_events = db.scalars(
        select(ActivityEvent).where(
            ActivityEvent.session_id == session_id,
            ActivityEvent.event_type == "session_started",
        )
    ).all()
    assert session is not None
    assert session.started_at.replace(tzinfo=UTC) == offline_started_at
    assert recovered["session"]["id"] == str(session_id)
    assert repeated["session"]["id"] == str(session_id)
    assert sum(
        event.payload.get("source") == "offline_recovery"
        for event in recovered_events
    ) == 1

    end_session(
        db,
        device=device,
        session_id=session_id,
        payload=SessionEndRequest(
            ended_at=offline_started_at + timedelta(minutes=30),
            active_seconds=25 * 60,
            idle_seconds=5 * 60,
            reason="Recovered offline segment ended",
        ),
    )
    retry_after_lost_response = start_or_get_session(
        db,
        device,
        SessionStartRequest(
            started_at=offline_started_at,
            offline_recovery=True,
            offline_recovery_id=recovery_id,
        ),
    )
    employee_sessions = db.scalars(
        select(WorkSession).where(
            WorkSession.employee_id == device.employee_id,
        )
    ).all()
    assert retry_after_lost_response["session"]["id"] == str(session_id)
    assert retry_after_lost_response["session"]["status"] == "ended"
    assert len(employee_sessions) == 1


def test_session_end_cannot_replace_newer_server_totals_with_stale_client_values(
    tracking_context,
):
    db, device = tracking_context
    session = WorkSession(
        company_id=device.company_id,
        employee_id=device.employee_id,
        device_id=device.id,
        started_at=datetime.now(UTC) - timedelta(minutes=20),
        status="active",
        active_seconds=600,
        idle_seconds=90,
    )
    db.add(session)
    db.commit()

    ended = end_session(
        db,
        device=device,
        session_id=session.id,
        payload=SessionEndRequest(
            event_id=uuid4(),
            ended_at=datetime.now(UTC),
            active_seconds=10,
            idle_seconds=5,
            reason="Client restarted during an application update",
        ),
    )["session"]

    assert ended["active_seconds"] == 600
    assert ended["idle_seconds"] == 90


def test_adjacent_work_sessions_keep_their_own_overtime_attribution(tracking_context):
    db, device = tracking_context
    # Friday is a scheduled day off. A manually restored interval next to
    # another session must remain attributable to its own immutable ledger row.
    db.add(EmployeeWorkProfile(
        company_id=device.company_id, employee_id=device.employee_id,
        shift_start=time(10), shift_end=time(18), required_daily_minutes=480,
        working_days=[0, 1, 2, 3, 5, 6], weekly_off_days=[4], break_rules=[],
    ))
    start = datetime(2026, 11, 27, 11, tzinfo=UTC)
    sessions = []
    for index in range(2):
        row = WorkSession(
            company_id=device.company_id, employee_id=device.employee_id,
            device_id=device.id, timezone="UTC", status="ended",
            started_at=start + timedelta(hours=index),
            ended_at=start + timedelta(hours=index + 1),
            active_seconds=3600, idle_seconds=0,
        )
        db.add(row)
        sessions.append(row)
    db.commit()
    timeline = build_workday_timeline(
        db, company_id=device.company_id, employee_id=device.employee_id,
        timezone_name="UTC", target_date=start.date(), now=start + timedelta(hours=2),
    )
    assert [(item["session_id"], item["duration_seconds"]) for item in timeline["intervals"]] == [
        (str(row.id), 3600) for row in sessions
    ]
    assert timeline["worked_seconds"] == 7200
    sync_session_time_buckets(db, sessions[-1], at=start + timedelta(hours=2))
    db.flush()
    records = {row.work_session_id: row.recorded_extra_seconds for row in db.scalars(select(OvertimeRecord))}
    assert records == {row.id: 3600 for row in sessions}
    assert [row.extra_seconds for row in sessions] == [3600, 3600]
