"""Operational health is evaluated per sensor from stored contact and reported evidence."""

from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel

from app.models import Sensor

if TYPE_CHECKING:
    from app.modules.sensors.telemetry import QueueHealth

ConnectionStatus = Literal["awaiting_first_contact", "online", "offline", "disabled", "unknown"]
OperationalStatus = Literal["current", "delayed", "no_observations", "unmeasurable", "not_applicable"]
DeliveryStatus = Literal["no_delivery", "successful", "pending", "retrying", "delayed", "identity_issue", "quarantined", "unknown"]
OverallStatus = Literal["normal", "setup_pending", "review", "delayed", "critical", "disconnected", "disabled", "insufficient_data"]
MeasurementFreshness = Literal["current", "stale", "unknown"]
IssueLevel = Literal["critical", "review", "delayed", "information"]


def within_window(at: datetime, now: datetime, seconds: int) -> bool:
    return now - timedelta(seconds=seconds) <= at <= now


def connection_status(sensor: Sensor, now: datetime, seconds: int) -> ConnectionStatus:
    if sensor.status == "revoked":
        return "disabled"
    at = sensor.last_contact_at
    if at is None:
        return "unknown" if sensor.last_seen_at is not None else "awaiting_first_contact"
    if at > now:
        return "unknown"
    return "online" if within_window(at, now, seconds) else "offline"


def compatibility_connection(connection: ConnectionStatus) -> tuple[str, bool]:
    return {"online": ("active", True), "disabled": ("revoked", False)}.get(connection, ("offline", False))


class HealthReason(BaseModel):
    code: str
    level: IssueLevel


class QueueAssessment(BaseModel):
    status: Literal["empty", "backlog", "aged", "capacity", "unknown"]
    bytes_pct: float | None = None
    batches_pct: float | None = None


class SensorHealth(BaseModel):
    overall_status: OverallStatus
    connection_status: ConnectionStatus
    observation_status: OperationalStatus
    delivery_status: DeliveryStatus
    queue: QueueAssessment
    storage_status: str
    data_quality_status: Literal["accepted", "delayed", "attention", "unknown"]
    coverage_status: Literal["gaps_detected", "no_detected_gaps", "unknown"]
    measurement_freshness: MeasurementFreshness
    active_reasons: list[HealthReason]
    missing_measurements: list[str]
    requires_attention: bool
    evaluated_at: datetime
    reported_at: datetime | None
    last_authenticated_contact: datetime | None
    last_operational_observation: datetime | None
    last_successful_delivery: datetime | None
    last_failed_delivery_attempt: datetime | None
    last_sensor_admission_at: datetime | None


class SensorHealthSummary(BaseModel):
    total: int = 0
    online: int = 0
    offline: int = 0
    awaiting_first_contact: int = 0
    disabled: int = 0
    unknown: int = 0
    requires_attention: int = 0


def summarize_health(health_items) -> SensorHealthSummary:
    summary = SensorHealthSummary()
    for health in health_items:
        summary.total += 1
        name = health.connection_status
        setattr(summary, name, getattr(summary, name) + 1)
        summary.requires_attention += int(health.requires_attention)
    return summary


def _observation_status(sensor, connection, now, observation_seconds) -> OperationalStatus:
    if sensor.source_profile == "archive":
        return "not_applicable"
    at = sensor.last_operational_observation_at
    if at is not None:
        if at > now:
            return "unmeasurable"
        return "current" if within_window(at, now, observation_seconds) else "delayed"
    if (sensor.source_profile != "live_zeek" or sensor.last_sensor_observation_at is not None
            or connection in ("unknown", "offline", "disabled")):
        return "unmeasurable"
    return "no_observations"


