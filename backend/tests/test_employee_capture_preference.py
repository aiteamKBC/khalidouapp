from datetime import UTC, datetime
from uuid import uuid4

import pytest
from test_screenshot_capture_policy import screenshot_context, _payload  # noqa: F401

from app.models import AdminUser, Employee, Screenshot, TrackingSettings
from app.schemas.screenshot import ScreenshotCompleteRequest
from app.api.v1.settings import CaptureChange
from app.services import capture_policy as policy
from app.services.screenshots import initiate_screenshot, complete_screenshot, upload_screenshot_content
from app.core.exceptions import ApiError


def test_device_confirmation_and_queued_uploads(screenshot_context):  # noqa: F811
    db, device = screenshot_context
    person = db.get(Employee, device.employee_id)
    admin = AdminUser(company_id=person.company_id, name="Manager", email="owner@example.test",
                      password_hash="unused", status="active")
    db.add(admin)
    db.flush()
    def change(enabled, revision=None):
        return policy.preference(db, admin, person.id, change=CaptureChange(enabled=enabled, revision=revision))
    with pytest.raises(ApiError):
        change(False)
    admin.is_super_admin = True
    with pytest.raises(ApiError):
        policy.preference(db, admin, uuid4())
    assert policy.people(db, admin, "%") == []
    stamp = datetime(2026, 7, 21, 20, 0, tzinfo=UTC)
    first = _payload(stamp)
    initiate_screenshot(db, device, first)
    off = change(False)
    assert off["confirmed"] == 0 and off["devices"] == 1 and not off["enabled"]
    assert not policy.configure({"screenshot_enabled": True}, person)["screenshot_enabled"]
    policy.acknowledge(device, person, "old")
    assert not device.capture_ack
    policy.acknowledge(device, person, off["revision"])
    db.flush()
    assert policy.preference(db, admin, person.id)["confirmed"] == 1
    with pytest.raises(ApiError):
        change(True)
    with pytest.raises(ApiError) as blocked:
        initiate_screenshot(db, device, _payload(stamp))
    assert blocked.value.code == "SCREENSHOT_CAPTURE_DISABLED"
    on = change(True, off["revision"])
    assert on["confirmed"] == 0 and on["enabled"]
    assert not policy.configure({"screenshot_enabled": False}, person)["screenshot_enabled"]
    # Never resurrect a capture queued before or during an opt out.
    with pytest.raises(ApiError):
        initiate_screenshot(db, device, _payload(stamp))
    with pytest.raises(ApiError) as blocked:
        upload_screenshot_content(db, device=device, screenshot_id=first.screenshot_id,
                                  content=b"", content_type="image/jpeg")
    assert blocked.value.code == "SCREENSHOT_CAPTURE_DISABLED"
    with pytest.raises(ApiError) as blocked:
        complete_screenshot(db, device=device, screenshot_id=first.screenshot_id,
                            payload=ScreenshotCompleteRequest(file_size=1000, checksum="a"*64))
    assert blocked.value.code == "SCREENSHOT_CAPTURE_DISABLED"
    newer = _payload(stamp)
    newer.capture_revision = on["revision"]
    assert not initiate_screenshot(db, device, newer)["duplicate"]
    assert db.get(Screenshot, first.screenshot_id).deleted_at is None
    assert db.query(TrackingSettings).one().screenshot_enabled
