"""Spec 024 phases 3 and 5: company insights and team analysis (HR). Contract sections 3 and 5."""

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from app.api.assessment_deps import Access, Database
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessments import SurveyActionUpdate
from app.schemas.hci_foundation import HciInput
from app.services import (
    assessment_company_insights,
    assessment_period_reading,
    assessment_team_analysis,
)
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/assessments",
    tags=["assessments-insights"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
MONTH = r"^\d{4}-(0[1-9]|1[0-2])$"
Month = Annotated[str | None, Query(pattern=MONTH)]
RequiredMonth = Annotated[str, Query(pattern=MONTH)]
Language = Literal["en", "ar"]
month = assessment_company_insights.parse_period


class FindingActionInput(HciInput):
    period: str = Field(pattern=MONTH)
    instrument_id: UUID
    dimension: str = Field(min_length=1, max_length=160)
    team_id: UUID | None = None
    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=4000)
    owner_admin_user_id: UUID | None = None
    owner_name: str = Field(default="", max_length=240)
    due_date: date | None = None


class ReadingInput(HciInput):
    period: str = Field(pattern=MONTH)
    compare: str | None = Field(default=None, pattern=r"^(none|\d{4}-(0[1-9]|1[0-2]))$")
    team_id: UUID | None = None
    language: Language = "en"


class TeamReadingInput(HciInput):
    team_id: UUID
    period: str | None = Field(default=None, pattern=MONTH)
    language: Language = "en"


def _compare(value: str | None):
    return value if value == "none" else month(value)


@router.get("/company-insights")
def company_insights(
    db: Database,
    access: Access,
    period: Month = None,
    compare: Annotated[str | None, Query(pattern=r"^(none|\d{4}-(0[1-9]|1[0-2]))$")] = None,
    variant: Literal["all", "clean"] = "all",
):
    access.require_hr()
    return success_response(
        assessment_company_insights.build(
            db, access.admin.company_id, month(period), _compare(compare), variant
        )
    )


@router.get("/company-insights/actions")
def finding_actions(db: Database, access: Access, period: Month = None):
    access.require_hr()
    return success_response(
        assessment_company_insights.actions(db, access.admin.company_id, month(period))
    )


@router.post("/company-insights/actions", status_code=201)
def create_finding_action(payload: FindingActionInput, db: Database, access: Access):
    return success_response(assessment_company_insights.create_action(db, access, payload))


@router.patch("/company-insights/actions/{action_id}")
def update_finding_action(
    action_id: UUID, payload: SurveyActionUpdate, db: Database, access: Access
):
    return success_response(
        assessment_company_insights.update_action(db, access, action_id, payload)
    )


@router.get("/company-insights/reading")
def month_reading(
    db: Database,
    access: Access,
    period: RequiredMonth,
    team_id: UUID | None = None,
    language: Language = "en",
):
    access.require_hr()
    kind = "team_month" if team_id else "company_month"
    return success_response(
        assessment_period_reading.view(
            db, access.admin.company_id, kind, month(period), team_id, language
        )
    )


@router.post("/company-insights/reading", status_code=202)
def request_month_reading(payload: ReadingInput, db: Database, access: Access):
    # Queues for the worker; never calls OpenAI in the request.
    access.require_hr()
    compare = _compare(payload.compare)
    return success_response(
        assessment_period_reading.request(
            db,
            access.admin.company_id,
            access.admin.id,
            "team_month" if payload.team_id else "company_month",
            month(payload.period),
            None if compare == "none" else compare,
            payload.team_id,
            payload.language,
        )
    )


@router.get("/team-analysis")
def team_analysis(
    db: Database,
    access: Access,
    team_id: Annotated[str | None, Query(max_length=36)] = None,
    other_team_id: Annotated[str | None, Query(max_length=36)] = None,
    period: Month = None,
):
    return success_response(
        assessment_team_analysis.view(db, access, team_id, other_team_id, month(period))
    )


@router.get("/team-analysis/reading")
def team_reading(
    db: Database,
    access: Access,
    team_id: UUID,
    period: Month = None,
    language: Language = "en",
):
    access.require_hr()
    company_id = access.admin.company_id
    chosen = assessment_team_analysis.reading_period(db, company_id, month(period))
    return success_response(
        assessment_period_reading.view(db, company_id, "team_mix", chosen, team_id, language)
    )


@router.post("/team-analysis/reading", status_code=202)
def request_team_reading(payload: TeamReadingInput, db: Database, access: Access):
    access.require_hr()
    company_id = access.admin.company_id
    chosen = assessment_team_analysis.reading_period(db, company_id, month(payload.period))
    return success_response(
        assessment_period_reading.request(
            db,
            company_id,
            access.admin.id,
            "team_mix",
            chosen,
            None,
            payload.team_id,
            payload.language,
        )
    )
