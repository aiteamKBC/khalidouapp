from datetime import UTC, datetime, time
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.exceptions import ApiError
from app.database.base import Base
from app.models import (
    Company,
    Device,
    Employee,
    EmployeeWorkProfile,
    Screenshot,
    ScreenshotCaptureEvent,
    TrackingSettings,
)
from app.schemas.screenshot import ScreenshotInitiateRequest, ScreenshotSkipRequest
from app.services.screenshots import initiate_screenshot, record_screenshot_skip


@pytest.fixture()
def screenshot_context(monkeypatch):
    # Capture-policy fixtures have an explicit server clock, independent of the
    # host date. Expiry is exercised separately against this same fixed clock.
    import app.services.screenshots as service
    class ServerDate(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 7, 22, 12, tzinfo=UTC)
    monkeypatch.setattr(service, "datetime", ServerDate)
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    db: Session = sessionmaker(bind=engine, expire_on_commit=False)()
    company = Company(name="Screenshot Policy Company", status="active")
    db.add(company)
    db.flush()
    employee = Employee(
        company_id=company.id,
        name="Screenshot Employee",
        email="screenshot@example.com",
        employee_code="SHOT-1",
        timezone="UTC",
        status="active",
    )
    db.add(employee)
    db.flush()
    db.add_all(
        [
            EmployeeWorkProfile(
                company_id=company.id,
                employee_id=employee.id,
                shift_start=time(9),
                shift_end=time(17),
                working_days=[0, 1, 2, 3, 4],
                break_rules=[],
            ),
            TrackingSettings(company_id=company.id, screenshot_enabled=True),
        ]
    )
    device = Device(
        company_id=company.id,
        employee_id=employee.id,
        device_name="Screenshot Device",
        installation_id="screenshot-device",
        operating_system="Windows 11",
        agent_version="1.0.0",
        status="active",
    )
    db.add(device)
    db.commit()
    try:
        yield db, device
    finally:
        db.close()
        Base.metadata.drop_all(engine)
        engine.dispose()


def _payload(captured_at: datetime, power_source: str = "ac"):
    return ScreenshotInitiateRequest(
        screenshot_id=uuid4(),
        session_id=None,
        captured_at=captured_at,
        width=1920,
        height=1080,
        file_size=1000,
        mime_type="image/jpeg",
        checksum="a" * 64,
        display_count=1,
        power_source=power_source,
    )


def test_capture_does_not_require_timer_and_off_shift_is_categorized(screenshot_context):
    db, device = screenshot_context
    payload = _payload(datetime(2026, 7, 21, 20, 0, tzinfo=UTC))

    result = initiate_screenshot(db, device, payload)
    screenshot = db.get(Screenshot, payload.screenshot_id)

    assert result["duplicate"] is False
    assert screenshot is not None
    assert screenshot.session_id is None
    assert screenshot.project_id is None
    assert screenshot.task_id is None
    assert screenshot.work_category == "off_shift"
    assert screenshot.power_source == "ac"


def test_legacy_unknown_power_metadata_does_not_discard_a_valid_capture(screenshot_context):
    db, device = screenshot_context
    payload = _payload(datetime(2026, 7, 21, 12, tzinfo=UTC), "unknown")
    assert initiate_screenshot(db, device, payload)["duplicate"] is False
    assert db.get(Screenshot, payload.screenshot_id).power_source == "unknown"


def test_battery_upload_matches_the_desktop_capture_contract(screenshot_context):
    db, device = screenshot_context
    payload = _payload(datetime(2026, 7, 21, 12, tzinfo=UTC), "battery")
    result = initiate_screenshot(db, device, payload)
    assert result["duplicate"] is False
    assert db.get(Screenshot, payload.screenshot_id).power_source == "battery"


def test_capture_retry_acknowledges_one_row_and_one_capture_event(screenshot_context):
    db, device = screenshot_context
    payload = _payload(datetime(2026, 7, 21, 12, tzinfo=UTC))
    assert initiate_screenshot(db, device, payload)["duplicate"] is False
    assert initiate_screenshot(db, device, payload)["duplicate"] is True
    assert db.scalar(select(func.count()).select_from(Screenshot)) == 1
    assert db.scalar(select(func.count()).select_from(ScreenshotCaptureEvent)) == 1


