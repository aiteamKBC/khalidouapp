from uuid import UUID
from datetime import datetime

from fastapi import APIRouter, Depends, Query

from app.api.hci_deps import Context, Database
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.hci_governance import (
    CatalogDraft,
    CatalogPublish,
    CatalogUpdate,
    ValidationInput,
    ValidationReview,
)
from app.services import hci_governance as service
from app.services import hci_analytics
from app.services import hci_planning
from app.schemas.hci_planning import PlanInput, PlanLaunch, PlanCopy, PlanRepeat
from app.schemas.hci_delivery import RevisionInput

router = APIRouter(prefix="/hci", tags=["hci-governance"], dependencies=[Depends(no_store)])


@router.get("/configuration/options")
def options(db: Database, context: Context):
    return success_response(service.catalog_options(db, context))


@router.get("/configuration/defaults")
def defaults(db: Database, context: Context):
    context.require("hci.settings.view", company_write=True)
    return success_response(service.active_catalog(db, context.admin.company_id))


@router.get("/configuration/versions")
def versions(
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = service.list_catalogs(db, context, page, page_size)
    return success_response(data, meta)


@router.post("/configuration/versions", status_code=201)
def create(payload: CatalogDraft, db: Database, context: Context):
    return success_response(service.create_catalog(db, context, payload))


@router.get("/configuration/versions/{identity}")
def detail(identity: UUID, db: Database, context: Context):
    return success_response(service.read_catalog(db, context, identity))


@router.put("/configuration/versions/{identity}")
def update(identity: UUID, payload: CatalogUpdate, db: Database, context: Context):
    return success_response(service.update_catalog(db, context, identity, payload))


@router.post("/configuration/versions/{identity}/publish")
def publish(identity: UUID, payload: CatalogPublish, db: Database, context: Context):
    return success_response(service.publish_catalog(db, context, identity, payload))


@router.get("/versions/{version_id}/coverage")
def coverage(
    version_id: UUID,
    db: Database,
    context: Context,
    specialization: str = Query(min_length=1, max_length=40),
    stack: str = Query(min_length=1, max_length=120),
    level: str = Query(min_length=1, max_length=20),
    blueprint_id: str = Query("default", min_length=1, max_length=40),
    department_id: UUID | None = None,
):
    return success_response(
        service.coverage(
            db, context, version_id, specialization, stack, level, blueprint_id, department_id
        )
    )


@router.get("/versions/{version_id}/validation")
def validation(
    version_id: UUID,
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = service.list_evidence(db, context, version_id, page, page_size)
    return success_response(data, meta)


@router.post("/versions/{version_id}/validation", status_code=201)
def record_validation(version_id: UUID, payload: ValidationInput, db: Database, context: Context):
    return success_response(service.add_evidence(db, context, version_id, payload))


@router.post("/validation/{identity}/review")
def review_validation(identity: UUID, payload: ValidationReview, db: Database, context: Context):
    return success_response(service.review_evidence(db, context, identity, payload))


@router.get("/reports")
def reports(
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = hci_analytics.list_releases(db, context, page, page_size)
    return success_response(data, meta)


@router.get("/reports/{identity}")
def report(identity: UUID, db: Database, context: Context):
    return success_response(hci_analytics.read_release(db, context, identity))


@router.post("/campaigns/{campaign_id}/report", status_code=201)
def release_report(campaign_id: UUID, db: Database, context: Context):
    return success_response(hci_analytics.create_release(db, context, campaign_id))


@router.get("/assessment-templates")
def templates(db: Database, context: Context):
    return success_response(hci_planning.templates(db, context))


@router.get("/assessment-templates/{kind}/window")
def suggested_window(kind: str, db: Database, context: Context):
    return success_response(hci_planning.suggested_window(db, context, kind))


@router.get("/assessment-plans")
def plans(
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = hci_planning.list_plans(db, context, page, page_size)
    return success_response(data, meta)


@router.post("/assessment-plans", status_code=201)
def create_plan(payload: PlanInput, db: Database, context: Context):
    return success_response(hci_planning.create_plan(db, context, payload))


@router.get("/assessment-plans/{identity}")
def plan(identity: UUID, db: Database, context: Context):
    return success_response(hci_planning.read_plan(db, context, identity))


@router.post("/assessment-plans/{identity}/launch")
def launch_plan(identity: UUID, payload: PlanLaunch, db: Database, context: Context):
    return success_response(hci_planning.launch_plan(db, context, identity, payload))


@router.post("/assessment-plans/{identity}/copy", status_code=201)
def copy_plan(identity: UUID, payload: PlanCopy, db: Database, context: Context):
    return success_response(hci_planning.copy_plan(db, context, identity, payload))


@router.post("/assessment-plans/{identity}/close")
def close_plan(identity: UUID, payload: RevisionInput, db: Database, context: Context):
    return success_response(
        hci_planning.close_plan(db, context, identity, payload.expected_revision)
    )


@router.put("/assessment-plans/{identity}/recurrence")
def repeat_plan(identity: UUID, payload: PlanRepeat, db: Database, context: Context):
    return success_response(hci_planning.repeat_plan(db, context, identity, payload))


@router.get("/calendar")
def calendar(
    db: Database,
    context: Context,
    starts_at: datetime,
    ends_at: datetime,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = hci_planning.calendar(db, context, starts_at, ends_at, page, page_size)
    return success_response(data, meta)
