"""Durable receipts and the source contributions behind managed communication totals."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, ForeignKeyConstraint, Integer, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, CreatedAt, UUIDPk


class IngestReceipt(UUIDPk, CreatedAt, Base):
    __tablename__ = "ingest_receipts"
    __table_args__ = (
        ForeignKeyConstraint(["sensor_id", "organization_id"], ["sensors.id", "sensors.organization_id"], ondelete="CASCADE"),
        UniqueConstraint("sensor_id", "kind", "batch_id", name="uq_ingest_receipt_batch"),
    )

    sensor_id: Mapped[UUID] = mapped_column()
    organization_id: Mapped[UUID] = mapped_column(index=True)
    kind: Mapped[str] = mapped_column(String(16))
    batch_id: Mapped[str] = mapped_column(String(128))
    body_hash: Mapped[str] = mapped_column(String(64))
    result: Mapped[dict] = mapped_column(JSONB)
    source_integrity: Mapped[dict | None] = mapped_column(JSONB)


class CommunicationContribution(UUIDPk, CreatedAt, Base):
    __tablename__ = "communication_contributions"
    __table_args__ = (
        ForeignKeyConstraint(["sensor_id", "organization_id"], ["sensors.id", "sensors.organization_id"], ondelete="CASCADE"),
        UniqueConstraint("sensor_id", "provenance", "event_key", name="uq_communication_contribution_event"),
    )

    communication_id: Mapped[UUID] = mapped_column(ForeignKey("asset_communications.id", ondelete="CASCADE"), index=True)
    sensor_id: Mapped[UUID] = mapped_column()
    organization_id: Mapped[UUID] = mapped_column(index=True)
    provenance: Mapped[str] = mapped_column(String(16))
    capture_id: Mapped[str | None] = mapped_column(String(128))
    event_key: Mapped[str] = mapped_column(String(64))
    source_integrity: Mapped[dict | None] = mapped_column(JSONB)
    input_format: Mapped[str] = mapped_column(String(64))
    protocol: Mapped[str] = mapped_column(String(64))
    protocol_confidence: Mapped[str] = mapped_column(String(16))
    connection_count: Mapped[int] = mapped_column(Integer)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
