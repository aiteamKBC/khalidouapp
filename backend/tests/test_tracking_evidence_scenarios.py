"""A workday oracle independent of the production projection/state machine.

The expected seconds come only from an employee's specified actions. Transport
faults remove notifications or delay receipts, never change what the person did.
These are checkpoint/projection tests, not claims of physical Windows sleep.
"""
from collections import Counter
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database.base import Base
from app.models import ActivityEvent, Company, Device, Employee, WorkSession
from app.services.activity_timeline import build_workday_timeline, build_workday_timelines


@pytest.fixture
def evidence_context():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine, autoflush=False, expire_on_commit=False) as db:
        company = Company(name="Independent scenario company", status="active")
        db.add(company); db.flush()
        employee = Employee(company_id=company.id, name="Scenario employee", email=f"{uuid4()}@example.invalid",
                            employee_code=str(uuid4()), timezone="UTC", status="active")
        db.add(employee); db.flush()
        device = Device(company_id=company.id, employee_id=employee.id, device_name="Isolated scenario",
                        installation_id=str(uuid4()), operating_system="Synthetic checkpoint model",
                        agent_version="2.0.11", status="active")
        db.add(device); db.commit()
        yield db, employee, device
    engine.dispose()


ACTIONS = [("worked", 120), ("idle", 30), ("worked", 120), ("locked", 15),
           ("worked", 90), ("sleeping", 15), ("worked", 90)]
START_EVENTS = {"idle": "idle_started", "locked": "screen_locked", "sleeping": "system_suspended",
                "manual": "manual_pause_started"}
END_EVENTS = {"idle": "idle_ended", "locked": "screen_unlocked", "sleeping": "system_resumed",
              "manual": "manual_pause_ended"}


def scenario(db, employee, device, *, actions=ACTIONS, lost=(), snapshots=False, delayed=False,
             start_offset=0, manual_window=None, lock_window=None, sleep_window=None):
    """Build accepted evidence and a separate, per-minute action-only oracle."""
    start = datetime(2026, 11, 2, 9, tzinfo=UTC) + timedelta(minutes=start_offset)
    truth = [kind for kind, minutes in actions for _ in range(minutes)]
    end = start + timedelta(minutes=len(truth))
    expected = Counter(truth)
    session = WorkSession(company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
                          timezone="UTC", started_at=start, ended_at=end, status="ended",
                          active_seconds=expected["worked"] * 60, idle_seconds=expected["idle"] * 60)
    db.add(session); db.flush()
    original = []

    def add(kind, minute, payload):
        if kind in lost:
            return
        event = ActivityEvent(company_id=employee.company_id, employee_id=employee.id, device_id=device.id,
            session_id=session.id, event_type=kind, event_timestamp=start + timedelta(minutes=minute),
            created_at=start + timedelta(minutes=minute, days=2 if delayed else 0),
            payload=payload, idempotency_key=str(uuid4()))
        db.add(event); original.append(event)

    add("session_started", 0, {})
    previous_flags = dict.fromkeys(START_EVENTS, False)
    active = idle = 0
    for minute in range(len(truth) + 1):
        state = truth[minute] if minute < len(truth) else "worked"
        flags = {"idle": state == "idle", "manual": state == "manual", "locked": state == "locked",
                 "sleeping": state == "sleeping"}
        for key, window in [("manual", manual_window), ("locked", lock_window), ("sleeping", sleep_window)]:
            if window is not None: flags[key] = window[0] <= minute < window[1]
        for flag in flags:
            if flags[flag] != previous_flags[flag]:
                add(START_EVENTS[flag] if flags[flag] else END_EVENTS[flag], minute,
                    {"status": "idle" if state == "manual" else "active" if state == "worked" else state})
        status = "active" if state == "worked" else "idle" if state == "manual" else state
        payload = {"status": status, "active_seconds": active, "idle_seconds": idle,
            "agent_version": "2.0.11", "input_integrity": {"sensor": "windows_low_level_input",
            "sensor_available": True, "observed_seconds": 60,
            "real_mouse_events": int(state == "worked"), "real_keyboard_events": 0,
            "injected_mouse_events": 0, "injected_keyboard_events": 0}}
        if snapshots:
            payload["state_snapshot"] = {"schema_version": 1, "session_id": str(session.id),
                "manual_pause_active": flags["manual"], "screen_locked": flags["locked"],
                "system_sleeping": flags["sleeping"]}
        add("heartbeat", minute, payload)
        if state == "worked": active += 60
        if state == "idle": idle += 60
        previous_flags = flags
    add("session_ended", len(truth), {})
    db.commit()
    return session, start, end, expected, [(e.id, e.event_type, e.event_timestamp, e.payload) for e in original]


