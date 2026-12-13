"""Spec 014 request bodies for candidate assessments (contracts.md section 3).

Response shapes are documented in contracts.md and mirrored by
frontend/admin-dashboard/src/features/assessments/model/candidates.ts.
"""

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, field_validator

from app.schemas.assessments import Revisioned
from app.schemas.hci_foundation import HciInput

PersonName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
Position = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
Phone = Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)]
Email = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=320)]
RequestKey = Annotated[str, StringConstraints(min_length=8, max_length=80)]


def _email(value: str | None) -> str | None:
    """A light shape check; the address is compared case-insensitively."""
    if value is None:
        return None
    local, at, domain = value.partition("@")
    if not at or not local or "." not in domain or any(char.isspace() for char in value):
        raise ValueError("Enter a valid email address.")
    return value.lower()


class CandidateCreate(HciInput):
    name: PersonName
    email: Email
    phone: Phone | None = None
    position: Position
    applied_team_id: UUID | None = None
    interview_date: date | None = None
    instrument_ids: list[UUID] = Field(default_factory=list, max_length=20)
    request_key: RequestKey

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str | None) -> str | None:
        return _email(value)


class CandidateUpdate(Revisioned):
    name: PersonName | None = None
    email: Email | None = None
    phone: Phone | None = None
    position: Position | None = None
    applied_team_id: UUID | None = None
    interview_date: date | None = None

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str | None) -> str | None:
        return _email(value)


class CandidateExamsAdd(Revisioned):
    instrument_ids: list[UUID] = Field(min_length=1, max_length=20)
    request_key: RequestKey


class CandidateExtend(Revisioned):
    days: int = Field(ge=1, le=90)


class CandidateOutcomeInput(Revisioned):
    outcome: Literal["hired", "not_hired"]
