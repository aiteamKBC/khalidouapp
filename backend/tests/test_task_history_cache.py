"""Closed task idle is reused only after scoped fact/policy revision checks."""

from datetime import UTC, datetime, time, timedelta
import os
import sys
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from e2e_port_config import port_layout

from app.core.config import settings
from app.models import (
    ActivityEvent, AttendanceCorrection, AuditLog, LeaveRequest, TeamMember,
    TrackingSettings, WorkScheduleOverride, WorkSession,
)
from app.services import task_time
from app.services.task_history_cache import ClosedTaskIdleCache, closed_history_revision, closed_task_idle_cache
from test_task_metrics_batch import _prepare, _session
from test_team_authorization import team_client  # noqa: F401


@pytest.fixture
def history(team_client, monkeypatch):
    _, data = team_client
    clock = [datetime(2026, 12, 8, 12, tzinfo=UTC)]

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock[0] if tz else clock[0].replace(tzinfo=None)

    monkeypatch.setattr(task_time, "datetime", Clock)
    closed_task_idle_cache.clear()
    with data["session_factory"]() as db:
        employee = _prepare(db, data)
        start = datetime(2026, 12, 7, 10, tzinfo=UTC)

        def add_day(at):
            _session(db, data, employee, start=at, end=at + timedelta(minutes=20), active=600, idle=600,
                     transitions=[("idle_started", at + timedelta(minutes=10))])
            session = db.scalars(select(WorkSession).where(WorkSession.employee_id == employee.id,
                WorkSession.started_at == at)).one()
            for minute, active, idle in ((0, 0, 0), (20, 600, 600)):
                db.add(ActivityEvent(company_id=employee.company_id, employee_id=employee.id,
                    device_id=session.device_id, session_id=session.id, event_type="heartbeat",
                    event_timestamp=at + timedelta(minutes=minute), idempotency_key=str(uuid4()),
                    payload={"status": "idle" if idle else "active", "active_seconds": active,
                             "idle_seconds": idle, "agent_version": "2.0.20"}))
            db.commit()
            return session

        session = add_day(start)
        calls = []
        original = task_time.build_workday_timelines

        def observe(*args, **kwargs):
            calls.append([request[2] for request in kwargs["requests"]])
            return original(*args, **kwargs)

        monkeypatch.setattr(task_time, "build_workday_timelines", observe)

        def read(task_ids=None):
            return task_time.employee_task_time_totals(db, company_id=employee.company_id,
                employee_id=employee.id, task_ids=[data["task_a"].id] if task_ids is None else task_ids)

        yield db, data, employee, session, start, clock, calls, read, add_day
    closed_task_idle_cache.clear()


def idle(context):
    return context[7]()[context[1]["task_a"].id]["idle_seconds"]


def test_history_hit_preserves_oracle_and_uses_one_revision_query_without_frames(history):
    db, _, _, _, _, _, calls, _, _ = history
    assert idle(history) == 600
    assert len(calls) == 1
    sql = []
    def observe(_conn, _cursor, statement, *_args):
        sql.append(statement.lower())
    event.listen(db.bind, "before_cursor_execute", observe)
    try:
        assert idle(history) == 600
    finally:
        event.remove(db.bind, "before_cursor_execute", observe)
    assert len(calls) == 1
    assert len(sql) <= 7
    assert sum("union all" in query for query in sql) == 1
    assert not any("activity_events.payload" in query for query in sql)


def test_profile_change_invalidates_and_a_real_zero_remains_a_cache_hit(history):
    db, _, employee, _, _, _, calls, _, _ = history
    assert idle(history) == 600
    employee.work_profile.shift_start = time(11)
    db.commit()
    assert idle(history) == 0
    assert len(calls) == 2
    assert idle(history) == 0
    assert len(calls) == 2


