from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class RoleDefinition(Strict):
    name: str = Field(min_length=1, max_length=70)
    propose: StrictBool
    test: StrictBool
    notices: StrictBool = True


class Grant(Strict):
    workspace_role_id: UUID | None = None
    employee_id: UUID
    role: str = Field(min_length=1, max_length=70)
    propose: StrictBool = False
    test: StrictBool = False
    triage: StrictBool = False
    approve: StrictBool = False
    assign_self: StrictBool = False
    approve_self: StrictBool = False


class Access(Strict):
    version: str = Field(max_length=64)
    restricted: StrictBool
    test_required: StrictBool
    grants: list[Grant] = Field(max_length=250)


class Proposal(Strict):
    house_id: UUID
    key: UUID
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=4000)


class Reject(Strict):
    reason: str = Field(min_length=1, max_length=1500)


class Choose(Strict):
    submission_id: UUID
    employees: list[UUID] = Field(min_length=1, max_length=8)
    replaces: list[UUID] = Field(default_factory=list, max_length=8)


class Decision(Strict):
    result: Literal["pass", "return"]
    note: str = Field(min_length=1, max_length=1500)


class SupportRef(Strict):
    reference: str = Field(pattern=r"^[A-Za-z0-9_./-]{1,100}$")


class Intake(SupportRef):
    summary: str = Field(min_length=1, max_length=500)


class Confirmation(SupportRef):
    id: UUID
    attempt: int = Field(ge=1, strict=True)
    closed: StrictBool
