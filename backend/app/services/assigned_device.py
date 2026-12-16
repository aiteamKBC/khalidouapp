"""Spec 022: the employee's assigned tracking computer.

``assigned_device`` = the employee's ``devices`` row with ``status ==
"active"`` and ``revoked_at IS NULL``, seen most recently (``last_seen_at``
DESC NULLS LAST, then ``registered_at`` DESC). "Pending a change" = an
unresolved ``device_sign_in_attempts`` row for that device (someone else tried
to sign in on it and HR has not decided yet).

One helper for own-device exam tickets, the Employees list and person panel,
and the Profile. Reads only; scoped by company.
"""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Device, Employee
from app.models.device_sign_in_attempt import DeviceSignInAttempt


def _order():
    return (
        Device.last_seen_at.desc().nulls_last(),
        Device.registered_at.desc(),
        Device.id,
    )


def _usable(company_id: UUID):
    return (
        Device.company_id == company_id,
        Device.status == "active",
        Device.revoked_at.is_(None),
    )


def assigned_device(
    db: Session, employee_or_id: Employee | UUID, company_id: UUID | None = None
) -> Device | None:
    """The assigned device of one employee, or None."""
    if isinstance(employee_or_id, Employee):
        employee_id, company = employee_or_id.id, employee_or_id.company_id
    else:
        employee_id, company = employee_or_id, company_id
        if company is None:
            company = db.scalar(select(Employee.company_id).where(Employee.id == employee_id))
            if company is None:
                return None
    return db.scalar(
        select(Device)
        .where(*_usable(company), Device.employee_id == employee_id)
        .order_by(*_order())
        .limit(1)
    )


def assigned_devices(db: Session, company_id: UUID, employee_ids) -> dict[UUID, Device]:
    """employee id -> assigned device, for a page of people (one query)."""
    ids = list(dict.fromkeys(value for value in employee_ids if value))
    if not ids:
        return {}
    found: dict[UUID, Device] = {}
    for device in db.scalars(
        select(Device)
        .where(*_usable(company_id), Device.employee_id.in_(ids))
        .order_by(Device.employee_id, *_order())
    ):
        found.setdefault(device.employee_id, device)
    return found


def device_change_pending(db: Session, device: Device) -> bool:
    """True while someone's sign-in on this computer waits for HR."""
    return (
        db.scalar(
            select(DeviceSignInAttempt.id)
            .where(
                DeviceSignInAttempt.company_id == device.company_id,
                DeviceSignInAttempt.device_id == device.id,
                DeviceSignInAttempt.resolved_at.is_(None),
            )
            .limit(1)
        )
        is not None
    )


def device_view(device: Device | None) -> dict | None:
    """``{name, agent_version}`` for lists and panels; None when unassigned."""
    if device is None:
        return None
    return {"name": device.device_name, "agent_version": device.agent_version}
