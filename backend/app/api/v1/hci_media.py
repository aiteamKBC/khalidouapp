from typing import Annotated
from uuid import UUID
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_employee
from app.api.hci_deps import Context, Database
from app.api.hci_io import read_bounded
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.models import Employee
from app.services import hci_response_assets as service

router = APIRouter(prefix="/hci", tags=["hci-response-media"], dependencies=[Depends(no_store)])
Person = Annotated[Employee, Depends(get_current_employee)]


def download(content, metadata):
    filename = (
        "speaking-response.wav" if metadata["content_type"] == "audio/wav" else "work-sample.txt"
    )
    return Response(
        content,
        media_type=metadata["content_type"],
        headers={
            "Cache-Control": "no-store",
            "Pragma": "no-cache",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'",
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(filename, safe=""),
        },
    )


@router.post("/me/assignments/{assignment_id}/attachments", status_code=201)
async def upload(
    assignment_id: UUID,
    request: Request,
    db: Database,
    person: Person,
    item_id: str = Query(min_length=1, max_length=120),
    filename: str = Query(min_length=1, max_length=255),
):
    content = await read_bounded(request, service.MAX_BYTES)
    return success_response(
        await run_in_threadpool(
            service.upload, db, person, assignment_id, item_id, filename, content
        )
    )


@router.get("/me/assignments/{assignment_id}/attachments/{identity}")
def own(assignment_id: UUID, identity: UUID, db: Database, person: Person):
    return download(*service.own_read(db, person, assignment_id, identity))


@router.get("/results/{assignment_id}/attachments/{identity}")
def assessor(assignment_id: UUID, identity: UUID, db: Database, context: Context):
    return download(*service.assessor_read(db, context, assignment_id, identity))
