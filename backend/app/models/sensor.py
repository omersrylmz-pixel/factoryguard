"""Sensör ve keşif çalışması (discovery_runs) modelleri.

Sensör kimlik doğrulaması:
- Kayıt (`POST /api/v1/sensors/enroll`) sırasında tek seferlik rastgele bir sensör anahtarı (`fg_snr_...`) üretilir.
- Veritabanında yalnızca SHA-256 özeti (`credential_fingerprint`) saklanır; ham anahtar asla saklanmaz.
- Bileşik FK `(site_id, organization_id)` ile bir sensörün başka tenant'ın fabrikasına bağlanması DB seviyesinde engellenir.
"""
from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Integer, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, CreatedAt, UUIDPk

SENSOR_STATUSES = ("active", "offline", "revoked")
DISCOVERY_RUN_STATUSES = ("running", "completed", "failed")


class Sensor(UUIDPk, CreatedAt, Base):
    __tablename__ = "sensors"
    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "organization_id"],
            ["sites.id", "sites.organization_id"],
            ondelete="RESTRICT",
            name="fk_sensors_site_org",
        ),
        UniqueConstraint("site_id", "name"),
        CheckConstraint("source_profile IN ('archive', 'live_zeek')", name="source_profile"),
        UniqueConstraint("id", "organization_id"),
        CheckConstraint(f"status IN {SENSOR_STATUSES}", name="status_valid"),
        CheckConstraint("pairing_state IN ('legacy','registered','awaiting_pairing','paired')", name="pairing_state_valid"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    site_id: Mapped[uuid.UUID] = mapped_column(index=True)
    name: Mapped[str] = mapped_column(String(200))
    version: Mapped[str] = mapped_column(String(64), default="0.1.0", server_default="0.1.0")
    status: Mapped[str] = mapped_column(String(16), default="active", server_default="active")
    credential_fingerprint: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    pairing_state: Mapped[str] = mapped_column(String(24), default="legacy", server_default="legacy")
    paired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_authenticated_delivery_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    source_profile: Mapped[str] = mapped_column(String(16), default="archive", server_default="archive")
    last_operational_observation_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_ingest_integrity: Mapped[dict | None] = mapped_column(JSONB)
    last_queue_health: Mapped[dict | None] = mapped_column(JSONB)
    last_queue_health_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_contact_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_ingested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_observation_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_sensor_observation_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_historical_observation_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_ingestion_source: Mapped[str | None] = mapped_column(String(16))


class SensorPairing(UUIDPk, CreatedAt, Base):
    __tablename__ = "sensor_pairings"
    __table_args__ = (
        ForeignKeyConstraint(["sensor_id", "organization_id"], ["sensors.id", "sensors.organization_id"], ondelete="CASCADE"),
    )

    sensor_id: Mapped[uuid.UUID] = mapped_column(index=True)
    organization_id: Mapped[uuid.UUID] = mapped_column()
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    code_hash: Mapped[str] = mapped_column(String(64), unique=True)
    candidate_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PairingAttempts(Base):
    __tablename__ = "sensor_pairing_attempts"

    bucket: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    attempts: Mapped[int] = mapped_column(Integer)


class DiscoveryRun(UUIDPk, Base):
    __tablename__ = "discovery_runs"
    __table_args__ = (
        CheckConstraint(f"status IN {DISCOVERY_RUN_STATUSES}", name="status_valid"),
    )

    sensor_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sensors.id", ondelete="CASCADE"), index=True
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), default="completed", server_default="completed")
    devices_seen: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
