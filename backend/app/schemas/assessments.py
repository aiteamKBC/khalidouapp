"""Spec 013 request bodies shared across agents (see contracts.md).

Response shapes are documented in contracts.md and mirrored by
frontend/admin-dashboard/src/features/assessments/model/contracts.ts.
"""

from datetime import date, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, model_validator

from app.schemas.hci_foundation import HciInput

Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=1000)]
ShortName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Language = Literal["en", "ar"]
PlanLanguage = Literal["en", "ar", "both"]
AssessmentKind = Literal[
    "exam", "reasoning", "conduct", "questionnaire", "staff_survey", "checkin", "wellbeing"
]
Track = Literal["exam", "open"]


class Revisioned(HciInput):
    expected_revision: int = Field(ge=1)


# ---- Agent A: requests, approvals, codes, exam page (spec 015: no devices) ----


class ExamRequestCreate(HciInput):
    instrument_id: UUID
    note: str = Field(default="", max_length=1000)
    request_key: str = Field(min_length=8, max_length=80)


class ExamDecision(Revisioned):
    approve: bool
    reason: str = Field(default="", max_length=1000)

    @model_validator(mode="after")
    def decline_needs_reason(self):
        if not self.approve and len(self.reason.strip()) < 3:
            raise ValueError("Give the employee a reason for declining.")
        return self


class ExamWindow(HciInput):
    """Spec 022: optional availability window of an exam request (UTC)."""

    available_from: datetime | None = None
    available_until: datetime | None = None


class ExamDirectAssign(HciInput):
    instrument_id: UUID
    employee_ids: list[UUID] = Field(min_length=1, max_length=200)
    request_key: str = Field(min_length=8, max_length=80)
    # Spec 022: optional window on every request this assignment creates.
    available_from: datetime | None = None
    available_until: datetime | None = None


class AssessmentSettingsUpdate(HciInput):
    """Spec 022: company switches for assessments."""

    own_device_exams: bool


class DeviceExamTicket(HciInput):
    """Spec 022: POST /agent/exam-ticket (device authenticated)."""

    window_key: str = Field(min_length=43, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    agent_version: str = Field(min_length=1, max_length=40)


class TrackerFocusEvent(HciInput):
    """Spec 022: a tracker window that could take focus during an exam."""

    client_event_id: str = Field(min_length=1, max_length=64)
    kind: Literal["idle_alert", "update", "tracking_start", "pause_reminder", "other"]
    shown_at: datetime
    hidden_at: datetime | None = None
    # Optional: the tracker's wall clock when sent; corrects a wrong computer clock.
    sent_at: datetime | None = None


class AttemptReset(Revisioned):
    reason: Reason


class StationSignIn(HciInput):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=256)


class StationTicketRedeem(HciInput):
    """Spec 022: the tracker's single-use ticket; the window key is a header."""

    ticket: str = Field(min_length=8, max_length=200)


class StationRedeem(HciInput):
    code: str = Field(min_length=4, max_length=32)


class StationStart(Revisioned):
    language: Language
    # Spec 021: the "I understand" tick may come with Start instead of its own call.
    exit_rule_acknowledged: bool = False


class StationExit(HciInput):
    """Spec 021: one exit from the exam page, with the client's own times."""

    client_exit_id: str = Field(min_length=1, max_length=64)
    left_at: datetime
    returned_at: datetime
    # Newer pages: time away on the page's monotonic clock, and the page's wall
    # clock when the request was sent (the server corrects the clock error).
    away_ms: int | None = Field(default=None, ge=0, le=7 * 24 * 3600 * 1000)
    sent_at: datetime | None = None
    # The attempt the page is on; lets a retry after a forced submit get 409.
    attempt_id: UUID | None = None


class ExitExemption(HciInput):
    """Spec 021: HR's reason for "No forced submit for this attempt" (sealed)."""

    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=500)]


class StationLeave(HciInput):
    """Spec 015: running totals of leaving the exam page during this attempt.

    The server keeps max(stored, reported) and caps both (contracts.md)."""

    count: int = Field(ge=0, le=1_000_000_000)
    seconds: int = Field(ge=0, le=1_000_000_000)


class StationAnswers(Revisioned):
    answers: dict[str, Any] = Field(default_factory=dict, max_length=400)
    flags: list[str] = Field(default_factory=list, max_length=400)
    leave: StationLeave | None = None


class HumanMark(HciInput):
    item_id: str = Field(min_length=1, max_length=120)
    mark: float = Field(ge=0, le=10)
    feedback: str = Field(default="", max_length=4000)


class AiMarkingBatch(HciInput):
    """HR's "Mark all waiting with AI". No ids: the oldest waiting attempts."""

    attempt_ids: list[UUID] | None = Field(default=None, max_length=20)


class AiMarkChange(Revisioned):
    """HR changes the mark of an answer the AI marked."""

    mark: float = Field(ge=0, le=10)


class HumanMarks(Revisioned):
    marks: list[HumanMark] = Field(min_length=1, max_length=400)
    feedback: str = Field(default="", max_length=4000)