def _queue(report, current) -> QueueAssessment:
    if not current:
        return QueueAssessment(status="unknown")
    byte_pct = round(report.queue_bytes / report.max_queue_bytes * 100, 1) if (
        report.queue_bytes is not None and report.max_queue_bytes is not None
    ) else None
    batch_pct = round(report.pending_batches / report.max_pending_batches * 100, 1) if (
        report.pending_batches is not None and report.max_pending_batches is not None
    ) else None
    if (report.storage_status == "queue_capacity"
            or report.queue_bytes is not None and report.max_queue_bytes is not None and report.queue_bytes >= report.max_queue_bytes
            or report.pending_batches is not None and report.max_pending_batches is not None
            and report.pending_batches >= report.max_pending_batches):
        status = "capacity"
    elif report.pending_batches is None:
        status = "unknown"
    elif report.pending_batches == 0:
        status = "empty"
    else:
        status = "aged" if report.age_warning is True else "backlog"
    return QueueAssessment(status=status, bytes_pct=byte_pct, batches_pct=batch_pct)


def _delivery(report, current, queue_status, add) -> DeliveryStatus:
    if not current:
        return "unknown"
    failed = report.last_failed_send_at
    success = report.last_successful_send_at
    failed_latest = failed is not None and (success is None or failed >= success)
    error = report.last_error_category if failed_latest else None
    identity_issue = report.retry_state == "auth_paused" or error in (
        "invalid_credentials", "sensor_identity_mismatch", "sensor_revoked",
    )
    quarantined = (bool(report.quarantined_batches) or report.retry_state in ("quarantine_full", "quarantined")
                   or error in ("schema_rejected", "batch_conflict", "local_checksum_mismatch"))
    retrying = report.retry_state == "retry" or failed_latest and report.last_error_category in (
        "backend_unreachable", "connection_timeout", "rate_limited", "server_error", "endpoint_error", "receipt_invalid",
    )
    if identity_issue:
        add("delivery_identity", "critical")
    if quarantined:
        add("delivery_quarantine", "review")
    if retrying:
        add("delivery_retry", "review")
    if failed_latest and not (identity_issue or quarantined or retrying):
        add("delivery_failed", "review")
    if identity_issue:
        return "identity_issue"
    if quarantined:
        return "quarantined"
    if queue_status == "aged":
        return "delayed"
    if retrying:
        return "retrying"
    if report.pending_batches or report.retry_state == "pending":
        return "pending"
    if failed_latest:
        return "unknown"
    if success is not None:
        return "successful"
    if report.retry_state == "idle" and report.pending_batches == 0:
        return "no_delivery"
    return "unknown"


_SENSOR_METHODS = {"legacy_client", "zeek_watch", "pcap_spool", "archive_export"}


def legacy_sensor_admission(integrity: dict | None):
    if isinstance(integrity, dict) and integrity.get("input_method") in _SENSOR_METHODS:
        return {name: integrity.get(name) for name in ("received_at", "groups")}
    return None


def _quality(integrity, now, seconds, add):
    integrity = integrity or {}
    latest = integrity.get("latest_sensor_admission") or legacy_sensor_admission(integrity) or {}
    try:
        at = datetime.fromisoformat(latest["received_at"])
        if at.tzinfo is None:
            return "unknown", None
    except (KeyError, TypeError, ValueError):
        return "unknown", None
    if not within_window(at, now, seconds):
        return "unknown", at
    groups = [group for group in latest.get("groups") or [] if group.get("stored", 0) > 0]
    future = any(row.get("time_quality") == "future" or row.get("decision") == "future_event" for row in groups)
    incomplete = any(row.get("scope") == "unknown" and row.get("decision") != "future_event" for row in groups)
    delayed = any(row.get("scope") == "sensor" and row.get("time_quality") == "delayed" for row in groups)
    if future:
        add("event_time_future", "review")
    if incomplete:
        add("source_evidence_incomplete", "review")
    if delayed:
        add("delayed_source_events", "delayed")
    if future or incomplete:
        return "attention", at
    if delayed:
        return "delayed", at
    return ("accepted" if groups else "unknown"), at


