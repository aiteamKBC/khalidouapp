"""Spec 023 M5: routine tasks and their versions (contract-m5.md).

Dashboard only, under ``/auction-houses``. Publishing a version is creating a task, so it is in
``auction_tasks``.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from app.api.assessment_deps import Database
from app.api.auction_deps import LinkedAdmin
from app.api.v1.auction_tasks import ENABLED
from app.core.responses import success_response
from app.schemas.auction_houses import MakeRoutine, RoutineUpdate
from app.services import auction_routine_form, auction_routine_views, auction_routines

router = APIRouter(prefix="/auction-houses", tags=["auction-houses"], dependencies=ENABLED)


@router.get("/routines/{routine_id}")
def routine(routine_id: UUID, db: Database, admin: LinkedAdmin):
    return success_response(auction_routine_views.routine_detail(db, admin, routine_id))


@router.get("/routines/{routine_id}/next")
def next_version(routine_id: UUID, db: Database, admin: LinkedAdmin):
    return success_response(auction_routine_form.next_version(db, admin, routine_id))


@router.patch("/routines/{routine_id}")
def update(routine_id: UUID, body: RoutineUpdate, db: Database, admin: LinkedAdmin):
    auction_routines.update(db, admin, routine_id, body)
    db.commit()
    return success_response(auction_routine_views.routine_detail(db, admin, routine_id))


@router.post("/tasks/{task_id}/routine")
def make(task_id: UUID, body: MakeRoutine, db: Database, admin: LinkedAdmin):
    routine_id = auction_routines.make(db, admin, task_id, body)
    db.commit()
    return success_response(auction_routine_views.routine_detail(db, admin, routine_id))


@router.get("/{house_id}/routines")
def routines(
    house_id: UUID,
    db: Database,
    admin: LinkedAdmin,
    cursor: Annotated[str | None, Query(max_length=120)] = None,
):
    return success_response(auction_routine_views.routine_list(db, admin, house_id, cursor))
