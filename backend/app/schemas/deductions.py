from datetime import date
from decimal import Decimal
from itertools import pairwise

from pydantic import BaseModel, Field, model_validator


class LatenessBracket(BaseModel):
    after_minutes: int = Field(ge=1, le=1440)
    deduct_days: Decimal = Field(gt=0, le=30, max_digits=5, decimal_places=2)
    note: str = Field(default="", max_length=255)


class LatenessPolicyCreate(BaseModel):
    starts_on: date
    enabled: bool = True
    brackets: list[LatenessBracket] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def validate_brackets(self):
        if self.enabled and not self.brackets:
            raise ValueError("Add at least one lateness bracket.")
        ordered = sorted(self.brackets, key=lambda b: b.after_minutes)
        if len({b.after_minutes for b in ordered}) != len(ordered):
            raise ValueError("Lateness thresholds must be unique.")
        if any(a.deduct_days > b.deduct_days for a, b in pairwise(ordered)):
            raise ValueError("A longer delay cannot have a smaller deduction.")
        self.brackets = ordered
        return self