AUTO_FAULTS = [(), ("idle_started",), ("idle_ended",), ("idle_started", "idle_ended"),
               ("screen_locked",), ("screen_unlocked",), ("screen_locked", "screen_unlocked"),
               ("system_suspended",), ("system_resumed",), ("system_suspended", "system_resumed"),
               tuple(START_EVENTS[k] for k in ["idle", "locked", "sleeping"]),
               tuple(END_EVENTS[k] for k in ["idle", "locked", "sleeping"])]


@pytest.mark.parametrize("lost", AUTO_FAULTS, ids=lambda value: "+".join(value) or "complete")
@pytest.mark.parametrize("delayed", [False, True], ids=["online", "late-offline-receipt"])
def test_employee_day_matches_independent_oracle_when_notifications_are_lost(evidence_context, lost, delayed):
    db, employee, device = evidence_context
    session, start, end, expected, original = scenario(db, employee, device, lost=lost, delayed=delayed)
    timeline = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
                                     timezone_name="UTC", target_date=start.date(), now=end)
    batch = build_workday_timelines(db, company_id=employee.company_id,
                                   requests=[(employee.id, "UTC", start.date())], now=end)
    assert batch[(employee.id, start.date())] == timeline
    for kind in ["worked", "idle", "locked", "sleeping"]:
        assert timeline[kind + "_seconds"] == expected[kind] * 60, (lost, kind, timeline)
    assert timeline["untracked_seconds"] == 0
    assert sum(timeline[kind + "_seconds"] for kind in ["worked", "idle", "locked", "sleeping"]) == 8 * 3600
    stored = db.scalars(select(ActivityEvent).where(ActivityEvent.session_id == session.id)
                        .order_by(ActivityEvent.event_timestamp, ActivityEvent.created_at)).all()
    assert {e.id for e in stored} == {e[0] for e in original}, "projection may not invent ledger events"


def test_two_missing_transitions_between_frames_are_reported_as_unlocated_evidence(evidence_context):
    db, employee, device = evidence_context
    session, start, end, _, _ = scenario(db, employee, device, actions=[("worked", 4)], snapshots=True)
    # A 15-second pause and return both happened between captures, and both
    # notifications are lost. End-state flags cannot locate those boundaries.
    for event in db.scalars(select(ActivityEvent).where(ActivityEvent.session_id == session.id,
            ActivityEvent.event_type == "heartbeat", ActivityEvent.event_timestamp >= start + timedelta(minutes=1))):
        event.payload = {**event.payload, "active_seconds": event.payload["active_seconds"] - 15}
    db.commit()
    timeline = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
                                     timezone_name="UTC", target_date=start.date(), now=end)
    assert any(i["code"] == "unresolved_checkpoint_interval" for i in timeline["evidence_issues"])