def test_capture_retry_cannot_acknowledge_another_device_in_the_same_company(screenshot_context):
    db, device = screenshot_context
    payload = _payload(datetime(2026, 7, 21, 12, tzinfo=UTC))
    initiate_screenshot(db, device, payload)
    other = Device(company_id=device.company_id, employee_id=device.employee_id,
        device_name="Other device", installation_id=str(uuid4()),
        operating_system="Windows 11", agent_version="2.0.16", status="active")
    db.add(other)
    db.commit()
    with pytest.raises(ApiError) as failure:
        initiate_screenshot(db, other, payload)
    assert failure.value.code == "SCREENSHOT_OWNER_MISMATCH"
    assert db.get(Screenshot, payload.screenshot_id).device_id == device.id


@pytest.mark.parametrize("field", ["company_id", "employee_id", "device_id"])
def test_capture_owner_cannot_be_replaced_by_another_signed_in_identity(screenshot_context, field):
    from app.schemas.screenshot import ScreenshotCaptureOwner
    db, device = screenshot_context
    values = {"company_id": device.company_id, "employee_id": device.employee_id, "device_id": device.id}
    values[field] = uuid4()
    payload = _payload(datetime(2026, 7, 21, 12, tzinfo=UTC), "battery")
    payload.capture_owner = ScreenshotCaptureOwner(**values)
    with pytest.raises(ApiError) as failure:
        initiate_screenshot(db, device, payload)
    assert failure.value.code == "SCREENSHOT_OWNER_MISMATCH"
    assert db.get(Screenshot, payload.screenshot_id) is None


def test_skip_events_are_idempotent_and_auditable(screenshot_context):
    db, device = screenshot_context
    event_id = uuid4()
    payload = ScreenshotSkipRequest(
        event_id=event_id,
        occurred_at=datetime(2026, 7, 21, 12, 0, tzinfo=UTC),
        reason="battery_power",
        power_source="battery",
        tracking_status="active",
    )

    first = record_screenshot_skip(db, device, payload)
    second = record_screenshot_skip(db, device, payload)

    assert first["duplicate"] is False
    assert second["duplicate"] is True
    assert (
        db.scalar(
            select(func.count())
            .select_from(ScreenshotCaptureEvent)
            .where(ScreenshotCaptureEvent.device_id == device.id)
        )
        == 1
    )


def test_expired_capture_is_rejected_before_it_can_be_recreated(screenshot_context):
    from datetime import timedelta
    db, device = screenshot_context
    payload = _payload(datetime(2026, 7, 22, 12, tzinfo=UTC) - timedelta(days=31))
    with pytest.raises(ApiError) as failure:
        initiate_screenshot(db, device, payload)
    assert failure.value.status_code == 410
    assert failure.value.code == "SCREENSHOT_EXPIRED"
    assert db.get(Screenshot, payload.screenshot_id) is None


@pytest.mark.parametrize("operation", ["upload", "complete"])
@pytest.mark.parametrize("expired_by", ["capture_age", "deleted_row"])
def test_expired_capture_cannot_be_reuploaded_or_completed(screenshot_context, operation, expired_by):
    from datetime import timedelta
    from app.schemas.screenshot import ScreenshotCompleteRequest
    from app.services.screenshots import complete_screenshot, upload_screenshot_content

    db, device = screenshot_context
    payload = _payload(datetime(2026, 7, 21, 12, tzinfo=UTC))
    initiate_screenshot(db, device, payload)
    row = db.get(Screenshot, payload.screenshot_id)
    if expired_by == "capture_age":
        row.captured_at -= timedelta(days=31)
    else:
        row.deleted_at = datetime(2026, 7, 22, 11, tzinfo=UTC)
    db.commit()
    with pytest.raises(ApiError) as failure:
        if operation == "upload":
            upload_screenshot_content(db, device=device, screenshot_id=row.id,
                content=b"must-not-be-written", content_type="image/jpeg")
        else:
            complete_screenshot(db, device=device, screenshot_id=row.id,
                payload=ScreenshotCompleteRequest(checksum=payload.checksum, file_size=payload.file_size))
    assert failure.value.status_code == 410
    assert failure.value.code == "SCREENSHOT_EXPIRED"
    assert row.status == "initiated"
