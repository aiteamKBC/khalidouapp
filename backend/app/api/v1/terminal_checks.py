"""No attendance payloads are accepted by these endpoints."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, UUID4
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser
from app.services import terminal_checks
from app.services.rate_limit import enforce_rate_limit

router = APIRouter(prefix="/terminal-checks", tags=["terminal-checks"])
Admin = Annotated[AdminUser, Depends(get_current_admin)]
Database = Annotated[Session, Depends(get_db)]


class ConnectionReport(BaseModel):
    model_config = ConfigDict(extra="forbid")
    check_id: UUID4
    hr_version: Literal["1.0.0", "1.0.1"]


@router.post("/codes", status_code=201)
def issue_code(request: Request, response: Response, admin: Admin, db: Database):
    enforce_rate_limit(request, action="hr-check-issue", limit=5, window_seconds=60)
    response.headers["Cache-Control"] = "private, no-store"
    return success_response(data=terminal_checks.issue(db, admin))


@router.post("/confirm")
def confirm(request: Request, payload: ConnectionReport, db: Database):
    enforce_rate_limit(request, action="hr-check-confirm", limit=12, window_seconds=60)
    code = request.headers.get("X-Khaliduo-Check", "")
    return success_response(
        data=terminal_checks.confirm(db, code, payload.check_id, payload.hr_version)
    )


@router.get("/latest")
def latest(response: Response, admin: Admin, db: Database):
    response.headers["Cache-Control"] = "private, no-store"
    return success_response(data=terminal_checks.latest(db, admin))
