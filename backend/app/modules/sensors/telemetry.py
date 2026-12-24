"""Availability describes sensor contact. Freshness describes capture event time."""

from datetime import UTC, datetime
from typing import Literal

from pydantic import AwareDatetime, BaseModel, NonNegativeInt, PositiveInt
from sqlalchemy import case, func, literal, or_, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Sensor
from app.modules.sensors.health import (
    SensorHealth, compatibility_connection, connection_status, evaluate_health, within_window,
)

CaptureSource = Literal["sensor", "historical", "demo", "unknown"]
ObservationStatus = Literal["fresh", "stale", "historical", "demo", "unknown", "no_observations"]


def utc_now() -> datetime:
    return datetime.now(UTC)


def observation_is_fresh(at: datetime, now: datetime) -> bool:
    return within_window(at, now, get_settings().observation_freshness_seconds)


def compute_connectivity(sensor: Sensor, now: datetime | None = None) -> tuple[str, bool]:
    return compatibility_connection(connection_status(sensor, now or utc_now(), get_settings().sensor_offline_threshold_seconds))


class QueueHealth(BaseModel):
    pending_batches: NonNegativeInt | None = None
    pending_records: NonNegativeInt | None = None
    queue_bytes: NonNegativeInt | None = None
    max_queue_bytes: PositiveInt | None = None
    max_pending_batches: PositiveInt | None = None
    min_disk_free_bytes: NonNegativeInt | None = None
    oldest_pending_at: AwareDatetime | None = None
    oldest_event_at: AwareDatetime | None = None
    queue_age_seconds: NonNegativeInt | None = None
    age_warning: bool | None = None
    quarantined_batches: NonNegativeInt | None = None
    last_successful_send_at: AwareDatetime | None = None
    last_failed_send_at: AwareDatetime | None = None
    last_error_category: Literal[
        "sensor_revoked", "sensor_identity_mismatch", "invalid_credentials", "rate_limited",
        "batch_conflict", "schema_rejected", "connection_timeout", "server_error", "endpoint_error",
        "backend_unreachable", "receipt_invalid", "local_checksum_mismatch",
    ] | None = None
    retry_state: Literal["auth_paused", "pending", "retry", "quarantined", "quarantine_full", "idle"] | None = None
    next_attempt_at: AwareDatetime | None = None
    storage_status: Literal[
        "available", "queue_capacity", "disk_reserve", "disk_full", "sqlite_write_error",
        "source_unavailable", "source_io_error", "source_record_invalid",
    ] | None = None
    coverage_gap_count: NonNegativeInt | None = None
    last_coverage_gap_at: AwareDatetime | None = None


class SensorTelemetry(BaseModel):
    health: SensorHealth
    source_profile: str
    last_ingest_integrity: dict | None
    last_queue_health: QueueHealth | None
    last_queue_health_at: datetime | None
    queue_health_status: Literal["unknown", "reported", "stale"]
    last_operational_observation_at: datetime | None
    last_contact_at: datetime | None
    last_heartbeat_at: datetime | None
    last_ingested_at: datetime | None
    last_observation_at: datetime | None
    last_sensor_observation_at: datetime | None
    last_historical_observation_at: datetime | None
    last_ingestion_source: CaptureSource | None
    observation_status: ObservationStatus
    offline_threshold_seconds: int
    observation_freshness_seconds: int


def sensor_health(sensor: Sensor, now: datetime, report: QueueHealth | None = None) -> SensorHealth:
    settings = get_settings()
    if report is None and sensor.last_queue_health is not None:
        report = QueueHealth.model_validate(sensor.last_queue_health)
    return evaluate_health(sensor, now, settings.sensor_offline_threshold_seconds,
                           settings.observation_freshness_seconds, report)


