"""Spec 022: the employee's assigned device (contracts.md section 2).

Assigned device = the employee's ``devices`` row that is active and not
revoked, seen most recently (``last_seen_at``, then ``registered_at``).
Used by own-device exam tickets, the Employees list/panel and the Profile.
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Device, Employee


def assigned_device(db: Session, employee: Employee) -> Device | None:
    return db.scalar(
        select(Device)
        .where(
            Device.company_id == employee.company_id,
            Device.employee_id == employee.id,
            Device.status == "active",
            Device.revoked_at.is_(None),
        )
        .order_by(Device.last_seen_at.desc().nulls_last(), Device.registered_at.desc())
        .limit(1)
    )
