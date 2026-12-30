"""Spec 024 phase 2: primary teams and answer quality (HR). Contract section 2."""

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import Field

from app.api.assessment_deps import Access, Database
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.hci_foundation import HciInput
from app.services import assessment_team_placement
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/assessments",
    tags=["assessments-team-placement"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)


class PrimaryTeamInput(HciInput):
    team_id: UUID


class QualityInput(HciInput):
    min_seconds_per_question: float = Field(ge=0, le=60)


@router.get("/team-placement")
def team_placement(db: Database, access: Access):
    return success_response(assessment_team_placement.listing(db, access))


@router.post("/team-placement/apply-single")
def apply_single_teams(db: Database, access: Access):
    return success_response(assessment_team_placement.apply_single(db, access))


@router.put("/team-placement/{employee_id}")
def set_primary_team(employee_id: UUID, payload: PrimaryTeamInput, db: Database, access: Access):
    return success_response(
        assessment_team_placement.set_primary(db, access, employee_id, payload.team_id)
    )


@router.get("/settings/quality")
def quality_settings(db: Database, access: Access):
    return success_response(assessment_team_placement.quality(db, access))


@router.put("/settings/quality")
def save_quality_settings(payload: QualityInput, db: Database, access: Access):
    return success_response(
        assessment_team_placement.save_quality(db, access, payload.min_seconds_per_question)
    )