# ---- Agent B: open track, survey, pause -------------------------------


class SurveySubmit(HciInput):
    answers: dict[str, dict[str, Any]] = Field(max_length=20)
    team_id: UUID | None = None


class CapturePauseInput(HciInput):
    reason: Literal["survey", "wellbeing"]
    # The check-in on screen: each one has its own pause allowance. Pages
    # loaded before this field existed do not send it.
    assignment_id: UUID | None = None


class OpenRollout(HciInput):
    instrument_id: UUID
    title: str = Field(min_length=1, max_length=240)
    closes_on: date
    request_key: str = Field(min_length=8, max_length=80)


class SurveySettings(HciInput):
    enabled: bool
    notice_text: str = Field(min_length=20, max_length=4000)
    instrument_ids: list[UUID] = Field(min_length=1, max_length=10)


class SurveyActionInput(HciInput):
    window_id: UUID | None = None
    team_id: UUID | None = None
    dimension: str = Field(default="", max_length=40)
    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=4000)
    owner_admin_user_id: UUID | None = None
    owner_name: str = Field(default="", max_length=240)
    due_date: date | None = None


class SurveyActionUpdate(Revisioned):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    description: str | None = Field(default=None, max_length=4000)
    owner_admin_user_id: UUID | None = None
    owner_name: str | None = Field(default=None, max_length=240)
    due_date: date | None = None
    status: Literal["open", "done", "dropped"] | None = None


# ---- Agent E: bank, import, plans -------------------------------------


class TestMetadata(HciInput):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    subject_id: UUID | None = None
    level: int | None = Field(default=None, ge=1, le=6)
    pass_mark: float | None = Field(default=None, ge=0, le=10)
    track: Track | None = None
    assessment_kind: AssessmentKind | None = None
    time_limit_minutes: int | None = Field(default=None, ge=1, le=600)
    languages: list[Language] | None = Field(default=None, min_length=1, max_length=2)
    marker_mode: Literal["auto", "mixed", "human", "ai"] | None = None
    marker_admin_user_id: UUID | None = None
    target_team_ids: list[UUID] | None = Field(default=None, max_length=100)
    # Spec 020: whether the person answering sees section names.
    show_sections: bool | None = None
    # Spec 021: exits from the exam page before a forced submit (null = count only).
    exam_exit_limit: int | None = Field(default=None, ge=1, le=10)


class TestCreate(TestMetadata):
    code: str = Field(min_length=1, max_length=40, pattern=r"^[A-Z][A-Z0-9_-]*$")
    title: str = Field(min_length=1, max_length=240)
    track: Track
    assessment_kind: AssessmentKind


class SubjectInput(HciInput):
    code: str = Field(min_length=1, max_length=40, pattern=r"^[A-Z][A-Z0-9_-]*$")
    name: str = Field(min_length=1, max_length=160)
    name_ar: str = Field(default="", max_length=160)


class SubjectUpdate(Revisioned):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    name_ar: str | None = Field(default=None, max_length=160)
    is_active: bool | None = None


class CriteriaInput(HciInput):
    body: str = Field(min_length=1, max_length=20000)


class CriteriaTest(HciInput):
    employee_id: UUID
    body: str | None = Field(default=None, max_length=20000)


class PlanGenerate(HciInput):
    employee_id: UUID


class PlanLanguageInput(HciInput):
    language: PlanLanguage


# ---- Owner request 13 Dec, part A/B: live survey and its AI reading ----


class SurveyCloseNow(HciInput):
    """HR "Close survey now". ``confirm`` must be true (the screen asks first)."""

    confirm: Literal[True]


# ---- Owner request 13 Dec, part C: "Who is this for?" assignment rules --
#
# Audience bodies are plain dicts validated by app.domain.assessments.audience
# (shape documented there and in specs/014-candidate-assessments/assignments-contract.md).

Delivery = Literal["on_request", "assigned"]
Repeat = Literal["once", "every_months", "on_join_company", "on_team_change", "after_pass"]
ApprovalMode = Literal["none", "leader", "hr", "leader_then_hr"]
ResultRelease = Literal["automatic", "hr_review"]


class AudienceChoice(HciInput):
    """Exactly one of an inline audience or a saved audience."""

    audience: dict[str, Any] | None = None
    saved_audience_id: UUID | None = None

    @model_validator(mode="after")
    def one_audience(self):
        if (self.audience is None) == (self.saved_audience_id is None):
            raise ValueError("Choose who this is for: a saved audience or your own rules.")
        return self


