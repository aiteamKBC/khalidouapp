"""Spec 013/014/015 — the /exam API, separate from admin and portal surfaces.

Owner: agent A. See specs/015-exam-access/contracts.md ("Exam API").

There is no exam device (spec 015): no pairing, no device credential; an
``X-Exam-Device`` header, if still sent, is ignored. Every call except the
two sign-ins carries ``Authorization: Bearer <kxs_ exam session token>``.
``/sign-in/portal`` alone accepts an employee portal token, only to skip the
password step; it creates a separate exam session. Admin JWTs are never
accepted here, and the exam token is never accepted elsewhere.

AI marking starts after every exam submit made during a call, including a
submit caused by time running out (then the call answers
``EXAM_ATTEMPT_EXPIRED`` and still starts it).
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Header, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.responses import FileResponse

from app.api.assessment_deps import Database, Person
from app.api.hci_cache import no_store
from app.api.hci_io import read_package
from app.core.exceptions import ApiError
from app.core.responses import error_response, success_response
from app.models.assessments import AssessmentExamStationSession
from app.schemas.assessments import (
    StationAnswers,
    StationExit,
    StationRedeem,
    StationSignIn,
    StationStart,
    StationTicketRedeem,
)
from app.services import (
    assessment_ai_marking,
    assessment_own_device,
    assessment_station,
    assessment_station_logging,
)
from app.services.assessment_access import require_assessments_enabled
from app.services.rate_limit import enforce_rate_limit

router = APIRouter(
    prefix="/exam-station",
    tags=["exam-station"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)


def _bearer(authorization: str | None) -> str | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    return authorization.split(" ", 1)[1].strip()


# Spec 022: the tracker's exam window adds this header to every API request.
WindowKey = Annotated[str | None, Header(alias="X-Khaliduo-Window")]


def station_session(
    request: Request,
    db: Database,
    authorization: Annotated[str | None, Header()] = None,
    window_key: WindowKey = None,
) -> AssessmentExamStationSession:
    session = assessment_station.authenticate_session(db, _bearer(authorization), window_key)
    # Spec 021: a 5xx later in this request is filed under this person.
    request.state.log_company_id = session.company_id
    request.state.log_employee_id = session.employee_id
    return session


StationSession = Annotated[AssessmentExamStationSession, Depends(station_session)]


def _error(error: ApiError) -> JSONResponse:
    """The same JSON the app's ApiError handler renders (app.main)."""
    response = error_response(
        code=error.code,
        message=error.message,
        status_code=error.status_code,
        details=error.details,
    )
    retry_after = error.details.get("retry_after_seconds")
    if error.status_code == 429 and retry_after is not None:
        response.headers["Retry-After"] = str(retry_after)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    return response


def _start_marking(db: Session, tasks: BackgroundTasks) -> bool:
    """AI marking for every exam this call submitted; runs after the response."""
    submitted = assessment_station.submitted_attempts(db)
    for company_id, attempt_id in submitted:
        tasks.add_task(assessment_ai_marking.after_submit, db.get_bind(), company_id, attempt_id)
    return bool(submitted)


def _call(db: Session, tasks: BackgroundTasks, use_case, *args):
    """Run a use case; an exam it submitted is marked even when it answers an error.

    A raised exception's response carries no background tasks, so an error
    after a submit (``EXAM_ATTEMPT_EXPIRED``) is returned as the identical
    error JSON with the marking task attached."""
    try:
        result = use_case(db, *args)
    except ApiError as error:
        if not _start_marking(db, tasks):
            raise
        return _error(error)
    _start_marking(db, tasks)
    return result


def _answer(result):
    return result if isinstance(result, Response) else success_response(result)


@router.post("/sign-in")
def sign_in(payload: StationSignIn, request: Request, db: Database, tasks: BackgroundTasks):
    # Same per-client limit as the portal's employee login; the per-email
    # lock (5 wrong passwords in 15 minutes) is kept by the service.
    enforce_rate_limit(request, action="exam-station-login", limit=10, window_seconds=60)
    return _answer(_call(db, tasks, assessment_station.sign_in, payload.email, payload.password))