@pytest.mark.parametrize("state", ["idle", "locked", "sleeping", "manual"])
def test_task_switch_without_start_notification_still_reconciles_full_state(evidence_context, state):
    db, employee, device = evidence_context
    session, start, end, _, _ = scenario(db, employee, device,
        actions=[("worked", 120), (state, 45), ("worked", 315)], snapshots=True,
        lost=(START_EVENTS[state], END_EVENTS[state]))
    started = db.scalar(select(ActivityEvent).where(ActivityEvent.session_id == session.id,
        ActivityEvent.event_type == "session_started"))
    db.delete(started)
    db.commit()
    timeline = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
                                     timezone_name="UTC", target_date=start.date(), now=end)
    assert timeline["worked_seconds"] == 435 * 60
    assert sum(i["duration_seconds"] for i in timeline["intervals"] if i["type"] != "worked") == 45 * 60


@pytest.mark.parametrize("state", ["locked", "sleeping", "manual"])
def test_startup_already_nonworking_does_not_invent_work_before_the_first_capture(evidence_context, state):
    db, employee, device = evidence_context
    session, start, end, _, _ = scenario(db, employee, device, actions=[(state, 5)],
        snapshots=True, lost=(START_EVENTS[state],))
    first = db.scalar(select(ActivityEvent).where(ActivityEvent.session_id == session.id,
        ActivityEvent.event_type == "heartbeat", ActivityEvent.event_timestamp == start))
    db.delete(first)  # The first real heartbeat arrives one minute after start.
    db.commit()
    timeline = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
                                     timezone_name="UTC", target_date=start.date(), now=end)
    assert timeline["worked_seconds"] == 0
    assert sum(i["duration_seconds"] for i in timeline["intervals"] if i["type"] != "worked") == 300


@pytest.mark.parametrize("lost", [(), ("manual_pause_started",), ("manual_pause_ended",),
                                  ("manual_pause_started", "manual_pause_ended")])
def test_explicit_manual_intent_survives_missing_notification_with_full_checkpoints(evidence_context, lost):
    db, employee, device = evidence_context
    actions = [("worked", 120), ("manual", 45), ("worked", 315)]
    _, start, end, expected, _ = scenario(db, employee, device, actions=actions, lost=lost, snapshots=True)
    timeline = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
                                     timezone_name="UTC", target_date=start.date(), now=end)
    assert timeline["worked_seconds"] == expected["worked"] * 60
    manual_seconds = sum(item["duration_seconds"] for item in timeline["intervals"]
                         if item["source"] == "manual_pause")
    assert manual_seconds == 45 * 60


@pytest.mark.parametrize(("snapshots","lost"), [(False,()),(True,()),(True,("screen_unlocked",)),
                                              (True,("system_resumed",)),(True,("manual_pause_ended",))])
def test_manual_pause_is_not_work_when_lock_and_sleep_are_nested(evidence_context, snapshots, lost):
    db, employee, device = evidence_context
    actions = [("worked",120),("manual",15),("locked",15),("sleeping",15),
               ("locked",15),("manual",60),("worked",240)]
    _, start, end, _, _ = scenario(db,employee,device,actions=actions,lost=lost,snapshots=snapshots,
        manual_window=(120,240),lock_window=(135,180),sleep_window=(150,165))
    timeline=build_workday_timeline(db,company_id=employee.company_id,employee_id=employee.id,
        timezone_name="UTC",target_date=start.date(),now=end)
    assert timeline["worked_seconds"] == 360*60
    assert timeline["locked_seconds"] == 30*60
    assert timeline["sleeping_seconds"] == 15*60
    assert sum(i["duration_seconds"] for i in timeline["intervals"] if i["source"]=="manual_pause") == 75*60


def test_legacy_missing_manual_resume_is_reported_for_review_without_inventing_intent(evidence_context):
    db,employee,device=evidence_context
    _,start,end,_,_=scenario(db,employee,device,actions=[("worked",120),("manual",45),("worked",315)],
        lost=("manual_pause_ended",),snapshots=False)
    timeline=build_workday_timeline(db,company_id=employee.company_id,employee_id=employee.id,
        timezone_name="UTC",target_date=start.date(),now=end)
    assert timeline["worked_seconds"]==120*60
    assert any(issue["code"]=="manual_resume_not_proven" for issue in timeline["evidence_issues"])
    assert len([issue for issue in timeline["evidence_issues"] if issue["code"]=="manual_resume_not_proven"]) == 1


