from uuid import UUID

from sqlalchemy import Boolean, ForeignKey, Integer, JSON, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class HciDepartment(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_departments"
    __table_args__ = (
        UniqueConstraint("company_id", "normalized_name", name="uq_hci_department_name"),
    )

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    # Optional immutable reference to the HR source. Linked names are read from
    # Team, never maintained as a second editable organisation hierarchy.
    source_team_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("teams.id", ondelete="SET NULL"), nullable=True, unique=True, index=True
    )
    name: Mapped[str] = mapped_column(String(120))
    normalized_name: Mapped[str] = mapped_column(String(240))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)


class HciAccessPolicy(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_access_policies"
    __table_args__ = (UniqueConstraint("company_id", "admin_user_id", name="uq_hci_access_admin"),)

    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    admin_user_id: Mapped[UUID] = mapped_column(
        ForeignKey("admin_users.id", ondelete="CASCADE"), index=True
    )
    grants: Mapped[dict] = mapped_column(JSON, default=dict)
    revision: Mapped[int] = mapped_column(Integer, default=1)
