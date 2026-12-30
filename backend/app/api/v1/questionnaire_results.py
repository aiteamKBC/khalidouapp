"""Spec 024 phase 4: own questionnaire results, the personal analysis and the
criteria of the AI analyses. Contract: specs/024-questionnaires/contracts.md section 4.

The employee routes take no id: the portal acts for the signed-in employee, the
agent for the employee the device belongs to.
"""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import Field

from app.api.assessment_deps import Access, Database, Person
from app.api.deps import DeviceAuthContext, get_current_device
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.domain.assessments.ai_criteria import BODY_MAX
from app.schemas.hci_foundation import HciInput
from app.services import assessment_ai_criteria as criteria
from app.services import (
    assessment_personal_analysis,
    assessment_team_analysis,
    assessment_tracker,
    questionnaire_results,
)
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    tags=["questionnaire-results"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
Device = Annotated[DeviceAuthContext, Depends(get_current_device)]
Kind = Literal["personal", "team"]


class CriteriaBody(HciInput):
    body: str = Field(min_length=1, max_length=BODY_MAX)


class PersonalTest(CriteriaBody):
    employee_id: UUID


class TeamTest(CriteriaBody):
    team_id: UUID
    language: Literal["en", "ar"] = "en"


@router.get("/employee-portal/assessments/questionnaires")
def my_questionnaires(db: Database, employee: Person):
    return success_response(questionnaire_results.own_view(db, employee))


@router.get("/agent/me/assessments/questionnaires")
def device_questionnaires(db: Database, auth: Device):
    employee = assessment_tracker.employee_of(db, auth.device)
    return success_response(questionnaire_results.own_view(db, employee))


@router.get("/assessments/people/{employee_id}/questionnaires")
def person_questionnaires(employee_id: UUID, db: Database, access: Access):
    return success_response(questionnaire_results.person_view(db, access, employee_id))


@router.post("/assessments/people/{employee_id}/analysis")
def request_analysis(employee_id: UUID, db: Database, access: Access):
    return success_response(assessment_personal_analysis.request_analysis(db, access, employee_id))


@router.get("/assessments/ai-criteria/{kind}")
def read_criteria(kind: Kind, db: Database, access: Access):
    return success_response(criteria.view(db, access, kind))


@router.put("/assessments/ai-criteria/{kind}")
def save_criteria(kind: Kind, payload: CriteriaBody, db: Database, access: Access):
    return success_response(criteria.save(db, access, kind, payload.body))


@router.post("/assessments/ai-criteria/{kind}/reset")
def reset_criteria(kind: Kind, db: Database, access: Access):
    return success_response(criteria.save(db, access, kind, reset=True))


@router.post("/assessments/ai-criteria/personal/test")
def test_personal(payload: PersonalTest, db: Database, access: Access):
    return success_response(
        assessment_personal_analysis.try_criteria(db, access, payload.employee_id, payload.body)
    )


@router.post("/assessments/ai-criteria/team/test")
def test_team(payload: TeamTest, db: Database, access: Access):
    access.require_hr()
    return success_response(
        {
            "result": assessment_team_analysis.try_criteria(
                db, access.admin.company_id, payload.team_id, payload.body, payload.language
            )
        }
    )
