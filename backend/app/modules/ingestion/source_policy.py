"""Server-side source admission. A profile authorizes a method, not a physical capture."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

from sqlalchemy import and_, case

from app.modules.sensors.telemetry import CaptureSource, observation_is_fresh

SourceProfile = Literal["archive", "live_zeek"]
OPERATIONAL = "accepted_operational"


def utc(value: datetime) -> datetime:
    return value.astimezone(UTC) if value.tzinfo is not None else value.replace(tzinfo=UTC)


@dataclass(frozen=True)
class Admission:
    provenance: CaptureSource
    decision: str
    time_quality: str
    # A quarantined sensor event keeps its dedup namespace and original declaration.
    stored_provenance: CaptureSource


def admit(
    *, profile: str, authenticated: bool, declared: CaptureSource, method: str | None,
    kind: str, batch_id: str | None, capture_id: str | None, input_format: str,
    observed_at: datetime, received_at: datetime,
) -> Admission:
    at = utc(observed_at)
    quality = "future" if at > received_at else "timely" if observation_is_fresh(at, received_at) else "delayed"
    source: CaptureSource = "unknown"
    recorded: CaptureSource = source
    decision = "unknown_source"
    if not authenticated:
        if declared == "demo":
            source, decision = "demo", "demo"
        elif declared == "historical":
            source, decision = "historical", "historical"
    elif declared == "historical" and method in (None, "pcap_spool", "archive_export"):
        source, decision = "historical", "historical"
    elif declared == "sensor":
        if method is None:
            decision = "legacy_unconfirmed"
        elif (profile != "live_zeek" or method != "zeek_watch" or kind != "bundle"
              or not batch_id or not capture_id or input_format != "zeek"):
            decision = "profile_mismatch"
        elif quality == "future":
            decision, recorded = "future_event", "sensor"
        elif observed_at.tzinfo is None:
            decision = "event_timezone_missing"
            quality = "unknown"
        else:
            source, decision = "sensor", OPERATIONAL
    elif method and declared != "unknown":
        decision = "profile_mismatch"
    return Admission(source, decision, quality, recorded if recorded == "sensor" else source)


def effective_source(source, integrity, event_at: datetime | None = None, now: datetime | None = None):
    if source == "sensor" and (
        not isinstance(integrity, dict) or integrity.get("decision") != OPERATIONAL
        or (event_at is not None and now is not None and utc(event_at) > now)
    ):
        return "unknown"
    return source or "unknown"


def scoped_source(source, integrity, event_at, now):
    accepted = and_(integrity["decision"].astext == OPERATIONAL, event_at <= now)
    return case((source == "sensor", case((accepted, "sensor"), else_="unknown")), else_=source)
