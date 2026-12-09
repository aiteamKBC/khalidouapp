from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints

from app.schemas.hci_foundation import HciInput


Specialization = Annotated[
    str, StringConstraints(min_length=1, max_length=40, pattern=r"^[a-z][a-z0-9_-]*$")
]
Seniority = Literal["junior", "mid", "senior", "lead"]


class ProfileUpdate(HciInput):
    department_id: UUID | None
    specialization: Specialization | None
    seniority: Seniority | None
    stack: str | None = Field(default=None, max_length=120)
    expected_revision: int = Field(ge=0)
