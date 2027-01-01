"""Explicitly separate the task dashboard from both general admin and employee sessions."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse
from app.api.assessment_deps import Database
from app.api.deps import get_bearer_token
from app.api.v1.work_flow import ENABLED, Offset, Owner, saved
from app.core.responses import success_response
from app.schemas.work_flow import Decision, Proposal, RoleDefinition
from app.services import task_workspace as work, workspace_roles, work_inbox

router = APIRouter(prefix="/task-admin", tags=["task-admin"], dependencies=ENABLED)
settings = APIRouter(prefix="/settings/work/roles", tags=["settings"], dependencies=ENABLED)


def identity(token: Annotated[str, Depends(get_bearer_token)], db: Database):
    return work.current(db, token)


Member = Annotated[work.Viewer, Depends(identity)]


@settings.get("")
def roles(db: Database, admin: Owner):
    return success_response(workspace_roles.available(db, admin))


@settings.post("")
def create_role(body: RoleDefinition, request: Request, db: Database, admin: Owner):
    return saved(db, workspace_roles.create(db, admin, body, request))


@settings.delete("/{key}")
def remove_role(key: UUID, request: Request, db: Database, admin: Owner):
    workspace_roles.remove(db, admin, key, request)
    return saved(db)


@router.get("/summary")
def summary(db: Database, viewer: Member):
    return success_response(work.summary(db, viewer))


@router.get("/houses")
def houses(viewer: Member):
    viewer.require("propose")
    return success_response(
        [
            dict(id=str(g.house_id), name=label, company=False)
            for g, r, label in viewer.entries
            if r.propose
        ]
    )


@router.get("/requests")
def mine(db: Database, viewer: Member, offset: Offset = 0):
    return success_response(
        work_inbox.requests(db, viewer.employee, offset, houses=viewer.require("propose"))
    )


@router.post("/requests")
def new(body: Proposal, db: Database, viewer: Member):
    return saved(db, work.proposal(db, viewer, body))


@router.get("/tests")
def tests(db: Database, viewer: Member, offset: Offset = 0):
    return success_response(
        work_inbox.tests(db, viewer.employee, offset, houses=viewer.require("test"))
    )


@router.get("/tests/{key}/files/{file_id}")
def evidence(key: UUID, file_id: UUID, db: Database, viewer: Member):
    path, row = work_inbox.file(db, viewer.employee, key, file_id, houses=viewer.require("test"))
    return FileResponse(
        path,
        filename=row.file_name,
        media_type="application/octet-stream",
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.post("/tests/{key}")
def decision(key: UUID, body: Decision, db: Database, viewer: Member):
    return saved(
        db, work_inbox.decide(db, viewer.employee, key, body, houses=viewer.require("test"))
    )
