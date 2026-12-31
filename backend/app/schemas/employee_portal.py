from datetime import date

from pydantic import BaseModel, EmailStr, Field


class EmployeePortalLogin(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=255)


class EmployeeInvitationAccept(BaseModel):
    password: str = Field(min_length=8, max_length=255)


class EmployeePortalHandoff(BaseModel):
    handoff_token: str = Field(min_length=20, max_length=4096)


class EmployeeProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    avatar_url: str | None = Field(default=None, max_length=2_000_000)


class EmployeePortalTimeRequestCreate(BaseModel):
    requested_date: date | None = None
    requested_minutes: int = Field(ge=1, le=720)
    reason: str = Field(min_length=3, max_length=1000)


class EmployeePortalLeaveRequestCreate(BaseModel):
    start_date: date
    end_date: date
    leave_type: str = Field(default="annual", pattern="^(annual|sick|unpaid)$")
    reason: str | None = Field(default=None, max_length=1000)
