"""Requests for auction houses (spec 023, M1 to M4). Unknown fields are refused."""

import re
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)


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
    manager_ids: list[UUID] = Field(min_length=1, max_length=50)  # employees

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
    manager_ids: list[UUID] | None = Field(default=None, max_length=50)  # employees
    # With ``manager_ids`` only: managers of this house from before whose dashboard account is linked
    # to nobody, and who stay.
    unlinked_manager_ids: list[UUID] = Field(default_factory=list, max_length=50)
    status: Literal["active", "archived"] | None = None

    @model_validator(mode="after")
    def someone_manages(self):
        if self.manager_ids is None and self.unlinked_manager_ids:
            raise ValueError("Send the whole list of managers.")
        if self.manager_ids is not None and not self.manager_ids and not self.unlinked_manager_ids:
            raise ValueError("Choose at least one manager.")
        return self


class AccountLink(Strict):
    employee_id: UUID


class ArmsUpdate(Strict):
    color: str = Field(max_length=20)
    shape: str = Field(max_length=20)


class SettingsUpdate(Strict):
    """``set`` saves values at one level; ``clear`` returns keys to the level above."""

    level: Literal["company", "house", "task"]
    owner_id: UUID | None = None  # house or task id; not sent for the company
    set: dict[str, Any] = Field(default_factory=dict, max_length=100)
    clear: list[str] = Field(default_factory=list, max_length=100)
    # For the rules of a task somebody holds: why they change.
    reason: str | None = Field(default=None, max_length=1000)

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
    # Needed to change the agreed points of the person who already holds the work.
    reason: str | None = Field(default=None, max_length=1000)


Points = Annotated[Decimal, Field(gt=0, le=1_000_000, max_digits=9, decimal_places=2)]


Units = Annotated[int, Field(ge=1, le=100_000)]


class BulkTerms(Strict):
    """Many of the same. The round's minimum and maximum are then for one unit."""

    units: int = Field(ge=2, le=100_000)
    unit: Name  # as it follows a number: "photos"
    least: Units
    most: Units | None = None  # None: one person may take them all

    @model_validator(mode="after")
    def quantities_fit(self):
        if len(self.unit.en) > 60 or len(self.unit.ar) > 60:
            raise ValueError("The unit can be up to 60 letters.")
        if self.least > self.units:
            raise ValueError("The least one person may take is more than there is.")
        if self.most is not None and self.most < self.least:
            raise ValueError("The most one person may take is below the least.")
        return self


class PartTerms(Strict):
    """One part of a split task. An empty description or deadline means the task's own."""

    title: str = Field(min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=1000)
    deadline: date | None = None
    min_points: Points | None = None
    max_points: Points | None = None

    @model_validator(mode="after")
    def range_fits(self):
        if self.min_points and self.max_points and self.max_points < self.min_points:
            raise ValueError("The maximum is lower than the minimum.")
        return self


class AuctionTerms(Strict):
    """What a manager agrees to when publishing. ``None`` from the length on follows the rules.

    ``bulk`` makes it a bulk task and ``parts`` a split one; with neither it is a single task.
    """

    min_points: Points | None = None
    max_points: Points | None = None
    bulk: BulkTerms | None = None
    parts: list[PartTerms] | None = Field(default=None, min_length=2, max_length=50)
    whole_bids: bool | None = None
    length_hours: int | None = Field(default=None, ge=1, le=720)
    negotiable: bool | None = None
    audience: Literal["house", "teams", "people"] | None = None
    team_ids: list[UUID] = Field(default_factory=list, max_length=200)
    employee_ids: list[UUID] = Field(default_factory=list, max_length=500)

    @model_validator(mode="after")
    def one_audience(self):
        if self.min_points and self.max_points and self.max_points < self.min_points:
            raise ValueError("The maximum is lower than the minimum.")
        if self.bulk and self.parts:
            raise ValueError("A task is either many of the same or in parts, not both.")
        if self.parts and (self.min_points or self.max_points):
            raise ValueError("Each part has its own minimum and maximum.")
        if self.whole_bids is not None and not self.parts:
            raise ValueError("Only a task in parts takes bids on the whole.")
        self.team_ids = list(dict.fromkeys(self.team_ids))
        self.employee_ids = list(dict.fromkeys(self.employee_ids))
        return self


class ExtendAuction(Strict):
    """A later closing time. On a closed auction this opens it again."""

    closes_at: AwareDatetime


