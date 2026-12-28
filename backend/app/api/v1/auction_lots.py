"""Spec 023 M4: awarding quantities and parts, and what nobody took (contract-m4.md).

Dashboard only, under ``/auction-houses``. Every answer is the ``Comparison`` of the task.
"""

from typing import Any
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy.orm import Session

from app.api.assessment_deps import Database
from app.api.auction_deps import LinkedAdmin
from app.api.v1.auction_tasks import ENABLED
from app.core.responses import success_response
from app.models import AdminUser
from app.schemas.auction_houses import AssignRest, AwardParts, AwardUnits, DropRest, RelistRest
from app.services import auction_lot_awards, auction_rest, auction_viewers

router = APIRouter(prefix="/auction-houses", tags=["auction-houses"], dependencies=ENABLED)


def _saved(db: Session, admin: AdminUser, task_id: UUID) -> dict[str, Any]:
    db.commit()
    answer = auction_viewers.comparison(db, admin, task_id)
    db.commit()  # Whoever was shown the bids is remembered.
    return success_response(answer)


@router.post("/tasks/{task_id}/award-units")
def award_units(task_id: UUID, body: AwardUnits, db: Database, admin: LinkedAdmin):
    auction_lot_awards.award_units(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.post("/tasks/{task_id}/award-parts")
def award_parts(task_id: UUID, body: AwardParts, db: Database, admin: LinkedAdmin):
    auction_lot_awards.award_parts(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.post("/tasks/{task_id}/rest/relist")
def relist(task_id: UUID, body: RelistRest, db: Database, admin: LinkedAdmin):
    auction_rest.relist(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.post("/tasks/{task_id}/rest/assign")
def assign(task_id: UUID, body: AssignRest, db: Database, admin: LinkedAdmin):
    auction_rest.assign(db, admin, task_id, body)
    return _saved(db, admin, task_id)


@router.post("/tasks/{task_id}/rest/drop")
def drop(task_id: UUID, body: DropRest, db: Database, admin: LinkedAdmin):
    auction_rest.drop(db, admin, task_id, body)
    return _saved(db, admin, task_id)
