from uuid import UUID

from sqlalchemy import ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class HciEmployeeProfile(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_employee_profiles"
    __table_args__ = (
        UniqueConstraint("company_id", "employee_id", name="uq_hci_profile_employee"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    employee_id: Mapped[UUID] = mapped_column(ForeignKey("employees.id"), index=True)
    department_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("hci_departments.id"), nullable=True, index=True
    )
    specialization: Mapped[str | None] = mapped_column(String(40), nullable=True)
    seniority: Mapped[str | None] = mapped_column(String(20), nullable=True)
    stack: Mapped[str | None] = mapped_column(String(120), nullable=True)
    updated_by_admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("admin_users.id"))
    revision: Mapped[int] = mapped_column(Integer, default=1)
