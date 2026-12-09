from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from starlette.concurrency import run_in_threadpool
from starlette.responses import FileResponse

from app.api.deps import get_current_employee
from app.api.hci_deps import Context, Database
from app.api.hci_io import read_package
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.models import Employee
from app.schemas.hci_delivery import (
    ActionInput,
    ActionReview,
    AnswerInput,
    AssignInput,
    CampaignInput,
    DepartmentPolicyInput,
    HumanMark,
    RevisionInput,
    RecurrenceInput,
    ScoringInput,
    StartInput,
)
from app.services import hci_attempts, hci_configuration, hci_delivery, hci_jobs, hci_reporting
from app.services import hci_recurring


router = APIRouter(prefix="/hci", tags=["hci-delivery"], dependencies=[Depends(no_store)])
Person = Annotated[Employee, Depends(get_current_employee)]


@router.get("/departments/{department_id}/eligibility")
def eligibility(department_id: UUID, db: Database, context: Context):
    return success_response(hci_configuration.department_policy(db, context, department_id))


@router.put("/departments/{department_id}/eligibility")
def save_eligibility(
    department_id: UUID, payload: DepartmentPolicyInput, db: Database, context: Context
):
    return success_response(
        hci_configuration.save_department_policy(db, context, department_id, payload)
    )


@router.put("/versions/{version_id}/scoring")
async def scoring(version_id: UUID, request: Request, db: Database, context: Context):
    context.require("hci.assessor.manage", company_write=True)
    payload = await read_package(request, ScoringInput, 256 * 1024)
    return success_response(
        await run_in_threadpool(hci_configuration.save_scoring, db, context, version_id, payload)
    )


@router.get("/versions/{version_id}/scoring-status")
def scoring_status(version_id: UUID, db: Database, context: Context):
    return success_response(hci_configuration.scoring_status(db, context, version_id))


@router.get("/campaigns")
def campaigns(
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = hci_delivery.list_campaigns(db, context, page, page_size)
    return success_response(data, meta)


@router.post("/campaigns", status_code=201)
def create_campaign(payload: CampaignInput, db: Database, context: Context):
    return success_response(hci_delivery.create_campaign(db, context, payload))


@router.post("/campaigns/{campaign_id}/activate")
def activate(campaign_id: UUID, payload: RevisionInput, db: Database, context: Context):
    return success_response(
        hci_delivery.activate_campaign(db, context, campaign_id, payload.expected_revision)
    )


@router.post("/campaigns/{campaign_id}/assign")
def assign(campaign_id: UUID, payload: AssignInput, db: Database, context: Context):
    return success_response(hci_delivery.allocate(db, context, campaign_id, payload))


@router.post("/campaigns/{campaign_id}/close")
def close(campaign_id: UUID, payload: RevisionInput, db: Database, context: Context):
    return success_response(
        hci_delivery.close_campaign(db, context, campaign_id, payload.expected_revision)
    )


@router.put("/campaigns/{campaign_id}/recurrence")
def recurrence(campaign_id: UUID, payload: RecurrenceInput, db: Database, context: Context):
    return success_response(
        hci_recurring.save_recurrence(
            db, context, campaign_id, payload.expected_revision, payload.months
        )
    )


@router.post("/maintenance")
def maintenance(db: Database, context: Context, limit: int = Query(100, ge=1, le=100)):
    return success_response(hci_jobs.maintain(db, context, limit))


@router.get("/employees/{employee_id}/assignments")
def employee_assignments(
    employee_id: UUID,
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = hci_reporting.employee_assignments(db, context, employee_id, page, page_size)
    return success_response(data, meta)


@router.get("/results/{assignment_id}")
def result(assignment_id: UUID, db: Database, context: Context):
    return success_response(hci_reporting.read_result(db, context, assignment_id))


@router.put("/results/{assignment_id}/mark")
def mark(assignment_id: UUID, payload: HumanMark, db: Database, context: Context):
    return success_response(hci_reporting.mark_dimension(db, context, assignment_id, payload))


@router.get("/results/{assignment_id}/human-responses")
def human_responses(assignment_id: UUID, db: Database, context: Context):
    return success_response(hci_reporting.human_responses(db, context, assignment_id))


@router.get("/analytics")
def analytics(db: Database, context: Context):
    return success_response(hci_reporting.overview(db, context))


@router.get("/employees/{employee_id}/actions")
def actions(
    employee_id: UUID,
    db: Database,
    context: Context,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = hci_reporting.list_actions(db, context, employee_id, page, page_size)
    return success_response(data, meta)


@router.post("/actions", status_code=201)
def create_action(payload: ActionInput, db: Database, context: Context):
    return success_response(hci_reporting.create_action(db, context, payload))


@router.patch("/actions/{action_id}")
def review_action(action_id: UUID, payload: ActionReview, db: Database, context: Context):
    return success_response(hci_reporting.review_action(db, context, action_id, payload))


@router.get("/me/assignments")
def own_assignments(
    db: Database,
    person: Person,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    view: Literal["all", "available", "upcoming", "completed"] = "all",
):
    data, meta = hci_attempts.own_list(db, person, page, page_size, view)
    return success_response(data, meta)


@router.get("/me/development-actions")
def own_development_actions(
    db: Database,
    person: Person,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    data, meta = hci_reporting.own_actions(db, person, page, page_size)
    return success_response(data, meta)


@router.get("/me/assignments/{assignment_id}")
def own_detail(assignment_id: UUID, db: Database, person: Person):
    return success_response(hci_attempts.own_detail(db, person, assignment_id))


@router.get("/me/assignments/{assignment_id}/figures/{asset_id}")
def own_figure(assignment_id: UUID, asset_id: UUID, db: Database, person: Person):
    path, content_type = hci_attempts.source_figure(db, person, assignment_id, asset_id)
    return FileResponse(
        path,
        media_type=content_type,
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.post("/me/assignments/{assignment_id}/start")
def start(assignment_id: UUID, payload: StartInput, db: Database, person: Person):
    return success_response(hci_attempts.start(db, person, assignment_id, payload))


@router.put("/me/assignments/{assignment_id}/answers")
async def answers(assignment_id: UUID, request: Request, db: Database, person: Person):
    payload = await read_package(request, AnswerInput, 4 * 1024 * 1024)
    return success_response(
        await run_in_threadpool(hci_attempts.save_answers, db, person, assignment_id, payload)
    )


@router.post("/me/assignments/{assignment_id}/submit")
async def submit(assignment_id: UUID, request: Request, db: Database, person: Person):
    payload = await read_package(request, AnswerInput, 4 * 1024 * 1024)
    return success_response(
        await run_in_threadpool(
            hci_attempts.save_answers, db, person, assignment_id, payload, submit=True
        )
    )


@router.post("/me/assignments/{assignment_id}/withdraw")
def withdraw(assignment_id: UUID, payload: RevisionInput, db: Database, person: Person):
    return success_response(
        hci_attempts.withdraw(db, person, assignment_id, payload.expected_revision)
    )
