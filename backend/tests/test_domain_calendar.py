from datetime import UTC, date, datetime

import pytest

from app.domain.timekeeping.calendar import clip_to_workday, employee_local_date, workday_bounds


@pytest.mark.parametrize(
    ("day", "zone", "hours", "start_hour", "end_hour"),
    [
        (date(2026, 3, 8), "America/New_York", 23, 5, 4),
        (date(2026, 11, 1), "America/New_York", 25, 4, 5),
        (date(2026, 11, 30), "UTC", 24, 0, 0),
    ],
)
def test_local_day_core_uses_actual_midnights_instead_of_a_fixed_24_hours(
    day, zone, hours, start_hour, end_hour
):
    start, end = workday_bounds(day, zone)
    assert start.hour == start_hour and end.hour == end_hour
    assert (end - start).total_seconds() == hours * 3600
    assert clip_to_workday(start.replace(year=2025), day, zone) == start
    assert clip_to_workday(end.replace(year=2027), day, zone) == end
    assert employee_local_date(start, zone) == day


def test_unknown_timezone_falls_back_to_utc_without_changing_a_naive_legacy_timestamp():
    day = date(2026, 11, 30)
    assert employee_local_date(datetime(2026, 11, 30, 12), "invalid/zone") == day
    assert workday_bounds(day, None)[0] == datetime(2026, 11, 30, tzinfo=UTC)
