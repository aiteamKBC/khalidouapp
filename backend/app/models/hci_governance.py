"""Versioned assessment configuration and evidence, separate from tracking facts."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class HciCatalogVersion(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_catalog_versions"
    __table_args__ = (UniqueConstraint("company_id", "sequence", name="uq_hci_catalog_sequence"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    sequence: Mapped[int] = mapped_column(Integer)
    label: Mapped[str] = mapped_column(String(160))
    status: Mapped[str] = mapped_column(String(20), default="draft")
    configuration: Mapped[dict] = mapped_column(JSON, default=dict)
    approval_reference: Mapped[str] = mapped_column(String(1000), default="")
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)


class HciValidationEvidence(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_validation_evidence"
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    version_id: Mapped[UUID] = mapped_column(ForeignKey("hci_content_versions.id"), index=True)
    method: Mapped[str] = mapped_column(String(48))
    status: Mapped[str] = mapped_column(String(24), default="recorded")
    evidence_reference: Mapped[str] = mapped_column(String(1600))
    reviewer_name: Mapped[str] = mapped_column(String(240))
    reviewer_role: Mapped[str] = mapped_column(String(240), default="")
    sample_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    measurements: Mapped[dict] = mapped_column(JSON, default=dict)
    limitations: Mapped[str] = mapped_column(Text, default="")
    review_reference: Mapped[str] = mapped_column(String(1600), default="")
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    recorded_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    revision: Mapped[int] = mapped_column(Integer, default=1)


class HciReportRelease(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_report_releases"
    __table_args__ = (UniqueConstraint("campaign_id", name="uq_hci_report_release_campaign"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    campaign_id: Mapped[UUID] = mapped_column(ForeignKey("hci_campaigns.id"), index=True)
    instrument_code: Mapped[str] = mapped_column(String(40), index=True)
    version_id: Mapped[UUID] = mapped_column(ForeignKey("hci_content_versions.id"))
    classification: Mapped[str] = mapped_column(String(20))
    encrypted_payload: Mapped[str | None] = mapped_column(
        Text, nullable=True, deferred=True, deferred_raiseload=True
    )
    encrypted_cohorts: Mapped[str | None] = mapped_column(
        Text, nullable=True, deferred=True, deferred_raiseload=True
    )
    released_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))


class HciAssessmentPlan(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_assessment_plans"
    __table_args__ = (
        UniqueConstraint("company_id", "request_key", name="uq_hci_assessment_plan_request"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    title: Mapped[str] = mapped_column(String(240))
    kind: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), default="draft")
    configuration: Mapped[dict] = mapped_column(JSON)
    request_key: Mapped[str] = mapped_column(String(80))
    created_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    revision: Mapped[int] = mapped_column(Integer, default=1)