def evaluate_health(sensor: Sensor, now: datetime, connection_seconds: int,
                    observation_seconds: int, report: "QueueHealth | None") -> SensorHealth:
    reasons: list[HealthReason] = []

    def add(code: str, level: IssueLevel):
        reasons.append(HealthReason(code=code, level=level))

    connection = connection_status(sensor, now, connection_seconds)
    observed = _observation_status(sensor, connection, now, observation_seconds)
    at = sensor.last_queue_health_at
    freshness: MeasurementFreshness = "unknown"
    if at is not None and report is not None:
        freshness = "current" if connection == "online" and within_window(at, now, connection_seconds) else "stale"
    current = freshness == "current"
    if freshness == "stale":
        add("queue_measurement_stale", "review" if connection == "online" else "information")
    if connection == "offline":
        add("last_contact_expired", "review")
    if connection == "awaiting_first_contact":
        add("first_contact_pending", "information")
    if connection == "disabled":
        add("sensor_disabled", "information")
    if observed == "delayed":
        add("operational_observation_delayed", "delayed")
    if observed == "no_observations":
        add("operational_observation_missing", "information")

    queue = _queue(report, current)
    delivery = _delivery(report, current, queue.status, add)
    if queue.status == "capacity":
        add("queue_capacity", "critical")
    elif queue.status == "aged":
        add("queue_aged", "delayed")
    elif queue.status == "backlog":
        add("queue_backlog", "information")
    storage = (report.storage_status or "unknown") if current else "unknown"
    if storage in ("disk_full", "disk_reserve", "sqlite_write_error"):
        add(storage, "critical")
    elif storage in ("source_unavailable", "source_io_error", "source_record_invalid"):
        add(storage, "review")
    gaps = report.coverage_gap_count if current else None
    coverage = "unknown" if gaps is None else "gaps_detected" if gaps > 0 else "no_detected_gaps"
    if gaps:
        add("coverage_gaps_detected", "review")
    quality, admission_at = _quality(sensor.last_ingest_integrity, now, observation_seconds, add)

    missing = ["physical_capture", "zeek_process", "nic_health", "packet_loss", "clock_offset"]
    for unknown, name in (
        (connection == "unknown", "authenticated_contact"),
        (observed in ("no_observations", "unmeasurable"), "operational_observation"),
        (delivery == "unknown", "delivery"),
        (queue.status == "unknown", "queue"),
        (queue.bytes_pct is None or queue.batches_pct is None, "queue_capacity"),
        (storage == "unknown", "storage"),
        (gaps is None, "coverage"),
        (not current, "current_queue_report"),
        (quality == "unknown", "data_quality"),
    ):
        if unknown:
            missing.append(name)

    levels = {reason.level for reason in reasons}
    requires_attention = connection != "disabled" and bool(levels & {"critical", "review", "delayed"})
    if connection == "disabled":
        overall = "disabled"
    elif connection == "offline":
        overall = "disconnected"
    elif "critical" in levels:
        overall = "critical"
    elif "review" in levels:
        overall = "review"
    elif "delayed" in levels:
        overall = "delayed"
    elif connection == "awaiting_first_contact":
        overall = "setup_pending"
    elif (connection != "online" or observed not in ("current", "not_applicable")
          or delivery != "successful" or queue.status != "empty" or storage != "available"
          or gaps is None or quality != "accepted"):
        overall = "insufficient_data"
    else:
        overall = "normal"

    return SensorHealth(
        overall_status=overall, connection_status=connection, observation_status=observed, delivery_status=delivery,
        queue=queue, storage_status=storage, data_quality_status=quality, coverage_status=coverage,
        measurement_freshness=freshness, active_reasons=reasons, missing_measurements=missing,
        requires_attention=requires_attention, evaluated_at=now, reported_at=at,
        last_authenticated_contact=sensor.last_contact_at, last_operational_observation=sensor.last_operational_observation_at,
        last_successful_delivery=report.last_successful_send_at if report else None,
        last_failed_delivery_attempt=report.last_failed_send_at if report else None, last_sensor_admission_at=admission_at,
    )
