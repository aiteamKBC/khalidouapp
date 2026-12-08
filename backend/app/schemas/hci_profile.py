from typing import Literal
from uuid import UUID

from pydantic import Field

from app.schemas.hci_foundation import HciInput


Specialization = Literal[
    "backend",
    "frontend",
    "cloud_devops",
    "ai_engineering",
    "qa",
    "ui_ux",
    "flutter",
    "react_native",
]
Seniority = Literal["junior", "mid", "senior", "lead"]


class ProfileUpdate(HciInput):
    department_id: UUID | None
    specialization: Specialization | None
    seniority: Seniority | None
    stack: str | None = Field(default=None, max_length=120)
    expected_revision: int = Field(ge=0)
