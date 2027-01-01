"""Synthetic midnight sessions exercise actual read paths, not the comparison script."""

from datetime import UTC, date, datetime, timedelta
from sqlalchemy import select
import pytest
from test_daily_attendance import attendance_context, _session  # noqa: F401

from app.core.exceptions import ApiError
from app.models import DailyAttendance, TrackingSettings
from app.schemas.admin import WorkdayRuleInput
from app.services.attendance import calculate_daily_attendance, calculate_daily_attendance_bulk
from app.services.workday_policy import plan_change

D = date(2026, 12, 14)
T = datetime(2026, 12, 15, tzinfo=UTC)
NOW = T + timedelta(days=1)


def setup(ctx, *, cutoff="05:00", gap=30, first=D):
    db, person, pc, _ = ctx
    db.add(TrackingSettings(company_id=person.company_id))
    db.flush()
    plan_change(
        db,
        person.company_id,
        WorkdayRuleInput(effective_from=first, cutoff=cutoff, gap_minutes=gap),
        now=T - timedelta(days=5),
    )
    db.flush()
    _session(db, person, pc, T - timedelta(minutes=10), T)
    return db, person, pc


@pytest.mark.parametrize(("gap", "moved"), [(0, True), (30, True), (31, False)])
def test_batch_and_single_agree_on_boundary(attendance_context, gap, moved):  # noqa: F811
    db, person, pc = setup(attendance_context)
    start = T + timedelta(minutes=gap)
    _session(db, person, pc, start, start + timedelta(minutes=18))
    _session(db, person, pc, T + timedelta(hours=10), T + timedelta(hours=11))
    keys = [(person, D), (person, T.date())]
    batch = calculate_daily_attendance_bulk(
        db, company_id=person.company_id, requests=keys, now=NOW, persist=False
    )
    for _, day in keys:
        row, view = calculate_daily_attendance(
            db, employee=person, work_date=day, now=NOW, persist=False, device_id=pc.id
        )
        assert batch[person.id, day][1]["worked_seconds"] == view["worked_seconds"]
        assert view["worked_seconds"] == (
            600 + (1080 if moved else 0) if day == D else 3600 + (0 if moved else 1080)
        )
        if day == D and moved:
            assert row.actual_last_activity_at == start + timedelta(minutes=18)
            assert row.recorded_overtime_seconds == 1680
        if day != D and moved:
            assert row.actual_first_activity_at == T + timedelta(hours=10)
            assert row.pre_shift_extra_seconds == 0
    assert not db.scalar(select(DailyAttendance))
    calculate_daily_attendance(db, employee=person, work_date=D, now=NOW)
    assert list(db.scalars(select(DailyAttendance.work_date))) == [D]


def test_before_activation_and_retroactive_change(attendance_context):  # noqa: F811
    db, person, pc = setup(attendance_context, first=T.date())
    _session(db, person, pc, T, T + timedelta(minutes=10))
    assert (
        calculate_daily_attendance(db, employee=person, work_date=D, persist=False, now=NOW)[1][
            "worked_seconds"
        ]
        == 600
    )
    with pytest.raises(ApiError, match="future"):
        plan_change(db, person.company_id, WorkdayRuleInput(effective_from=D), now=NOW)


def test_timesheet_respects_continuation_and_date_scope(attendance_context):  # noqa: F811
    from app.services.timesheets import timesheet_rows

    db, person, device = setup(attendance_context)
    _session(db, person, device, T, T + timedelta(minutes=18))
    _session(db, person, device, T + timedelta(hours=10), T + timedelta(hours=11))
    for broad in [False, True]:
        rows = timesheet_rows(
            db, person.company_id, D, T.date(), person.id, now=NOW, refresh_current_attendance=broad
        )
        by_day = {r["date"]: r for r in rows}
        assert by_day[str(D)]["active_seconds"] == 1680
        assert by_day[str(T.date())]["active_seconds"] == 3600
        assert datetime.fromisoformat(by_day[str(D)]["end_time"]) == T + timedelta(minutes=18)


def test_distinct_payroll_decisions_across_25th():
    from app.services.workday_comparison import _rows
    from app.services.workday_policy import apply_day_decision
    from app.models import OvertimeRecord
    from uuid import uuid4

    first, second = date(2026, 12, 25), date(2026, 12, 26)
    row = OvertimeRecord(
        id=uuid4(),
        work_session_id=uuid4(),
        work_date=second,
        recorded_extra_seconds=600,
        approved_seconds=0,
        status="pending",
        overtime_enabled_snapshot=True,
    )
    for _ in range(2):
        apply_day_decision(row, {first: 220, second: 380}, first=first, last=first, decision="paid")
        apply_day_decision(
            row, {first: 220, second: 380}, first=second, last=second, decision="rejected"
        )
    original, moved, flags = _rows([row], {str(row.work_session_id): 220})
    assert row.approved_seconds == 220 and not flags
    assert moved[0].approved_seconds == 220
    assert original[0].status == "rejected" and original[0].approved_seconds == 0


def test_capture_boundaries_and_csv_source_share_earning_dates(attendance_context):  # noqa: F811
    from app.models import Screenshot
    from app.services.employee_screenshot_history import employee_screenshot_page
    from app.services.report_queries import employee_report_rows
    from app.api.v1.attendance import _screenshot_counts_for_day
    from app.services.workday_policy import count_projected_captures

    db, person, pc = setup(attendance_context)
    _session(db, person, pc, T, T + timedelta(minutes=18))
    _session(db, person, pc, T + timedelta(hours=10), T + timedelta(hours=11))
    times = [T + timedelta(minutes=n) for n in [-5, 0, 13, 18, 602]]
    for i, ts in enumerate(times):
        db.add(
            Screenshot(
                company_id=person.company_id,
                employee_id=person.id,
                device_id=pc.id,
                captured_at=ts,
                storage_path="fixture",
                mime_type="image/png",
                width=1,
                height=1,
                file_size=1,
                checksum=str(i),
            )
        )
    db.flush()
    for day, expected, total, raw in [(D, 3, 1680, 1), (T.date(), 2, 3600, 4)]:
        count = _screenshot_counts_for_day(
            db, company_id=person.company_id, employees=[person], work_date=day
        )
        assert count[person.id] == expected
        page = employee_screenshot_page(db, person, day=day, month=None, page=1, page_size=10)
        assert page[1]["total"] == expected
        report = employee_report_rows(
            db, current_admin=attendance_context[-1], date_from=day, date_to=day
        )
        assert report[0]["active_seconds"] == total
        row, _ = calculate_daily_attendance(
            db, employee=person, work_date=day, persist=False, now=NOW
        )
        assert (
            count_projected_captures(times, raw, row.calculation_sources["workday_allocation"])
            == expected
        )
    assert (
        employee_screenshot_page(db, person, day=None, month="2026-12", page=1, page_size=10)[1][
            "total"
        ]
        == 5
    )
    assert (
        employee_report_rows(
            db, current_admin=attendance_context[-1], date_from=D, date_to=T.date()
        )[0]["active_seconds"]
        == 5280
    )
