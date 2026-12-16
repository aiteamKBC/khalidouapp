"""Spec 022 job description request bodies (contracts.md section 5).

Content rules (lengths, sections, items) are checked by the domain
(``app.domain.job_descriptions.content``); comment length 10..2000 by the
service, so the portal and the tracker get the same error code.
"""

from datetime import date
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field


class VersionFields(BaseModel):
    job_title: str | None = Field(default=None, max_length=400)
    department: str | None = Field(default=None, max_length=400)
    language: Literal["en", "ar"] | None = None
    effective_date: date | None = None
    content: dict[str, Any] | None = None
    update_job_title: bool | None = None
    what_changed: str | None = Field(default=None, max_length=4000)


class JobDescriptionCreate(VersionFields):
    employee_id: UUID


class SendBody(BaseModel):
    what_changed: str | None = Field(default=None, max_length=4000)


class BulkSend(BaseModel):
    ids: list[UUID] | None = Field(default=None, max_length=1000)
    all_drafts: bool = False
    dry_run: bool = True


class Attach(BaseModel):
    employee_id: UUID


class SignedOnPaper(BaseModel):
    signed_on: date | None = None


class CombinedPdf(BaseModel):
    ids: list[UUID] | None = Field(default=None, max_length=1000)


class RequestUpdate(BaseModel):
    status: Literal["done"]


class ImportDecision(BaseModel):
    index: int = Field(ge=0)
    employee_id: UUID | None = None
    skip: bool = False


class ImportConfirm(BaseModel):
    file_token: str = Field(min_length=20, max_length=64)
    decisions: list[ImportDecision] = Field(default_factory=list, max_length=1000)


class EmployeeComment(BaseModel):
    comment: str = Field(default="", max_length=6000)
    section: str | None = Field(default=None, max_length=400)


class PortalApprove(BaseModel):
    content_hash: str | None = Field(default=None, max_length=64)


class TrackerApprove(PortalApprove):
    agent_version: str | None = Field(default=None, max_length=80)