class RuleTiming(AudienceChoice):
    delivery: Delivery
    available_from: datetime | None = None
    available_until: datetime | None = None
    due_at: datetime | None = None
    due_days: int | None = Field(default=None, ge=1, le=365)
    remind_days_before: int | None = Field(default=None, ge=1, le=60)
    remind_overdue: bool = False
    repeat: Repeat = "once"
    repeat_months: int | None = Field(default=None, ge=1, le=36)
    after_pass_instrument_id: UUID | None = None
    include_future: bool = False
    # Rules reaching more than 50 people or everyone need the count the screen
    # showed; the server answers 409 ASSESSMENT_RULE_CONFIRM {count} otherwise.
    confirm_count: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def coherent(self):
        if self.delivery == "on_request" and (
            self.due_at or self.due_days or self.remind_days_before or self.remind_overdue
        ):
            raise ValueError("Due dates and reminders apply to assigned tests only.")
        if self.due_at is not None and self.due_days is not None:
            raise ValueError("Give a due date or a number of days, not both.")
        if (self.repeat == "every_months") != (self.repeat_months is not None):
            raise ValueError("Give the number of months for a repeating test.")
        if (self.repeat == "after_pass") != (self.after_pass_instrument_id is not None):
            raise ValueError("Choose the test that must be passed first.")
        if (
            self.available_from is not None
            and self.available_until is not None
            and self.available_until <= self.available_from
        ):
            raise ValueError("The end date must be after the start date.")
        return self


class RuleCreate(RuleTiming):
    instrument_id: UUID
    request_key: str = Field(min_length=8, max_length=80)


class RuleUpdate(RuleTiming):
    expected_revision: int = Field(ge=1)


class RuleStatusChange(Revisioned):
    action: Literal["pause", "resume", "end"]


class AudiencePreview(AudienceChoice):
    # The test, so its author is left out of the count and the list.
    instrument_id: UUID | None = None
    page: int = Field(default=1, ge=1, le=1000)
    page_size: int = Field(default=50, ge=1, le=200)
    search: str | None = Field(default=None, max_length=120)


class SavedAudienceInput(HciInput):
    name: str = Field(min_length=1, max_length=80)
    definition: dict[str, Any]


class SavedAudienceUpdate(Revisioned):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    definition: dict[str, Any] | None = None


class TestLimits(Revisioned):
    """Per-test approval, limits and requirements (part C2/C4)."""

    approval_mode: ApprovalMode | None = None
    level_order: bool | None = None
    max_attempts: int | None = Field(default=None, ge=1, le=20)
    retake_wait_days: int | None = Field(default=None, ge=0, le=365)
    prerequisite_instrument_id: UUID | None = None
    result_release: ResultRelease | None = None
    # Explicit clears, since None above means "unchanged".
    clear: list[Literal["max_attempts", "retake_wait_days", "prerequisite_instrument_id"]] = Field(
        default_factory=list, max_length=3
    )


# ---- spec 015 section 6: bulk assignment (agent B) -----------------------------------

BULK_MAX_TESTS = 20
BULK_MAX_PEOPLE = 500


class BulkAssign(HciInput):
    """Several tests at once to named people, teams or everyone: one assigned rule per test."""

    instrument_ids: list[UUID] = Field(min_length=1, max_length=BULK_MAX_TESTS)
    employee_ids: list[UUID] | None = Field(default=None, min_length=1, max_length=BULK_MAX_PEOPLE)
    team_id: UUID | None = None
    # Spec 024: several teams, or everyone (HR only).
    team_ids: list[UUID] | None = Field(default=None, min_length=1, max_length=100)
    everyone: bool = False
    # Spec 024: publish the chosen drafts that are ready in the same step.
    publish_ready: bool = False
    due_at: datetime | None = None
    # Spec 022: optional window on every exam request this creates (UTC).
    available_from: datetime | None = None
    available_until: datetime | None = None
    # Spec 024: test id -> the title employees see (own-device tests only).
    titles: dict[UUID, str] = Field(default_factory=dict)

    @model_validator(mode="after")
    def titles_of_chosen_tests(self):
        self.titles = {key: value.strip() for key, value in self.titles.items() if value.strip()}
        if set(self.titles) - set(self.instrument_ids):
            raise ValueError("A title is for a test that is not chosen.")
        if any(len(value) > 240 for value in self.titles.values()):
            raise ValueError("A title has at most 240 characters.")
        return self

    @model_validator(mode="after")
    def one_audience(self):
        chosen = (
            self.employee_ids is not None,
            self.team_id is not None,
            self.team_ids is not None,
            self.everyone,
        )
        if sum(chosen) != 1:
            raise ValueError("Choose named people, teams or everyone, and only one of them.")
        if len(set(self.instrument_ids)) != len(self.instrument_ids):
            raise ValueError("Each test can be chosen once.")
        return self


class BulkAssignSave(BulkAssign):
    # The reach the screen showed; 409 ASSESSMENT_REACH_CHANGED when it moved.
    confirmed_reach: int = Field(ge=0)
    # Optional: a retried save (same key) returns the rules already made.
    request_key: str | None = Field(default=None, min_length=8, max_length=80)


# ---- Spec 016: the person's assessment report and its AI summary ----------------


class ReportSummaryGenerate(HciInput):
    """POST /assessments/people/{id}/report/summary. Only released attempts of
    the person count; none of them gives 409 REPORT_NOTHING_RELEASED."""

    attempt_ids: list[UUID] = Field(min_length=1, max_length=50)
    language: Literal["en", "ar"] = "en"
