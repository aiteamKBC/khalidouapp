from uuid import UUID

from pydantic import Field

from app.schemas.hci_foundation import HciInput
from app.schemas.employee_profile import Specialization, Seniority


class ProfileUpdate(HciInput):
    department_id: UUID | None
    specialization: Specialization | None
    seniority: Seniority | None
    stack: str | None = Field(default=None, max_length=120)
    expected_revision: int = Field(ge=0)
