"""Spec 022: job description routes (contracts.md section 5).

Three routers, all thin: HR (``/job-descriptions``, HR and general admin; every
other admin gets 404 from the service), the employee portal
(``/employee-portal/job-description``) and the tracker mirror
(``/agent/me/job-description``, device auth; approve records the device and
agent version). Visibility is enforced in ``app.services.job_descriptions``.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response

from app.api.assessment_deps import Admin, Database, Person
from app.api.deps import DeviceAuthContext, get_current_device
from app.api.hci_cache import no_store
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.models import Employee
from app.schemas.job_descriptions import (
    Attach,
    BulkSend,
    CombinedPdf,
    EmployeeComment,
    ImportConfirm,
    JobDescriptionCreate,
    PortalApprove,
    RequestUpdate,
    SendBody,
    SignedOnPaper,
    TrackerApprove,
    VersionFields,
)
from app.services import job_description_import, job_descriptions
from app.services.assessment_report_render import content_disposition

router = APIRouter(prefix="/job-descriptions", tags=["job-descriptions"], dependencies=[Depends(no_store)])
portal_router = APIRouter(
    prefix="/employee-portal/job-description", tags=["employee-portal"], dependencies=[Depends(no_store)]
)
agent_router = APIRouter(prefix="/agent/me/job-description", tags=["desktop-agent"], dependencies=[Depends(no_store)])

Device = Annotated[DeviceAuthContext, Depends(get_current_device)]


def _pdf(content: bytes, file_name: str) -> Response:
    return Response(
        content=content,
        media_type="application/pdf",
        headers={"Content-Disposition": content_disposition(file_name), "X-Content-Type-Options": "nosniff"},
    )


def _input(body: VersionFields) -> job_descriptions.VersionInput:
    fields = body.model_fields_set
    return job_descriptions.VersionInput(
        job_title=body.job_title,
        department=body.department,
        language=body.language,
        effective_date=body.effective_date,
        effective_date_set="effective_date" in fields,
        content=body.content,
        update_job_title=body.update_job_title,
        what_changed=body.what_changed,
        what_changed_set="what_changed" in fields,
    )


# ---- HR ------------------------------------------------------------------------------


@router.get("")
def list_job_descriptions(
    db: Database,
    admin: Admin,
    state: str | None = Query(None, max_length=30),
    department: str | None = Query(None, max_length=200),
    team_id: UUID | None = None,
    q: str | None = Query(None, max_length=200),
    not_responded: bool = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
):
    return success_response(
        job_descriptions.list_job_descriptions(
            db, admin, state=state, department=department, team_id=team_id, q=q,
            not_responded=not_responded, page=page, page_size=page_size,
        )
    )


@router.post("")
def create_job_description(body: JobDescriptionCreate, db: Database, admin: Admin):
    return success_response(job_descriptions.create_job_description(db, admin, body.employee_id, _input(body)))


@router.get("/export.csv")
def export_csv(db: Database, admin: Admin):
    content = job_descriptions.export_csv(db, admin)
    return Response(
        content=content.encode("utf-8-sig"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": content_disposition("Job descriptions status.csv")},
    )


@router.post("/send")
def bulk_send(body: BulkSend, db: Database, admin: Admin):
    return success_response(
        job_descriptions.bulk_send(db, admin, ids=body.ids, all_drafts=body.all_drafts, dry_run=body.dry_run)
    )


@router.post("/pdf/combined")
def combined_pdf(body: CombinedPdf, db: Database, admin: Admin):
    content, _count = job_descriptions.combined_pdf(db, admin, body.ids)
    return _pdf(content, "Job descriptions.pdf")


@router.post("/import/preview")
async def import_preview(request: Request, db: Database, admin: Admin):
    if "multipart/form-data" in request.headers.get("content-type", ""):
        form = await request.form()
        upload = form.get("file")
        if upload is None or not hasattr(upload, "read"):
            raise ApiError("JD_IMPORT_INVALID", "Choose a JSON file.", 422, {"field": "file", "problem": "required"})
        raw = await upload.read(job_description_import.FILE_MAX_BYTES + 1)
    else:
        raw = await request.body()
    if len(raw) > job_description_import.FILE_MAX_BYTES:
        raise ApiError("JD_IMPORT_INVALID", "This file is too large.", 422, {"field": "file", "problem": "larger than 5 MB"})
    return success_response(await run_in_threadpool(job_description_import.preview, db, admin, raw))


@router.post("/import/confirm")
def import_confirm(body: ImportConfirm, db: Database, admin: Admin):
    decisions = [decision.model_dump(mode="json") for decision in body.decisions]
    return success_response(job_description_import.confirm(db, admin, body.file_token, decisions))


@router.patch("/requests/{request_id}")
def handle_request(request_id: UUID, body: RequestUpdate, db: Database, admin: Admin):
    return success_response(job_descriptions.handle_request(db, admin, request_id, body.status))


@router.put("/versions/{version_id}")
def update_draft(version_id: UUID, body: VersionFields, db: Database, admin: Admin):
    return success_response(job_descriptions.update_draft(db, admin, version_id, _input(body)))


@router.post("/versions/{version_id}/send")
def send_version(version_id: UUID, db: Database, admin: Admin, body: SendBody | None = None):
    what_changed = body.what_changed if body is not None and "what_changed" in body.model_fields_set else None
    return success_response(job_descriptions.send_version(db, admin, version_id, what_changed))


@router.post("/versions/{version_id}/withdraw")
def withdraw_version(version_id: UUID, db: Database, admin: Admin):
    return success_response(job_descriptions.withdraw_version(db, admin, version_id))


@router.get("/versions/{version_id}/pdf")
def version_pdf(version_id: UUID, db: Database, admin: Admin):
    content, name = job_descriptions.hr_version_pdf(db, admin, version_id)
    return _pdf(content, name)


@router.get("/{jd_id}")
def detail(jd_id: UUID, db: Database, admin: Admin):
    return success_response(job_descriptions.detail(db, admin, jd_id))


@router.post("/{jd_id}/versions")
def copy_to_draft(jd_id: UUID, db: Database, admin: Admin):
    return success_response(job_descriptions.copy_to_draft(db, admin, jd_id))


@router.post("/{jd_id}/remind")
def remind(jd_id: UUID, db: Database, admin: Admin):
    return success_response(job_descriptions.remind(db, admin, jd_id))


@router.post("/{jd_id}/attach")
def attach(jd_id: UUID, body: Attach, db: Database, admin: Admin):
    return success_response(job_descriptions.attach(db, admin, jd_id, body.employee_id))


@router.put("/{jd_id}/signed-on-paper")
def signed_on_paper(jd_id: UUID, body: SignedOnPaper, db: Database, admin: Admin):
    return success_response(job_descriptions.set_signed_on_paper(db, admin, jd_id, body.signed_on))


# ---- employee portal and tracker -----------------------------------------------------


def _view(db, employee: Employee, base: str):
    return success_response(job_descriptions.employee_view(db, employee, download_base=base, mark_viewed=True))


def _device_employee(db: Database, auth: Device) -> Employee:
    employee = db.get(Employee, auth.device.employee_id) if auth.device.employee_id else None
    if employee is None or employee.company_id != auth.device.company_id:
        raise job_descriptions.not_found()
    return employee


DeviceEmployee = Annotated[Employee, Depends(_device_employee)]


@portal_router.get("")
def portal_view(db: Database, employee: Person):
    return _view(db, employee, job_descriptions.PORTAL_BASE)


@portal_router.post("/versions/{version_id}/approve")
def portal_approve(version_id: UUID, request: Request, db: Database, employee: Person, body: PortalApprove | None = None):
    return success_response(
        job_descriptions.approve(
            db, employee, version_id, via="portal",
            app_version=request.headers.get("user-agent"),
            expected_hash=body.content_hash if body else None,
        )
    )


@portal_router.post("/versions/{version_id}/request-changes")
def portal_request_changes(version_id: UUID, body: EmployeeComment, db: Database, employee: Person):
    return success_response(job_descriptions.request_changes(db, employee, version_id, body.comment, body.section))


@portal_router.post("/request-edit")
def portal_request_edit(body: EmployeeComment, db: Database, employee: Person):
    return success_response(job_descriptions.request_edit(db, employee, body.comment, body.section))


@portal_router.get("/versions/{version_id}/pdf")
def portal_pdf(version_id: UUID, db: Database, employee: Person):
    content, name = job_descriptions.employee_pdf(db, employee, version_id)
    return _pdf(content, name)


@agent_router.get("")
def agent_view(db: Database, employee: DeviceEmployee):
    return _view(db, employee, job_descriptions.AGENT_BASE)


@agent_router.post("/versions/{version_id}/approve")
def agent_approve(version_id: UUID, db: Database, auth: Device, employee: DeviceEmployee, body: TrackerApprove | None = None):
    return success_response(
        job_descriptions.approve(
            db, employee, version_id, via="tracker", device=auth.device,
            app_version=auth.device.agent_version or (body.agent_version if body else None),
            expected_hash=body.content_hash if body else None,
            download_base=job_descriptions.AGENT_BASE,
        )
    )


@agent_router.post("/versions/{version_id}/request-changes")
def agent_request_changes(version_id: UUID, body: EmployeeComment, db: Database, employee: DeviceEmployee):
    return success_response(
        job_descriptions.request_changes(db, employee, version_id, body.comment, body.section, download_base=job_descriptions.AGENT_BASE)
    )


@agent_router.post("/request-edit")
def agent_request_edit(body: EmployeeComment, db: Database, employee: DeviceEmployee):
    return success_response(
        job_descriptions.request_edit(db, employee, body.comment, body.section, download_base=job_descriptions.AGENT_BASE)
    )


@agent_router.get("/versions/{version_id}/pdf")
def agent_pdf(version_id: UUID, db: Database, employee: DeviceEmployee):
    content, name = job_descriptions.employee_pdf(db, employee, version_id)
    return _pdf(content, name)