@router.post("/sign-in/portal")
def sign_in_portal(request: Request, db: Database, person: Person, tasks: BackgroundTasks):
    """Skip the password with a valid employee portal token; the code is still needed."""
    enforce_rate_limit(request, action="exam-station-login", limit=10, window_seconds=60)
    return _answer(_call(db, tasks, assessment_station.sign_in_portal, person))


@router.post("/sign-in/ticket")
def sign_in_ticket(
    payload: StationTicketRedeem,
    request: Request,
    db: Database,
    tasks: BackgroundTasks,
    window_key: WindowKey = None,
):
    """Spec 022: the tracker's single-use ticket opens an own-device session
    (no code). Refused unless the tracker window key comes with it."""
    enforce_rate_limit(request, action="exam-station-login", limit=10, window_seconds=60)
    return _answer(
        _call(db, tasks, assessment_own_device.redeem_ticket, payload.ticket, window_key)
    )


@router.get("/session")
def current_session(db: Database, session: StationSession):
    """Who this exam session is for and how it was opened (``access``)."""
    return success_response(assessment_station.session_view(db, session))


@router.post("/sign-out", status_code=204)
def sign_out(db: Database, authorization: Annotated[str | None, Header()] = None):
    assessment_station.sign_out(db, _bearer(authorization))
    return Response(status_code=204)


@router.post("/redeem")
def redeem(
    payload: StationRedeem,
    request: Request,
    db: Database,
    session: StationSession,
    tasks: BackgroundTasks,
):
    enforce_rate_limit(request, action="exam-station-redeem", limit=20, window_seconds=60)
    return _answer(_call(db, tasks, assessment_station.redeem, session, payload.code))


@router.get("/exams")
def exams(db: Database, session: StationSession, tasks: BackgroundTasks):
    return _answer(_call(db, tasks, assessment_station.exams, session))


@router.post("/exams/{request_id}/open")
def open_exam(request_id: UUID, db: Database, session: StationSession, tasks: BackgroundTasks):
    return _answer(_call(db, tasks, assessment_station.open_exam, session, request_id))


@router.get("/attempt/intro")
def intro(db: Database, session: StationSession):
    return success_response(assessment_station.intro(db, session))


@router.post("/attempt/start")
def start(payload: StationStart, db: Database, session: StationSession, tasks: BackgroundTasks):
    return _answer(_call(db, tasks, assessment_station.start, session, payload))


@router.post("/attempt/acknowledge-exits")
def acknowledge_exits(db: Database, session: StationSession, tasks: BackgroundTasks):
    """Spec 021: the "I understand" tick for the forced-submit rule (first time wins)."""
    return _answer(_call(db, tasks, assessment_station.acknowledge_exits, session))


@router.post("/attempt/exits")
def exits(payload: StationExit, db: Database, session: StationSession, tasks: BackgroundTasks):
    """Spec 021: one exit from the exam page; at the limit the exam is submitted
    and AI marking starts after the response, as for a normal submit. No per-IP
    limit: a whole exam room shares one address and no exit may be dropped."""
    return _answer(_call(db, tasks, assessment_station.record_exit, session, payload))


@router.get("/attempt")
def attempt(db: Database, session: StationSession, tasks: BackgroundTasks):
    return _answer(_call(db, tasks, assessment_station.current_attempt, session))


@router.put("/attempt/answers")
async def answers(request: Request, db: Database, session: StationSession, tasks: BackgroundTasks):
    payload = await read_package(request, StationAnswers, 4 * 1024 * 1024)
    return _answer(
        await run_in_threadpool(_call, db, tasks, assessment_station_logging.save, session, payload)
    )


@router.post("/attempt/submit")
async def submit(request: Request, db: Database, session: StationSession, tasks: BackgroundTasks):
    payload = await read_package(request, StationAnswers, 4 * 1024 * 1024)
    # AI marking of written answers starts after the response is sent; the
    # submit never waits on OpenAI. Nothing to do on tests without AI marking.
    return _answer(
        await run_in_threadpool(
            _call, db, tasks, assessment_station_logging.submit, session, payload
        )
    )


@router.get("/attempt/figures/{asset_id}")
def figure(asset_id: UUID, db: Database, session: StationSession, tasks: BackgroundTasks):
    found = _call(db, tasks, assessment_station.figure, session, asset_id)
    if isinstance(found, Response):
        return found
    path, content_type = found
    return FileResponse(
        path,
        media_type=content_type,
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )
