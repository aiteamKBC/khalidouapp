"""The narrower SQL read must preserve typed canonical time evidence."""

import copy
import json
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import JSON, create_engine, literal, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from e2e_port_config import port_layout

from app.database.base import Base
from app.models import ActivityEvent, Company, Device, Employee, WorkSession
from app.services import activity_timeline
from app.services.heartbeat_evidence import HEARTBEAT_EVIDENCE_FIELDS, heartbeat_evidence_payload


@pytest.fixture(params=["sqlite", "postgresql"])
def projection_engine(request):
    if request.param == "sqlite":
        engine = create_engine("sqlite:///:memory:")
    else:
        configured = os.environ.get("KHALIDUO_TIME_TEST_DATABASE_URL")
        if not configured:
            pytest.skip("PostgreSQL projection contract requires the disposable test database")
        url = make_url(configured)
        assert url.host == "127.0.0.1" and url.port == port_layout()["db"]
        assert url.database.startswith("khaliduo_time_test_")
        engine = create_engine(url)
    try:
        yield engine
    finally:
        engine.dispose()


def project(engine, value):
    # No schema/data writes are needed for the PostgreSQL type contract.
    with engine.connect() as connection:
        return connection.scalar(select(heartbeat_evidence_payload(literal(value, type_=JSON))))


def assert_same_json(actual, expected):
    assert type(actual) is type(expected)
    assert actual == expected
    if isinstance(expected, dict):
        for key, value in expected.items():
            assert_same_json(actual[key], value)
    elif isinstance(expected, list):
        for actual_value, expected_value in zip(actual, expected, strict=True):
            assert_same_json(actual_value, expected_value)


PAYLOADS = [
    None, True, False, 0, 12.5, "legacy value", [1, False, {"active_seconds": 20}],
    {},
    {"active_seconds": None, "idle_seconds": None},
    {"active_seconds": True, "idle_seconds": False, "status": 1, "agent_version": 2},
    {"active_seconds": "60", "idle_seconds": 3.25, "status": ["active"]},
    {"state_snapshot": None, "input_integrity": None},
    {"state_snapshot": "bad", "input_integrity": []},
    {"state_snapshot": {"schema_version": True, "screen_locked": 1}},
    {"state_snapshot": {"schema_version": 1, "session_id": str(uuid4()),
                        "manual_pause_active": False, "screen_locked": True, "system_sleeping": False}},
    {"input_integrity": {"sensor_available": True, "sensor": "windows_low_level_input",
                         "real_mouse_events": 1, "real_keyboard_events": 0}},
    {"input_integrity": {"sensor_available": "true", "sensor": False,
                         "real_mouse_events": "0", "real_keyboard_events": None}},
    {"observation_run_id": str(uuid4()), "observed_idle_seconds": 120,
     "active_seconds": 60, "idle_seconds": 0, "agent_version": "2.0.20", "status": "active"},
]


@pytest.mark.parametrize("payload", PAYLOADS)
def test_projection_preserves_json_value_types_and_legacy_shapes(projection_engine, payload):
    original = copy.deepcopy(payload)
    projected = project(projection_engine, payload)
    expected = {key: payload.get(key) for key in HEARTBEAT_EVIDENCE_FIELDS} if isinstance(payload, dict) else payload
    assert_same_json(projected, expected)
    assert payload == original


def realistic_payload():
    return {
        "event_id": str(uuid4()), "timestamp": "2026-12-12T12:00:00Z",
        "status": "active", "active_seconds": 7200, "idle_seconds": 300,
        "agent_version": "2.0.20", "mac_address": "00:00:00:00:00:00", "timezone": "Africa/Cairo",
        "observation_run_id": str(uuid4()), "observed_idle_seconds": 300,
        "state_snapshot": {"schema_version": 1, "session_id": str(uuid4()),
                           "manual_pause_active": False, "screen_locked": False, "system_sleeping": False},
        "input_integrity": {"sensor": "windows_low_level_input", "sensor_available": True,
                            "observed_seconds": 10, "real_mouse_events": 4, "real_keyboard_events": 2,
                            "injected_mouse_events": 0, "injected_keyboard_events": 0},
        "sync_health": {"database_ready": True, "pending_events": 2, "pending_screenshots": 0,
                        "pending_sessions": 0, "retained_records": 12,
                        "screenshot_cleanup": {"retention_days": 30, "checked_at": "2026-12-12T11:59:00Z",
                                               "removed_screenshots": 5, "removed_bytes": 950000,
                                               "removed_queue_rows": 0, "failures": 0,
                                               "unknown_age": 0, "complete": True}},
    }


def test_projection_reduces_realistic_checkpoint_bytes_without_changing_evidence(projection_engine):
    source = realistic_payload()
    projected = project(projection_engine, source)
    size = lambda value: len(json.dumps(value, separators=(",", ":")).encode("utf-8"))
    assert size(projected) < size(source) * 0.7
    assert projected["state_snapshot"] == source["state_snapshot"]
    assert projected["input_integrity"] == source["input_integrity"]
    assert "sync_health" not in projected


@pytest.fixture
def evidence_context():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine, autoflush=False, expire_on_commit=False) as db:
        company = Company(name="Projection company", status="active")
        db.add(company)
        db.flush()
        employee = Employee(company_id=company.id, name="Projection employee", email="projection@example.invalid",
                            employee_code="PROJECTION", timezone="UTC", status="active")
        db.add(employee)
        db.flush()
        device = Device(company_id=company.id, employee_id=employee.id, device_name="Projection device",
                        installation_id=str(uuid4()), operating_system="Synthetic", agent_version="2.0.20", status="active")
        db.add(device)
        db.commit()
        yield db, employee, device
    engine.dispose()


