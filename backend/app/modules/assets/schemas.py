"""Varlık envanteri (assets) Pydantic şemaları."""
from __future__ import annotations

import ipaddress
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.asset_taxonomy import DEVICE_TYPES, FORM_FACTORS, IDENTITY_FIELDS
from app.models.asset import ASSET_TYPES
from app.modules.assets.metrics import InventoryCounts
from app.modules.ingestion.provenance import FlowContributionOut
from app.schemas.common import Criticality

OptionalText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
ProcessText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


def validate_device_type(value: str) -> str:
    value = value.strip().lower()
    if value not in DEVICE_TYPES:
        raise ValueError("Geçersiz ayrıntılı cihaz türü")
    return value


def validate_form_factor(value: str) -> str:
    value = value.strip().lower()
    if value not in FORM_FACTORS:
        raise ValueError("Geçersiz cihaz form faktörü")
    return value


class FieldEvidenceOut(BaseModel):
    source: Literal["legacy", "manual", "csv", "sensor", "historical", "demo", "unknown"]
    status: Literal["unverified", "inferred", "verified"]
    recorded_at: datetime | None = None
    recorded_by: uuid.UUID | None = None
    evidence_key: str | None = None
    verified_at: datetime | None = None
    verified_by: uuid.UUID | None = None


class ClassificationConflictOut(BaseModel):
    current: str | None
    candidate: str
    hostname: str
    source: str
    observed_at: datetime
    observation_key: str


def _validate_optional_ip(v: str | None) -> str | None:
    if v is None or v.strip() == "":
        return None
    try:
        return str(ipaddress.ip_address(v.strip()))
    except ValueError as exc:
        raise ValueError(f"Geçersiz IP adresi: {v}") from exc


def _validate_optional_mac(v: str | None) -> str | None:
    if v is None or v.strip() == "":
        return None
    h = v.strip().replace(":", "").replace("-", "").replace(".", "").lower()
    if len(h) != 12 or any(c not in "0123456789abcdef" for c in h):
        raise ValueError(f"Geçersiz MAC adresi: {v}")
    if h in ("000000000000", "ffffffffffff"):
        return None
    return ":".join(h[i : i + 2] for i in range(0, 12, 2))


def _validate_asset_type(v: str) -> str:
    val = v.strip().lower()
    if val not in ASSET_TYPES:
        raise ValueError(f"Cihaz türü şunlardan biri olmalı: {', '.join(ASSET_TYPES)}")
    return val


class AssetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    organization_id: uuid.UUID
    site_id: uuid.UUID
    zone_id: uuid.UUID | None
    name: str | None
    ip_address: str | None
    mac_address: str | None
    hostname: str | None
    asset_type: str
    vendor: str | None
    model: str | None
    serial_number: str | None
    firmware_version: str | None
    criticality: str
    confidence: float
    is_verified: bool
    is_active: bool
    first_seen_at: datetime
    last_seen_at: datetime
    created_at: datetime
    classification_label: str
    vendor_status_label: str
    observed_protocols: list[str] = Field(default_factory=list)
    last_sensor_id: uuid.UUID | None = None
    scoped_last_observed_at: datetime | None = None
    evidence_origin: str = "unknown"
    is_external: bool = False
    purdue_level: str = "Belirsiz · Sınıflandırılmadı"
    device_type: str | None = None
    device_category: str | None = None
    form_factor: str | None = None
    model_family: str | None = None
    functional_role: str | None = None
    production_line: str | None = None
    process_description: str | None = None
    installation_location: str | None = None
    field_evidence: dict[str, FieldEvidenceOut] = Field(default_factory=dict)


class AssetPage(BaseModel):
    items: list[AssetOut]
    total: int
    counts: InventoryCounts


class AssetIdentifierOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    identifier_type: str
    identifier_value: str
    first_seen_at: datetime
    last_seen_at: datetime
    confidence: float


class AssetObservationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    sensor_id: uuid.UUID
    source: str
    provenance: str
    evidence: dict[str, Any]
    confidence: float
    observed_at: datetime


class AssetCommunicationOut(BaseModel):
    id: uuid.UUID
    direction: str  # outbound | inbound
    peer_asset_id: uuid.UUID
    peer_ip: str | None
    peer_name: str | None
    protocol: str
    protocol_confidence: str = "none"
    provenance: str = "unknown"
    contributions: list[FlowContributionOut] = []
    sensor_id: uuid.UUID | None = None
    is_baseline_approved: bool = False
    source_port: int | None
    target_port: int | None
    connection_count: int
    first_seen_at: datetime
    last_seen_at: datetime


class AssetDetailOut(AssetOut):
    observation_times: dict[str, datetime] = Field(default_factory=dict)
    classification_reasons: list[str]
    identifiers: list[AssetIdentifierOut]
    observations: list[AssetObservationOut]
    communications: list[AssetCommunicationOut]
    risk_findings: list[dict[str, Any]] = Field(default_factory=list)
    classification_conflicts: list[ClassificationConflictOut] = Field(default_factory=list)


class AssetUpdate(BaseModel):
    name: OptionalText | None = None
    ip_address: str | None = None
    mac_address: str | None = None
    hostname: OptionalText | None = None
    asset_type: str | None = None
    vendor: OptionalText | None = None
    model: OptionalText | None = None
    serial_number: OptionalText | None = None
    firmware_version: OptionalText | None = None
    zone_id: uuid.UUID | None = None
    criticality: Criticality | None = None
    is_verified: bool | None = None
    is_active: bool | None = None
    device_type: str | None = None
    form_factor: str | None = None
    model_family: OptionalText | None = None
    functional_role: OptionalText | None = None
    production_line: OptionalText | None = None
    process_description: ProcessText | None = None
    installation_location: OptionalText | None = None
    verify_fields: list[str] = Field(default_factory=list, max_length=len(IDENTITY_FIELDS))
    unverify_fields: list[str] = Field(default_factory=list, max_length=len(IDENTITY_FIELDS))

    @field_validator("ip_address")
    @classmethod
    def _ip(cls, v: str | None) -> str | None:
        return _validate_optional_ip(v)

    @field_validator("mac_address")
    @classmethod
    def _mac(cls, v: str | None) -> str | None:
        return _validate_optional_mac(v)

    @field_validator("asset_type")
    @classmethod
    def _type(cls, v: str | None) -> str | None:
        return _validate_asset_type(v) if v is not None else None

    @field_validator("device_type")
    @classmethod
    def _device_type(cls, v: str | None) -> str | None:
        return validate_device_type(v) if v else None

    @field_validator("form_factor")
    @classmethod
    def _form_factor(cls, v: str | None) -> str | None:
        return validate_form_factor(v) if v else None

    @field_validator("verify_fields", "unverify_fields")
    @classmethod
    def _identity_fields(cls, values: list[str]) -> list[str]:
        if set(values) - set(IDENTITY_FIELDS) or len(values) != len(set(values)):
            raise ValueError("Geçersiz veya yinelenen kimlik alanı")
        return values


class CsvImportRequest(BaseModel):
    site_id: uuid.UUID
    csv_content: str = Field(min_length=1, max_length=2_000_000)


class CsvRowError(BaseModel):
    row: int
    error: str


class CsvImportResult(BaseModel):
    processed_rows: int
    created: int
    updated: int
    errors: list[CsvRowError]


class AssetBulkVerifyRequest(BaseModel):
    asset_ids: list[uuid.UUID] | None = None
    site_id: uuid.UUID | None = None
    zone_id: uuid.UUID | None = None


class AssetBulkVerifyOut(BaseModel):
    verified_count: int
