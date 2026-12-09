from datetime import datetime
from uuid import UUID

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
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
    retention_days: Mapped[int] = mapped_column(Integer)
    purge_after: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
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
    __table_args__ = (UniqueConstraint("campaign_id", "employee_id", name="uq_hci_assignment"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    campaign_id: Mapped[UUID] = mapped_column(ForeignKey("hci_campaigns.id"), index=True)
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