@pytest.mark.parametrize("snapshots", [False, True], ids=["legacy", "typed"])
def test_single_and_batch_readers_match_full_payload_and_independent_time_oracle(evidence_context, monkeypatch, snapshots):
    db, employee, device = evidence_context
    start = datetime(2026, 12, 7, 10, tzinfo=UTC)
    end = start + timedelta(minutes=15)
    session = WorkSession(company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
                          timezone="UTC", started_at=start, ended_at=end, status="ended",
                          active_seconds=600, idle_seconds=300)
    db.add(session)
    db.flush()
    original = {}

    def add(kind, minute, payload):
        event = ActivityEvent(company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
                              session_id=session.id, event_type=kind,
                              event_timestamp=start + timedelta(minutes=minute),
                              created_at=start + timedelta(minutes=minute),
                              payload=payload, idempotency_key=str(uuid4()))
        db.add(event)
        db.flush()
        original[event.id] = copy.deepcopy(payload)

    add("session_started", 0, {})
    add("idle_started", 5, {"active_seconds": 300, "counter_session_id": str(session.id)})
    add("idle_ended", 10, {"active_seconds": 300, "counter_session_id": str(session.id)})
    for minute in range(16):
        source = realistic_payload()
        source.update(status="idle" if 5 <= minute < 10 else "active",
                      active_seconds=min(minute, 5) * 60 + max(0, minute - 10) * 60,
                      idle_seconds=min(5, max(0, minute - 5)) * 60,
                      observation_run_id="stable-run", observed_idle_seconds=min(5, max(0, minute - 5)) * 60)
        if snapshots:
            source["state_snapshot"]["session_id"] = str(session.id)
        else:
            source.pop("state_snapshot")
        add("heartbeat", minute, source)
    add("session_ended", 15, {})
    db.commit()

    def single():
        return activity_timeline.build_workday_timeline(db, company_id=employee.company_id,
            employee_id=employee.id, device_id=device.id, timezone_name="UTC", target_date=start.date(), now=end)

    def batch():
        return activity_timeline.build_workday_timelines(db, company_id=employee.company_id,
            device_id=device.id, requests=[(employee.id, "UTC", start.date())], now=end)[(employee.id, start.date())]

    projected_single, projected_batch = single(), batch()
    with monkeypatch.context() as raw:
        raw.setattr(activity_timeline, "heartbeat_evidence_payload", lambda value: value)
        assert single() == projected_single
        assert batch() == projected_batch
    assert projected_single == projected_batch
    assert projected_single["worked_seconds"] == 600
    assert projected_single["idle_seconds"] == 300
    assert projected_single["untracked_seconds"] == 0
    # Selecting a projected expression must not overwrite mapped ledger data.
    db.expire_all()
    assert {event.id: event.payload for event in db.scalars(select(ActivityEvent))} == original


@pytest.mark.parametrize("previous_run,next_run,expected_gap", [("same", "same", 0), ("old", "new", 600)])
def test_projection_preserves_restart_and_observed_idle_gap_proof(projection_engine, previous_run, next_run, expected_gap):
    start = datetime(2026, 12, 7, 10, tzinfo=UTC)
    previous = {"status": "idle", "active_seconds": 300, "idle_seconds": 0,
                "observed_idle_seconds": 0, "observation_run_id": previous_run, "agent_version": "2.0.20"}
    following = {**previous, "observed_idle_seconds": 600, "observation_run_id": next_run}
    frames = [(start, previous), (start + timedelta(minutes=10), following)]
    projected = [(at, project(projection_engine, value)) for at, value in frames]
    args = {"freshness_limit": timedelta(minutes=3)}
    gaps = activity_timeline._offline_gaps(projected, **args)
    assert gaps == activity_timeline._offline_gaps(frames, **args)
    assert sum(int((right - left).total_seconds()) for left, right in gaps) == expected_gap


@pytest.mark.parametrize("flag,expected_kind,expected_source", [
    ("screen_locked", "locked", "activity"),
    ("system_sleeping", "sleeping", "activity"),
    ("manual_pause_active", "idle", "manual_pause"),
])
def test_projection_preserves_independent_startup_power_and_pause_flags(projection_engine, flag, expected_kind, expected_source):
    start = datetime(2026, 12, 7, 10, tzinfo=UTC)
    session_id = uuid4()
    snapshot = {"schema_version": 1, "session_id": str(session_id),
                "manual_pause_active": False, "screen_locked": False, "system_sleeping": False}
    first = {"status": "idle", "active_seconds": 0, "idle_seconds": 0, "agent_version": "2.0.20",
             "state_snapshot": {**snapshot, flag: True}}
    resumed = {**first, "status": "active", "state_snapshot": snapshot}
    frames = [(start, first), (start + timedelta(minutes=1), resumed)]
    projected = [(at, project(projection_engine, value)) for at, value in frames]
    args = {"session_id": session_id, "session_started_at": start,
            "freshness_limit": timedelta(minutes=3), "trusted_counter_min_version": "2.0.11"}
    transitions = activity_timeline._timeline_transitions([], projected, **args)
    assert transitions == activity_timeline._timeline_transitions([], frames, **args)
    assert transitions == [(start, expected_kind, expected_source, False),
                           (start + timedelta(minutes=1), "worked", "activity", False)]
