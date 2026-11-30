"""Read-only proof for legacy desktop records whose local owner was not stored."""

from uuid import UUID
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.models import Device, Screenshot, WorkSession


def owned_sync_references(
    db: Session, device: Device, session_ids: list[UUID], screenshot_ids: list[UUID]
) -> dict:
    def owned(model, ids):
        if not ids:
            return []
        return [
            str(value)
            for value in db.scalars(
                select(model.id).where(
                    model.id.in_(ids),
                    model.company_id == device.company_id,
                    model.employee_id == device.employee_id,
                    model.device_id == device.id,
                )
            ).all()
        ]

    return {
        "session_ids": owned(WorkSession, session_ids),
        "screenshot_ids": owned(Screenshot, screenshot_ids),
    }