def test_correction_insert_update_and_delete_invalidate_before_ttl(history):
    db, data, employee, _, start, _, calls, _, _ = history
    assert idle(history) == 600
    correction = AttendanceCorrection(company_id=employee.company_id, employee_id=employee.id,
        work_date=start.date(), corrected_end_at=start + timedelta(minutes=10), reason="Synthetic corrected departure",
        updated_by_admin_user_id=data["general_admin"].id)
    db.add(correction)
    db.commit()
    assert idle(history) == 0
    correction.corrected_end_at = start + timedelta(minutes=15)
    db.commit()
    assert idle(history) == 300
    db.delete(correction)
    db.commit()
    assert idle(history) == 600
    assert len(calls) == 4


def test_day_override_insert_update_delete_and_team_membership_invalidate(history):
    db, data, employee, _, start, _, calls, _, _ = history
    assert idle(history) == 600
    override = WorkScheduleOverride(company_id=employee.company_id, scope="team", team_id=data["team_a"].id,
        override_type="shift", effective_date=start.date(), permanent=False, shift_start=time(10, 15),
        shift_end=time(18), reason="Synthetic task history schedule", created_by_admin_user_id=data["general_admin"].id)
    db.add(override)
    db.commit()
    assert idle(history) == 300
    override.shift_start = time(11)
    db.commit()
    assert idle(history) == 0
    member = db.scalar(select(TeamMember).where(TeamMember.employee_id == employee.id,
                                              TeamMember.team_id == data["team_a"].id))
    member.status = "inactive"
    db.commit()
    assert idle(history) == 600
    member.status = "active"
    db.commit()
    assert idle(history) == 0
    db.delete(override)
    db.commit()
    assert idle(history) == 600
    assert len(calls) == 6


def test_profile_audit_insert_update_delete_changes_historical_idle(history):
    db, _, employee, _, start, _, calls, _, _ = history
    assert idle(history) == 600
    audit = AuditLog(company_id=employee.company_id, entity_type="employee_work_profile", entity_id=employee.id,
        action="updated", created_at=start + timedelta(days=1),
        details={"old": {"shift_start": "10:15"}, "new": {"shift_start": "10:00"}})
    db.add(audit)
    db.commit()
    assert idle(history) == 300
    audit.details = {"old": {"shift_start": "11:00"}, "new": {"shift_start": "10:00"}}
    db.commit()
    assert idle(history) == 0
    db.delete(audit)
    db.commit()
    assert idle(history) == 600
    assert len(calls) == 4


def test_leave_and_timezone_changes_invalidate(history):
    db, _, employee, _, start, _, calls, _, _ = history
    assert idle(history) == 600
    leave = LeaveRequest(company_id=employee.company_id, employee_id=employee.id, start_date=start.date(),
                         end_date=start.date(), requested_days=1, status="approved")
    db.add(leave)
    db.commit()
    assert idle(history) == 0
    leave.status = "rejected"
    db.commit()
    assert idle(history) == 600
    employee.timezone = "Asia/Tokyo"
    db.commit()
    assert idle(history) == 0, "10:10UTC is outside the Tokyo10:00-18:00 shift"
    assert len(calls) == 4


def test_late_event_append_delete_session_facts_tracking_and_floor_invalidate(history, monkeypatch):
    db, _, employee, session, start, _, calls, _, _ = history
    assert idle(history) == 600
    late = ActivityEvent(company_id=employee.company_id, employee_id=employee.id, device_id=session.device_id,
        session_id=session.id, event_type="heartbeat", event_timestamp=start + timedelta(minutes=15),
        created_at=start + timedelta(days=1), idempotency_key=str(uuid4()),
        payload={"status": "idle", "active_seconds": 600, "idle_seconds": 300, "agent_version": "2.0.20"})
    db.add(late)
    db.commit()
    assert idle(history) == 600
    db.delete(late)
    db.commit()
    assert idle(history) == 600
    session.active_seconds += 1
    db.commit()
    assert idle(history) == 600
    tracking = db.scalar(select(TrackingSettings).where(TrackingSettings.company_id == employee.company_id))
    tracking.offline_threshold_minutes = 2
    db.commit()
    assert idle(history) == 600
    monkeypatch.setattr(settings, "required_agent_version", "2.0.21")
    assert idle(history) == 0, "known unsupported counters cannot prove the20-minute heartbeat gap"
    assert len(calls) == 6