class CancelAuction(Strict):
    reason: str = Field(min_length=1, max_length=1000)


class BidPart(Strict):
    part_id: UUID
    points: Points
    proposed_deadline: date | None = None


class Participant(Strict):
    employee_id: UUID
    percent: int = Field(strict=True, ge=1, le=99)
    job: str = Field(min_length=1, max_length=500)


class Crew(Strict):
    lead_job: str = Field(min_length=1, max_length=500)
    members: list[Participant] = Field(min_length=1, max_length=20)

    @model_validator(mode="after")
    def unique_shares(self):
        if len({p.employee_id for p in self.members}) != len(self.members):
            raise ValueError("Choose each teammate once.")
        if sum(p.percent for p in self.members) >= 100:
            raise ValueError("Leave a share for the lead.")
        return self


class LeadChoice(Strict):
    version: str = Field(pattern=r"^[a-f0-9]{64}$")
    points: int = Field(strict=True, ge=1, le=100)
    crew: Crew | None


class ReplaceInvitation(Strict):
    replacement: UUID | None


class InvitationReply(Strict):
    accept: bool = Field(strict=True)


class SendBid(Strict):
    """Exactly one price: ``points`` for a single or a whole task, ``units`` with ``unit_points``
    for a quantity, or ``parts``, each with its own points and date. The server adds up the total."""

    crew: Crew | None = None
    points: Points | None = None
    units: Units | None = None
    unit_points: Points | None = None
    take_fewer: bool | None = None
    parts: list[BidPart] | None = Field(default=None, min_length=1, max_length=50)
    proposed_deadline: date | None = None
    deadline_reason: str | None = Field(default=None, max_length=1000)
    proposal: str | None = Field(default=None, max_length=4000)
    link: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def one_price(self):
        if (self.units is None) != (self.unit_points is None):
            raise ValueError("Send how many and the points for each one together.")
        if sum((self.points is not None, self.units is not None, self.parts is not None)) != 1:
            raise ValueError("Send one price: points, a quantity or parts.")
        if self.take_fewer is not None and self.units is None:
            raise ValueError("Only a bid on a quantity can accept fewer.")
        if self.parts is not None:
            if self.proposed_deadline is not None:
                raise ValueError("Propose a date for each part.")
            if len({part.part_id for part in self.parts}) != len(self.parts):
                raise ValueError("Price each part once.")
        return self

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


class PickUnits(Strict):
    bid_id: UUID
    # What the manager's screen showed. Another figure on the server refuses the whole award.
    units: Units


class AwardUnits(Strict):
    """In the order they were accepted: the last bid may get only what remains."""

    picks: list[PickUnits] = Field(min_length=1, max_length=500)
    choice_reason: str | None = Field(default=None, max_length=1000)
    over_limit_reason: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def once_each(self):
        if len({pick.bid_id for pick in self.picks}) != len(self.picks):
            raise ValueError("Accept each bid once.")
        return self


class PickPart(Strict):
    part_id: UUID
    bid_id: UUID


class AwardParts(Strict):
    picks: list[PickPart] = Field(min_length=1, max_length=50)
    choice_reason: str | None = Field(default=None, max_length=1000)
    over_limit_reason: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def one_winner_each(self):
        if len({pick.part_id for pick in self.picks}) != len(self.picks):
            raise ValueError("Choose one bid for each part.")
        return self


class RestOf(Strict):
    """What nobody took: one part, or units. ``left`` is the number the manager's screen showed."""

    part_id: UUID | None = None
    left: Units | None = None

    @model_validator(mode="after")
    def part_or_units(self):
        if (self.part_id is None) == (self.left is None):
            raise ValueError("Say which part, or how many units are left.")
        return self


class RelistRest(RestOf):
    """Back in auction. The audience and the negotiable deadline follow the round before."""

    lot_size: Units | None = None  # units only; None: all as one lot
    min_points: Points | None = None
    max_points: Points | None = None
    length_hours: int | None = Field(default=None, ge=1, le=720)

    @model_validator(mode="after")
    def lots_fit(self):
        if self.min_points and self.max_points and self.max_points < self.min_points:
            raise ValueError("The maximum is lower than the minimum.")
        if self.lot_size is not None and (self.left is None or self.lot_size > self.left):
            raise ValueError("A lot cannot hold more than is left.")
        return self


