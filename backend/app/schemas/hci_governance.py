from datetime import datetime
from typing import Annotated, Literal
from pydantic import Field, FiniteFloat, StrictBool, StrictInt, StringConstraints, model_validator
from app.schemas.hci_foundation import HciInput

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Key = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=40, pattern=r"^[a-z][a-z0-9_-]*$"
    ),
]
Reference = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1600)]


class StackDefinition(HciInput):
    id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    label: Name
    active: StrictBool = True


class SpecializationDefinition(HciInput):
    id: Key
    label: Name
    active: StrictBool = False
    stacks: list[StackDefinition] = Field(default_factory=list, max_length=80)

    @model_validator(mode="after")
    def unique_stacks(self):
        if len({item.id for item in self.stacks}) != len(self.stacks):
            raise ValueError("Stack IDs must be unique within a specialization.")
        return self


class BlueprintDefinition(HciInput):
    id: Key
    label: Name
    active: StrictBool = True
    question_count: int = Field(default=60, ge=60, le=60, strict=True)
    duration_minutes: int = Field(default=60, ge=60, le=60, strict=True)
    categories: dict[str, StrictInt] = Field(max_length=4)
    levels: dict[str, dict[str, StrictInt]] = Field(max_length=4)

    @model_validator(mode="after")
    def complete_margins(self):
        if (
            set(self.categories) != {"fundamentals", "role", "stack", "scenarios"}
            or any(type(n) is not int or n < 1 or n > 60 for n in self.categories.values())
            or sum(self.categories.values()) != 60
        ):
            raise ValueError("The four reviewed category quotas must total60.")
        if set(self.levels) != {"junior", "mid", "senior", "lead"}:
            raise ValueError("Keep all four reviewed seniority levels.")
        for values in self.levels.values():
            if (
                set(values) != {"easy", "medium", "hard"}
                or any(type(n) is not int or not 0 <= n <= 60 for n in values.values())
                or sum(values.values()) != 60
            ):
                raise ValueError("Each difficulty distribution must total60.")
        return self


class SchedulingDefinition(HciInput):
    timezone: str = Field(default="Europe/London", max_length=80)
    completion_days: int = Field(default=7, ge=1, le=31, strict=True)
    reminder_days: list[StrictInt] = Field(default_factory=lambda: [3, 1], max_length=7)
    monthly_organisation_day: int = Field(default=10, ge=1, le=28, strict=True)
    monthly_development_day: int = Field(default=20, ge=1, le=28, strict=True)
    onboarding_modules: list[Literal["M1", "M2"]] = Field(
        default_factory=lambda: ["M1", "M2"], max_length=2
    )
    include_optional_wellbeing: StrictBool = False

    @model_validator(mode="after")
    def reviewed_calendar(self):
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

        try:
            ZoneInfo(self.timezone)
        except (ValueError, ZoneInfoNotFoundError):
            raise ValueError("Use an IANA timezone.") from None
        if len(self.reminder_days) != len(set(self.reminder_days)) or any(
            type(n) is not int or n < 1 or n > self.completion_days for n in self.reminder_days
        ):
            raise ValueError("Use unique reminder days within the completion window.")
        if len(self.onboarding_modules) != len(set(self.onboarding_modules)):
            raise ValueError("Onboarding modules cannot repeat.")
        return self


class CatalogConfiguration(HciInput):
    specializations: list[SpecializationDefinition] = Field(min_length=1, max_length=50)
    blueprints: list[BlueprintDefinition] = Field(min_length=1, max_length=20)
    scheduling: SchedulingDefinition = Field(default_factory=SchedulingDefinition)

    @model_validator(mode="after")
    def unique_keys(self):
        for values in (self.specializations, self.blueprints):
            if len({item.id for item in values}) != len(values):
                raise ValueError("Configuration IDs must be unique.")
        if not any(item.active for item in self.blueprints):
            raise ValueError("Keep at least one active blueprint.")
        return self


class CatalogDraft(HciInput):
    label: Name
    configuration: CatalogConfiguration


class CatalogUpdate(CatalogDraft):
    expected_revision: int = Field(ge=1)


class CatalogPublish(HciInput):
    expected_revision: int = Field(ge=1)
    approval_reference: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)
    ]


class ValidationInput(HciInput):
    method: Literal[
        "content_expert",
        "translation",
        "cronbach_alpha",
        "mcdonald_omega",
        "kr20",
        "content_validity_index",
        "efa",
        "cfa",
        "convergent_discriminant",
        "measurement_invariance",
        "inter_rater",
        "form_equivalence",
        "item_analysis",
        "pilot",
        "rights",
        "source_fidelity",
    ]
    evidence_reference: Reference
    reviewer_name: Name
    reviewer_role: str = Field(default="", max_length=240)
    sample_size: int | None = Field(default=None, ge=1, le=1000000)
    measurements: dict[
        Annotated[str, StringConstraints(min_length=1, max_length=80)], FiniteFloat | str
    ] = Field(default_factory=dict, max_length=24)
    limitations: str = Field(default="", max_length=8000)
    reviewed_at: datetime | None = None

    @model_validator(mode="after")
    def bounded_evidence(self):
        if any(
            isinstance(value, str) and len(value) > 1000 for value in self.measurements.values()
        ):
            raise ValueError("Keep measurement descriptions bounded; store evidence privately.")
        if self.reviewed_at and self.reviewed_at.tzinfo is None:
            raise ValueError("Use an explicit review timezone.")
        return self


class ValidationReview(HciInput):
    expected_revision: int = Field(ge=1)
    status: Literal["recorded", "reviewed", "accepted", "needs_changes", "withdrawn"]
    review_reference: Reference
