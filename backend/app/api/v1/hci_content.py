from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Query, Request, Response
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from app.api.hci_deps import Context, Database
from app.api.hci_io import read_bounded, read_package
from app.core.responses import success_response
from app.schemas.hci_content import (
    AssessorDefinition,
    InstrumentCreate,
    InstrumentStatus,
    Module,
    PublishInput,
    ReviewInput,
    VersionDraft,
    VersionUpdate,
)
from app.services import hci_assets, hci_content as service


router = APIRouter(prefix="/hci/content", tags=["hci-content"])


@router.get("/instruments")
def list_instruments(
    db: Database,
    context: Context,
    search: str = Query("", max_length=120),
    module: Module | None = None,
    active: bool | None = None,
    state: Literal["no_versions", "draft", "in_review", "approved", "published", "retired"]
    | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = service.list_instruments(
        db, context, search, module, active, page, page_size, state=state
    )
    return success_response(data, meta)


@router.post("/instruments", status_code=201)
def create_instrument(payload: InstrumentCreate, db: Database, context: Context):
    return success_response(service.create_instrument(db, context, payload))


@router.patch("/instruments/{instrument_id}")
def set_instrument_status(
    instrument_id: UUID, payload: InstrumentStatus, db: Database, context: Context
):
    return success_response(service.set_instrument_status(db, context, instrument_id, payload))


@router.get("/instruments/{instrument_id}/versions")
def list_versions(
    instrument_id: UUID,
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = service.list_versions(db, context, instrument_id, page, page_size)
    return success_response(data, meta)


@router.post("/instruments/{instrument_id}/versions", status_code=201)
async def create_version(instrument_id: UUID, request: Request, db: Database, context: Context):
    context.require("hci.content.manage", company_write=True)
    payload = await read_package(request, VersionDraft)
    return success_response(
        await run_in_threadpool(service.create_version, db, context, instrument_id, payload)
    )


@router.get("/versions/{version_id}")
def read_version(version_id: UUID, db: Database, context: Context):
    return success_response(service.read_version(db, context, version_id))


@router.get("/versions/{version_id}/questions")
def read_questions(
    version_id: UUID,
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = service.read_questions(db, context, version_id, page, page_size)
    return success_response(data, meta)


@router.get("/versions/{version_id}/editor")
def read_editor(version_id: UUID, db: Database, context: Context):
    return success_response(service.read_editor(db, context, version_id))


@router.put("/versions/{version_id}")
async def edit_version(version_id: UUID, request: Request, db: Database, context: Context):
    context.require("hci.content.manage", company_write=True)
    payload = await read_package(request, VersionUpdate)
    return success_response(
        await run_in_threadpool(service.edit_version, db, context, version_id, payload)
    )


@router.post("/versions/{version_id}/actions/{action}")
def transition(
    version_id: UUID,
    action: Literal["submit", "return", "retire"],
    payload: ReviewInput,
    db: Database,
    context: Context,
):
    return success_response(
        service.transition(
            db, context, version_id, action, payload.expected_revision, payload.review_note
        )
    )


@router.post("/versions/{version_id}/publish")
def publish(version_id: UUID, payload: PublishInput, db: Database, context: Context):
    return success_response(
        service.transition(
            db,
            context,
            version_id,
            "publish",
            payload.expected_revision,
            payload.review_note,
            payload,
        )
    )


@router.post("/versions/{version_id}/approve")
def approve(version_id: UUID, payload: PublishInput, db: Database, context: Context):
    return success_response(
        service.transition(
            db,
            context,
            version_id,
            "approve",
            payload.expected_revision,
            payload.review_note,
            payload,
        )
    )


@router.post("/versions/{version_id}/clone", status_code=201)
def clone_version(
    version_id: UUID,
    db: Database,
    context: Context,
    label: str = Query(min_length=1, max_length=80),
):
    return success_response(service.clone_version(db, context, version_id, label))


@router.put("/versions/{version_id}/assessor")
async def save_assessor(
    version_id: UUID,
    request: Request,
    db: Database,
    context: Context,
    expected_revision: int = Query(ge=1),
):
    context.require("hci.assessor.manage", company_write=True)
    payload = await read_package(request, AssessorDefinition, 1024 * 1024)
    return success_response(
        await run_in_threadpool(
            service.save_assessor, db, context, version_id, expected_revision, payload
        )
    )


@router.get("/versions/{version_id}/assessor")
def read_assessor(version_id: UUID, db: Database, context: Context, response: Response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    return success_response(service.read_assessor(db, context, version_id))


@router.post("/instruments/{instrument_id}/assets", status_code=201)
async def create_asset(
    instrument_id: UUID,
    request: Request,
    response: Response,
    db: Database,
    context: Context,
    filename: str = Query(min_length=1, max_length=255),
):
    context.require("hci.content.manage", company_write=True)
    content = await read_bounded(request, hci_assets.MAX_ASSET_BYTES)
    data, created = await run_in_threadpool(
        hci_assets.create_asset, db, context, instrument_id, filename, content
    )
    response.status_code = 201 if created else 200
    return success_response(data)


@router.get("/assets/{asset_id}")
def read_asset(asset_id: UUID, db: Database, context: Context):
    asset, path = hci_assets.read_asset(db, context, asset_id)
    return FileResponse(
        path,
        media_type=asset.content_type,
        filename=asset.original_name,
        content_disposition_type="inline",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )
