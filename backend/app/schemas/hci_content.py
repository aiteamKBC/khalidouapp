from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictBool, StringConstraints, model_validator

from app.schemas.hci_foundation import HciInput


ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]
ItemId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Module = Literal["M1", "M2", "M3", "M4", "M5"]
Classification = Literal["identified", "restricted", "anonymous"]


class InstrumentCreate(HciInput):
    code: str = Field(min_length=1, max_length=40, pattern=r"^[A-Z][A-Z0-9_-]*$")
    title: ShortText
    module: Module
    classification: Classification

    @model_validator(mode="after")
    def preserve_module_privacy(self):
        if self.code in {"ADHD", "SAD"}:
            raise ValueError(
                "Private clinical resources belong outside the HCIS assessment engine and employee profiles."
            )
        expected = {
            "M1": "identified",
            "M2": "restricted",
            "M3": "restricted",
            "M4": "anonymous",
            "M5": "anonymous",
        }
        if self.classification != expected[self.module]:
            raise ValueError("The classification must preserve this module's privacy boundary.")
        return self


class InstrumentStatus(HciInput):
    is_active: StrictBool
    expected_revision: int = Field(ge=1)


class SourceMetadata(HciInput):
    document_name: str = Field(default="", max_length=500)
    document_path: str = Field(default="", max_length=1600)
    source_version: str = Field(default="", max_length=120)
    sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    scientific_references: list[
        Annotated[str, StringConstraints(min_length=1, max_length=2000)]
    ] = Field(default_factory=list, max_length=60)
    validation_note: str = Field(default="", max_length=4000)
    instructions: str = Field(default="", max_length=20000)
    bank_type: Literal["original", "expanded_technical"] = "original"
    role_form_reference: str = Field(default="", max_length=1000)


class Choice(HciInput):
    id: ItemId
    text: str = Field(max_length=2000)
    text_ar: str = Field(default="", max_length=2000)
    stimulus_asset_id: UUID | None = None


class ContentItem(HciInput):
    original_id: ItemId
    prompt: str = Field(max_length=8000)
    kind: Literal["scale", "single_choice", "free_text", "numeric_entry"]
    numeric_format: Literal["exact", "two_decimal"] = "exact"
    dimension: str | None = Field(default=None, max_length=240)
    choices: list[Choice] = Field(default_factory=list, max_length=20)
    scale_min: int | None = Field(default=None, ge=-1000, le=1000)
    scale_max: int | None = Field(default=None, ge=-1000, le=1000)
    stimulus_asset_id: UUID | None = None
    media_required: StrictBool = False
    audio_asset_id: UUID | None = None
    audio_required: StrictBool = False
    audio_transcript: str = Field(default="", max_length=20000)
    transcript_accessible: StrictBool = False
    stimulus_language: Literal["en", "ar"] = "en"
    source_note: str = Field(default="", max_length=2000)
    prompt_ar: str = Field(default="", max_length=8000)
    stimulus_text: str = Field(default="", max_length=8000)
    category: Literal["fundamentals", "role", "stack", "scenarios"] | None = None
    difficulty: Literal["easy", "medium", "hard"] | None = None
    specialization: str | None = Field(default=None, max_length=40)
    stack: str | None = Field(default=None, max_length=120)
    topic: str = Field(default="", max_length=240)
    competency: str = Field(default="", max_length=240)
    item_version: str = Field(default="", max_length=80)
    validation_status: Literal["draft", "expert_reviewed", "pilot", "validated"] = "draft"
    reviewer_reference: str = Field(default="", max_length=1000)
    is_active: StrictBool = True
    seniority_levels: list[Literal["junior", "mid", "senior", "lead"]] = Field(
        default_factory=lambda: ["junior", "mid", "senior", "lead"], min_length=1, max_length=4
    )
    department_ids: list[UUID] = Field(default_factory=list, max_length=10)
    response_format: Literal["text", "speaking_audio", "work_sample"] = "text"

    @model_validator(mode="after")
    def consistent_shape(self):
        if len(self.seniority_levels) != len(set(self.seniority_levels)) or len(
            self.department_ids
        ) != len(set(self.department_ids)):
            raise ValueError("Question seniority and department restrictions must be unique.")
        if self.validation_status != "draft" and not self.reviewer_reference.strip():
            raise ValueError(
                "A claimed validation stage needs its actual reviewer evidence reference."
            )
        if self.response_format != "text" and self.kind != "free_text":
            raise ValueError(
                "Speaking and work samples require an explicit human-marked response item."
            )
        if not self.prompt.strip() and not self.stimulus_asset_id and not self.media_required:
            raise ValueError("Preserve the original item text or its source figure.")
        if len({choice.id for choice in self.choices}) != len(self.choices):
            raise ValueError("Choice IDs must be unique within an item.")
        if self.kind == "scale" and (
            self.scale_min is None or self.scale_max is None or self.scale_min >= self.scale_max
        ):
            raise ValueError("A scale needs its original increasing lower and upper bounds.")
        if self.kind != "scale" and (self.scale_min is not None or self.scale_max is not None):
            raise ValueError("Only scale items have scale bounds.")
        if self.kind == "single_choice" and len(self.choices) < 2:
            raise ValueError("Single-choice items need at least two source choices.")
        if self.kind != "single_choice" and self.choices:
            raise ValueError("Choices belong to single-choice items.")
        return self


class VersionDraft(HciInput):
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    source: SourceMetadata = Field(default_factory=SourceMetadata)
    items: list[ContentItem] = Field(default_factory=list, max_length=400)

    @model_validator(mode="after")
    def original_ids_are_unique(self):
        if len({identity for item in self.items for identity in item.department_ids}) > 100:
            raise ValueError("A content version supports up to100 referenced departments.")
        if self.source.bank_type == "expanded_technical" and any(
            item.kind != "single_choice"
            or not all((item.category, item.difficulty, item.specialization, item.stack))
            for item in self.items
        ):
            raise ValueError(
                "Expanded technical forms require single-choice items with explicit category, difficulty, specialization and stack."
            )
        if len({item.original_id for item in self.items}) != len(self.items):
            raise ValueError("Original item IDs must be unique in this version.")
        assets = {item.stimulus_asset_id for item in self.items if item.stimulus_asset_id}
        assets.update(item.audio_asset_id for item in self.items if item.audio_asset_id)
        assets.update(
            choice.stimulus_asset_id
            for item in self.items
            for choice in item.choices
            if choice.stimulus_asset_id
        )
        if len(assets) > 400:
            raise ValueError("A single content version supports up to 400 source figures.")
        return self


class VersionUpdate(VersionDraft):
    expected_revision: int = Field(ge=1)


class RevisionInput(HciInput):
    expected_revision: int = Field(ge=1)


class ReviewInput(RevisionInput):
    review_note: str = Field(default="", max_length=4000)


class PublishInput(ReviewInput):
    source_fidelity_confirmed: StrictBool
    rights_confirmed: StrictBool
    approval_reference: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)
    ]


class AnswerKey(HciInput):
    item_id: ItemId
    answer: str = Field(min_length=1, max_length=2000)
    rationale: str = Field(default="", max_length=6000)


class AssessorDefinition(HciInput):
    scoring_methodology: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100000)
    ]
    rubric: str = Field(default="", max_length=100000)
    answer_keys: list[AnswerKey] = Field(default_factory=list, max_length=400)

    @model_validator(mode="after")
    def unique_keys(self):
        if len({key.item_id for key in self.answer_keys}) != len(self.answer_keys):
            raise ValueError("Each source item has at most one scoring key.")
        return self