class AssignRest(RestOf):
    """``points`` for a part; ``units`` with ``unit_points`` for a quantity."""

    employee_id: UUID
    points: Points | None = None
    units: Units | None = None
    unit_points: Points | None = None
    over_limit_reason: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def one_price(self):
        if self.part_id is not None:
            fits = self.points is not None and self.units is None and self.unit_points is None
        else:
            fits = (
                self.points is None
                and self.unit_points is not None
                and self.units is not None
                and self.left is not None
                and self.units <= self.left
            )
        if not fits:
            raise ValueError("Send the points for a part, or how many units and the points for each.")
        return self


class DropRest(RestOf):
    """No longer needed. Work already given out stays."""


class NextVersion(Strict):
    """Publishing a routine again. ``number`` is the one on the form: another one means someone was first."""

    routine_id: UUID
    number: int = Field(ge=2, le=100000)
    # Files of the last version that stay. Only its own files are accepted.
    file_ids: list[UUID] = Field(default_factory=list, max_length=50)


class MakeRoutine(Strict):
    name: Name


class RoutineUpdate(Strict):
    """Send only what changes. ``active`` false stops new versions; nothing is deleted."""

    name: Name | None = None
    active: bool | None = None


Clock = Annotated[str, Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")]
Target = Annotated[str, Field(pattern=r"^[ae]:[0-9a-f-]{36}$")]


class Recurrence(Strict):
    frequency: Literal["daily", "weekly", "monthly"]
    until: date


class AskExtension(Strict):
    date_requested: date
    time_requested: Clock | None = None
    reason: str = Field(min_length=1, max_length=1000)


class ResolveExtension(Strict):
    request_id: UUID
    approve: bool


class CommentEdit(Strict):
    body: str = Field(min_length=1, max_length=4000)
    revision: int = Field(ge=0)


class HouseTaskCreate(TaskFields):
    """Exactly one of ``assignment`` and ``auction``: given to a person, or published."""

    title: str = Field(min_length=1, max_length=255)
    creation_token: UUID | None = None
    deadline_time: Clock | None = None
    deliverable: Literal["file", "link", "checklist"] | None = None
    repeat: Recurrence | None = None
    estimated_points: int | None = Field(default=None, ge=1, le=100, strict=True)
    execution_mode: Literal["solo", "team", "either"] | None = None
    crew: Crew | None = None
    assignment: Assignment | None = None
    auction: AuctionTerms | None = None
    checklist: list[str] = Field(default_factory=list, max_length=100)
    depends_on: list[UUID] = Field(default_factory=list, max_length=50)
    # Rules changed while filling the form: for this task, or as the new house default.
    task_settings: dict[str, Any] = Field(default_factory=dict, max_length=100)
    house_settings: dict[str, Any] = Field(default_factory=dict, max_length=100)
    # At most one: a new routine whose version 1 this is, or the next version of one that exists.
    new_routine: Name | None = None
    next_version: NextVersion | None = None

    @model_validator(mode="after")
    def one_routine(self):
        if self.new_routine is not None and self.next_version is not None:
            raise ValueError("A task belongs to one routine.")
        return self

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


def _steps(value: list[str]) -> list[str]:
    items = [item.strip() for item in value if item.strip()]
    if any(len(item) > 500 for item in items):
        raise ValueError("A checklist item can be up to 500 letters.")
    return items


Steps = Annotated[list[str], Field(max_length=100), AfterValidator(_steps)]


class AskForTask(TaskFields):
    """An employee asks to do a task. Without points, the manager decides how many."""

    house_id: UUID
    title: str = Field(min_length=1, max_length=255)
    points: Points | None = None
    checklist: Steps = Field(default_factory=list)


class AnswerRequest(TaskFields):
    """The complete terms a manager agrees to. What differs from the request goes back to the
    employee."""

    version: int = Field(ge=1)
    title: str = Field(min_length=1, max_length=255)
    points: Points
    checklist: Steps = Field(default_factory=list)
    # Every rule of this task alone. One that is left out follows the house.
    task_settings: dict[str, Any] = Field(default_factory=dict, max_length=100)
    over_limit_reason: str | None = Field(default=None, max_length=1000)
    note: str | None = Field(default=None, max_length=2000)


class DeclineRequest(Strict):
    version: int = Field(ge=1)
    reason: str = Field(min_length=1, max_length=2000)


class AcceptTerms(Strict):
    version: int = Field(ge=1)


class RefuseTerms(Strict):
    version: int = Field(ge=1)
    reason: str | None = Field(default=None, max_length=2000)


class HouseTaskUpdate(TaskFields):
    """Send only what changes."""

    title: str | None = Field(default=None, min_length=1, max_length=255)
    deadline_time: Clock | None = None
    seen_at: AwareDatetime | None = None
    # Why the deadline or the metrics of work somebody holds change.
    reason: str | None = Field(default=None, max_length=1000)


class FailTask(Strict):
    """The work did not work out and comes back to the manager. The reason follows the house's rule."""

    reason: str | None = Field(default=None, max_length=2000)


class GiveStrike(Strict):
    employee_id: UUID
    house_id: UUID
    task_id: UUID | None = None
    reason: str | None = Field(default=None, max_length=2000)
    # How many active strikes the form showed. Another number means someone else was first.
    seen: int = Field(ge=0, le=1000)


class CancelStrike(Strict):
    reason: str = Field(min_length=1, max_length=2000)


class LiftBan(Strict):
    note: str | None = Field(default=None, max_length=2000)


class MoveTask(Strict):
    column_id: str = Field(min_length=1, max_length=40)


class BlockTask(Strict):
    waiting_on: Target | None = None
    reason: str = Field(min_length=1, max_length=1000)


class UnblockTask(Strict):
    note: str | None = Field(default=None, max_length=1000)


class ArchiveTask(Strict):
    reason: str = Field(min_length=1, max_length=1000)
    # The manager was told what is closed with it. Asked for only when something is.
    confirm_closes: bool = False


class ChecklistAdd(Strict):
    title: str = Field(min_length=1, max_length=500)


class ChecklistChange(Strict):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    completed: bool | None = None
    position: int | None = Field(default=None, ge=0, le=1000)


class CommentAdd(Strict):
    reply_to: UUID | None = None
    mention: Target | None = None
    body: str = Field(min_length=1, max_length=4000)
    # A manager's note while nobody has the work: show it to whoever gets the work next.
    for_worker: bool = False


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
    quality_stars: int | None = Field(default=None, ge=1, le=5, strict=True)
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


class WorkQuestion(Strict):
    request_id: UUID
    text: str = Field(min_length=2, max_length=500)


class WorkIntent(Strict):
    view: Literal["today", "blocked", "late", "capacity", "decide", "review", "week", "unknown"]


class TaskDictation(Strict):
    batch: bool = False
    request_id: UUID
    text: str = Field(min_length=5, max_length=2000)


class SuggestedRole(Strict):
    name: str = Field(min_length=1, max_length=120)
    job: str = Field(max_length=500)
    percent: int | None = Field(default=None, strict=True, ge=1, le=99)


class TaskSuggestion(Strict):
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(max_length=1000)
    checklist: list[Annotated[str, Field(min_length=1, max_length=180)]] = Field(max_length=12)
    deadline: date | None = None
    points: int = Field(ge=1, le=100, strict=True)
    reason: str = Field(min_length=1, max_length=300)
    method: Literal["direct", "auction", "unspecified"]
    execution: Literal["solo", "team", "either", "unspecified"]
    audience: str = Field(default="", max_length=180)
    reviewer: str = Field(default="", max_length=120)
    lead: str = Field(default="", max_length=120)
    lead_job: str = Field(default="", max_length=500)
    participants: list[SuggestedRole] = Field(default_factory=list, max_length=20)
    clarify: str = Field(default="", max_length=360)


class TaskBatchSuggestion(Strict):
    drafts: list[TaskSuggestion] = Field(min_length=1, max_length=5)


class TaskBatchCreate(Strict):
    tasks: list[HouseTaskCreate] = Field(min_length=1, max_length=5)

    @model_validator(mode="after")
    def reviewed(self):
        tokens = {task.creation_token for task in self.tasks}
        if None in tokens or len(tokens) != len(self.tasks):
            raise ValueError("Each task needs a different creation token.")
        for task in self.tasks:
            if (not task.execution_mode or not task.estimated_points or task.house_settings
                    or task.task_settings or task.depends_on or task.new_routine or task.next_version):
                raise ValueError("Use the individual form for routines, dependencies and rule changes.")
            if task.auction and (not task.auction.audience or task.auction.parts or task.auction.bulk):
                raise ValueError("Confirm an audience for every simple auction.")
        return self
