"""Spec 022 Profile: request bodies (contracts.md sections 4 and 6).

Read-only profile facts (name, title, code, email, teams, schedule...) are
never accepted here: ``extra="forbid"`` turns any of them into a 422.
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator

ABOUT_ME_MAX = 1000

CORRECTION_FIELDS = (
    "name",
    "job_title",
    "employee_code",
    "email",
    "teams",
    "team_leader",
    "join_date",
    "status",
    "time_zone",
    "schedule",
    "leave",
    "specialisation",
    "seniority",
    "stack",
    "device",
    "other",
)

CorrectionField = Literal[
    "name",
    "job_title",
    "employee_code",
    "email",
    "teams",
    "team_leader",
    "join_date",
    "status",
    "time_zone",
    "schedule",
    "leave",
    "specialisation",
    "seniority",
    "stack",
    "device",
    "other",
]


def clean_about_me(value: str | None) -> str | None:
    """Trim; empty becomes null; more than 1,000 characters is refused."""
    if value is None:
        return None
    text = value.strip()
    if len(text) > ABOUT_ME_MAX:
        raise ValueError(f"About me can be at most {ABOUT_ME_MAX} characters.")
    return text or None


class PortalProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    about_me: str | None = None
    # The existing avatar path: a JPEG, PNG or WebP data URL, or null/"" to remove.
    photo_url: str | None = None

    @field_validator("about_me")
    @classmethod
    def _about(cls, value: str | None) -> str | None:
        return clean_about_me(value)


class TrackerProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    about_me: str | None = None

    @field_validator("about_me")
    @classmethod
    def _about(cls, value: str | None) -> str | None:
        return clean_about_me(value)


class ProfileCorrectionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: CorrectionField
    requested_value: str
    comment: str | None = None

    @field_validator("requested_value")
    @classmethod
    def _value(cls, value: str) -> str:
        text = value.strip()
        if not 1 <= len(text) <= 500:
            raise ValueError("Write what it should be (up to 500 characters).")
        return text

    @field_validator("comment")
    @classmethod
    def _comment(cls, value: str | None) -> str | None:
        if value is None:
            return None
        text = value.strip()
        if len(text) > 1000:
            raise ValueError("The comment can be at most 1,000 characters.")
        return text or None


class ProfileCorrectionHandle(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["done"]
    hr_note: str | None = None

    @field_validator("hr_note")
    @classmethod
    def _note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        text = value.strip()
        if len(text) > 1000:
            raise ValueError("The note can be at most 1,000 characters.")
        return text or None
