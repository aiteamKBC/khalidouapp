"""Requests for auction houses (spec 023, M1 to M3). Unknown fields are refused."""

import re
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator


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


Points = Annotated[Decimal, Field(gt=0, le=1_000_000, max_digits=9, decimal_places=2)]


class AuctionTerms(Strict):
    """What a manager agrees to when publishing. ``None`` for the last four follows the rules."""

    min_points: Points | None = None
    max_points: Points | None = None
    length_hours: int | None = Field(default=None, ge=1, le=720)
    negotiable: bool | None = None
    audience: Literal["house", "teams", "people"] | None = None
    team_ids: list[UUID] = Field(default_factory=list, max_length=200)
    employee_ids: list[UUID] = Field(default_factory=list, max_length=500)

    @model_validator(mode="after")
    def one_audience(self):
        if self.min_points and self.max_points and self.max_points < self.min_points:
            raise ValueError("The maximum is lower than the minimum.")
        self.team_ids = list(dict.fromkeys(self.team_ids))
        self.employee_ids = list(dict.fromkeys(self.employee_ids))
        return self


class ExtendAuction(Strict):
    """A later closing time. On a closed auction this opens it again."""

    closes_at: AwareDatetime


class CancelAuction(Strict):
    reason: str = Field(min_length=1, max_length=1000)


class SendBid(Strict):
    points: Points
    proposed_deadline: date | None = None
    deadline_reason: str | None = Field(default=None, max_length=1000)
    proposal: str | None = Field(default=None, max_length=4000)
    link: str | None = Field(default=None, max_length=1000)

    @field_validator("link")
    @classmethod
    def web_link(cls, value: str | None) -> str | None:
        if value and not re.match(r"https?://[^\s/]+", value, re.IGNORECASE):
            raise ValueError("A link starts with http:// or https://.")
        return value or None


class AwardBid(Strict):
    bid_id: UUID
    # Asked for when a lower bid was passed over, and when the bidder is at the open-task limit.
    choice_reason: str | None = Field(default=None, max_length=1000)
    over_limit_reason: str | None = Field(default=None, max_length=1000)


class HouseTaskCreate(TaskFields):
    """Exactly one of ``assignment`` and ``auction``: given to a person, or published."""

    title: str = Field(min_length=1, max_length=255)
    assignment: Assignment | None = None
    auction: AuctionTerms | None = None
    checklist: list[str] = Field(default_factory=list, max_length=100)
    depends_on: list[UUID] = Field(default_factory=list, max_length=50)
    # Rules changed while filling the form: for this task, or as the new house default.
    task_settings: dict[str, Any] = Field(default_factory=dict, max_length=100)
    house_settings: dict[str, Any] = Field(default_factory=dict, max_length=100)

    @model_validator(mode="after")
    def one_way_out(self):
        if (self.assignment is None) == (self.auction is None):
            raise ValueError("Give the task to a person or publish it, not both.")
        return self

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


# ---- helpers, delivery, acceptance and tickets (contract-m3.md) -----------------------


class ShareOffer(Strict):
    """0 asks a helper who already has a share to leave the task."""

    employee_id: UUID
    percent: int = Field(ge=0, le=99)
    job: str | None = Field(default=None, max_length=500)


class ShareOffers(Strict):
    offers: list[ShareOffer] = Field(min_length=1, max_length=50)

    @field_validator("offers")
    @classmethod
    def one_each(cls, value: list[ShareOffer]) -> list[ShareOffer]:
        if len({offer.employee_id for offer in value}) != len(value):
            raise ValueError("Offer each person one share.")
        return value


class AcceptShare(Strict):
    """What the helper saw. A changed offer is refused, so nobody agrees to other figures."""

    share_id: UUID
    points: Annotated[Decimal, Field(ge=0, le=2_000_000, decimal_places=2)]


class DeclineShare(Strict):
    share_id: UUID
    reason: str | None = Field(default=None, max_length=1000)


class SetShares(Strict):
    """A manager's change: the whole list of helpers as it will be, in force at once."""

    shares: list[ShareOffer] = Field(default_factory=list, max_length=50)
    reason: str = Field(min_length=1, max_length=1000)

    @field_validator("shares")
    @classmethod
    def real_shares(cls, value: list[ShareOffer]) -> list[ShareOffer]:
        if len({share.employee_id for share in value}) != len(value):
            raise ValueError("Give each person one share.")
        if any(share.percent < 1 for share in value):
            raise ValueError("A share is at least 1%. Leave a person out to remove them.")
        return value


class DecideShare(Strict):
    approve: bool
    reason: str | None = Field(default=None, max_length=1000)


class HandIn(Strict):
    note: str | None = Field(default=None, max_length=8000)
    creativity: str | None = Field(default=None, max_length=4000)


class AcceptWork(Strict):
    # The delivery on the reader's screen: work handed in again is never accepted unseen.
    submission_id: UUID
    # The turn on the reader's screen: a repeated press never accepts the next step as well.
    step_id: UUID
    # Read only on the last step.
    bonus_percent: int = Field(default=0, ge=0, le=100)
    bonus_reason: str | None = Field(default=None, max_length=1000)
    creative: bool = False


class SkipStep(Strict):
    step_id: UUID
    reason: str = Field(min_length=1, max_length=1000)


class OpenTicket(Strict):
    submission_id: UUID
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1, max_length=4000)


class TicketReply(Strict):
    """``fixed`` is for the person doing the work, ``close`` and ``reopen`` for the opener."""

    body: str | None = Field(default=None, max_length=4000)
    action: Literal["fixed", "close", "reopen"] | None = None

    @model_validator(mode="after")
    def says_something(self):
        if not self.body and self.action is None:
            raise ValueError("Write a reply first.")
        return self


class NoticesSeen(Strict):
    """Exactly one: one notice, every notice about a task, or all of them."""

    notice_id: UUID | None = None
    task_id: UUID | None = None
    all: bool = False

    @model_validator(mode="after")
    def one_target(self):
        if sum((self.notice_id is not None, self.task_id is not None, self.all)) != 1:
            raise ValueError("Say which notices were read.")
        return self
