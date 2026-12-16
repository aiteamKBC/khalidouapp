"""Spec 021 part 3: Assessments > Logs inputs (problem reports, client errors, HR status).

Sizes are bounded here so a report's attached context stays small (about 16 KB
at most). Unknown fields are refused, like every other assessment input.
"""

from typing import Literal
from uuid import UUID

from pydantic import Field

from app.schemas.hci_foundation import HciInput

PROBLEM_TYPES = ("page_not_loading", "cannot_answer", "picture_missing", "timer_wrong", "other")
REPORT_STATUSES = ("open", "looking", "resolved")
MESSAGE_MAX = 1000
CLIENT_ERRORS_MAX = 20


class ClientErrorEntry(HciInput):
    """One error the page saw (window error, unhandled rejection or failed request)."""

    at: str = Field(default="", max_length=40)
    kind: Literal["error", "rejection", "fetch"] = "error"
    message: str = Field(default="", max_length=300)
    source: str = Field(default="", max_length=200)
    status: int | None = Field(default=None, ge=0, le=999)


class ProblemContext(HciInput):
    question_number: int | None = Field(default=None, ge=1, le=1000)
    language: str = Field(default="", max_length=10)
    browser: str = Field(default="", max_length=300)
    screen: str = Field(default="", max_length=40)
    online: bool | None = None
    client_errors: list[ClientErrorEntry] = Field(
        default_factory=list, max_length=CLIENT_ERRORS_MAX
    )


class ProblemReportCreate(HciInput):
    where: Literal["exam", "exam_list", "player"]
    problem_type: Literal[
        "page_not_loading", "cannot_answer", "picture_missing", "timer_wrong", "other"
    ]
    message: str = Field(default="", max_length=MESSAGE_MAX)
    attempt_id: UUID | None = None
    context: ProblemContext = Field(default_factory=ProblemContext)


class ClientErrorReport(ClientErrorEntry):
    """``POST /exam-station/client-errors``: one error from the exam page."""

    attempt_id: UUID | None = None
    app_version: str = Field(default="", max_length=40)


class ProblemReportUpdate(HciInput):
    status: Literal["open", "looking", "resolved"]
    note: str = Field(default="", max_length=MESSAGE_MAX)
