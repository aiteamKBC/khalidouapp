"""Spec 021 part 3: Assessments > Logs inputs (problem reports, client errors, HR status).

Sizes are bounded here so a report's attached context stays small (about 16 KB
at most). Unknown fields are refused, like every other assessment input.
"""

from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import Field, field_validator

from app.schemas.hci_foundation import HciInput

PROBLEM_TYPES = ("page_not_loading", "cannot_answer", "picture_missing", "timer_wrong", "other")
REPORT_STATUSES = ("open", "looking", "resolved")
MESSAGE_MAX = 1000
CLIENT_ERRORS_MAX = 20
# A client error keeps its name, the path, the status and this much message.
ERROR_MESSAGE_KEEP = 80


def error_path(value: str) -> str:
    """A route or address without origin, query string or fragment."""
    bare = value.split("?", 1)[0].split("#", 1)[0].strip()
    if "://" in bare:
        bare = urlsplit(bare).path or "/"
    return bare[:200]


def short_message(value: str) -> str:
    """Free text on one line, at most ``ERROR_MESSAGE_KEEP`` characters."""
    return " ".join(value.split())[:ERROR_MESSAGE_KEEP].rstrip()


class ClientErrorEntry(HciInput):
    """One error the page saw (window error, unhandled rejection or failed request).

    Stored trimmed: error name, path without query string, status and at most
    80 characters of message (older pages may send longer text; it is cut)."""

    at: str = Field(default="", max_length=40)
    kind: Literal["error", "rejection", "fetch"] = "error"
    name: str = Field(default="", max_length=60)
    message: str = Field(default="", max_length=ERROR_MESSAGE_KEEP)
    source: str = Field(default="", max_length=200)
    status: int | None = Field(default=None, ge=0, le=999)

    # Trimmed before the length checks: longer text from a page is cut, not refused.
    @field_validator("message", mode="before")
    @classmethod
    def _short(cls, value):
        return short_message(value[:4000]) if isinstance(value, str) else value

    @field_validator("source", mode="before")
    @classmethod
    def _path(cls, value):
        return error_path(value[:4000]) if isinstance(value, str) else value

    @field_validator("name", mode="before")
    @classmethod
    def _name(cls, value):
        if not isinstance(value, str):
            return value
        return "".join(ch for ch in value[:200] if ch.isalnum() or ch in "_.-")[:60]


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
