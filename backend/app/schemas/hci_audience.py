from uuid import UUID
from pydantic import Field
from app.schemas.hci_foundation import HciInput


class DepartmentAllocation(HciInput):
    expected_revision: int = Field(ge=1)
    department_id: UUID
    roster_fingerprint: str = Field(min_length=64, max_length=64)
    excluded_ids: list[UUID] = Field(default_factory=list, max_length=1000)
