"""Requests for auction houses (spec 023, M1). Unknown fields are refused."""

from datetime import date
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Name(Strict):
    en: str = Field(default="", max_length=120)
    ar: str = Field(default="", max_length=120)

    @model_validator(mode="after")
    def one_language(self):
        if not self.en and not self.ar:
            raise ValueError("Enter the name in English or Arabic.")
        return self


class HouseCreate(Strict):
    name: Name
    everyone: bool = False
    team_ids: list[UUID] = Field(default_factory=list, max_length=200)
    manager_ids: list[UUID] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def someone_can_take_part(self):
        if not self.everyone and not self.team_ids:
            raise ValueError("Choose at least one team, or open the house to everyone.")
        return self


class HouseUpdate(Strict):
    """Send only what changes. Teams and managers replace the whole list."""

    name: Name | None = None
    everyone: bool | None = None
    team_ids: list[UUID] | None = Field(default=None, max_length=200)
    manager_ids: list[UUID] | None = Field(default=None, min_length=1, max_length=50)
    status: Literal["active", "archived"] | None = None


class ArmsUpdate(Strict):
    color: str = Field(max_length=20)
    shape: str = Field(max_length=20)


class SettingsUpdate(Strict):
    """``set`` saves values at one level; ``clear`` returns keys to the level above."""

    level: Literal["company", "house", "task"]
    owner_id: UUID | None = None  # house or task id; not sent for the company
    set: dict[str, Any] = Field(default_factory=dict, max_length=100)
    clear: list[str] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def one_owner(self):
        if (self.level == "company") != (self.owner_id is None):
            raise ValueError("Say which house or task the change is for.")
        if not self.set and not self.clear:
            raise ValueError("There is nothing to save.")
        if self.set.keys() & set(self.clear):
            raise ValueError("A rule cannot be set and cleared together.")
        return self


class MetricScore(Strict):
    metric_id: str = Field(min_length=1, max_length=40)
    score: int = Field(ge=0, le=10)


class TaskFields(Strict):
    description: str | None = Field(default=None, max_length=1000)
    start_date: date | None = None
    deadline: date | None = None
    estimated_minutes: int | None = Field(default=None, ge=1, le=100000)
    labels: list[str] = Field(default_factory=list, max_length=20)
    priority: Literal["low", "medium", "high", "urgent"] | None = None
    metrics: list[MetricScore] = Field(default_factory=list, max_length=20)

    @field_validator("labels")
    @classmethod
    def short_labels(cls, value: list[str]) -> list[str]:
        labels = list(dict.fromkeys(label.strip() for label in value if label.strip()))
        if any(len(label) > 40 for label in labels):
            raise ValueError("A label can be up to 40 letters.")
        return labels


class Assignment(Strict):
    employee_id: UUID
    points: Decimal = Field(gt=0, le=1_000_000, max_digits=9, decimal_places=2)
    # Needed only when the person is at the house's open-task limit and it allows an override.
    over_limit_reason: str | None = Field(default=None, max_length=1000)


class HouseTaskCreate(TaskFields, Assignment):
    title: str = Field(min_length=1, max_length=255)
    checklist: list[str] = Field(default_factory=list, max_length=100)
    depends_on: list[UUID] = Field(default_factory=list, max_length=50)
    # Rules changed while filling the form: for this task, or as the new house default.
    task_settings: dict[str, Any] = Field(default_factory=dict, max_length=100)
    house_settings: dict[str, Any] = Field(default_factory=dict, max_length=100)

    @field_validator("checklist")
    @classmethod
    def short_items(cls, value: list[str]) -> list[str]:
        items = [item.strip() for item in value if item.strip()]
        if any(len(item) > 500 for item in items):
            raise ValueError("A checklist item can be up to 500 letters.")
        return items


class HouseTaskUpdate(TaskFields):
    """Send only what changes."""

    title: str | None = Field(default=None, min_length=1, max_length=255)


class MoveTask(Strict):
    column_id: str = Field(min_length=1, max_length=40)


class BlockTask(Strict):
    reason: str = Field(min_length=1, max_length=1000)


class UnblockTask(Strict):
    note: str | None = Field(default=None, max_length=1000)


class ArchiveTask(Strict):
    reason: str = Field(min_length=1, max_length=1000)


class ChecklistAdd(Strict):
    title: str = Field(min_length=1, max_length=500)


class ChecklistChange(Strict):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    completed: bool | None = None
    position: int | None = Field(default=None, ge=0, le=1000)


class CommentAdd(Strict):
    body: str = Field(min_length=1, max_length=4000)


class DependencyAdd(Strict):
    depends_on_task_id: UUID


class FocusChoice(Strict):
    task_id: UUID | None