@pytest.mark.parametrize("state", ["locked", "sleeping", "manual"])
def test_known_nonworking_state_survives_a_frozen_process_without_heartbeats(evidence_context, state):
    db, employee, device = evidence_context
    session, start, end, _, _ = scenario(db, employee, device,
        actions=[("worked", 120), (state, 120), ("worked", 240)], snapshots=True)
    # Real sleep/locked processes can stop producing heartbeats. The precise
    # start and return facts are durable; silence is not a third kind of work.
    for event in db.scalars(select(ActivityEvent).where(ActivityEvent.session_id == session.id,
            ActivityEvent.event_type == "heartbeat",
            ActivityEvent.event_timestamp > start + timedelta(minutes=120),
            ActivityEvent.event_timestamp < start + timedelta(minutes=240))):
        db.delete(event)
    db.commit()
    timeline = build_workday_timeline(db, company_id=employee.company_id, employee_id=employee.id,
                                     timezone_name="UTC", target_date=start.date(), now=end)
    assert timeline["worked_seconds"] == 360 * 60
    if state == "manual":
        assert sum(i["duration_seconds"] for i in timeline["intervals"] if i["source"] == "manual_pause") == 120 * 60
    else:
        assert timeline[state + "_seconds"] == 120 * 60
    assert timeline["untracked_seconds"] == 0


@pytest.mark.parametrize("late", [0,1,14,15,16,20,60])
@pytest.mark.parametrize("lost", [(),("idle_started",),("idle_ended",),("idle_started","idle_ended")])
def test_paid_45_minute_breaks_and_15_minute_late_allowance_have_independent_expected_pay(evidence_context, late, lost):
    from datetime import time
    from itertools import groupby
    from app.models import EmployeeWorkProfile, FinancialPolicyPeriod
    from app.services.attendance import calculate_daily_attendance
    db,employee,device=evidence_context
    db.add(EmployeeWorkProfile(company_id=employee.company_id,employee_id=employee.id,
        shift_start=time(9),shift_end=time(17),working_days=list(range(7)),weekly_off_days=[],
        required_daily_minutes=480,late_grace_minutes=15,overtime_enabled=True,
        break_rules=[{"name":"Lunch","start_time":"12:00","end_time":"12:30","minutes":30,"paid":True},
                     {"name":"Tea","start_time":"15:00","end_time":"15:15","minutes":15,"paid":True}]))
    db.add(FinancialPolicyPeriod(company_id=employee.company_id,starts_on=datetime(2026,1,1).date()))
    db.commit()
    minute_states=["idle" if 180<=m<210 or 360<=m<375 else "worked" for m in range(late,480)]
    actions=[(kind,len(list(group))) for kind,group in groupby(minute_states)]
    _,start,end,_,_=scenario(db,employee,device,actions=actions,lost=lost,snapshots=True,start_offset=late)
    row,_=calculate_daily_attendance(db,employee=employee,work_date=start.date(),now=end,persist=False)
    assert row.normal_worked_seconds==(435-late)*60
    assert row.paid_break_seconds==45*60
    assert row.raw_late_seconds==late*60
    assert row.deductible_late_seconds==max(0,late-15)*60
    assert row.total_payable_seconds==(480-max(0,late-15))*60
    assert row.approved_overtime_seconds==0


