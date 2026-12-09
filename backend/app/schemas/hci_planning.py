from typing import Literal
from datetime import datetime
from uuid import UUID
from pydantic import Field, model_validator
from pydantic import StrictBool
from app.schemas.hci_foundation import HciInput
from app.schemas.hci_delivery import CampaignInput


class PlanSession(HciInput):
    title: str = Field(min_length=1, max_length=240)
    assessments: list[CampaignInput] = Field(min_length=1, max_length=8)


class PlanInput(HciInput):
    title: str = Field(min_length=1, max_length=240)
    kind: Literal[
        "onboarding",
        "monthly_organisation",
        "monthly_development",
        "quarterly_pco",
        "annual_asp",
        "purposeful_retest",
    ]
    sessions: list[PlanSession] = Field(min_length=1, max_length=12)
    request_key: str = Field(min_length=8, max_length=80)

    @model_validator(mode="after")
    def bounded_unique_assessments(self):
        assessments = [item for session in self.sessions for item in session.assessments]
        if len(assessments) > 20 or len({item.version_id for item in assessments}) != len(
            assessments
        ):
            raise ValueError("Choose up to20 distinct source versions across short sessions.")
        return self


class PlanLaunch(HciInput):
    expected_revision: int = Field(ge=1)
    employee_ids: list[UUID] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def unique_audience(self):
        if len(set(self.employee_ids)) != len(self.employee_ids):
            raise ValueError("Audience IDs cannot repeat.")
        return self


class PlanCopy(HciInput):
    title: str = Field(min_length=1, max_length=200)
    opens_at: datetime
    closes_at: datetime
    request_key: str = Field(min_length=8, max_length=80)

    @model_validator(mode="after")
    def explicit_window(self):
        if (
            self.opens_at.tzinfo is None
            or self.closes_at.tzinfo is None
            or self.opens_at >= self.closes_at
            or (self.closes_at - self.opens_at).days > 366
        ):
            raise ValueError("Use an explicit increasing window of no more than one year.")
        return self


class PlanRepeat(HciInput):
    expected_revision: int = Field(ge=1)
    enabled: StrictBool
    include_annual_asp: StrictBool = False
