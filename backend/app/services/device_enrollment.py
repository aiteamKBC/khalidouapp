from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.security import create_device_token, hash_token
from app.services.capture_policy import configure
from app.models import Device, DeviceSignInAttempt, DeviceToken, Employee, TrackingSettings
from app.schemas.agent import AgentDeviceInfo
from app.services.device_location import refresh_device_location


def serialize_tracking_settings(settings_row: TrackingSettings) -> dict[str, Any]:
    # Report the company's actual configured idle threshold so the desktop agent
    # detects idle on the same yardstick the backend accounting uses. Previously
    # this was hardcoded to 10, silently overriding the stored value.
    return {
        "screenshot_enabled": settings_row.screenshot_enabled,
        "screenshot_interval_minutes": settings_row.screenshot_interval_minutes,
        "screenshots_per_interval": settings_row.screenshots_per_interval,
        "idle_threshold_minutes": settings_row.idle_threshold_minutes,
        "capture_during_idle": settings_row.capture_during_idle,
        "offline_threshold_minutes": settings_row.offline_threshold_minutes,
        "screenshot_retention_days": settings_row.screenshot_retention_days,
    }


def get_or_create_tracking_settings(db: Session, company_id) -> TrackingSettings:
    settings_row = db.scalar(
        select(TrackingSettings).where(TrackingSettings.company_id == company_id)
    )
    if settings_row is not None:
        return settings_row

    settings_row = TrackingSettings(
        company_id=company_id,
        screenshot_interval_minutes=settings.default_screenshot_interval_minutes,
        screenshots_per_interval=settings.default_screenshots_per_interval,
        idle_threshold_minutes=settings.default_idle_threshold_minutes,
        offline_threshold_minutes=settings.default_offline_threshold_minutes,
        screenshot_retention_days=settings.default_screenshot_retention_days,
    )
    db.add(settings_row)
    db.flush()
    return settings_row


def issue_device_token(db: Session, device: Device) -> str:
    token = create_device_token(
        device_id=device.id,
        company_id=device.company_id,
        employee_id=device.employee_id,
    )
    device.legacy_token_bootstrap_allowed = False
    db.add(device)
    db.add(
        DeviceToken(
            company_id=device.company_id,
            device_id=device.id,
            token_hash=hash_token(token),
        )
    )
    return token


def record_sign_in_attempt(
    db: Session,
    device: Device,
    employee: Employee,
    device_info: AgentDeviceInfo,
    ip_address: str | None,
) -> DeviceSignInAttempt:
    """Keep one open row per employee and computer, counting repeat attempts."""
    now = datetime.now(UTC)
    attempt = db.scalar(
        select(DeviceSignInAttempt).where(
            DeviceSignInAttempt.device_id == device.id,
            DeviceSignInAttempt.employee_id == employee.id,
            DeviceSignInAttempt.resolved_at.is_(None),
        )
    )
    if attempt is None:
        attempt = DeviceSignInAttempt(
            company_id=device.company_id,
            device_id=device.id,
            employee_id=employee.id,
            owner_employee_id=device.employee_id,
            first_attempted_at=now,
            last_attempted_at=now,
            attempt_count=1,
        )
        db.add(attempt)
    else:
        attempt.attempt_count += 1
        attempt.last_attempted_at = now
        attempt.owner_employee_id = device.employee_id
    attempt.ip_address = ip_address or attempt.ip_address
    attempt.windows_username = device_info.windows_username or attempt.windows_username
    return attempt


def enroll_employee_device(
    db: Session,
    employee: Employee,
    device_info: AgentDeviceInfo,
    ip_address: str | None = None,
) -> dict[str, Any]:
    """Register or relink a device and issue the standard device bearer token."""
    if employee.status != "active":
        raise ApiError("EMPLOYEE_NOT_ACTIVE", "Employee is not active.", 400)

    device = db.scalar(
        select(Device).where(
            Device.company_id == employee.company_id,
            Device.installation_id == device_info.installation_id,
        )
    )
    if device is None:
        device = Device(
            company_id=employee.company_id,
            employee_id=employee.id,
            device_name=device_info.device_name,
            installation_id=device_info.installation_id,
            operating_system=device_info.operating_system,
            agent_version=device_info.agent_version,
            windows_username=device_info.windows_username,
            mac_address=device_info.mac_address,
            last_ip_address=ip_address,
            status="active",
            last_seen_at=datetime.now(UTC),
        )
        db.add(device)
        db.flush()
    elif device.revoked_at is not None or device.status == "revoked":
        raise ApiError(
            "DEVICE_REVOKED",
            (
                "This device has been revoked. Ask a general admin to reactivate it "
                "from Devices, then sign in again."
            ),
            403,
        )
    elif device.employee_id != employee.id:
        record_sign_in_attempt(db, device, employee, device_info, ip_address)
        db.commit()
        raise ApiError(
            "DEVICE_ALREADY_ENROLLED",
            (
                "This computer is registered to another employee. HR has been told "
                "you tried to sign in and can reassign it to you from Devices."
            ),
            409,
        )
    else:
        device.capture_ack = None
        device.employee_id = employee.id
        device.device_name = device_info.device_name
        device.operating_system = device_info.operating_system
        device.agent_version = device_info.agent_version
        device.windows_username = device_info.windows_username
        device.mac_address = device_info.mac_address or device.mac_address
        device.last_ip_address = ip_address or device.last_ip_address
        device.status = "active"
        device.last_seen_at = datetime.now(UTC)

    refresh_device_location(
        device,
        client_ip=ip_address,
        reported_timezone=device_info.timezone,
        employee_timezone=employee.timezone,
    )
    token = issue_device_token(db, device)
    settings_row = get_or_create_tracking_settings(db, employee.company_id)
    db.commit()

    return {
        "company_id": str(employee.company_id),
        "employee": {
            "id": str(employee.id),
            "name": employee.name,
            "email": employee.email,
            "timezone": employee.timezone,
        },
        "device": {
            "id": str(device.id),
            "name": device.device_name,
            "installation_id": device.installation_id,
            "status": device.status,
            "timezone": device.timezone,
            "country_code": device.country_code,
            "timezone_source": device.timezone_source,
        },
        "device_token": token,
        "token_type": "bearer",
        "settings": configure(serialize_tracking_settings(settings_row), employee),
    }


def refresh_device_token(db: Session, device: Device, token_record: DeviceToken) -> dict[str, Any]:
    token_record.revoked_at = datetime.now(UTC)
    db.add(token_record)

    token = issue_device_token(db, device)
    db.commit()

    return {
        "device_token": token,
        "token_type": "bearer",
    }