@pytest.mark.parametrize("kind", ["idle","locked","sleeping","manual"])
@pytest.mark.parametrize("missing", ["start","end","both"])
def test_subminute_transitions_between_checkpoints_preserve_exact_work(evidence_context,kind,missing):
    db,employee,device=evidence_context
    start=datetime(2026,11,2,9,tzinfo=UTC);end=start+timedelta(seconds=600)
    session=WorkSession(company_id=employee.company_id,employee_id=employee.id,device_id=device.id,
        timezone="UTC",started_at=start,ended_at=end,status="ended",active_seconds=474,
        idle_seconds=126 if kind=="idle" else 0)
    db.add(session);db.flush()
    def event(name,second,payload):
        db.add(ActivityEvent(company_id=employee.company_id,employee_id=employee.id,device_id=device.id,
            session_id=session.id,event_type=name,event_timestamp=start+timedelta(seconds=second),
            payload=payload,idempotency_key=str(uuid4())))
    event("session_started",0,{})
    if missing not in {"start","both"}:event(START_EVENTS[kind],137,{})
    if missing not in {"end","both"}:event(END_EVENTS[kind],263,{})
    for second in range(0,601,60):
        resting=137<=second<263
        active=min(second,137)+max(0,second-263)
        idle=min(126,max(0,second-137)) if kind=="idle" else 0
        status="active" if not resting else "idle" if kind=="manual" else kind
        event("heartbeat",second,{"status":status,"active_seconds":active,"idle_seconds":idle,
            "agent_version":"2.0.11","state_snapshot":{"schema_version":1,"session_id":str(session.id),
            "manual_pause_active":resting and kind=="manual","screen_locked":resting and kind=="locked",
            "system_sleeping":resting and kind=="sleeping"}})
    event("session_ended",600,{})
    db.commit()
    timeline=build_workday_timeline(db,company_id=employee.company_id,employee_id=employee.id,
        timezone_name="UTC",target_date=start.date(),now=end)
    assert timeline["worked_seconds"]==474
    assert sum(i["duration_seconds"] for i in timeline["intervals"] if i["type"]!="worked")==126


@pytest.mark.parametrize("decision",["recorded","rejected","approved"])
def test_overtime_is_visible_but_only_approved_seconds_are_payable(evidence_context,decision):
    from datetime import time
    from itertools import groupby
    from app.models import EmployeeWorkProfile,FinancialPolicyPeriod,OvertimeRecord
    from app.services.attendance import calculate_daily_attendance
    db,employee,device=evidence_context
    db.add(EmployeeWorkProfile(company_id=employee.company_id,employee_id=employee.id,
        shift_start=time(9),shift_end=time(17),working_days=list(range(7)),weekly_off_days=[],
        required_daily_minutes=480,late_grace_minutes=15,overtime_enabled=True,
        break_rules=[{"name":"Lunch","start_time":"12:00","end_time":"12:30","minutes":30,"paid":True},
                     {"name":"Tea","start_time":"15:00","end_time":"15:15","minutes":15,"paid":True}]))
    db.add(FinancialPolicyPeriod(company_id=employee.company_id,starts_on=datetime(2026,1,1).date()));db.commit()
    states=["idle" if 180<=m<210 or 360<=m<375 else "worked" for m in range(540)]
    actions=[(state,len(list(items))) for state,items in groupby(states)]
    session,start,end,_,_=scenario(db,employee,device,actions=actions,snapshots=True,lost=("idle_ended",))
    db.add(OvertimeRecord(company_id=employee.company_id,employee_id=employee.id,work_session_id=session.id,
        work_date=start.date(),overtime_enabled_snapshot=True,recorded_extra_seconds=3600,
        approved_seconds=3600 if decision=="approved" else 0,status=decision));db.commit()
    row,_=calculate_daily_attendance(db,employee=employee,work_date=start.date(),now=end,persist=False)
    assert row.recorded_overtime_seconds==3600
    assert row.approved_overtime_seconds==(3600 if decision=="approved" else 0)
    assert row.total_payable_seconds==28800+(3600 if decision=="approved" else 0)
    codes={issue["code"] for issue in row.issues}
    assert ("overtime_pending" in codes)==(decision=="recorded")
    assert ("overtime_rejected" in codes)==(decision=="rejected")
