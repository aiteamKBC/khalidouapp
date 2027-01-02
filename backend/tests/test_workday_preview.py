"""Independent examples. Preview only, midnight in the session ledger remains intact."""

from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta
from types import SimpleNamespace

# ruff: noqa: F811 - existing in-memory attendance fixture
import pytest
from sqlalchemy import select
from test_daily_attendance import attendance_context  # noqa: F401

from app.domain.timekeeping.calendar import workday_bounds
from app.domain.timekeeping.reporting_periods import reporting_month_bounds
from app.domain.timekeeping.workday_preview import CarryPolicy, Work, carry_window, split_seconds
from app.models import DailyAttendance, EmployeeWorkProfile
from app.services.attendance import calculate_daily_attendance, calculate_daily_attendance_bulk
from app.services.workday_comparison import compare_boundary, projection

DAY = date(2026, 12, 14)
MID = datetime(2026, 12, 14, tzinfo=UTC)
NOW = MID + timedelta(days=2)
MINUTE = timedelta(minutes=1)
PREVIOUS = [Work(MID - 60 * MINUTE, MID - 10 * MINUTE, "earlier")]


def activity(start, end, kind="worked", source="test"):
    return {
        "type": kind,
        "source": source,
        "session_id": "s",
        "started_at": (MID + start * MINUTE).isoformat(),
        "is_current": False,
        "ended_at": (MID + end * MINUTE).isoformat(),
        "duration_seconds": (end - start) * 60,
    }


def test_short_break_long_break_and_cutoff():
    short = Work(MID + 10 * MINUTE, MID + 33 * MINUTE, "auto")
    separate = Work(MID + 240 * MINUTE, MID + 330 * MINUTE, "fresh")
    rows = [short, separate]
    args = (DAY, "UTC", PREVIOUS, rows)
    assert carry_window(*args, CarryPolicy()) == [short]
    assert carry_window(*args, CarryPolicy(max_gap=None)) == [
        short,
        replace(separate, end=MID + 300 * MINUTE),
    ]
    assert not carry_window(*args, CarryPolicy(time.min))
    assert not carry_window(*args, CarryPolicy(), flexible=True)
    assert not carry_window(*args, CarryPolicy(), new_shift=MID)
    assert not carry_window(DAY, "UTC", [], rows, CarryPolicy())
    assert not carry_window(DAY, "UTC", PREVIOUS, [separate], CarryPolicy())
    continuous = Work(MID, MID + 360 * MINUTE, "same")
    assert (
        carry_window(DAY, "UTC", PREVIOUS, [continuous], CarryPolicy())[0].end == MID + 300 * MINUTE
    )
    assert carry_window(
        DAY, "UTC", PREVIOUS, [continuous], CarryPolicy(), night_shift_ends=MID + 360 * MINUTE
    ) == [continuous]


@pytest.mark.parametrize("day,length", [(date(2026, 3, 8), 23), (date(2026, 11, 1), 25)])
def test_dst(day, length):
    zone = "America/New_York"
    start, end = workday_bounds(day, zone)
    assert end - start == timedelta(hours=length)
    moved = carry_window(
        day, zone, [Work(start - MINUTE, start, "x")], [Work(start, end, "y")], CarryPolicy()
    )
    assert moved[0].end == end - timedelta(hours=19)


def test_period_and_approval_never_created_twice():
    day = date(2026, 12, 26)
    lower, _ = workday_bounds(day, "Africa/Cairo")
    work = Work(lower, lower + MINUTE, "b")
    assert carry_window(
        day, "Africa/Cairo", [Work(lower - MINUTE, lower, "a")], [work], CarryPolicy()
    ) == [work]
    assert reporting_month_bounds(day - timedelta(days=1))[1] == date(2026, 12, 25)
    assert reporting_month_bounds(day)[1] == date(2027, 1, 25)
    assert split_seconds(120, 90, 60) == (60, 30, True)
    assert split_seconds(120, 120, 60) == (60, 60, False)
    assert split_seconds(120, 0, 150) == (120, 0, False)


@pytest.mark.parametrize("morning,after_midnight", [(84, 18), (17, 46)])
def test_overnight_then_late(attendance_context, morning, after_midnight):
    db, employee, *_ = attendance_context
    profile = db.scalar(select(EmployeeWorkProfile))
    yesterday = DAY - timedelta(days=1)
    source = {}
    calculate_daily_attendance_bulk(
        db,
        company_id=employee.company_id,
        now=NOW,
        requests=[(employee, yesterday), (employee, DAY)],
        persist=False,
        preview_inputs=source,
    )
    prev, today = source[employee.id, yesterday], source[employee.id, DAY]
    prev.timeline["intervals"] = [activity(-10, 0)]
    today.timeline["intervals"] = [
        activity(0, 5),
        activity(5, 6, "idle"),
        activity(6, after_midnight),
        activity(after_midnight, 540 + morning, "idle"),
        activity(540 + morning, 660),
    ]

    def run(inputs, day=DAY, trial=True):
        return calculate_daily_attendance(
            db,
            employee=employee,
            work_date=day,
            profile=profile,
            prefetched=inputs,
            now=NOW,
            persist=False,
            preview_arrival_rule=trial,
        )[0]

    old = run(today, trial=False)
    assert old.raw_late_seconds == morning * 60
    assert old.actual_first_activity_at == MID
    assert old.idle_seconds == (morning - 15) * 60
    moved = compare_boundary(DAY, prev, today, CarryPolicy(), NOW)
    earlier = run(projection(prev, today, [], moved, NOW)[0], yesterday)
    later = run(projection(today, None, moved, [], NOW)[0])
    assert earlier.actual_last_activity_at == MID + after_midnight * MINUTE
    assert earlier.recorded_overtime_seconds == (10 + after_midnight - 1) * 60
    assert later.actual_first_activity_at == MID + (540 + morning) * MINUTE
    assert later.raw_late_seconds == morning * 60
    assert (
        later.idle_seconds == later.pre_shift_extra_seconds == later.recorded_overtime_seconds == 0
    )
    assert not db.scalar(select(DailyAttendance))
    assert not db.dirty and not db.new
    assert today.timeline["intervals"][0]["started_at"] == MID.isoformat()
    today.timeline["intervals"] = [activity(540, 620, "idle", "manual_pause")]
    absent = run(today)
    assert absent.idle_seconds == absent.raw_late_seconds == 0
    assert absent.status == "absent"
    today.timeline["intervals"] += [activity(620, 640), activity(640, 650, "idle", "manual_pause")]
    after = run(today)
    assert after.raw_late_seconds == 4800 and after.idle_seconds == 600
    with pytest.raises(ValueError, match="read-only"):
        calculate_daily_attendance(db, employee=employee, work_date=DAY, preview_arrival_rule=True)


