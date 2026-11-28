from datetime import date
from uuid import UUID

from sqlalchemy import JSON, Boolean, Date, ForeignKey, Index
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class LatenessDeductionPolicy(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Append-only company rules, selected by employee-local attendance date."""

    __tablename__ = "lateness_deduction_policies"
    __table_args__ = (Index("ix_lateness_policy_company_start", "company_id", "starts_on"),)

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), nullable=False)
    created_by_admin_user_id: Mapped[UUID] = mapped_column(
        ForeignKey("admin_users.id"), nullable=False
    )
    starts_on: Mapped[date] = mapped_column(Date, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    brackets: Mapped[list[dict]] = mapped_column(JSON, nullable=False)
