from datetime import UTC, date, datetime

import pytest

from app.domain.screenshot_history import screenshot_history_bounds
from test_employee_screenshot_delete import env  # shared isolated database fixture


@pytest.mark.parametrize(("day", "hours"), [(date(2026, 3, 8), 23), (date(2026, 11, 1), 25)])
def test_day_bounds_follow_dst(day, hours):
    start, end, zone = screenshot_history_bounds(day, None, "America/New_York")
    assert (end - start).total_seconds() == hours * 3600
    assert zone == "America/New_York"


def test_calendar_month_and_invalid_ranges():
    start, end, _ = screenshot_history_bounds(None, "2026-12", "Africa/Cairo")
    assert start == datetime(2026, 11, 30, 22, tzinfo=UTC)
    assert end == datetime(2026, 12, 31, 22, tzinfo=UTC)
    for month in ["2026-13", "2026-1", "nonsense", "0000-01"]:
        with pytest.raises(ValueError):
            screenshot_history_bounds(None, month, "UTC")
    with pytest.raises(ValueError):
        screenshot_history_bounds(date(2026, 12, 1), "2026-12", "UTC")


def test_history_reaches_before_first_50_and_scopes_every_page(env):
    for minute in range(55):
        env["shot"](minute)
    env["other_shot"](1)
    deleted = env["shot"](58)
    deleted.deleted_at = datetime.now(UTC)
    env["db"].commit()
    client, headers = env["client"], env["headers"]
    seen = []
    for page in (1, 2, 3):
        result = client.get("/api/v1/employee-portal/screenshots", params={
            "day": "2026-09-10", "page_size": 24, "page": page,
        }, headers=headers)
        assert result.status_code == 200, result.text
        payload = result.json()
        assert payload["meta"]["total"] == 55
        assert payload["meta"]["total_pages"] == 3
        seen += [row["id"] for row in payload["data"]]
    assert len(seen) == len(set(seen)) == 55
    monthly = client.get("/api/v1/employee-portal/screenshots?month=2026-09&page_size=100", headers=headers)
    assert len(monthly.json()["data"]) == 55
    for query in ["month=2026-13", "month=2026-09&day=2026-09-10", "page_size=101", "page=0"]:
        assert client.get(f"/api/v1/employee-portal/screenshots?{query}", headers=headers).status_code == 422


def test_employee_midnight_boundaries_and_stable_multi_display_order(env):
    employee = env["employee"]
    employee.timezone = "Africa/Cairo"
    timestamps = [datetime(2026, 9, 9, 20, 59, 59, tzinfo=UTC),
                  datetime(2026, 9, 9, 21, tzinfo=UTC),
                  datetime(2026, 9, 10, 20, 59, 59, tzinfo=UTC),
                  datetime(2026, 9, 10, 21, tzinfo=UTC)]
    shots = [env["shot"](index) for index in range(4)]
    for shot, timestamp in zip(shots, timestamps):
        shot.captured_at = timestamp
    twin = env["shot"](5)
    twin.captured_at = timestamps[2]
    env["db"].commit()
    client, headers = env["client"], env["headers"]
    data = client.get("/api/v1/employee-portal/screenshots?day=2026-09-10", headers=headers).json()["data"]
    assert [item["id"] for item in data] == [str(shot.id) for shot in sorted([shots[2], twin], key=lambda row: row.id, reverse=True)] + [str(shots[1].id)]
    # Existing media endpoints must still reject another employee's image.
    other = env["other_shot"](10)
    assert client.get(f"/api/v1/employee-portal/screenshots/{other.id}/file", headers=headers).status_code == 404
