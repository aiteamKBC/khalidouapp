"""Spec 013 — exam-station API, separate from admin and portal surfaces (section 3). Owner: agent A. See specs/013-employee-assessments/contracts.md.

Every call except ``/pair`` carries ``X-Exam-Device: <credential>``; every
call except ``/pair``, ``/device`` and ``/sign-in`` also carries
``Authorization: Bearer <kxs_ station token>``. Portal and admin JWTs are never
accepted here, and the station token is never accepted elsewhere.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Header, Request, Response
from starlette.concurrency import run_in_threadpool
from starlette.responses import FileResponse

from app.api.assessment_deps import Database
from app.api.hci_cache import no_store
from app.api.hci_io import read_package
from app.core.responses import success_response
from app.models.assessments import AssessmentExamDevice, AssessmentExamStationSession
from app.schemas.assessments import (
    StationAnswers,
    StationPair,
    StationRedeem,
    StationSignIn,
    StationStart,
)
from app.services import assessment_ai_marking, assessment_devices, assessment_station
from app.services.assessment_access import (
    require_assessments_enabled,
    require_candidates_enabled,
)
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


def station_device(
    db: Database, x_exam_device: Annotated[str | None, Header(alias="X-Exam-Device")] = None
) -> AssessmentExamDevice:
    return assessment_devices.authenticate_device(db, x_exam_device)


Device = Annotated[AssessmentExamDevice, Depends(station_device)]


def station_session(
    db: Database,
    device: Device,
    authorization: Annotated[str | None, Header()] = None,
) -> AssessmentExamStationSession:
    return assessment_station.authenticate_session(db, device, _bearer(authorization))


StationSession = Annotated[AssessmentExamStationSession, Depends(station_session)]


@router.post("/pair")
def pair(payload: StationPair, request: Request, db: Database):
    enforce_rate_limit(request, action="exam-station-pair", limit=10, window_seconds=60)
    return success_response(assessment_devices.pair(db, payload.pairing_code))


@router.get("/device")
def device(db: Database, device: Device):
    data = {"device_id": str(device.id), "device_name": device.name}
    db.commit()
    return success_response(data)


@router.post("/sign-in")
def sign_in(payload: StationSignIn, request: Request, db: Database, device: Device):
    # Same per-client limit as the portal's employee login.
    enforce_rate_limit(request, action="exam-station-login", limit=10, window_seconds=60)
    return success_response(assessment_station.sign_in(db, device, payload.email, payload.password))


@router.post("/sign-out", status_code=204)
def sign_out(db: Database, device: Device, authorization: Annotated[str | None, Header()] = None):
    assessment_station.sign_out(db, device, _bearer(authorization))
    return Response(status_code=204)


@router.post("/redeem")
def redeem(
    payload: StationRedeem, request: Request, db: Database, device: Device, session: StationSession
):
    enforce_rate_limit(request, action="exam-station-redeem", limit=20, window_seconds=60)
    return success_response(assessment_station.redeem(db, device, session, payload.code))


# ---- spec 014: candidates (contracts.md section 4) -----------------------------------

Candidates = [Depends(require_candidates_enabled)]


@router.post("/candidate/unlock", dependencies=Candidates)
def candidate_unlock(
    payload: StationRedeem, request: Request, db: Database, session: StationSession
):
    enforce_rate_limit(request, action="exam-station-redeem", limit=20, window_seconds=60)
    return success_response(assessment_station.candidate_unlock(db, session, payload.code))


@router.get("/candidate/exams", dependencies=Candidates)
def candidate_exams(db: Database, session: StationSession):
    return success_response(assessment_station.candidate_exams(db, session))


@router.post("/candidate/exams/{request_id}/open", dependencies=Candidates)
def candidate_open(request_id: UUID, db: Database, device: Device, session: StationSession):
    return success_response(assessment_station.open_candidate_exam(db, device, session, request_id))


@router.get("/attempt/intro")
def intro(db: Database, session: StationSession):
    return success_response(assessment_station.intro(db, session))


@router.post("/attempt/start")
def start(payload: StationStart, db: Database, session: StationSession):
    return success_response(assessment_station.start(db, session, payload))


@router.get("/attempt")
def attempt(db: Database, session: StationSession):
    return success_response(assessment_station.current_attempt(db, session))


@router.put("/attempt/answers")
async def answers(request: Request, db: Database, session: StationSession):
    payload = await read_package(request, StationAnswers, 4 * 1024 * 1024)
    return success_response(await run_in_threadpool(assessment_station.save, db, session, payload))


@router.post("/attempt/submit")
async def submit(request: Request, db: Database, session: StationSession, tasks: BackgroundTasks):
    payload = await read_package(request, StationAnswers, 4 * 1024 * 1024)
    attempt_id, company_id = session.attempt_id, session.company_id
    result = await run_in_threadpool(assessment_station.submit, db, session, payload)
    if attempt_id is not None:
        # AI marking of written answers starts after the response is sent; the
        # submit never waits on OpenAI. Nothing to do on tests without AI marking.
        tasks.add_task(assessment_ai_marking.after_submit, db.get_bind(), company_id, attempt_id)
    return success_response(result)


@router.get("/attempt/figures/{asset_id}")
def figure(asset_id: UUID, db: Database, session: StationSession):
    path, content_type = assessment_station.figure(db, session, asset_id)
    return FileResponse(
        path,
        media_type=content_type,
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )
