"""Spec 022: the employee's exam device (his assigned tracking computer).

A usable device is a ``devices`` row with ``status == "active"`` and
``revoked_at IS NULL``. The exam device is:

1. the usable device HR or a general admin marked "Exam device"; else
2. the only usable device, when the employee has exactly one; else
3. none ("several devices, none chosen" when he has two or more).

Registering a device never creates or moves the mark; revoking or
reassigning the marked device clears it (see ``clear_mark``). "Pending a
change" = an unresolved ``device_sign_in_attempts`` row for that device.

One helper for own-device exam tickets, the Employees list and person panel,
the Devices page and the Profile. Reads only, except ``mark``/``clear_mark``;
scoped by company.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import Device, Employee
from app.models.device_sign_in_attempt import DeviceSignInAttempt

# exam device states
CHOSEN = "chosen"  # HR marked one usable device
ONLY = "only"  # exactly one usable device
UNCHOSEN = "unchosen"  # two or more usable devices, none marked
NO_DEVICE = "none"  # no usable device
STATES = (CHOSEN, ONLY, UNCHOSEN, NO_DEVICE)


@dataclass(frozen=True)
class ExamDevice:
    state: str
    device: Device | None
    active_count: int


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


def _decide(devices: list[Device]) -> ExamDevice:
    marked = [device for device in devices if device.exam_device_marked_at is not None]
    if marked:
        return ExamDevice(CHOSEN, marked[0], len(devices))
    if len(devices) == 1:
        return ExamDevice(ONLY, devices[0], 1)
    if devices:
        return ExamDevice(UNCHOSEN, None, len(devices))
    return ExamDevice(NO_DEVICE, None, 0)


def exam_devices(db: Session, company_id: UUID, employee_ids) -> dict[UUID, ExamDevice]:
    """employee id -> exam device decision, for a page of people (one query).

    Every id asked for is in the result (``none`` when he has no device).
    """
    ids = list(dict.fromkeys(value for value in employee_ids if value))
    if not ids:
        return {}
    grouped: dict[UUID, list[Device]] = {employee_id: [] for employee_id in ids}
    for device in db.scalars(
        select(Device)
        .where(*_usable(company_id), Device.employee_id.in_(ids))
        .order_by(Device.employee_id, *_order())
    ):
        grouped[device.employee_id].append(device)
    return {employee_id: _decide(devices) for employee_id, devices in grouped.items()}


def _employee_and_company(db: Session, employee_or_id, company_id):
    if isinstance(employee_or_id, Employee):
        return employee_or_id.id, employee_or_id.company_id
    if company_id is None:
        company_id = db.scalar(select(Employee.company_id).where(Employee.id == employee_or_id))
    return employee_or_id, company_id


def exam_device(
    db: Session, employee_or_id: Employee | UUID, company_id: UUID | None = None
) -> ExamDevice:
    """The exam device decision for one employee."""
    employee_id, company = _employee_and_company(db, employee_or_id, company_id)
    if company is None:
        return ExamDevice(NO_DEVICE, None, 0)
    return exam_devices(db, company, [employee_id])[employee_id]


def assigned_device(
    db: Session, employee_or_id: Employee | UUID, company_id: UUID | None = None
) -> Device | None:
    """The exam device of one employee, or None."""
    return exam_device(db, employee_or_id, company_id).device


def assigned_devices(db: Session, company_id: UUID, employee_ids) -> dict[UUID, Device]:
    """employee id -> exam device, for a page of people; people without one are left out."""
    return {
        employee_id: decision.device
        for employee_id, decision in exam_devices(db, company_id, employee_ids).items()
        if decision.device is not None
    }


def unchosen_employee_ids(company_id: UUID):
    """SQL: ids of employees with two or more usable devices and none marked."""
    return (
        select(Device.employee_id)
        .where(*_usable(company_id))
        .group_by(Device.employee_id)
        .having(func.count(Device.id) >= 2, func.count(Device.exam_device_marked_at) == 0)
    )


def mark(db: Session, device: Device, admin_user_id: UUID | None) -> Device | None:
    """Mark ``device`` as its employee's exam device.

    Returns the device that held the mark before (None if none). Flushes; the
    caller commits and writes the audit entry.
    """
    if device.status != "active" or device.revoked_at is not None:
        raise ApiError("DEVICE_NOT_ACTIVE", "Only an active computer can be the exam device.", 409)
    previous = db.scalar(
        select(Device)
        .where(
            Device.company_id == device.company_id,
            Device.employee_id == device.employee_id,
            Device.exam_device_marked_at.is_not(None),
        )
        .with_for_update()
    )
    if previous is not None and previous.id == device.id:
        return previous
    if previous is not None:
        previous.exam_device_marked_at = None
        previous.exam_device_marked_by_admin_user_id = None
        db.flush()
    device.exam_device_marked_at = datetime.now(UTC)
    device.exam_device_marked_by_admin_user_id = admin_user_id
    db.flush()
    return previous


def clear_mark(device: Device) -> bool:
    """Remove the exam device mark (on revoke or reassign); True if it was set."""
    if device.exam_device_marked_at is None:
        return False
    device.exam_device_marked_at = None
    device.exam_device_marked_by_admin_user_id = None
    return True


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


def exam_device_view(decision: ExamDevice) -> dict:
    """``{state, active_devices}`` for lists, panels and the tracker."""
    return {"state": decision.state, "active_devices": decision.active_count}
