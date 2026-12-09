from datetime import datetime
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import Field, StrictBool, field_validator, model_validator

from app.schemas.hci_foundation import HciInput

SPECIALIZATIONS = frozenset(
    {
        "backend",
        "frontend",
        "cloud_devops",
        "ai_engineering",
        "qa",
        "ui_ux",
        "flutter",
        "react_native",
    }
)


class DepartmentPolicyInput(HciInput):
    technical_enabled: StrictBool = False
    specializations: list[str] = Field(default_factory=list, max_length=50)
    stacks: dict[str, list[str]] = Field(default_factory=dict, max_length=50)
    approval_reference: str = Field(min_length=1, max_length=1000)
    expected_revision: int = Field(ge=0)

    @model_validator(mode="after")
    def approved_options(self):
        if any(not value or len(value) > 40 for value in self.specializations) or len(
            self.specializations
        ) != len(set(self.specializations)):
            raise ValueError("Select unique approved specializations.")
        if bool(self.specializations) != self.technical_enabled:
            raise ValueError(
                "Technical eligibility needs an explicit nonempty specialization list."
            )
        if not set(self.stacks) <= set(self.specializations) or any(
            not values
            or len(values) > 20
            or len(values) != len(set(values))
            or any(not value.strip() or len(value) > 120 for value in values)
            for values in self.stacks.values()
        ):
            raise ValueError("Stacks must be unique approved values for a selected specialization.")
        return self


class ScoringDimension(HciInput):
    name: str = Field(min_length=1, max_length=240)
    item_ids: list[str] = Field(min_length=1, max_length=400)
    reverse_ids: list[str] = Field(default_factory=list, max_length=400)
    method: Literal["mean", "objective", "human"]
    rubric_reference: str = Field(default="", max_length=1000)
    mark_min: float = Field(default=1, ge=0, le=1000)
    mark_max: float = Field(default=10, ge=0, le=1000)
    mark_step: float = Field(default=1, gt=0, le=1000)


class ScoringInput(HciInput):
    expected_revision: int = Field(ge=1)
    source_reference: str = Field(min_length=1, max_length=1000)
    dimensions: list[ScoringDimension] = Field(min_length=1, max_length=60)
    keys: dict[str, str] = Field(default_factory=dict, max_length=400)


class CampaignInput(HciInput):
    version_id: UUID
    title: str = Field(min_length=1, max_length=240)
    purpose: str = Field(min_length=1, max_length=2000)
    consent_text: str = Field(min_length=1, max_length=4000)
    opens_at: datetime
    closes_at: datetime
    timezone: str = Field(default="Europe/London", max_length=80)
    duration_minutes: int | None = Field(default=None, ge=1, le=1440)
    technical_blueprint_id: str = Field(default="default", min_length=1, max_length=40)
    retention_days: int = Field(ge=1, le=3650)
    disclose_results: StrictBool = True
    governance_reference: str = Field(default="", max_length=1000)
    privacy_mode: Literal["source", "confidential_identified"] = "source"
    privacy_adaptation_reference: str = Field(default="", max_length=1000)
    administration_instructions: str = Field(default="", max_length=8000)
    care_protocol_reference: str = Field(default="", max_length=1000)
    care_support_contact: str = Field(default="", max_length=1000)
    request_key: str = Field(min_length=8, max_length=80)

    @field_validator(
        "governance_reference",
        "privacy_adaptation_reference",
        "administration_instructions",
        "care_protocol_reference",
        "care_support_contact",
    )
    @classmethod
    def trim_policy_text(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def bounded_window(self):
        if (
            self.opens_at.tzinfo is None
            or self.closes_at.tzinfo is None
            or self.opens_at >= self.closes_at
        ):
            raise ValueError("Use explicit timezones and an increasing opening/deadline window.")
        if (self.closes_at - self.opens_at).days > 366:
            raise ValueError("An assessment window may not exceed one year.")
        try:
            ZoneInfo(self.timezone)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Choose an IANA timezone.") from None
        return self


class TimingAdjustment(HciInput):
    employee_id: UUID
    extra_minutes: int = Field(ge=0, le=180, strict=True)
    review_reference: str = Field(min_length=1, max_length=1000)


class AssignInput(HciInput):
    employee_ids: list[UUID] = Field(min_length=1, max_length=100)
    expected_revision: int = Field(ge=1)
    timing_adjustments: list[TimingAdjustment] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def valid_adjustments(self):
        ids = [row.employee_id for row in self.timing_adjustments]
        if len(ids) != len(set(ids)) or not set(ids) <= set(self.employee_ids):
            raise ValueError("Record at most one timing adjustment for each selected employee.")
        return self

    @field_validator("employee_ids")
    @classmethod
    def unique_people(cls, values):
        if len(values) != len(set(values)):
            raise ValueError("Employee IDs must be unique.")
        return values


class RevisionInput(HciInput):
    expected_revision: int = Field(ge=1)


class RecurrenceInput(RevisionInput):
    months: Literal[1, 3, 12] | None


class StartInput(RevisionInput):
    consent: StrictBool
    language: Literal["en", "ar"] = "en"
    capture_notice_accepted: StrictBool = False


class AnswerInput(RevisionInput):
    # Strict validation against the immutable form happens in the domain layer.
    answers: dict = Field(max_length=400)


class ActionInput(HciInput):
    employee_id: UUID
    title: str = Field(min_length=1, max_length=240)
    due_at: datetime
    learning_need: str = Field(default="", max_length=2000)
    shared_with_employee: StrictBool = False
    agreed_action: str = Field(default="", max_length=2000)
    responsible_owner: str = Field(default="", max_length=240)
    follow_up_assignment_id: UUID | None = None

    @field_validator("due_at")
    @classmethod
    def timezone_required(cls, value):
        if value.tzinfo is None:
            raise ValueError("Use an explicit timezone.")
        return value


class ActionReview(RevisionInput):
    state: Literal["open", "in_progress", "completed", "cancelled"]
    review_note: str = Field(max_length=4000)
    progress_percent: int | None = Field(default=None, ge=0, le=100, strict=True)
    outcome_evidence: str | None = Field(default=None, max_length=4000)


class HumanMark(RevisionInput):
    dimension: str = Field(min_length=1, max_length=240)
    score: float = Field(ge=0, le=1000, strict=True)
    rubric_reference: str = Field(min_length=1, max_length=1000)
