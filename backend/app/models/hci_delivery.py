from datetime import datetime
from uuid import UUID

from decimal import Decimal

from sqlalchemy import (
    SmallInteger,
    Boolean,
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


class HciDepartmentPolicy(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_department_policies"
    __table_args__ = (UniqueConstraint("department_id", name="uq_hci_department_policy"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    department_id: Mapped[UUID] = mapped_column(ForeignKey("hci_departments.id"), index=True)
    technical_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    specializations: Mapped[list] = mapped_column(JSON, default=list)
    stacks: Mapped[dict] = mapped_column(JSON, default=dict)
    approval_reference: Mapped[str] = mapped_column(String(1000))
    revision: Mapped[int] = mapped_column(Integer, default=1)


class HciScoringDefinition(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_scoring_definitions"
    __table_args__ = (UniqueConstraint("version_id", name="uq_hci_scoring_version"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    version_id: Mapped[UUID] = mapped_column(ForeignKey("hci_content_versions.id"), index=True)
    encrypted_rules: Mapped[str] = mapped_column(Text, deferred=True, deferred_raiseload=True)
    source_reference: Mapped[str] = mapped_column(String(1000))
    source_fingerprint: Mapped[str] = mapped_column(String(64))
    revision: Mapped[int] = mapped_column(Integer, default=1)


class HciCampaign(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_campaigns"
    __table_args__ = (
        UniqueConstraint("company_id", "request_key", name="uq_hci_campaign_request"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    assessment_plan_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_assessment_plans.id"), nullable=True, index=True
    )
    session_title: Mapped[str] = mapped_column(String(240), default="")
    session_order: Mapped[int] = mapped_column(Integer, default=0)
    version_id: Mapped[UUID] = mapped_column(ForeignKey("hci_content_versions.id"), index=True)
    title: Mapped[str] = mapped_column(String(240))
    purpose: Mapped[str] = mapped_column(String(2000))
    consent_text: Mapped[str] = mapped_column(String(4000))
    opens_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    closes_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    timezone: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)
    classification: Mapped[str] = mapped_column(String(24))
    source_classification: Mapped[str] = mapped_column(String(24), default="identified")
    privacy_mode: Mapped[str] = mapped_column(String(32), default="source")
    privacy_adaptation_reference: Mapped[str] = mapped_column(String(1000), default="")
    privacy_notice: Mapped[str] = mapped_column(Text, default="")
    administration_instructions: Mapped[str] = mapped_column(Text, default="")
    care_protocol_reference: Mapped[str] = mapped_column(String(1000), default="")
    care_support_contact: Mapped[str] = mapped_column(String(1000), default="")
    instrument_code: Mapped[str] = mapped_column(String(40))
    technical_blueprint_id: Mapped[str] = mapped_column(String(40), default="default")
    technical_snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    scheduling_snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    duration_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Spec 013: no automatic purge. NULL means kept until HR or an admin deletes.
    retention_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    purge_after: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    disclose_results: Mapped[bool] = mapped_column(Boolean, default=True)
    governance_reference: Mapped[str] = mapped_column(String(1000), default="")
    request_key: Mapped[str] = mapped_column(String(80))
    repeat_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    recurrence_error: Mapped[str | None] = mapped_column(String(120), nullable=True)
    next_cycle_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    parent_campaign_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_campaigns.id"), nullable=True
    )
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))


class HciAssignment(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_assignments"
    __table_args__ = (
        # NULL campaign_id (exam attempts) never collides here.
        UniqueConstraint("campaign_id", "employee_id", name="uq_hci_assignment"),
        Index(
            "uq_hci_assignment_live_exam_attempt",
            "exam_request_id",
            unique=True,
            postgresql_where=text("exam_request_id is not null and reset_at is null"),
            sqlite_where=text("exam_request_id is not null and reset_at is null"),
        ),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    # NULL for exam attempts (track = exam), which use version_id/exam_request_id.
    campaign_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_campaigns.id"), nullable=True, index=True
    )
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    department_snapshot_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_departments.id"), nullable=True
    )
    next_notification_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    status: Mapped[str] = mapped_column(String(20), default="assigned", index=True)
    language: Mapped[str | None] = mapped_column(String(2), nullable=True)
    duration_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    adjustment_reference: Mapped[str] = mapped_column(String(1000), default="")
    form_sha256: Mapped[str] = mapped_column(String(64))
    question_sha256: Mapped[str] = mapped_column(String(64), index=True)
    encrypted_form: Mapped[str] = mapped_column(Text, deferred=True, deferred_raiseload=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    consented_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    capture_notice_acknowledged_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    encrypted_answers: Mapped[str | None] = mapped_column(
        Text, nullable=True, deferred=True, deferred_raiseload=True
    )
    encrypted_result: Mapped[str | None] = mapped_column(
        Text, nullable=True, deferred=True, deferred_raiseload=True
    )
    revision: Mapped[int] = mapped_column(Integer, default=1)
    # Spec 013 exam attempts.
    track: Mapped[str] = mapped_column(String(8), default="open")  # open | exam
    version_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_content_versions.id"), nullable=True, index=True
    )
    exam_request_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_exam_requests.id"), nullable=True, index=True
    )
    exam_device_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_exam_devices.id"), nullable=True
    )
    attempt_number: Mapped[int] = mapped_column(Integer, default=1)
    # Spec 015: times the exam page lost visibility or focus, and seconds away.
    # Shown to HR only; never a warning or penalty to the person.
    exam_leave_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    exam_leave_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # Spec 021: forced submit after leaving the exam page. ``exit_limit`` is
    # frozen at start (None = count only); ``submit_reason`` is person |
    # time_up | forced. HR may exempt one attempt before it starts.
    exit_limit: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    exit_rule_acknowledged_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    submit_reason: Mapped[str | None] = mapped_column(String(12), nullable=True, index=True)
    exit_exempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    exit_exempt_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    encrypted_exit_exempt_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Plain total and pass flag, for prerequisites and team grids. Section
    # scores and answers stay inside encrypted_result / encrypted_answers.
    score_total: Mapped[Decimal | None] = mapped_column(Numeric(4, 1), nullable=True)
    passed: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    result_released_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Spec 020: when HR last corrected the released result (HR only).
    result_corrected_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    marked_by_admin_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("admin_users.id"), nullable=True
    )
    marked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reset_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Owner request 13 Dec: the assignment rule that gave this attempt, and a
    # result computed but held for HR review (test result_release = hr_review).
    rule_id: Mapped[UUID | None] = mapped_column(
        ForeignKey(
            "assessment_assignment_rules.id", name="fk_hci_assignments_rule_id", ondelete="SET NULL"
        ),
        nullable=True,
        index=True,
    )
    result_held_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class HciNotification(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_notifications"
    __table_args__ = (UniqueConstraint("assignment_id", "kind", name="uq_hci_notification"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    assignment_id: Mapped[UUID] = mapped_column(ForeignKey("hci_assignments.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20))


class HciDevelopmentAction(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_development_actions"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    title: Mapped[str] = mapped_column(String(240))
    learning_need: Mapped[str] = mapped_column(String(2000), default="")
    shared_with_employee: Mapped[bool] = mapped_column(Boolean, default=False)
    agreed_action: Mapped[str] = mapped_column(String(2000), default="")
    responsible_owner: Mapped[str] = mapped_column(String(240), default="")
    progress_percent: Mapped[int] = mapped_column(Integer, default=0)
    outcome_evidence: Mapped[str] = mapped_column(String(4000), default="")
    follow_up_assignment_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_assignments.id"), nullable=True
    )
    owner_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    state: Mapped[str] = mapped_column(String(20), default="open")
    review_note: Mapped[str] = mapped_column(String(4000), default="")
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    # Spec 013: AI plan items, editable by the team leader.
    plan_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("assessment_dev_plans.id"), nullable=True, index=True
    )
    # focus_area | exam | study | carry_over
    item_kind: Mapped[str | None] = mapped_column(String(16), nullable=True)
    payload: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