def test_current_day_is_always_canonical_even_when_history_is_a_hit(history):
    _, _, _, _, start, _, calls, _, add_day = history
    add_day(start + timedelta(days=1))
    assert idle(history) == 1200
    assert idle(history) == 1200
    assert idle(history) == 1200
    assert calls == [[start.date(), (start + timedelta(days=1)).date()],
                     [(start + timedelta(days=1)).date()], [(start + timedelta(days=1)).date()]]


def test_open_overlap_prevents_history_caching(history):
    db, _, _, session, _, _, calls, _, _ = history
    assert idle(history) == 600
    session.ended_at = None
    session.status = "idle"
    db.commit()
    assert idle(history) == 600
    assert idle(history) == 600
    assert len(calls) == 3


def test_day_rollover_and_requested_task_scope_invalidate(history):
    _, data, _, _, _, clock, calls, read, _ = history
    assert idle(history) == 600
    assert read([data["task_a"].id, data["task_b"].id])[data["task_a"].id]["idle_seconds"] == 600
    clock[0] += timedelta(days=1)
    assert idle(history) == 600
    assert len(calls) == 3


@pytest.mark.parametrize("gap_days,expected_revision_reads", [(365, 2), (366, 0), (7305, 0)],
                         ids=["366-calendar-days", "367-calendar-days", "twenty-years-apart"])
def test_sparse_idle_days_cannot_expand_the_revision_window_beyond_366_calendar_days(
    history, monkeypatch, gap_days, expected_revision_reads,
):
    _, _, _, _, start, _, calls, _, add_day = history
    earlier = start - timedelta(days=gap_days)
    add_day(earlier)
    reads = []
    original = task_time.closed_history_revision

    def bounded_revision(*args, **kwargs):
        reads.append(True)
        assert expected_revision_reads, "sparse wide history must use canonical month batches without a revision-window read"
        return original(*args, **kwargs)

    monkeypatch.setattr(task_time, "closed_history_revision", bounded_revision)
    assert idle(history) == 1200, "each independently specified day has ten minutes of in-shift idle"
    assert len(reads) == expected_revision_reads
    assert calls == [[earlier.date()], [start.date()]]


def test_revision_change_during_build_is_not_published(history, monkeypatch):
    db, _, employee, _, _, _, calls, _, _ = history
    original = task_time.closed_history_revision
    revisions = []

    def read_revision(*args, **kwargs):
        if revisions:
            employee.work_profile.shift_start = time(11)
            db.commit()
        result = original(*args, **kwargs)
        revisions.append(result)
        return result

    monkeypatch.setattr(task_time, "closed_history_revision", read_revision)
    assert idle(history) == 600
    assert len(closed_task_idle_cache) == 0
    monkeypatch.setattr(task_time, "closed_history_revision", original)
    assert idle(history) == 0
    assert len(calls) == 2


def test_failed_database_revision_never_serves_an_existing_entry(history, monkeypatch):
    assert idle(history) == 600
    def unavailable(*args, **kwargs):
        raise RuntimeError("synthetic revision read failure")
    monkeypatch.setattr(task_time, "closed_history_revision", unavailable)
    with pytest.raises(RuntimeError, match="revision read failure"):
        idle(history)


def test_dirty_inputs_bypass_cache_and_are_not_discarded(history):
    db, _, employee, _, _, _, calls, _, _ = history
    assert idle(history) == 600
    employee.work_profile.shift_start = time(11)
    assert idle(history) == 0
    assert employee.work_profile.shift_start == time(11)
    db.rollback()
    assert idle(history) == 600
    assert len(calls) == 2


