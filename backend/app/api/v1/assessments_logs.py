"""Spec 021 part 3: Assessments > Logs routes, problem reports and exam-page errors.

Contract: specs/021-exam-rules-and-logs/contracts.md section 3. Routes
authenticate, validate and delegate (``services.assessment_logs``).

- ``/assessments/logs/*``: HR and general admin only (403 for leaders and
  everyone else; checked in the service with ``access.require_hr()``).
- ``POST /exam-station/problem-reports`` and ``/exam-station/client-errors``:
  the signed-in exam session, like every other exam route.
- ``POST /assessments/me/problem-reports``: the employee portal session (the
  questionnaire player).
"""

from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response

from app.api.assessment_deps import Access, Database, Person
from app.api.hci_cache import no_store
from app.api.v1.exam_station import StationSession
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.schemas.assessment_logs import ClientErrorReport, ProblemReportCreate, ProblemReportUpdate
from app.services import assessment_logs
from app.services.assessment_access import require_assessments_enabled
from app.services.assessment_report_render import content_disposition
from app.services.rate_limit import limiter

router = APIRouter(
    prefix="",
    tags=["assessments-logs"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)

LOGS = "/assessments/logs"
DAY_PATTERN = r"^\d{4}-\d{2}-\d{2}$"
Page = Query(1, ge=1)
PageSize = Query(25, ge=1, le=100)


def _day(value: str | None, field: str) -> date | None:
    if value is None:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ApiError(
            "VALIDATION_ERROR", f"{field} must be a real date (YYYY-MM-DD).", 422
        ) from None


def log_filters(
    employee_id: UUID | None = None,
    instrument_id: UUID | None = None,
    attempt_id: UUID | None = None,
    event_type: str | None = Query(None, max_length=48),
    date_from: str | None = Query(None, pattern=DAY_PATTERN),
    date_to: str | None = Query(None, pattern=DAY_PATTERN),
    search: str | None = Query(None, max_length=120),
    status: Literal["open", "looking", "resolved"] | None = None,
) -> assessment_logs.LogFilters:
    return assessment_logs.LogFilters(
        employee_id=employee_id,
        instrument_id=instrument_id,
        attempt_id=attempt_id,
        event_type=event_type or None,
        date_from=_day(date_from, "date_from"),
        date_to=_day(date_to, "date_to"),
        search=search,
        status=status,
    )


Filters = Depends(log_filters)


def _csv(content: bytes, file_name: str) -> Response:
    return Response(
        content,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": content_disposition(file_name),
            "X-Content-Type-Options": "nosniff",
        },
    )


# ---- HR: the Logs page ----------------------------------------------------------------


@router.get(f"{LOGS}/events")
def events(
    db: Database,
    access: Access,
    kind: Literal["activity", "error"] = "activity",
    grouped: bool = True,
    filters: assessment_logs.LogFilters = Filters,
    page: int = Page,
    page_size: int = PageSize,
):
    rows, meta = assessment_logs.events(
        db, access, kind, filters, grouped=grouped, page=page, page_size=page_size
    )
    return success_response(rows, meta)


@router.get(f"{LOGS}/events.csv")
def events_csv(
    db: Database,
    access: Access,
    kind: Literal["activity", "error"] = "activity",
    grouped: bool = True,
    filters: assessment_logs.LogFilters = Filters,
):
    return _csv(*assessment_logs.events_csv(db, access, kind, filters, grouped=grouped))


@router.get(f"{LOGS}/reports")
def reports(
    db: Database,
    access: Access,
    filters: assessment_logs.LogFilters = Filters,
    page: int = Page,
    page_size: int = PageSize,
):
    rows, meta = assessment_logs.reports(db, access, filters, page, page_size)
    return success_response(rows, meta)


@router.get(f"{LOGS}/reports.csv")
def reports_csv(db: Database, access: Access, filters: assessment_logs.LogFilters = Filters):
    return _csv(*assessment_logs.reports_csv(db, access, filters))


@router.patch(f"{LOGS}/reports/{{report_id}}")
def update_report(report_id: UUID, payload: ProblemReportUpdate, db: Database, access: Access):
    return success_response(assessment_logs.update_report(db, access, report_id, payload))


@router.get(f"{LOGS}/attempts/{{attempt_id}}/timeline")
def timeline(attempt_id: UUID, db: Database, access: Access):
    return success_response(assessment_logs.timeline(db, access, attempt_id))


# ---- the exam page and the questionnaire player ----------------------------------------


@router.post("/exam-station/problem-reports", status_code=201)
def station_problem_report(payload: ProblemReportCreate, db: Database, session: StationSession):
    """Never pauses the timer: nothing here touches the attempt."""
    limiter.check(f"exam-problem-reports:{session.id}", limit=10, window_seconds=60)
    if payload.where == "player":
        raise ApiError("VALIDATION_ERROR", "where must be exam or exam_list here.", 422)
    return success_response(
        assessment_logs.create_report(
            db, session.company_id, session.employee_id, payload, session.attempt_id
        )
    )


@router.post("/exam-station/client-errors", status_code=201)
def station_client_error(
    payload: ClientErrorReport, request: Request, db: Database, session: StationSession
):
    limiter.check(f"exam-client-errors:{session.id}", limit=20, window_seconds=60)
    return success_response(
        assessment_logs.client_error(
            db, session, payload, getattr(request.state, "request_id", None)
        )
    )


@router.post("/assessments/me/problem-reports", status_code=201)
def portal_problem_report(payload: ProblemReportCreate, db: Database, person: Person):
    limiter.check(f"portal-problem-reports:{person.id}", limit=10, window_seconds=60)
    if payload.where != "player":
        raise ApiError("VALIDATION_ERROR", "where must be player here.", 422)
    return success_response(
        assessment_logs.create_report(db, person.company_id, person.id, payload)
    )
