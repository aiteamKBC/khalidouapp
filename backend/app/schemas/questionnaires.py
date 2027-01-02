"""Spec 024 request bodies (specs/024-questionnaires/contracts.md, sections 1 and 2)."""

from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import Field, StrictBool, StringConstraints, field_validator, model_validator

from app.domain.assessments.report_figures import LINE_MAX, LINE_MIN
from app.schemas.assessments import Revisioned
from app.schemas.hci_foundation import HciInput

MAX_SCHEDULE_TESTS = 20
MONTH_PATTERN = r"^20\d{2}-(0[1-9]|1[0-2])$"
Month = Annotated[str, StringConstraints(pattern=MONTH_PATTERN)]
CareText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]
ScheduleName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)
]


class ScheduleTest(HciInput):
    instrument_id: UUID
    # Given once per person for the schedule's life, also when the schedule repeats.
    once: StrictBool = False


def _each_once(tests: list[ScheduleTest]) -> list[ScheduleTest]:
    if len({test.instrument_id for test in tests}) != len(tests):
        raise ValueError("Each test can be chosen once.")
    return tests


class ScheduleTiming(HciInput):
    name: ScheduleName
    audience: dict[str, Any]
    open_day: int = Field(ge=1, le=28)
    open_days: int = Field(ge=1, le=27)
    repeat: Literal["once", "every_months"] = "once"
    repeat_months: int | None = Field(default=None, ge=1, le=36)
    first_month: Month
    last_month: Month | None = None
    remind_days_before: int | None = Field(default=None, ge=1, le=26)
    remind_overdue: StrictBool = False
    # Everyone, or more than 50 people, needs the count the screen showed.
    confirm_count: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def coherent(self):
        if (self.repeat == "every_months") != (self.repeat_months is not None):
            raise ValueError("Give the number of months for a repeating schedule only.")
        if self.repeat == "once" and self.last_month is not None:
            raise ValueError("Only a repeating schedule has a last month.")
        if self.last_month is not None and self.last_month < self.first_month:
            raise ValueError("The last month cannot be before the first month.")
        if self.remind_days_before is not None and self.remind_days_before >= self.open_days:
            raise ValueError("Send the reminder while the schedule is open.")
        return self


class SchedulePreview(ScheduleTiming):
    tests: list[ScheduleTest] = Field(default_factory=list, max_length=MAX_SCHEDULE_TESTS)
    publish_ready: StrictBool = False
    request_key: str | None = Field(default=None, min_length=8, max_length=80)
    # Previewing an edit: the schedule's own tests are not reported as duplicates.
    schedule_id: UUID | None = None

    _unique = field_validator("tests")(_each_once)


class ScheduleCreate(ScheduleTiming):
    tests: list[ScheduleTest] = Field(min_length=1, max_length=MAX_SCHEDULE_TESTS)
    publish_ready: StrictBool = False
    request_key: str = Field(min_length=8, max_length=80)

    _unique = field_validator("tests")(_each_once)


class ScheduleUpdate(ScheduleTiming):
    expected_revision: int = Field(ge=1)


class ScheduleAddTests(Revisioned):
    tests: list[ScheduleTest] = Field(min_length=1, max_length=MAX_SCHEDULE_TESTS)
    publish_ready: StrictBool = False

    _unique = field_validator("tests")(_each_once)


class ScheduleStatus(Revisioned):
    status: Literal["active", "paused", "ended"]


class CareSettings(HciInput):
    support_contact: CareText = ""
    care_protocol: CareText = ""


Direction = Literal["higher", "lower", "neutral"]


class TestReportSettings(HciInput):
    __test__ = False  # not a pytest class

    direction: Direction
    line: float = Field(ge=LINE_MIN, le=LINE_MAX, allow_inf_nan=False)
    topics: dict[Annotated[str, Field(min_length=1, max_length=160)], Direction] = Field(
        default_factory=dict, max_length=60
    )


class TestFamily(Revisioned):
    __test__ = False  # not a pytest class

    family: Literal["company", "person"] | None = None
    family_group: Literal["profile", "checkin"] | None = None
    ai_excluded: StrictBool | None = None
    report: TestReportSettings | None = None
