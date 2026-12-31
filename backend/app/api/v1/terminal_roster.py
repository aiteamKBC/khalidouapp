"""Company roster review. No attendance logs, credentials or biometric payloads."""

import unicodedata
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import UUID4, BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser
from app.services import terminal_roster
from app.services.rate_limit import enforce_rate_limit


def private(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(
    prefix="/terminal-roster", tags=["terminal-roster"], dependencies=[Depends(private)]
)
Admin = Annotated[AdminUser, Depends(get_current_admin)]
Database = Annotated[Session, Depends(get_db)]


class Review(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tab: Literal["terminal", "employees", "changes"] = "terminal"
    page: int = Field(default=1, ge=1, le=1000)
    search: str = Field(default="", max_length=80)


class Person(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    number: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,32}$")
    name: str = Field(max_length=100)

    @field_validator("name")
    @classmethod
    def clean_name(cls, name: str):
        if any(unicodedata.category(c).startswith("C") for c in name):
            raise ValueError("Invalid name")
        return name.strip()


class Snapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID4
    people: list[Person] = Field(min_length=1, max_length=2000)

    @field_validator("people")
    @classmethod
    def unique_numbers(cls, people):
        if len({p.number for p in people}) != len(people):
            raise ValueError("Duplicate terminal number")
        return people


async def parse_snapshot(request: Request) -> Snapshot:
    enforce_rate_limit(request, action="roster-upload", limit=12, window_seconds=60)
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 1_048_576:
            raise ApiError("ROSTER_TOO_LARGE", "Snapshot too large.", 413)
        raw.extend(chunk)
    try:
        return Snapshot.model_validate_json(raw)
    except ValidationError:
        raise ApiError("ROSTER_INVALID", "Invalid terminal roster.", 422) from None


@router.post("/codes", status_code=201)
def issue(request: Request, db: Database, admin: Admin):
    enforce_rate_limit(request, action="roster-code", limit=5, window_seconds=60)
    return success_response(data=terminal_roster.issue(db, admin))


@router.post("/preview")
def preview(request: Request, db: Database):
    enforce_rate_limit(request, action="roster-preview", limit=12, window_seconds=60)
    return success_response(
        data=terminal_roster.preview(db, request.headers.get("X-Khaliduo-Roster", ""))
    )


@router.post("/import")
def receive(request: Request, db: Database, snapshot: Annotated[Snapshot, Depends(parse_snapshot)]):
    return success_response(
        data=terminal_roster.receive(
            db,
            request.headers.get("X-Khaliduo-Roster", ""),
            snapshot.request_id,
            [p.model_dump() for p in snapshot.people],
        )
    )


@router.post("/review")
def review(payload: Review, db: Database, admin: Admin):
    return success_response(
        data=terminal_roster.review(db, admin, payload.tab, payload.page, payload.search)
    )


class Link(BaseModel):
    model_config = ConfigDict(extra="forbid")
    number: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,32}$")
    employee_id: UUID
    action: Literal["link", "unlink"]
    expected_name: str | None = Field(default=None, max_length=100)


@router.post("/link")
def change_link(payload: Link, db: Database, admin: Admin):
    return success_response(
        data=terminal_roster.change_link(
            db, admin, payload.number, payload.employee_id, payload.action, payload.expected_name
        )
    )


class Acknowledge(BaseModel):
    model_config = ConfigDict(extra="forbid")
    number: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,32}$")
    token: UUID
    employee_id: UUID | None


class RegistrationLabel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    number: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]{1,32}$")
    employee_id: UUID | None = None
    label: Literal["IT", "Remote", "Sales", "Terminal only"] | None
    expected_name: str = Field(max_length=100)


@router.post("/acknowledge")
def acknowledge(payload: Acknowledge, db: Database, admin: Admin):
    return success_response(
        data=terminal_roster.update_registration(db, admin, **payload.model_dump())
    )


@router.post("/label")
def edit_label(payload: RegistrationLabel, db: Database, admin: Admin):
    return success_response(
        data=terminal_roster.label_registration(db, admin, **payload.model_dump())
    )
