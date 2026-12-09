from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class HciInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DepartmentCreate(HciInput):
    name: Name


class DepartmentUpdate(HciInput):
    name: Name
    is_active: bool
    expected_revision: int = Field(ge=1)


class AccessUpdate(HciInput):
    grants: dict[str, StrictBool] = Field(max_length=32)
    expected_revision: int = Field(ge=0)
