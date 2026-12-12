"""Spec 013 — development criteria and AI plans (section 5). Owner: agent E. See specs/013-employee-assessments/contracts.md."""

from datetime import date
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from app.api.assessment_deps import Access, Database, Person
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessments import CriteriaInput, CriteriaTest, PlanGenerate, PlanLanguageInput
from app.schemas.hci_foundation import HciInput
from app.services import assessment_plans as plans
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="",
    tags=["assessments-plans"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)


class PlanEdit(HciInput):
    expected_revision: int = Field(ge=1)
    # {"en": DevPlanBody, "ar": DevPlanBody}; validated by the plan rules.
    plan: dict[str, Any] = Field(max_length=2)
    note_for_team_leader: str = Field(default="", max_length=1000)


class PlanPublish(HciInput):
    expected_revision: int = Field(ge=1)


# ---- criteria (leader own teams / HR) ----------------------------------------


@router.get("/assessments/criteria")
def read_criteria(team_id: UUID, db: Database, access: Access):
    return success_response(plans.read_criteria(db, access, team_id))


@router.put("/assessments/criteria/{team_id}")
def save_criteria(team_id: UUID, payload: CriteriaInput, db: Database, access: Access):
    return success_response(plans.save_criteria(db, access, team_id, payload.body))


@router.post("/assessments/criteria/{team_id}/reset")
def reset_criteria(team_id: UUID, db: Database, access: Access):
    return success_response(plans.save_criteria(db, access, team_id, "", reset=True))


@router.post("/assessments/criteria/{team_id}/test")
def test_criteria(team_id: UUID, payload: CriteriaTest, db: Database, access: Access):
    return success_response(
        plans.test_criteria(db, access, team_id, payload.employee_id, payload.body)
    )


# ---- plans --------------------------------------------------------------------


@router.get("/assessments/plans")
def list_plans(
    db: Database,
    access: Access,
    team_id: UUID | None = None,
    period: date | None = None,
    status: Literal["generating", "draft", "error", "published", "superseded"] | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    rows, meta = plans.list_plans(
        db,
        access,
        team_id=team_id,
        period=period,
        status=status,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta)


@router.post("/assessments/plans/generate")
def generate(payload: PlanGenerate, db: Database, access: Access):
    return success_response(plans.generate_on_demand(db, access, payload.employee_id))


@router.get("/assessments/plans/{plan_id}")
def read_plan(plan_id: UUID, db: Database, access: Access):
    return success_response(plans.read_plan(db, access, plan_id))


@router.put("/assessments/plans/{plan_id}")
def edit_plan(plan_id: UUID, payload: PlanEdit, db: Database, access: Access):
    return success_response(
        plans.edit_plan(
            db,
            access,
            plan_id,
            expected_revision=payload.expected_revision,
            bodies=payload.plan,
            note=payload.note_for_team_leader,
        )
    )


@router.post("/assessments/plans/{plan_id}/publish")
def publish_plan(plan_id: UUID, payload: PlanPublish, db: Database, access: Access):
    return success_response(plans.publish_plan(db, access, plan_id, payload.expected_revision))


# ---- employee portal ------------------------------------------------------------


@router.get("/employee-portal/assessments/plan")
def my_plan(db: Database, employee: Person):
    return success_response(plans.employee_plan(db, employee))


@router.put("/employee-portal/assessments/plan/language")
def my_plan_language(payload: PlanLanguageInput, db: Database, employee: Person):
    return success_response(plans.set_language(db, employee, payload.language))
