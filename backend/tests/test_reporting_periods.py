from datetime import UTC, date, datetime
from types import SimpleNamespace

import pytest

from app.services.reporting_periods import reporting_month_bounds, reporting_month_label
from app.services.paid_rest_timeline import mark_paid_rest, paid_rest_seconds


@pytest.mark.parametrize("day,first,last", [
    (date(2026, 11, 25), date(2026, 10, 26), date(2026, 11, 25)),
    (date(2026, 11, 26), date(2026, 11, 26), date(2026, 12, 25)),
    (date(2026, 12, 31), date(2026, 12, 26), date(2027, 1, 25)),
    (date(2027, 1, 1), date(2026, 12, 26), date(2027, 1, 25)),
    (date(2028, 2, 29), date(2028, 2, 26), date(2028, 3, 25)),
])
def test_reporting_month_boundaries(day, first, last):
    assert reporting_month_bounds(day) == (first, last)
    assert reporting_month_label(day) == last.replace(day=1)
    assert reporting_month_bounds(last)[0] == first


def interval(kind, start, end, **extra):
    return {"type": kind, "started_at": f"2026-11-20T{start}:00+00:00",
            "ended_at": f"2026-11-20T{end}:00+00:00",
            "duration_seconds": int((datetime.fromisoformat(f"2026-11-20T{end}:00")
                                     - datetime.fromisoformat(f"2026-11-20T{start}:00")).total_seconds()),
            "is_current": False, **extra}


def attendance(seconds, **sources):
    return SimpleNamespace(paid_break_seconds=seconds, calculation_sources=sources,
                           actual_first_activity_at=datetime(2026, 11, 20, 9, tzinfo=UTC),
                           actual_last_activity_at=datetime(2026, 11, 20, 17, tzinfo=UTC))


def test_flexible_rest_pays_pause_first_and_splits_partial_idle():
    timeline = {"intervals": [interval("idle", "10:00", "10:20"),
                              interval("idle", "12:00", "12:20", source="manual_pause")]}
    result = mark_paid_rest(timeline, attendance(1800, schedule_type="flexible"))
    assert [(row["duration_seconds"], row["paid_rest"]) for row in result["intervals"]] == [
        (600, True), (600, False), (1200, True),
    ]
    assert sum(row["duration_seconds"] for row in result["intervals"]) == 2400
    assert all("paid_rest" not in row for row in timeline["intervals"])


def test_paid_rest_excludes_worked_breaks_unpaid_breaks_and_includes_saved_rest():
    row = attendance(1800, worked_paid_break_seconds=600, financial_policy_active=False,
                     approved_delayed_break_seconds=300)
    assert paid_rest_seconds(row) == 1500
    timeline = {"intervals": [interval("worked", "13:00", "13:10", work_category="break_work"),
                              interval("break", "13:10", "13:30", break_paid=True),
                              interval("break", "14:00", "14:15", break_paid=False),
                              interval("idle", "15:00", "15:05", saved_break_cover=True)]}
    result = mark_paid_rest(timeline, row)
    assert [item["paid_rest"] for item in result["intervals"]] == [False, True, False, True]
    assert sum(item["duration_seconds"] for item in result["intervals"] if item["paid_rest"]) == 1500


def test_paid_rest_does_not_subtract_work_twice_under_saved_break_policy():
    row = attendance(1200, worked_paid_break_seconds=600, financial_policy_active=True)
    assert paid_rest_seconds(row) == 1200
