"""Employee-specific capture consent lives outside tracking and time accounting."""
from uuid import uuid4

from sqlalchemy import func, select

from app.core.exceptions import ApiError
from app.models import Device, Employee, TrackingSettings
from app.services.audit import record_audit_log
from app.services.permissions import is_super_admin


def owner(admin):
    if not is_super_admin(admin) or admin.status != "active":
        raise ApiError("CAPTURE_MANAGER_REQUIRED", "Only the company owner can change capture.", 403)


def people(db, admin, search):
    owner(admin)
    query = select(Employee.id, Employee.name, Employee.employee_code).where(
        Employee.company_id == admin.company_id, Employee.status == "active"
    )
    if search.strip():
        query = query.where(Employee.name.icontains(search.strip(), autoescape=True) |
                            Employee.employee_code.icontains(search.strip(), autoescape=True))
    return [{"id": str(idx), "name": name, "code": code}
            for idx, name, code in db.execute(query.order_by(Employee.name, Employee.id).limit(25))]


def preference(db, admin, employee_id, *, change=None, request=None):
    owner(admin)
    query = select(Employee).where(Employee.company_id == admin.company_id,
                                    Employee.id == employee_id, Employee.status == "active")
    if change is not None:
        query = query.with_for_update()
    person = db.scalar(query.execution_options(populate_existing=True))
    if person is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "Employee profile was not found.", 404)
    if change is not None:
        if person.capture_revision != change.revision:
            raise ApiError("CAPTURE_CHANGED", "The setting changed elsewhere. Review it and retry.", 409)
        if person.capture_allowed != change.enabled:
            person.capture_allowed = change.enabled
            person.capture_revision = str(uuid4())
            record_audit_log(db, admin, "updated", "employee_screen_capture",
                             entity_id=employee_id, details={"enabled": change.enabled}, request=request)
            db.flush()
    total, acknowledged = db.execute(select(
        func.count(Device.id), func.count(Device.id).filter(Device.capture_ack == person.capture_revision)
    ).where(Device.company_id == admin.company_id, Device.employee_id == employee_id,
            Device.revoked_at.is_(None), Device.status != "revoked")).one()
    company = db.scalar(select(TrackingSettings.screenshot_enabled).where(
        TrackingSettings.company_id == admin.company_id))
    return {"enabled": person.capture_allowed, "company_enabled": company is not False,
            "revision": person.capture_revision, "devices": total,
            "confirmed": acknowledged if person.capture_revision else 0}


def configure(settings, employee):
    return {**settings, "screenshot_enabled": bool(settings["screenshot_enabled"] and employee.capture_allowed),
            "capture_revision": employee.capture_revision}


def acknowledge(device, employee, revision):
    if (revision and revision == employee.capture_revision and
            device.employee_id == employee.id and device.company_id == employee.company_id):
        device.capture_ack = revision


def require_capture(db, device, revision):
    # One check for every write, including retries of uploads initiated before a toggle.
    # A share lock serializes the write with a concurrent flip, even on a stale identity map.
    row = db.execute(select(Employee.capture_allowed, Employee.capture_revision).where(
        Employee.id == device.employee_id, Employee.company_id == device.company_id
    ).with_for_update(read=True)).one_or_none()
    if row and row.capture_allowed and row.capture_revision == revision:
        settings = db.scalar(select(TrackingSettings).where(
            TrackingSettings.company_id == device.company_id
        ).execution_options(populate_existing=True))
        if settings is None or settings.screenshot_enabled:
            return settings
    raise ApiError("SCREENSHOT_CAPTURE_DISABLED", "Screen capture is disabled or its policy changed.", 403)
