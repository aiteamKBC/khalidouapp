"""Employee assessments (spec 013) and candidate assessments (spec 014).

Attempts reuse ``hci_assignments`` (encrypted form, answers and result). These
tables add what spec 013 needs around them. See
``specs/013-employee-assessments/contracts.md`` for the agreed behaviour.

Anonymity rule: ``AssessmentSurveyResponse`` carries no employee, device, IP,
session or timestamp column, and ``AssessmentSurveyParticipation`` carries no
response reference and no timestamp. Do not add either without the lead.
"""

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class AssessmentSubject(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A subject such as Python or AI; instruments carry a level 1-6 inside it."""

    __tablename__ = "assessment_subjects"
    __table_args__ = (UniqueConstraint("company_id", "code", name="uq_assessment_subject_code"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(160))
    name_ar: Mapped[str] = mapped_column(String(160), default="")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    revision: Mapped[int] = mapped_column(Integer, default=1)


class AssessmentExamDevice(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A registered exam device. The credential is shown once and stored hashed."""

    __tablename__ = "assessment_exam_devices"
    __table_args__ = (
        UniqueConstraint("company_id", "name", name="uq_assessment_exam_device_name"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(20), default="active")  # active | disabled
    credential_hash: Mapped[str | None] = mapped_column(
        String(128), nullable=True, unique=True, index=True
    )
    credential_issued_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    pairing_code_hash: Mapped[str | None] = mapped_column(
        String(128), nullable=True, unique=True, index=True
    )
    pairing_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    revision: Mapped[int] = mapped_column(Integer, default=1)


class AssessmentExamRequest(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """An exam request or a direct HR assignment; one attempt per approval."""

    __tablename__ = "assessment_exam_requests"
    __table_args__ = (
        UniqueConstraint("company_id", "request_key", name="uq_assessment_exam_request_key"),
        Index(
            "uq_assessment_exam_request_open",
            "employee_id",
            "instrument_id",
            unique=True,
            postgresql_where=text("status in ('pending_leader','pending_hr','approved')"),
            sqlite_where=text("status in ('pending_leader','pending_hr','approved')"),
        ),
        # Spec 022 (migration 20261219_000092).
        CheckConstraint(
            "available_from IS NULL OR available_until IS NULL OR available_from < available_until",
            name="ck_assessment_exam_requests_window",
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    instrument_id: Mapped[UUID] = mapped_column(ForeignKey("hci_instruments.id"), index=True)
    # Team used for leader scope, frozen when the request is made.
    team_id: Mapped[UUID | None] = mapped_column(ForeignKey("teams.id"), nullable=True, index=True)
    origin: Mapped[str] = mapped_column(String(16), default="employee")  # employee | hr_assign
    # pending_leader | pending_hr | approved | declined | cancelled | completed
    status: Mapped[str] = mapped_column(String(20), default="pending_leader", index=True)
    employee_note: Mapped[str] = mapped_column(String(1000), default="")
    leader_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    leader_decided_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    hr_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    hr_decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decline_reason: Mapped[str] = mapped_column(String(1000), default="")
    request_key: Mapped[str] = mapped_column(String(80))
    revision: Mapped[int] = mapped_column(Integer, default=1)
    # The assignment rule that gave or offered this exam (NULL: none recorded).
    rule_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_assignment_rules.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Spec 021: HR's "No forced submit for this attempt", set before the person
    # opens the exam; copied onto the attempt at open (reason sealed per row).
    exit_exempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    exit_exempt_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    encrypted_exit_exempt_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Spec 022: optional availability window (company time zone in the UI).
    # Outside it the exam is listed but cannot be started, with or without a code.
    available_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    available_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AssessmentExamCode(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A one-use code created at reveal time. Only an HMAC of the code is stored."""

    __tablename__ = "assessment_exam_codes"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    # Spec 015: a code covers every exam ready for the employee at reveal
    # (assessment_exam_code_requests). request_id/instrument_id are set only on
    # spec 013 codes, kept for history.
    request_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_exam_requests.id"), nullable=True, index=True
    )
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    instrument_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_instruments.id"), nullable=True
    )
    code_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    revealed_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    revealed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    redeemed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    redeemed_device_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_exam_devices.id"), nullable=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    failed_attempts: Mapped[int] = mapped_column(Integer, default=0)


class AssessmentExamCodeRequest(UUIDPrimaryKeyMixin, Base):
    """Spec 015: one exam a code covers (every exam ready at the moment of reveal)."""

    __tablename__ = "assessment_exam_code_requests"
    __table_args__ = (UniqueConstraint("code_id", "request_id"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    code_id: Mapped[UUID] = mapped_column(
        ForeignKey("assessment_exam_codes.id", ondelete="CASCADE"), index=True
    )
    request_id: Mapped[UUID] = mapped_column(
        ForeignKey("assessment_exam_requests.id", ondelete="CASCADE"), index=True
    )


class AssessmentExamSignInFailure(UUIDPrimaryKeyMixin, Base):
    """Spec 015: one wrong /exam password. ``account_key`` is an HMAC of the
    lower-cased email, so unknown emails lock exactly like real ones."""

    __tablename__ = "assessment_exam_sign_in_failures"
    __table_args__ = (
        Index("ix_assessment_exam_sign_in_failures_key_failed_at", "account_key", "failed_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    account_key: Mapped[str] = mapped_column(String(64))
    failed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AssessmentExamStationSession(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """An exam sign-in at /exam (spec 015: any browser, one per person).
    Never accepted by the portal, and a portal session never opens an exam."""

    __tablename__ = "assessment_exam_station_sessions"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    # Spec 015: no longer written (exam devices removed); kept for history.
    device_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_exam_devices.id"), nullable=True, index=True
    )
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # signed_out | submitted | replaced | expired | device_disabled
    end_reason: Mapped[str | None] = mapped_column(String(24), nullable=True)
    attempt_id: Mapped[UUID | None] = mapped_column(ForeignKey("hci_assignments.id"), nullable=True)
    # Wrong codes entered in this session; 5 ends it (EXAM_CODE_LOCKED).
    failed_redemptions: Mapped[int] = mapped_column(Integer, default=0)
    # Spec 014: set once a candidate entered a valid candidate code in this
    # session; his exam list is open only while that code stays valid.
    candidate_code_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_candidate_codes.id", ondelete="SET NULL"), nullable=True
    )
    # Spec 015: "employee" | "candidate" (null on older rows).
    person: Mapped[str | None] = mapped_column(String(12), nullable=True)
    # Spec 015: the employee code that opened this session's exam list.
    exam_code_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_exam_codes.id", ondelete="SET NULL"), nullable=True
    )
    # Spec 022: "code" (HR code or candidate) | "own_device" (tracker ticket).
    access: Mapped[str | None] = mapped_column(String(12), nullable=True)
    tracker_device_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True
    )
    # sha256 of the tracker window key; an own-device session is accepted only
    # when every request carries that key (X-Khaliduo-Window).
    window_key_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)


class AssessmentAttemptReset(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Every HR reset is kept with its written reason. The attempt row is kept too."""

    __tablename__ = "assessment_attempt_resets"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    attempt_id: Mapped[UUID] = mapped_column(ForeignKey("hci_assignments.id"), index=True)
    request_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_exam_requests.id"), nullable=True, index=True
    )
    reset_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    reason: Mapped[str] = mapped_column(Text)


class AssessmentSurveyWindow(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One monthly staff-survey round (opens on the 10th for seven days)."""

    __tablename__ = "assessment_survey_windows"
    __table_args__ = (
        UniqueConstraint("company_id", "kind", "period", name="uq_assessment_survey_window"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    kind: Mapped[str] = mapped_column(String(24), default="staff_survey")
    period: Mapped[date] = mapped_column(Date)  # first day of the month
    opens_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    closes_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # [{"instrument_code": "JS", "version_id": "..."}, ...] frozen at opening.
    version_snapshot: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(16), default="scheduled")  # scheduled|open|closed
    notice_text: Mapped[str] = mapped_column(Text, default="")
    created_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )


class AssessmentSurveyResponse(Base):
    """Anonymous answers. No employee, device, IP, session or timestamp column.

    Deliberately no TimestampMixin. The id is random (uuid4) so it carries no
    ordering. Answers are sealed with the response id.
    """

    __tablename__ = "assessment_survey_responses"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    window_id: Mapped[UUID] = mapped_column(ForeignKey("assessment_survey_windows.id"), index=True)
    # Optional, chosen by the respondent. NULL counts company-wide only.
    team_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("teams.id", ondelete="SET NULL"), nullable=True, index=True
    )
    encrypted_answers: Mapped[str] = mapped_column(Text, deferred=True, deferred_raiseload=True)


class AssessmentSurveyParticipation(Base):
    """Yes/no 'answered this window' per employee. No response id, no timestamp."""

    __tablename__ = "assessment_survey_participation"
    __table_args__ = (
        UniqueConstraint("window_id", "employee_id", name="uq_assessment_survey_participation"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    window_id: Mapped[UUID] = mapped_column(ForeignKey("assessment_survey_windows.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)


class AssessmentSurveyAction(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """An action taken on survey insights (H10), with owner and due date."""

    __tablename__ = "assessment_survey_actions"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    window_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_survey_windows.id"), nullable=True, index=True
    )
    team_id: Mapped[UUID | None] = mapped_column(ForeignKey("teams.id"), nullable=True)
    dimension: Mapped[str] = mapped_column(String(40), default="")
    # Spec 024: a finding of the named questionnaires (window_id stays NULL).
    period: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    instrument_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_instruments.id"), nullable=True
    )
    # The full dimension name; ``dimension`` above keeps the anonymous survey's short key.
    finding_dimension: Mapped[str] = mapped_column(String(160), default="", server_default="")
    title: Mapped[str] = mapped_column(String(240))
    description: Mapped[str] = mapped_column(String(4000), default="")
    owner_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    owner_name: Mapped[str] = mapped_column(String(240), default="")
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="open")  # open | done | dropped
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    revision: Mapped[int] = mapped_column(Integer, default=1)


class AssessmentCapturePause(UUIDPrimaryKeyMixin, Base):
    """Screenshot pause while the survey or wellbeing check-in is open.

    Holds only employee, reason and expiry; rows are deleted once expired.
    """

    __tablename__ = "assessment_capture_pauses"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    reason: Mapped[str] = mapped_column(String(16))  # survey | wellbeing
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    # Set when this employee's desktop has fetched the pause (questions wait for it).
    device_confirmed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class AssessmentCapturePauseUsage(UUIDPrimaryKeyMixin, Base):
    """Pause time granted per employee per survey window or check-in (the cap)."""

    __tablename__ = "assessment_capture_pause_usage"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "employee_id",
            "reason",
            "scope_id",
            name="uq_assessment_capture_pause_usage",
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(
        ForeignKey("employees.id", ondelete="CASCADE"), index=True
    )
    reason: Mapped[str] = mapped_column(String(16))
    scope_id: Mapped[UUID] = mapped_column()
    granted_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    last_until: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )


class AssessmentExamCodeFailure(UUIDPrimaryKeyMixin, Base):
    """One wrong exam code, per employee; counted over 15 minutes across sign-ins."""

    __tablename__ = "assessment_exam_code_failures"
    __table_args__ = (
        Index("ix_assessment_exam_code_failures_employee_id_failed_at", "employee_id", "failed_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    failed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AssessmentDevCriteria(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Versioned team development criteria (part B of the plan prompt)."""

    __tablename__ = "assessment_dev_criteria"
    __table_args__ = (
        UniqueConstraint("company_id", "team_id", "version", name="uq_assessment_dev_criteria"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    team_id: Mapped[UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    body: Mapped[str] = mapped_column(Text)
    is_default_reset: Mapped[bool] = mapped_column(Boolean, default=False)
    author_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))


class AssessmentDevPlan(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A one-month AI development plan. Items live in hci_development_actions."""

    __tablename__ = "assessment_dev_plans"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    team_id: Mapped[UUID | None] = mapped_column(ForeignKey("teams.id"), nullable=True, index=True)
    period: Mapped[date] = mapped_column(Date, index=True)  # first day of the month
    # generating | draft | error | published | superseded
    status: Mapped[str] = mapped_column(String(16), default="generating", index=True)
    trigger: Mapped[str] = mapped_column(String(16))  # monthly | result | on_demand | test
    criteria_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_dev_criteria.id"), nullable=True
    )
    model: Mapped[str] = mapped_column(String(80), default="")
    language: Mapped[str] = mapped_column(String(4), default="en")  # en | ar | both
    # Validated model output (schema in contracts.md). note_for_team_leader is
    # stored separately and never returned to the employee.
    plan: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    leader_note: Mapped[str] = mapped_column(Text, default="")
    error_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    generated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    edited_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    revision: Mapped[int] = mapped_column(Integer, default=1)


class AssessmentEmployeeSetting(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "assessment_employee_settings"
    __table_args__ = (
        UniqueConstraint("company_id", "employee_id", name="uq_assessment_employee_setting"),
        CheckConstraint("plan_language in ('en','ar','both')", name="ck_assessment_plan_language"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    plan_language: Mapped[str] = mapped_column(String(4), default="en")


class AssessmentCandidate(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Spec 014: the candidate side of an ``employees`` row with status
    ``candidate``. One row per candidate; kept after hiring as history.

    ``temp_password_hash`` is the only sign-in secret (bcrypt); the employee
    row's ``portal_password_hash`` stays empty, so the portal never accepts
    a candidate. Personal details live on the employee row and here; both are
    deleted at ``delete_after`` (see app.domain.assessments.candidates).
    """

    __tablename__ = "assessment_candidates"
    __table_args__ = (
        UniqueConstraint("employee_id", name="uq_assessment_candidate_employee"),
        CheckConstraint(
            "outcome is null or outcome in ('hired','not_hired')",
            name="ck_assessment_candidate_outcome",
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(
        ForeignKey("employees.id", ondelete="CASCADE"), index=True
    )
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    position: Mapped[str] = mapped_column(String(255))
    # Reference only: the candidate is not a member until hired.
    applied_team_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("teams.id", ondelete="SET NULL"), nullable=True, index=True
    )
    interview_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    temp_password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    password_issued_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    account_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    outcome: Mapped[str | None] = mapped_column(String(12), nullable=True)
    outcome_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    outcome_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    delete_after: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    revision: Mapped[int] = mapped_column(Integer, default=1)


class AssessmentCandidateCode(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Spec 014: one code for all of a candidate's untaken exams. HMAC only."""

    __tablename__ = "assessment_candidate_codes"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(
        ForeignKey("employees.id", ondelete="CASCADE"), index=True
    )
    code_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    revealed_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    revealed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


__all__ = [
    "AssessmentAttemptReset",
    "AssessmentCandidate",
    "AssessmentCandidateCode",
    "AssessmentCapturePause",
    "AssessmentDevCriteria",
    "AssessmentDevPlan",
    "AssessmentEmployeeSetting",
    "AssessmentExamCode",
    "AssessmentExamDevice",
    "AssessmentExamRequest",
    "AssessmentExamStationSession",
    "AssessmentSubject",
    "AssessmentSurveyAction",
    "AssessmentSurveyParticipation",
    "AssessmentSurveyResponse",
    "AssessmentSurveyWindow",
]


class AssessmentSurveyReading(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One AI reading of a survey window, made by the worker.

    Only figures computed in code are sent to OpenAI (dimension means,
    response counts, per-team means, change against earlier windows); never an
    individual answer, a name or an employee id. ``result`` is the validated
    JSON. ``state``: queued | ready | error | not_configured.
    """

    __tablename__ = "assessment_survey_readings"
    __table_args__ = (
        Index("ix_assessment_survey_readings_window_created", "window_id", "created_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    window_id: Mapped[UUID] = mapped_column(
        ForeignKey("assessment_survey_windows.id", ondelete="CASCADE")
    )
    state: Mapped[str] = mapped_column(String(16), default="queued")
    trigger: Mapped[str] = mapped_column(String(8), default="auto")  # auto | close | manual
    requested_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    response_count: Mapped[int] = mapped_column(Integer, default=0)
    fingerprint: Mapped[str] = mapped_column(String(64), default="")
    model: Mapped[str] = mapped_column(String(80), default="")
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    generated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AssessmentReportSummary(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Spec 016: the AI manager summary of one person's assessment report.

    One row per generation. The live summary of a person is the newest row
    with ``superseded_at`` null; "Regenerate" sets ``superseded_at`` on it and
    adds a new row, so older summaries stay as history. ``encrypted_result``
    is sealed (``app.core.hci_private.seal``, purpose ``report_summary``,
    record = this row's id) and holds the validated AI text plus the figures
    the backend rendered with it. ``fingerprint`` is a hash of the saved
    results the summary was written from (attempt ids, revisions, released
    times, totals and marks); a different current fingerprint means the
    results changed since.
    """

    __tablename__ = "assessment_report_summaries"
    __table_args__ = (
        Index("ix_assessment_report_summaries_person_created", "employee_id", "created_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    language: Mapped[str] = mapped_column(String(2), default="en")  # en | ar
    attempt_ids: Mapped[list] = mapped_column(JSON, default=list)
    fingerprint: Mapped[str] = mapped_column(String(64), default="")
    model: Mapped[str] = mapped_column(String(80), default="")
    encrypted_result: Mapped[str] = mapped_column(Text)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    generated_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AssessmentAudience(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A saved, named audience ("All coaches") HR can reuse on other tests.

    ``definition`` has the shape validated by
    ``app.domain.assessments.audience.parse`` (include and exclude clauses).
    """

    __tablename__ = "assessment_audiences"
    __table_args__ = (
        Index(
            "uq_assessment_audience_name",
            "company_id",
            "name",
            unique=True,
            postgresql_where=text("archived_at is null"),
            sqlite_where=text("archived_at is null"),
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    definition: Mapped[dict] = mapped_column(JSON)
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)


class AssessmentAssignmentRule(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Who a test is for (audience), how it reaches them (delivery) and when (timing).

    Replaces team mapping, direct assignment and all-staff rollouts. Ending a
    rule never deletes a request, an attempt or a result.
    """

    __tablename__ = "assessment_assignment_rules"
    __table_args__ = (
        CheckConstraint(
            "delivery in ('on_request','assigned')", name="ck_assessment_rule_delivery"
        ),
        CheckConstraint("status in ('active','paused','ended')", name="ck_assessment_rule_status"),
        CheckConstraint(
            "repeat in ('once','every_months','on_join_company','on_team_change','after_pass')",
            name="ck_assessment_rule_repeat",
        ),
        Index(
            "ix_assessment_assignment_rules_company_id_instrument_id", "company_id", "instrument_id"
        ),
        Index(
            "ix_assessment_assignment_rules_company_id_status_next_run_at",
            "company_id",
            "status",
            "next_run_at",
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    instrument_id: Mapped[UUID] = mapped_column(ForeignKey("hci_instruments.id"))
    audience: Mapped[dict] = mapped_column(JSON)
    saved_audience_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_audiences.id"), nullable=True, index=True
    )
    delivery: Mapped[str] = mapped_column(String(12))  # on_request | assigned
    available_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    available_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    due_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    remind_days_before: Mapped[int | None] = mapped_column(Integer, nullable=True)
    remind_overdue: Mapped[bool] = mapped_column(Boolean, default=False)
    repeat: Mapped[str] = mapped_column(String(16), default="once")
    repeat_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    after_pass_instrument_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_instruments.id"), nullable=True
    )
    include_future: Mapped[bool] = mapped_column(Boolean, default=False)
    # Spec 024: the title employees see instead of the test's own (own-device tests only).
    title: Mapped[str | None] = mapped_column(String(240), nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="active")
    source: Mapped[str] = mapped_column(String(16), default="manual")
    campaign_id: Mapped[UUID | None] = mapped_column(ForeignKey("hci_campaigns.id"), nullable=True)
    # Spec 024: the named schedule that owns this rule's audience, window and months.
    schedule_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_schedules.id"), nullable=True, index=True
    )
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    updated_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    paused_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_evaluated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reached_count: Mapped[int] = mapped_column(Integer, default=0)
    revision: Mapped[int] = mapped_column(Integer, default=1)


class AssessmentRuleGrant(UUIDPrimaryKeyMixin, Base):
    """A rule gave its test to one person for one cycle; links what it created."""

    __tablename__ = "assessment_rule_grants"
    __table_args__ = (
        UniqueConstraint("rule_id", "employee_id", "cycle_key", name="uq_assessment_rule_grant"),
        Index("ix_assessment_rule_grants_company_id_employee_id", "company_id", "employee_id"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    rule_id: Mapped[UUID] = mapped_column(
        ForeignKey("assessment_assignment_rules.id", ondelete="CASCADE"), index=True
    )
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    cycle_key: Mapped[str] = mapped_column(String(64))
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    exam_request_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_exam_requests.id", ondelete="SET NULL"), nullable=True, index=True
    )
    hci_assignment_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_assignments.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    overdue_notified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class AssessmentMarkSuggestion(UUIDPrimaryKeyMixin, Base):
    """An AI-suggested mark for one written answer (owner request 14 Dec).

    Advice only: never a mark. The person who saves the marks confirms or
    changes it, and ``save_marks`` records which. The reason is sealed because
    it may paraphrase the answer or the marking guide.
    """

    __tablename__ = "assessment_mark_suggestions"
    __table_args__ = (
        UniqueConstraint("attempt_id", "item_id", name="uq_assessment_mark_suggestion"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    attempt_id: Mapped[UUID] = mapped_column(
        ForeignKey("hci_assignments.id", ondelete="CASCADE"), index=True
    )
    item_id: Mapped[str] = mapped_column(String(120))
    suggested_mark: Mapped[Decimal] = mapped_column(Numeric(6, 2))
    encrypted_reason: Mapped[str] = mapped_column(Text)
    model: Mapped[str] = mapped_column(String(80))
    requested_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AssessmentItemMark(UUIDPrimaryKeyMixin, Base):
    """The mark of one written answer on an "ai"-marked test (owner decision 14 Dec).

    ``state``: pending (waiting for the worker), ai (marked by AI),
    needs_person (sent to the marking queue; ``issue`` says why), person
    (marked or changed by a person). ``source`` is who gave the current mark.
    The reason and the history of earlier marks are sealed: they may
    paraphrase the answer or the marking guide. Deleted with the attempt.
    """

    __tablename__ = "assessment_item_marks"
    __table_args__ = (UniqueConstraint("attempt_id", "item_id", name="uq_assessment_item_mark"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    attempt_id: Mapped[UUID] = mapped_column(
        ForeignKey("hci_assignments.id", ondelete="CASCADE"), index=True
    )
    item_id: Mapped[str] = mapped_column(String(120))
    state: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    issue: Mapped[str | None] = mapped_column(String(32), nullable=True)
    mark: Mapped[Decimal | None] = mapped_column(Numeric(6, 2), nullable=True)
    source: Mapped[str | None] = mapped_column(String(8), nullable=True)
    model: Mapped[str] = mapped_column(String(80), default="")
    encrypted_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    encrypted_history: Mapped[str | None] = mapped_column(Text, nullable=True)
    marked_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    marked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # A run marking this answer (HR button, after-submit task or worker) claims it
    # first; another run skips it while the claim is newer than 5 minutes.
    claim_token: Mapped[UUID | None] = mapped_column(nullable=True)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AssessmentMarkCorrection(UUIDPrimaryKeyMixin, Base):
    """Spec 020: one question whose mark changed when HR corrected a released
    result or re-marked it from the current keys. Old and new mark, the
    totals before and after, who and when; the reason is sealed. Kept for
    as long as the attempt; never shown to the person tested.
    See migration 20261217_000090.
    """

    __tablename__ = "assessment_mark_corrections"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    attempt_id: Mapped[UUID] = mapped_column(ForeignKey("hci_assignments.id", ondelete="CASCADE"))
    batch_id: Mapped[UUID] = mapped_column()
    kind: Mapped[str] = mapped_column(String(12))  # correction | remark
    item_id: Mapped[str] = mapped_column(String(120))
    old_mark: Mapped[Decimal | None] = mapped_column(Numeric(6, 2), nullable=True)
    new_mark: Mapped[Decimal | None] = mapped_column(Numeric(6, 2), nullable=True)
    old_total: Mapped[Decimal | None] = mapped_column(Numeric(4, 1), nullable=True)
    new_total: Mapped[Decimal | None] = mapped_column(Numeric(4, 1), nullable=True)
    keys_version_id: Mapped[UUID | None] = mapped_column(nullable=True)
    encrypted_reason: Mapped[str] = mapped_column(Text)
    corrected_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    corrected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AssessmentExamExit(UUIDPrimaryKeyMixin, Base):
    """Spec 021: one exit from the exam page reported by the client. Exits
    shorter than ASSESSMENT_EXIT_THRESHOLD_SECONDS are stored with
    ``counted`` false. See migration 20261218_000091."""

    __tablename__ = "assessment_exam_exits"
    __table_args__ = (
        UniqueConstraint("attempt_id", "client_exit_id", name="uq_assessment_exam_exit_client"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    attempt_id: Mapped[UUID] = mapped_column(ForeignKey("hci_assignments.id", ondelete="CASCADE"))
    client_exit_id: Mapped[str] = mapped_column(String(64))
    left_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    returned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    seconds_away: Mapped[Decimal] = mapped_column(Numeric(8, 1))
    counted: Mapped[bool] = mapped_column(Boolean)
    # Spec 022: overlapped a tracker window shown during the exam; never counted.
    tracker_window: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AssessmentLogEvent(UUIDPrimaryKeyMixin, Base):
    """Spec 021: one activity or error entry on Assessments > Logs (HR only).
    Never answers, keys, passwords, codes or tokens. Write through
    ``services.assessment_log``."""

    __tablename__ = "assessment_log_events"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    kind: Mapped[str] = mapped_column(String(8))  # activity | error
    event_type: Mapped[str] = mapped_column(String(48))
    employee_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("employees.id", ondelete="CASCADE"), nullable=True
    )
    attempt_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_assignments.id", ondelete="CASCADE"), nullable=True
    )
    instrument_id: Mapped[UUID | None] = mapped_column(nullable=True)
    admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    summary: Mapped[str] = mapped_column(String(300))
    details: Mapped[dict] = mapped_column(JSON, default=dict)
    group_key: Mapped[str | None] = mapped_column(String(120), nullable=True)


class AssessmentProblemReport(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Spec 021: "Report a problem" from the exam page, exam list or player.
    Message and HR note are sealed; ``context`` holds the attached technical
    context (attempt, question number, language, browser, screen, online,
    last client errors)."""

    __tablename__ = "assessment_problem_reports"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    attempt_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_assignments.id", ondelete="CASCADE"), nullable=True
    )
    instrument_id: Mapped[UUID | None] = mapped_column(nullable=True)
    where: Mapped[str] = mapped_column(String(16))  # exam | exam_list | player
    problem_type: Mapped[str] = mapped_column(String(24))
    encrypted_message: Mapped[str] = mapped_column(Text)
    context: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(12), default="open")  # open | looking | resolved
    encrypted_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    handled_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    handled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AssessmentExport(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Spec 018: one bulk export of assessment results, or one "generate
    missing summaries" job (``kind``). See migration 20261216_000089.

    ``scope`` is the validated export request (filters or ticked people, the
    format, and for ``summaries`` the person ids to generate). The file is
    under ``settings.assessment_export_storage_path`` and is removed when
    ``expires_at`` passes (status ``expired``).
    """

    __tablename__ = "assessment_exports"
    __table_args__ = (
        CheckConstraint("kind in ('export','summaries')", name="ck_assessment_exports_kind"),
        CheckConstraint(
            "status in ('queued','running','ready','failed','expired')",
            name="ck_assessment_exports_status",
        ),
        Index("ix_assessment_exports_admin_created", "requested_by_admin_user_id", "created_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    requested_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    kind: Mapped[str] = mapped_column(String(12))
    format: Mapped[str | None] = mapped_column(String(12), nullable=True)
    scope: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(12), default="queued", index=True)
    progress_done: Mapped[int] = mapped_column(Integer, default=0)
    progress_total: Mapped[int] = mapped_column(Integer, default=0)
    people_count: Mapped[int] = mapped_column(Integer, default=0)
    attempt_count: Mapped[int] = mapped_column(Integer, default=0)
    row_count: Mapped[int] = mapped_column(Integer, default=0)
    file_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    file_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    error: Mapped[str] = mapped_column(String(500), default="")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AssessmentDeviceTicket(UUIDPrimaryKeyMixin, Base):
    """Spec 022: single-use ticket (60 s) the tracker gets for its own employee
    and device; redeemed only with the tracker window key. Hashes only."""

    __tablename__ = "assessment_device_tickets"
    # Spec 022 (migration 20261219_000092).
    __table_args__ = (Index("ix_assessment_device_tickets_employee", "employee_id", "issued_at"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    device_id: Mapped[UUID] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    ticket_hash: Mapped[str] = mapped_column(String(64), unique=True)
    window_key_hash: Mapped[str] = mapped_column(String(64))
    agent_version: Mapped[str | None] = mapped_column(String(40), nullable=True)
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    redeemed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    session_id: Mapped[UUID | None] = mapped_column(nullable=True)


class AssessmentTrackerFocusEvent(UUIDPrimaryKeyMixin, Base):
    """Spec 022: the tracker showed a window that can take focus while an exam
    was running; an exit overlapping it is recorded but not counted."""

    __tablename__ = "assessment_tracker_focus_events"
    __table_args__ = (
        UniqueConstraint("device_id", "client_event_id", name="uq_tracker_focus_event_client"),
        # Spec 022 (migration 20261219_000092).
        Index("ix_assessment_tracker_focus_events_employee", "employee_id", "shown_at"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"))
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id", ondelete="CASCADE"))
    device_id: Mapped[UUID] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    client_event_id: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(30))
    shown_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    hidden_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AssessmentCompanySettings(UUIDPrimaryKeyMixin, Base):
    """Spec 022: per-company assessment switches. A missing row means defaults."""

    __tablename__ = "assessment_company_settings"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), unique=True)
    # "Allow exams without a code on the employee's assigned device" (default ON).
    own_device_exams: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    # Spec 024: what the well-being check-in needs before it may be delivered.
    care_support_contact: Mapped[str] = mapped_column(String(1000), default="", server_default="")
    care_protocol_reference: Mapped[str] = mapped_column(
        String(1000), default="", server_default=""
    )
    # Spec 024: an answer faster than this many seconds per question is flagged.
    quality_min_seconds: Mapped[Decimal] = mapped_column(
        Numeric(4, 1), default=Decimal("2.0"), server_default="2.0"
    )
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
