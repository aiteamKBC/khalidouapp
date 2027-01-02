"""Private transport for HR stations. The station never receives profile details."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import UUID4, BaseModel, ConfigDict, Field, ValidationError, field_validator

from app.api.v1.terminal_roster import Admin, Database, Snapshot, private, parse_snapshot
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.services import punch_report, terminal_attendance, terminal_pairs
from app.services.rate_limit import enforce_rate_limit

router = APIRouter(prefix="/terminal-pair", tags=["terminal-pair"], dependencies=[Depends(private)])


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Start(Strict):
    terminal_tag: str = Field(pattern=r"^[a-f0-9]{64}$")
    supports_lease: bool = Field(default=False, strict=True)


class Approve(Strict):
    device_number: str = Field(pattern=r"^[0-9]{10}$")
    backup_for: UUID | None = None


class Disconnect(Strict):
    connection_id: UUID


class Status(Strict):
    include_receipts: bool = Field(default=False, strict=True)
    mode: Literal[
        "waiting", "directory", "live", "range", "gap", "offline", "clock", "checked", "reconciling"
    ]


class Lease(Strict):
    previous: UUID4 | None = None
    release: bool = Field(default=False, strict=True)
    mode: Literal[
        "waiting", "directory", "live", "range", "gap", "offline", "clock", "checked", "reconciling"
    ]


class CapabilityReport(Strict):
    """Only normalized observations, never arbitrary option names or values."""

    build: Literal["1.0.1.12"]
    result: Literal["complete", "partial", "interrupted"]
    model_read: Literal["verified", "unknown"]
    push_version: Literal["reported", "unknown"]
    push_flag: Literal["on", "off", "unknown"]
    server_type: Literal["zero", "other", "unknown"]
    server_port: Literal["configured", "zero", "unknown"]
    https_flag: Literal["on", "off", "unknown"]


class Punch(Strict):
    number: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,32}$")
    occurred_at: datetime
    kind: int = Field(strict=True, ge=0, le=255)

    @field_validator("occurred_at", mode="before")
    @classmethod
    def local_time(cls, value):
        if not isinstance(value, str) or len(value) != 19:
            raise ValueError("Invalid device time")
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%S")


class Punches(Strict):
    request_id: UUID4
    mode: Literal["live", "range", "gap", "checked", "reconciling"]
    events: list[Punch] = Field(min_length=1, max_length=200)


def station(request: Request):
    enforce_rate_limit(request, action="station-sync", limit=90, window_seconds=60)
    return request.headers.get("X-Khaliduo-Station", "")


Token = Annotated[str, Depends(station)]


def reader_fence(request: Request):
    return request.headers.get("X-Khaliduo-Reader")


Fence = Annotated[str | None, Depends(reader_fence)]


@router.post("/lease")
def lease(payload: Lease, db: Database, token: Token):
    return success_response(
        data=terminal_pairs.lease(db, token, payload.previous, payload.mode, payload.release)
    )


@router.post("/start")
def start(request: Request, payload: Start, db: Database):
    enforce_rate_limit(request, action="station-start", limit=6, window_seconds=600)
    return success_response(
        data=terminal_pairs.start(db, payload.terminal_tag, payload.supports_lease)
    )


@router.post("/approve")
def approve(request: Request, payload: Approve, db: Database, admin: Admin):
    enforce_rate_limit(request, action="station-approval", limit=8, window_seconds=600)
    return success_response(
        data=terminal_pairs.approve(db, admin, payload.device_number, payload.backup_for)
    )


@router.post("/disconnect")
def disconnect(payload: Disconnect, db: Database, admin: Admin):
    return success_response(data=terminal_pairs.disconnect(db, admin, payload.connection_id))


@router.post("/status")
def status(payload: Status, db: Database, token: Token, fence: Fence):
    return success_response(
        data=terminal_pairs.status(db, token, payload.mode, payload.include_receipts, fence)
    )


@router.post("/capabilities")
def capabilities(payload: CapabilityReport, db: Database, token: Token, fence: Fence):
    return success_response(
        data=terminal_pairs.capabilities(db, token, payload.model_dump(), fence)
    )


@router.post("/directory")
def directory(
    snapshot: Annotated[Snapshot, Depends(parse_snapshot)], db: Database, token: Token, fence: Fence
):
    return success_response(
        data=terminal_pairs.directory(
            db, token, snapshot.request_id, [p.model_dump() for p in snapshot.people], fence
        )
    )


async def parse_punches(request: Request):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 65536:
            raise ApiError("TOO_LARGE", "Event batch too large.", 413)
        raw.extend(chunk)
    try:
        return Punches.model_validate_json(raw)
    except ValidationError:
        raise ApiError("EVENTS_INVALID", "Invalid event batch.", 422) from None


@router.post("/events")
def events(
    db: Database, token: Token, batch: Annotated[Punches, Depends(parse_punches)], fence: Fence
):
    return success_response(
        data=terminal_pairs.events(
            db, token, batch.request_id, [p.model_dump() for p in batch.events], batch.mode, fence
        )
    )


class Report(Strict):
    start: date
    end: date
    page: int = Field(default=1, ge=1, le=20000)
    search: str = Field(default="", max_length=80)
    employee_id: UUID | None = None


@router.post("/report")
def daily_report(payload: Report, db: Database, admin: Admin):
    return success_response(data=punch_report.company_report(db, admin, **payload.model_dump()))


class Ledger(Strict):
    period: str = Field(pattern=r"^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$")
    page: int = Field(default=1, ge=1, le=20000)
    search: str = Field(default="", max_length=80)
    employee_id: UUID | None = None


@router.post("/ledger")
def attendance(payload: Ledger, db: Database, admin: Admin):
    return success_response(data=terminal_attendance.ledger(db, admin, **payload.model_dump()))


@router.post("/ledger.xlsx")
def export(request: Request, payload: Ledger, db: Database, admin: Admin):
    enforce_rate_limit(request, action="terminal-workbook", limit=6, window_seconds=60)
    data = terminal_attendance.ledger(db, admin, export=True, **payload.model_dump())
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'attachment; filename="MB20-{payload.period}.xlsx"',
        },
    )


class ManualPunches(Strict):
    events: list[Punch] = Field(min_length=1, max_length=2000)


@router.post("/import-file")
def import_file(request: Request, payload: ManualPunches, db: Database, admin: Admin):
    enforce_rate_limit(request, action="terminal-file", limit=6, window_seconds=60)
    return success_response(
        data=terminal_attendance.import_rows(
            db, admin, [item.model_dump() for item in payload.events]
        )
    )
