"""Spec 013 — subjects, test bank, editor, keys, import, copy (section 5). Owner: agent E. See specs/013-employee-assessments/contracts.md."""

import csv
import io
import json
from datetime import date
from typing import Literal, TypeVar
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ValidationError
from starlette.concurrency import run_in_threadpool

from app.api.assessment_deps import Access, Database
from app.api.hci_cache import no_store
from app.api.hci_io import read_bounded
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.schemas.assessments import AssessmentKind, SubjectInput, SubjectUpdate, TestCreate, Track
from app.schemas.questionnaires import TestFamily
from app.services import assessment_bank as bank
from app.services import assessment_families
from app.services import assessment_import as importer
from app.services import assessment_people as people
from app.services.audit import record_audit_log
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/assessments",
    tags=["assessments-content"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
T = TypeVar("T", bound=BaseModel)
JSON_LIMIT = 4 * 1024 * 1024


async def read_json(request: Request, schema: type[T]) -> T:
    """Bounded JSON body. Errors name fields, never echo submitted text or keys."""
    if request.headers.get("content-type", "").split(";")[0].lower() != "application/json":
        raise ApiError("ASSESSMENT_JSON_REQUIRED", "Send the content as JSON.", 415)
    content = await read_bounded(request, JSON_LIMIT)
    try:
        raw = json.loads(content)
    except (ValueError, UnicodeError, RecursionError):
        raise ApiError("ASSESSMENT_INVALID_INPUT", "The request is not valid JSON.", 422) from None
    try:
        return schema.model_validate(raw)
    except ValidationError as error:
        raise ApiError(
            "ASSESSMENT_INVALID_INPUT",
            "Some fields are not valid.",
            422,
            details={"problems": bank.validation_problems(error)},
        ) from None


# ---- subjects ------------------------------------------------------------


@router.get("/subjects")
def list_subjects(db: Database, access: Access, active: bool | None = None):
    return success_response(bank.list_subjects(db, access, active))


@router.post("/subjects", status_code=201)
def create_subject(payload: SubjectInput, db: Database, access: Access):
    return success_response(bank.create_subject(db, access, payload))


@router.patch("/subjects/{subject_id}")
def update_subject(subject_id: UUID, payload: SubjectUpdate, db: Database, access: Access):
    return success_response(bank.update_subject(db, access, subject_id, payload))


# ---- bank ----------------------------------------------------------------


@router.get("/bank")
def list_bank(
    db: Database,
    access: Access,
    search: str = Query("", max_length=120),
    subject_id: UUID | None = None,
    track: Track | None = None,
    kind: AssessmentKind | None = None,
    state: Literal["draft", "published", "retired"] | None = None,
    level: int | None = Query(None, ge=1, le=6),
    mine: bool = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    rows, meta = bank.list_bank(
        db,
        access,
        search=search.strip(),
        subject_id=subject_id,
        track=track,
        kind=kind,
        state=state,
        level=level,
        mine=mine,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta)


@router.get("/markers")
def list_markers(db: Database, access: Access):
    """Who a test can name as marker (HR and team leaders; id, name, role)."""
    return success_response(bank.list_markers(db, access))


@router.post("/bank", status_code=201)
def create_test(payload: TestCreate, db: Database, access: Access):
    return success_response(bank.create_test(db, access, payload))


@router.get("/bank/{instrument_id}")
def read_test(instrument_id: UUID, db: Database, access: Access):
    return success_response(bank.read_test(db, access, instrument_id))


@router.patch("/bank/{instrument_id}")
def update_metadata(
    instrument_id: UUID, payload: bank.MetadataUpdate, db: Database, access: Access
):
    return success_response(bank.update_metadata(db, access, instrument_id, payload))


@router.put("/bank/{instrument_id}/draft")
async def save_draft(instrument_id: UUID, request: Request, db: Database, access: Access):
    access.require_leader_or_hr()
    payload = await read_json(request, bank.DraftSave)
    return success_response(
        await run_in_threadpool(bank.save_draft, db, access, instrument_id, payload)
    )


@router.get("/bank/{instrument_id}/preview")
def preview(
    instrument_id: UUID,
    db: Database,
    access: Access,
    version_id: UUID | None = None,
    language: Literal["en", "ar"] = "en",
):
    return success_response(
        bank.preview(db, access, instrument_id, version_id=version_id, language=language)
    )


@router.get("/bank/{instrument_id}/versions/{version_id}/keys")
def read_keys(instrument_id: UUID, version_id: UUID, db: Database, access: Access):
    return success_response(bank.read_keys(db, access, instrument_id, version_id))


@router.put("/bank/{instrument_id}/versions/{version_id}/keys")
async def save_keys(
    instrument_id: UUID, version_id: UUID, request: Request, db: Database, access: Access
):
    access.require_leader_or_hr()
    payload = await read_json(request, bank.KeysSave)
    return success_response(
        await run_in_threadpool(bank.save_keys, db, access, instrument_id, version_id, payload)
    )


@router.post("/bank/{instrument_id}/publish")
def publish(instrument_id: UUID, payload: bank.RevisionBody, db: Database, access: Access):
    return success_response(bank.publish(db, access, instrument_id, payload.expected_revision))


@router.patch("/bank/tests/{instrument_id}/family")
def update_family(instrument_id: UUID, payload: TestFamily, db: Database, access: Access):
    return success_response(assessment_families.update(db, access, instrument_id, payload))


@router.post("/bank/{instrument_id}/retire")
def retire(instrument_id: UUID, payload: bank.RevisionBody, db: Database, access: Access):
    return success_response(bank.retire(db, access, instrument_id, payload.expected_revision))


@router.post("/bank/{instrument_id}/copy", status_code=201)
def copy_test(instrument_id: UUID, payload: bank.CopyInput, db: Database, access: Access):
    return success_response(bank.copy_test(db, access, instrument_id, payload))


@router.post("/bank/{instrument_id}/images", status_code=201)
async def upload_image(
    instrument_id: UUID,
    request: Request,
    response: Response,
    db: Database,
    access: Access,
    filename: str = Query(min_length=1, max_length=255),
):
    access.require_leader_or_hr()
    content = await read_bounded(request, 8 * 1024 * 1024)
    data, created = await run_in_threadpool(
        bank.upload_image, db, access, instrument_id, filename, content
    )
    response.status_code = 201 if created else 200
    return success_response(data)


@router.get("/bank/{instrument_id}/images/{asset_id}")
def read_image(instrument_id: UUID, asset_id: UUID, db: Database, access: Access):
    path, content_type = bank.read_image(db, access, instrument_id, asset_id)
    return FileResponse(
        path,
        media_type=content_type,
        content_disposition_type="inline",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


# ---- import --------------------------------------------------------------


async def _upload(file: UploadFile, limit: int) -> bytes:
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise ApiError("ASSESSMENT_IMPORT_TOO_LARGE", "The file is larger than allowed.", 413)
    if not content:
        raise ApiError("ASSESSMENT_IMPORT_EMPTY", "The file is empty.", 422)
    return content


@router.post("/imports/spreadsheet", status_code=201)
async def import_spreadsheet(
    db: Database,
    access: Access,
    file: UploadFile = File(...),
    code: str = Form(..., min_length=1, max_length=40, pattern=r"^[A-Z][A-Z0-9_-]*$"),
    title: str = Form(..., min_length=1, max_length=240),
    track: Track = Form("exam"),
    kind: AssessmentKind = Form("exam"),
):
    access.require_leader_or_hr()
    content = await _upload(file, importer.MAX_FILE_BYTES)
    return success_response(
        await run_in_threadpool(
            importer.import_spreadsheet,
            db,
            access,
            filename=file.filename or "",
            content=content,
            code=code,
            title=title,
            track=track,
            kind=kind,
        )
    )


@router.post("/imports/word", status_code=201)
async def import_word(
    db: Database,
    access: Access,
    file: UploadFile = File(...),
    keys_file: UploadFile | None = File(None),
    code: str | None = Form(None, max_length=40, pattern=r"^[A-Z][A-Z0-9_-]*$"),
    title: str | None = Form(None, max_length=240),
    track: Track = Form("exam"),
    kind: AssessmentKind = Form("exam"),
):
    access.require_leader_or_hr()
    content = await _upload(file, importer.MAX_FILE_BYTES)
    keys = await _upload(keys_file, importer.MAX_FILE_BYTES) if keys_file is not None else None
    return success_response(
        await run_in_threadpool(
            importer.import_word,
            db,
            access,
            filename=file.filename or "",
            content=content,
            keys_content=keys,
            code=code,
            title=title,
            track=track,
            kind=kind,
        )
    )


@router.get("/imports/template.xlsx")
def template_xlsx(access: Access):
    access.require_leader_or_hr()
    return Response(
        importer.template_xlsx(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="assessment-template.xlsx"'},
    )


@router.get("/imports/template.csv")
def template_csv(access: Access):
    access.require_leader_or_hr()
    return Response(
        importer.template_csv(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="assessment-template.csv"'},
    )


# ---- People tab: who was given this test and how they did ------------------------

PersonType = Literal["employee", "candidate"]


def _people_filters(
    db, access, instrument_id, person_type, team_id, status, taken_from, taken_to, search
):
    lower, upper = people.day_bounds(db, access.admin.company_id, taken_from, taken_to)
    return {
        "person_type": person_type,
        "team_id": team_id,
        "status": status,
        "taken_from": lower,
        "taken_to": upper,
        "search": (search or "").strip()[:120] or None,
    }


@router.get("/bank/{instrument_id}/people")
def test_people(
    instrument_id: UUID,
    db: Database,
    access: Access,
    person_type: PersonType | None = None,
    team_id: UUID | None = None,
    status: str | None = Query(None, max_length=20),
    taken_from: date | None = None,
    taken_to: date | None = None,
    search: str | None = Query(None, max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    filters = _people_filters(
        db, access, instrument_id, person_type, team_id, status, taken_from, taken_to, search
    )
    data, meta = people.people_for_test(
        db, access, instrument_id, page=page, page_size=page_size, **filters
    )
    return success_response(data, meta)


@router.get("/bank/{instrument_id}/people.csv")
def test_people_csv(
    instrument_id: UUID,
    db: Database,
    access: Access,
    person_type: PersonType | None = None,
    team_id: UUID | None = None,
    status: str | None = Query(None, max_length=20),
    taken_from: date | None = None,
    taken_to: date | None = None,
    search: str | None = Query(None, max_length=120),
):
    """HR only. Same rows and filters as the tab, every page, no contact details."""
    if not access.is_hr:
        raise ApiError("ASSESSMENT_FORBIDDEN", "Only HR can export results.", 403)
    filters = _people_filters(
        db, access, instrument_id, person_type, team_id, status, taken_from, taken_to, search
    )
    instrument, rows, truncated = people.people_rows_for_test(db, access, instrument_id, **filters)
    buffer = io.StringIO()
    csv.writer(buffer).writerows(people.csv_rows(rows))
    record_audit_log(
        db,
        access.admin,
        "assessment_people_exported",
        "hci_instrument",
        entity_id=instrument.id,
        details={"rows": len(rows), "truncated": truncated},
    )
    db.commit()
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in instrument.code)[:40]
    return Response(
        content="\ufeff" + buffer.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{safe}-people.csv"'},
    )
