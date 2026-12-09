from uuid import UUID
from sqlalchemy import ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from app.database.base import Base
from app.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class HciResponseAsset(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "hci_response_assets"
    __table_args__ = (
        UniqueConstraint("assignment_id", "item_id", "sha256", name="uq_hci_response_asset"),
    )
    company_id: Mapped[UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    assignment_id: Mapped[UUID] = mapped_column(ForeignKey("hci_assignments.id"), index=True)
    item_id: Mapped[str] = mapped_column(String(120))
    original_name: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(40))
    byte_size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    encrypted_payload: Mapped[str | None] = mapped_column(
        Text, nullable=True, deferred=True, deferred_raiseload=True
    )
