from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class DeliveryInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Allocation(DeliveryInput):
    employee_id: UUID
    percent: Decimal = Field(gt=0, le=100, decimal_places=2)


class DeliveryConfig(DeliveryInput):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["direct", "selected_auction", "team_auction"] = "direct"
    points: int = Field(ge=1, le=1_000_000)
    acceptance_criteria: str = Field(min_length=3, max_length=4000)
    complexity: Literal["low", "medium", "high"] = "medium"
    creativity_mode: Literal["none", "required", "bonus"] = "none"
    creativity_criteria: str | None = Field(default=None, max_length=2000)
    allocations: list[Allocation] = Field(default_factory=list, max_length=100)
    eligible_employee_ids: list[UUID] = Field(default_factory=list, max_length=100)
    closes_at: datetime | None = None

    @model_validator(mode="after")
    def validate_creativity(self):
        if self.creativity_mode != "none" and not (self.creativity_criteria or "").strip():
            raise ValueError("Describe the creativity requirement before publishing.")
        if not self.acceptance_criteria.strip():
            raise ValueError("Acceptance criteria cannot be empty.")
        return self


class BidInput(DeliveryInput):
    points: int = Field(ge=1, le=1_000_000)
    note: str | None = Field(default=None, max_length=2000)


class AuctionDecision(DeliveryInput):
    bid_id: UUID
    note: str | None = Field(default=None, max_length=2000)
    allocations: list[Allocation] = Field(default_factory=list, max_length=100)


class AuctionDirectDecision(DeliveryInput):
    employee_id: UUID
    points: int = Field(ge=1, le=1_000_000)
    note: str = Field(min_length=3, max_length=2000)
    allocations: list[Allocation] = Field(default_factory=list, max_length=100)


class Submission(DeliveryInput):
    evidence: str = Field(min_length=3, max_length=6000)


class QualityDecision(DeliveryInput):
    passed: bool
    creativity_passed: bool = False
    note: str = Field(min_length=3, max_length=4000)


class PointAdjustment(DeliveryInput):
    employee_id: UUID
    amount: Decimal = Field(decimal_places=2)
    reason: str = Field(min_length=3, max_length=2000)
    request_key: str = Field(min_length=8, max_length=100)
