"""Spec 013 — open track, staff survey, capture pause, schedule, insights (section 4). Owner: agent B. See specs/013-employee-assessments/contracts.md."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from starlette.responses import FileResponse

from app.api.assessment_deps import Access, Database, Person
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessments import (
    CapturePauseInput,
    SurveyActionInput,
    SurveyActionUpdate,
    SurveyCloseNow,
    SurveySettings,
    SurveySubmit,
)
from app.services import assessment_open, assessment_survey, assessment_survey_reading
from app.services.assessment_access import require_assessments_enabled
from app.services.assessment_open import OpenRolloutRequest

router = APIRouter(
    prefix="",
    tags=["assessments-open"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
PORTAL = "/employee-portal/assessments"


# ---- employee portal -----------------------------------------------------------


@router.get(f"{PORTAL}/open")
def open_overview(db: Database, employee: Person):
    return success_response(assessment_open.overview(db, employee))


@router.get(f"{PORTAL}/survey/current")
def current_survey(db: Database, employee: Person, language: Literal["en", "ar"] = "en"):
    return success_response(assessment_open.survey_form(db, employee, language))


@router.get(f"{PORTAL}/survey/current/figures/{{asset_id}}")
def survey_figure(asset_id: UUID, db: Database, employee: Person):
    # Fetched for the whole survey when the form loads, never per answer.
    path, content_type = assessment_open.survey_figure(db, employee, asset_id)
    db.commit()
    return FileResponse(
        path,
        media_type=content_type,
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.post(f"{PORTAL}/survey/current/responses")
def answer_survey(payload: SurveySubmit, db: Database, employee: Person):
    # Never logs or echoes the answers; returns no response id.
    return success_response(assessment_survey.submit(db, employee, payload))


@router.post(f"{PORTAL}/capture-pause")
def pause_capture(payload: CapturePauseInput, db: Database, employee: Person):
    return success_response(
        assessment_survey.start_pause(db, employee, payload.reason, payload.assignment_id)
    )


@router.get(f"{PORTAL}/capture-pause")
def capture_pause_status(
    db: Database, employee: Person, reason: Literal["survey", "wellbeing"] = Query()
):
    return success_response(assessment_survey.pause_status(db, employee, reason))


@router.delete(f"{PORTAL}/capture-pause", status_code=204)
def resume_capture(db: Database, employee: Person):
    assessment_survey.stop_pause(db, employee)
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


# ---- HR: schedule (H8) -----------------------------------------------------------


@router.get("/assessments/schedule")
def schedule(db: Database, access: Access):
    return success_response(assessment_open.schedule(db, access))


@router.post("/assessments/schedule/rollouts", status_code=201)
def rollout(payload: OpenRolloutRequest, db: Database, access: Access):
    return success_response(assessment_open.rollout(db, access, payload))


@router.get("/assessments/schedule/survey")
def survey_settings(db: Database, access: Access):
    return success_response(assessment_survey.settings_view(db, access))


@router.put("/assessments/schedule/survey")
def save_survey_settings(payload: SurveySettings, db: Database, access: Access):
    return success_response(assessment_survey.save_settings(db, access, payload))


# ---- HR: survey counts, reminders, insights, actions (H8, H10) -------------------


@router.get("/assessments/survey/windows")
def survey_windows(db: Database, access: Access):
    return success_response(assessment_survey.list_windows(db, access))


@router.get("/assessments/survey/windows/{window_id}/participation")
def survey_participation(window_id: UUID, db: Database, access: Access):
    return success_response(assessment_survey.participation(db, access, window_id))


@router.post("/assessments/survey/windows/{window_id}/remind")
def survey_remind(window_id: UUID, db: Database, access: Access):
    return success_response(assessment_survey.remind(db, access, window_id))


@router.post("/assessments/survey/windows/{window_id}/close")
def survey_close_now(window_id: UUID, payload: SurveyCloseNow, db: Database, access: Access):
    # HR only; body {"confirm": true}. 409 SURVEY_NOT_OPEN when the window is not open.
    return success_response(assessment_survey.close_now(db, access, window_id, payload))


@router.get("/assessments/survey/windows/{window_id}/reading")
def survey_reading(window_id: UUID, db: Database, access: Access):
    return success_response(assessment_survey_reading.reading(db, access, window_id))


@router.post("/assessments/survey/windows/{window_id}/reading", status_code=202)
def survey_reading_again(window_id: UUID, db: Database, access: Access):
    # Queues a reading for the worker; never calls OpenAI in the request.
    return success_response(assessment_survey_reading.request_again(db, access, window_id))


@router.get("/assessments/survey/insights")
def survey_insights(
    db: Database,
    access: Access,
    window_id: UUID | None = Query(None),
    team_id: UUID | None = Query(None),
):
    return success_response(assessment_survey.insights(db, access, window_id, team_id))


@router.get("/assessments/survey/actions")
def survey_actions(
    db: Database,
    access: Access,
    window_id: UUID | None = Query(None),
    status: Literal["open", "done", "dropped"] | None = Query(None),
):
    return success_response(assessment_survey.list_actions(db, access, window_id, status))


@router.post("/assessments/survey/actions", status_code=201)
def create_survey_action(payload: SurveyActionInput, db: Database, access: Access):
    return success_response(assessment_survey.create_action(db, access, payload))


@router.patch("/assessments/survey/actions/{action_id}")
def update_survey_action(
    action_id: UUID, payload: SurveyActionUpdate, db: Database, access: Access
):
    return success_response(assessment_survey.update_action(db, access, action_id, payload))


# ---- HR: more screenshot-pause time for one check-in ------------------------------


@router.post("/assessments/attempts/{attempt_id}/pause-time/reset")
def reset_pause_time(attempt_id: UUID, db: Database, access: Access):
    # HR only. Gives the full allowance back; answers are not touched.
    return success_response(assessment_survey.reset_pause_time(db, access, attempt_id))


# ---- HR/admin: explicit deletion (no automatic purge) ----------------------------


@router.delete("/assessments/attempts/{attempt_id}")
def delete_attempt(attempt_id: UUID, db: Database, access: Access):
    return success_response(assessment_open.delete_attempt(db, access, attempt_id))
