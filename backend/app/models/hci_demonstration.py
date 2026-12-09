"""Owner-only synthetic scenarios. Never an assignment, attempt or report input."""

from uuid import UUID
from sqlalchemy import ForeignKey, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from app.database.base import Base
from app.models.mixins import UUIDPrimaryKeyMixin, TimestampMixin


class HciDemonstration(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_demonstrations"
    __table_args__ = (UniqueConstraint("admin_user_id", name="uq_hci_demo_owner"),)
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    encrypted_payload: Mapped[str] = mapped_column(Text, deferred=True, deferred_raiseload=True)
