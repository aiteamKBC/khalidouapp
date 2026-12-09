from pydantic import Field
from app.schemas.hci_foundation import HciInput


class PhotoInput(HciInput):
    photo_url: str | None = Field(max_length=2_000_000)
    expected_revision: str = Field(min_length=64, max_length=64, pattern=r"^[0-9a-f]{64}$")


class AnswerKeyInput(HciInput):
    expected_revision: int = Field(ge=1)
    item_id: str = Field(min_length=1, max_length=120)
    answer: str = Field(min_length=1, max_length=2000)
    rationale: str = Field(default="", max_length=6000)