@pytest.mark.parametrize("change,expected", [("profile", 0), ("partial_profile", 0), ("correction", 600), ("other_session", 900)])
def test_history_hit_refreshes_stale_live_policy_correction_and_other_task_instances(history, change, expected):
    db, data, employee, _, start, _, calls, read, add_day = history
    today_start = start + timedelta(days=1)
    current = add_day(today_start)
    profile = employee.work_profile
    correction = other = None
    if change == "correction":
        correction = AttendanceCorrection(company_id=employee.company_id, employee_id=employee.id,
            work_date=today_start.date(), excluded_intervals=[], reason="Synthetic live correction",
            updated_by_admin_user_id=data["general_admin"].id)
        db.add(correction)
    elif change == "other_session":
        other = WorkSession(company_id=employee.company_id, employee_id=employee.id, device_id=current.device_id,
            task_id=data["task_b"].id, project_id=data["project_b"].id, timezone="UTC",
            started_at=today_start + timedelta(minutes=10), ended_at=today_start + timedelta(minutes=20),
            status="ended", active_seconds=600, idle_seconds=0)
        db.add(other)
    db.commit()
    assert idle(history) == (600 if change == "other_session" else 1200)
    if change == "partial_profile":
        db.expire(profile, ["company_id", "employee_id"])
    # Keep strong references so the first Session demonstrably retains old
    # objects while a different request updates and warms the history revision.
    with data["session_factory"]() as writer:
        if change in {"profile", "partial_profile"}:
            replacement = writer.get(type(profile), profile.id)
            replacement.shift_start = time(11)
        elif change == "correction":
            replacement = writer.get(AttendanceCorrection, correction.id)
            replacement.corrected_end_at = today_start + timedelta(minutes=10)
        else:
            replacement = writer.get(WorkSession, other.id)
            replacement.ended_at = today_start + timedelta(minutes=15)
            replacement.active_seconds = 300
        writer.commit()
        warmed = task_time.employee_task_time_totals(writer, company_id=employee.company_id,
            employee_id=employee.id, task_ids=[data["task_a"].id])
        assert warmed[data["task_a"].id]["idle_seconds"] == expected
    assert idle(history) == expected
    assert calls[-1] == [today_start.date()], "the hit must rebuild only its live portion with refreshed inputs"
    assert read()[data["task_a"].id]["idle_seconds"] == expected


def test_transient_audited_correction_insert_delete_cannot_publish_a_poisoned_history(history, monkeypatch):
    db, data, employee, _, start, _, _, _, _ = history
    original = task_time._canonical_idle_by_day

    def transient(*args, **kwargs):
        correction = AttendanceCorrection(company_id=employee.company_id, employee_id=employee.id,
            work_date=start.date(), corrected_end_at=start + timedelta(minutes=10), reason="Synthetic concurrent correction",
            updated_by_admin_user_id=data["general_admin"].id)
        db.add(correction)
        db.add(AuditLog(company_id=employee.company_id, action="attendance_correction_saved",
                        entity_type="attendance_correction", entity_id=employee.id))
        db.commit()
        result = original(*args, **kwargs)
        db.delete(correction)
        db.add(AuditLog(company_id=employee.company_id, action="attendance_correction_removed",
                        entity_type="attendance_correction", entity_id=employee.id))
        db.commit()
        return result

    monkeypatch.setattr(task_time, "_canonical_idle_by_day", transient)
    assert idle(history) == 0, "this read observed the temporary correction"
    assert len(closed_task_idle_cache) == 0, "the final revision must prevent publishing its transient result"
    monkeypatch.setattr(task_time, "_canonical_idle_by_day", original)
    assert idle(history) == 600