def sensor_telemetry(sensor: Sensor, now: datetime) -> SensorTelemetry:
    observation_status: ObservationStatus = "no_observations"
    if sensor.last_operational_observation_at is not None:
        observation_status = "fresh" if observation_is_fresh(sensor.last_operational_observation_at, now) else "stale"
    elif sensor.last_historical_observation_at is not None:
        observation_status = "historical"
    elif sensor.last_ingestion_source == "demo":
        observation_status = "demo"
    elif sensor.last_observation_at is not None or sensor.last_seen_at is not None and sensor.last_contact_at is None:
        observation_status = "unknown"
    settings = get_settings()
    report = QueueHealth.model_validate(sensor.last_queue_health) if sensor.last_queue_health is not None else None
    health = sensor_health(sensor, now, report)
    return SensorTelemetry(
        health=health,
        source_profile=sensor.source_profile,
        last_ingest_integrity=sensor.last_ingest_integrity,
        last_queue_health=report,
        last_queue_health_at=health.reported_at,
        queue_health_status="reported" if health.measurement_freshness == "current" else health.measurement_freshness,
        last_operational_observation_at=sensor.last_operational_observation_at,
        last_contact_at=sensor.last_contact_at,
        last_heartbeat_at=sensor.last_heartbeat_at,
        last_ingested_at=sensor.last_ingested_at,
        last_observation_at=sensor.last_observation_at,
        last_sensor_observation_at=sensor.last_operational_observation_at,
        last_historical_observation_at=sensor.last_historical_observation_at,
        last_ingestion_source=sensor.last_ingestion_source,
        observation_status=observation_status,
        offline_threshold_seconds=settings.sensor_offline_threshold_seconds,
        observation_freshness_seconds=settings.observation_freshness_seconds,
    )


def record_contact(db: Session, sensor: Sensor, at: datetime, queue_health: QueueHealth | None = None) -> None:
    values = dict(
        last_heartbeat_at=func.greatest(Sensor.last_heartbeat_at, at),
        last_contact_at=func.greatest(Sensor.last_contact_at, at),
        last_seen_at=func.greatest(Sensor.last_seen_at, at),
        status="active",
    )
    if queue_health is not None:
        latest = or_(Sensor.last_queue_health_at.is_(None), Sensor.last_queue_health_at < at)
        values["last_queue_health"] = case(
            (latest, literal(queue_health.model_dump(mode="json"), type_=Sensor.last_queue_health.type)),
            else_=Sensor.last_queue_health,
        )
        values["last_queue_health_at"] = func.greatest(Sensor.last_queue_health_at, at)
    db.execute(update(Sensor).where(Sensor.id == sensor.id, Sensor.status != "revoked").values(**values))


def record_ingestion(
    db: Session,
    sensor: Sensor,
    latest: dict[CaptureSource, datetime],
    source: CaptureSource,
    *,
    integrity: dict,
    authenticated_sensor: bool,
) -> None:
    at = utc_now()
    latest_payload = or_(Sensor.last_ingested_at.is_(None), Sensor.last_ingested_at <= at)
    value_type = Sensor.last_ingest_integrity.type
    if authenticated_sensor:
        integrity = {
            **integrity,
            "latest_sensor_admission": {key: integrity.get(key) for key in ("received_at", "groups")},
        }
        ingestion_integrity = literal(integrity, type_=value_type)
    else:
        # A web analysis updates the legacy "last ingest" view while preserving the sensor's quality evidence.
        previous = Sensor.last_ingest_integrity
        legacy_admission = case(
            (previous["input_method"].astext.in_(("legacy_client", "zeek_watch", "pcap_spool", "archive_export")),
             func.jsonb_build_object("received_at", previous["received_at"], "groups", previous["groups"])),
            else_=None,
        )
        admission = func.coalesce(func.nullif(previous["latest_sensor_admission"], literal(None, type_=value_type)),
                                  legacy_admission)
        ingestion_integrity = literal(integrity, type_=value_type).op("||")(
            func.jsonb_strip_nulls(func.jsonb_build_object("latest_sensor_admission", admission))
        )
    values = {
        "last_ingested_at": func.greatest(Sensor.last_ingested_at, at),
        "last_ingestion_source": case((latest_payload, source), else_=Sensor.last_ingestion_source),
        "last_ingest_integrity": case((latest_payload, ingestion_integrity), else_=Sensor.last_ingest_integrity),
    }
    if authenticated_sensor and sensor.status != "revoked":
        values.update(last_contact_at=func.greatest(Sensor.last_contact_at, at),
                      last_seen_at=func.greatest(Sensor.last_seen_at, at), status="active",
                      last_authenticated_delivery_at=func.greatest(Sensor.last_authenticated_delivery_at, at))
    general = max((value for scope, value in latest.items() if scope != "demo"), default=None)
    if general is not None:
        values["last_observation_at"] = func.greatest(Sensor.last_observation_at, general)
    if "sensor" in latest:
        values["last_operational_observation_at"] = func.greatest(Sensor.last_operational_observation_at, latest["sensor"])
    if "historical" in latest:
        values["last_historical_observation_at"] = func.greatest(Sensor.last_historical_observation_at, latest["historical"])
    db.execute(update(Sensor).where(Sensor.id == sensor.id).values(**values))
