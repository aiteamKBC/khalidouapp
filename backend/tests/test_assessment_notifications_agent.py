"""Spec 013 section 4: assessment notifications for the desktop app.

Synthetic data only. Expected values are set by hand: each test writes a known
set of TaskNotification rows and states exactly which ids the device may see.
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from test_assessment_survey import device_headers
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.models import TaskNotification
from app.services import assessment_notifications

PATH = "/api/v1/agent/assessment-notifications"


@pytest.fixture()
def h(hci_api):  # noqa: F811 - the shared HCI fixture
    return hci_api


@pytest.fixture(autouse=True)
def enabled(monkeypatch):
    monkeypatch.setattr(settings, "assessments_enabled", True)


def add(h, key="visible", kind="assessment.survey_open", age=timedelta(minutes=5), **extra):
    employee = h.employees[key]
    row = TaskNotification(
        company_id=extra.pop("company_id", employee.company_id),
        employee_id=employee.id,
        notification_type=kind,
        title=extra.pop("title", f"Title {uuid4().hex[:6]}"),
        message="Synthetic message",
        dedupe_key=f"test:{uuid4().hex}",
        created_at=datetime.now(UTC) - age,
        **extra,
    )
    with h.factory() as db:
        db.add(row)
        db.commit()
    return str(row.id)


def feed(h, headers, cursor=None, status=200):
    params = {"cursor": cursor} if cursor else None
    return data(h.client.get(PATH, headers=headers, params=params), status)


def test_device_token_is_required(h):
    assert h.client.get(PATH).status_code == 401
    employee_headers = h.headers["owner"]  # an admin JWT is not a device token
    assert h.client.get(PATH, headers=employee_headers).status_code == 401


def test_only_his_own_recent_assessment_notices_and_no_store(h):
    mine = add(h, title="Survey open")
    add(h, key="hidden")  # same company, another employee
    add(h, key="foreign")  # other company
    add(h, kind="task.assigned")  # not an assessment notice
    add(h, kind="assessment.unknown_kind")  # not one of KINDS
    add(h, age=timedelta(hours=25))  # older than the first-call window
    response = h.client.get(PATH, headers=device_headers(h))
    assert response.headers["cache-control"] == "no-store"
    body = response.json()["data"]
    assert [item["id"] for item in body["items"]] == [mine]
    item = body["items"][0]
    assert set(item) == {"id", "notification_type", "title", "message", "created_at"}
    assert item["notification_type"] == "assessment.survey_open"
    assert item["title"] == "Survey open"
    assert body["has_more"] is False
    assert body["cursor"].endswith(mine)


def test_cursor_never_repeats_and_pages_twenty_at_a_time(h):
    headers = device_headers(h)
    ids = [add(h, age=timedelta(minutes=60 - index)) for index in range(23)]
    first = feed(h, headers)
    assert [item["id"] for item in first["items"]] == ids[:20]
    assert first["has_more"] is True
    second = feed(h, headers, first["cursor"])
    assert [item["id"] for item in second["items"]] == ids[20:]
    assert second["has_more"] is False
    third = feed(h, headers, second["cursor"])
    assert third["items"] == [] and third["cursor"] == second["cursor"]
    newer = add(h, age=timedelta(seconds=1))
    assert [item["id"] for item in feed(h, headers, second["cursor"])["items"]] == [newer]


def test_cursor_reaches_back_at_most_seven_days(h):
    headers = device_headers(h)
    add(h, age=timedelta(days=8))
    kept = add(h, age=timedelta(days=3))
    old_cursor = f"{(datetime.now(UTC) - timedelta(days=30)).isoformat()}|{uuid4()}"
    assert [item["id"] for item in feed(h, headers, old_cursor)["items"]] == [kept]


def test_malformed_cursor_is_refused(h):
    response = h.client.get(PATH, headers=device_headers(h), params={"cursor": "nope"})
    assert response.status_code == 422


def test_device_without_employee_gets_nothing(h):
    with h.factory() as db:
        result = assessment_notifications.desktop_feed(db, h.company_id, None, None)
    assert result["items"] == [] and result["cursor"] is None


def test_feature_flag_off_returns_404(h, monkeypatch):
    headers = device_headers(h)
    monkeypatch.setattr(settings, "assessments_enabled", False)
    response = h.client.get(PATH, headers=headers)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ASSESSMENTS_DISABLED"


def test_rows_written_by_notify_reach_his_desktop_only(h):
    with h.factory() as db:
        for key in ("visible", "hidden"):
            assessment_notifications.notify(
                db,
                company_id=h.employees[key].company_id,
                kind="exam_code_ready",
                title="Your exam code is ready",
                body="Open the portal to see it.",
                employee_id=h.employees[key].id,
                email=False,
            )
        db.commit()
    items = feed(h, device_headers(h))["items"]
    assert [(item["notification_type"], item["title"]) for item in items] == [
        ("assessment.exam_code_ready", "Your exam code is ready")
    ]