def test_transient_leave_status_reversion_cannot_publish_a_poisoned_history(history, monkeypatch):
    db, _, employee, _, start, _, _, _, _ = history
    leave = LeaveRequest(company_id=employee.company_id, employee_id=employee.id, start_date=start.date(),
                         end_date=start.date(), requested_days=1, status="pending")
    db.add(leave)
    db.commit()
    original = task_time._canonical_idle_by_day

    def transient(*args, **kwargs):
        leave.status = "approved"
        db.commit()
        result = original(*args, **kwargs)
        leave.status = "pending"
        db.commit()
        return result

    monkeypatch.setattr(task_time, "_canonical_idle_by_day", transient)
    assert idle(history) == 0
    assert len(closed_task_idle_cache) == 0
    monkeypatch.setattr(task_time, "_canonical_idle_by_day", original)
    assert idle(history) == 600


def test_legacy_event_metadata_does_not_escape_its_owned_session_revision(history):
    db, data, employee, session, start, _, calls, _, _ = history
    assert idle(history) == 600
    db.add(ActivityEvent(company_id=employee.company_id, employee_id=data["employee_b"].id,
        device_id=session.device_id, session_id=session.id, event_type="heartbeat",
        event_timestamp=start + timedelta(minutes=15), idempotency_key=str(uuid4()),
        payload={"status": "idle", "active_seconds": 600, "idle_seconds": 300, "agent_version": "2.0.20"}))
    db.commit()
    assert idle(history) == 600
    assert len(calls) == 2


def test_identical_ids_and_facts_on_a_different_engine_do_not_share_history(history):
    db, data, employee, _, _, _, calls, _, _ = history
    assert idle(history) == 600
    db.commit()
    clone = create_engine("sqlite:///:memory:")
    source, target = db.bind.raw_connection(), clone.raw_connection()
    try:
        source.driver_connection.backup(target.driver_connection)
    finally:
        source.close()
        target.close()
    try:
        with Session(clone, autoflush=False, expire_on_commit=False) as second:
            actual = task_time.employee_task_time_totals(second, company_id=employee.company_id,
                employee_id=employee.id, task_ids=[data["task_a"].id])
            assert actual[data["task_a"].id]["idle_seconds"] == 600
        assert len(calls) == 2, "identical fixture IDs/revisions must not hit another database's result"
    finally:
        clone.dispose()


def test_numeric_cache_bounds_lru_ttl_revision_zero_and_mutation_isolation():
    cache = ClosedTaskIdleCache(max_entries=2, max_tasks=1, ttl_seconds=10)
    task = uuid4()
    cache.put("a", "r1", {task: 0}, at=0)
    cache.put("b", "r1", {task: 1}, at=0)
    value = cache.get("a", "r1", at=1)
    assert value == {task: 0}
    value[task] = 999
    assert cache.get("a", "r1", at=1) == {task: 0}
    cache.put("c", "r1", {task: 2}, at=1)
    assert len(cache) == 2
    assert cache.get("b", "r1", at=1) is None
    assert cache.get("a", "r2", at=1) is None
    assert cache.get("c", "r1", at=11) is None
    cache.put("large", "r1", {task: 0, uuid4(): 1}, at=1)
    assert len(cache) == 0


def test_postgres_revision_expression_is_read_only_and_stable():
    configured = os.environ.get("KHALIDUO_TIME_TEST_DATABASE_URL")
    if not configured:
        pytest.skip("PostgreSQL revision contract requires the disposable test database")
    url = make_url(configured)
    assert url.host == "127.0.0.1" and url.port == port_layout()["db"]
    assert url.database.startswith("khaliduo_time_test_")
    engine = create_engine(url)
    try:
        with Session(engine) as db:
            kwargs = dict(company_id=uuid4(), employee_id=uuid4(),
                window_start=datetime(2026, 12, 7, tzinfo=UTC), window_end=datetime(2026, 12, 8, tzinfo=UTC),
                today_start=datetime(2026, 12, 9, tzinfo=UTC))
            first = closed_history_revision(db, **kwargs)
            assert first.cacheable
            assert closed_history_revision(db, **kwargs) == first
    finally:
        engine.dispose()
