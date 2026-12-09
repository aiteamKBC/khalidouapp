from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Specialization = Annotated[
    str, StringConstraints(min_length=1, max_length=40, pattern=r"^[a-z][a-z0-9_-]*$")
]
Seniority = Literal["junior", "mid", "senior", "lead"]


class EmployeeProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)
    primary_team_id: UUID | None = None
    specialization: Specialization | None = None
    seniority: Seniority | None = None
    stack: str | None = Field(default=None, max_length=120)