@pytest.mark.parametrize("leave", [True, False])
def test_leave_and_offday_keep_no_carried_work(leave):
    raw = {"intervals": [activity(0, 10)], "approved_leave": leave}
    today = SimpleNamespace(timeline=raw, overtime_rows=[], correction=None, adjustments=[])
    from app.services.attendance import DailyAttendanceInputs

    inputs = DailyAttendanceInputs(timezone="UTC", schedule={}, leave=None, **vars(today))
    clean, _ = projection(inputs, None, [Work(MID, MID + 10 * MINUTE, "s")], [], NOW)
    assert not clean.timeline["intervals"]
    assert clean.timeline["worked_seconds"] == 0
    assert clean.timeline["approved_leave"] == leave


def test_corrected_start_blocks_early_meeting_and_pause_cover(attendance_context):
    db, emp, *_ = attendance_context
    source = {}
    calculate_daily_attendance_bulk(
        db,
        company_id=emp.company_id,
        requests=[(emp, DAY)],
        now=NOW,
        persist=False,
        preview_inputs=source,
    )
    arrival = MID + 600 * MINUTE
    correction = SimpleNamespace(
        id="manual",
        corrected_start_at=arrival,
        corrected_end_at=None,
        excluded_intervals=[],
        payable_seconds_delta=0,
        reason="test",
    )
    meeting = SimpleNamespace(
        id="meeting",
        started_at=MID + 540 * MINUTE,
        ended_at=arrival,
        status="approved",
        approved_seconds=3600,
    )
    today = replace(source[emp.id, DAY], correction=correction, meetings=[meeting])
    today.timeline["intervals"] = [activity(540, 610, "idle", "manual_pause"), activity(610, 690)]
    trial, _ = calculate_daily_attendance(
        db,
        employee=emp,
        work_date=DAY,
        now=NOW,
        prefetched=today,
        persist=False,
        preview_arrival_rule=True,
    )
    assert trial.actual_first_activity_at == arrival
    assert trial.raw_late_seconds == 3600
    assert trial.idle_seconds == 600
    assert trial.calculation_sources["approved_meeting_seconds"] == 0
    assert not db.dirty


def test_normal_day_unchanged(attendance_context):
    db, emp, *_ = attendance_context
    source = {}
    calculate_daily_attendance_bulk(
        db,
        company_id=emp.company_id,
        requests=[(emp, DAY)],
        now=NOW,
        persist=False,
        preview_inputs=source,
    )
    today = source[emp.id, DAY]
    today.timeline["intervals"] = [
        activity(540, 640),
        activity(640, 660, "idle"),
        activity(660, 1020),
    ]

    def trial(enabled):
        return calculate_daily_attendance(
            db,
            employee=emp,
            work_date=DAY,
            now=NOW,
            prefetched=today,
            persist=False,
            preview_arrival_rule=enabled,
        )[0]

    old, new = trial(False), trial(True)
    assert new.idle_seconds == old.idle_seconds
    assert new.total_payable_seconds == old.total_payable_seconds
    assert old.raw_late_seconds == new.raw_late_seconds == 0
    assert old.status == new.status


def test_fractional_cutoff_conserves_aggregate_seconds(attendance_context):
    db, emp, *_ = attendance_context
    source = {}
    prev = DAY - timedelta(days=1)
    calculate_daily_attendance_bulk(
        db,
        company_id=emp.company_id,
        requests=[(emp, prev), (emp, DAY)],
        now=NOW,
        persist=False,
        preview_inputs=source,
    )
    earlier, today = source[emp.id, prev], source[emp.id, DAY]
    earlier.timeline["intervals"] = [activity(-1, 0)]
    run = activity(0, 301)
    run["started_at"] = (MID + timedelta(milliseconds=800)).isoformat()
    run["ended_at"] = (MID + 301 * MINUTE + timedelta(milliseconds=900)).isoformat()
    today.timeline["intervals"] = [run]
    moved = compare_boundary(DAY, earlier, today, CarryPolicy(), NOW)
    left = projection(earlier, today, [], moved, NOW)[0]
    right = projection(today, None, moved, [], NOW)[0]
    assert left.timeline["preview_received"] == right.timeline["preview_sent"] == 18000

    def recorded(inputs, day):
        return calculate_daily_attendance(
            db,
            employee=emp,
            work_date=day,
            now=NOW,
            prefetched=inputs,
            persist=False,
            preview_arrival_rule=True,
        )[0].recorded_overtime_seconds

    assert recorded(left, prev) + recorded(right, DAY) == 302 * 60
