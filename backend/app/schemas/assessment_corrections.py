"""Spec 020 part 3 request bodies: corrections to a released result and re-mark.

See specs/020-choices-and-remark/contracts.md section 3.
"""

from pydantic import Field

from app.schemas.assessments import Reason, Revisioned
from app.schemas.hci_foundation import HciInput


class CorrectedMark(HciInput):
    item_id: str = Field(min_length=1, max_length=120)
    mark: float = Field(ge=0, le=10)
    # None keeps the saved feedback on this answer; "" removes it.
    feedback: str | None = Field(default=None, max_length=4000)


class ResultCorrection(Revisioned):
    reason: Reason
    marks: list[CorrectedMark] = Field(default_factory=list, max_length=400)
    # None keeps the saved overall feedback.
    feedback: str | None = Field(default=None, max_length=4000)


class RemarkApply(Revisioned):
    reason: Reason
    preview_hash: str = Field(min_length=64, max_length=64)
