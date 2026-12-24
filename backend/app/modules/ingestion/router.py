"""Sensör veri gönderim (ingestion) API uç noktaları."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.core.deps import AuthenticatedSensor, DbSession
from app.modules.ingestion import service
from app.modules.sensors import telemetry
from app.modules.ingestion.schemas import (
    BatchIngestRequest,
    BatchIngestStats,
    CommunicationIngestStats,
    CommunicationsIngestRequest,
    ObservationIngestStats,
    ObservationsIngestRequest,
)

router = APIRouter(prefix="/ingest", tags=["ingestion"])


@router.post("/observations", response_model=ObservationIngestStats)
def post_observations(
    body: ObservationsIngestRequest,
    sensor: AuthenticatedSensor,
    db: DbSession,
):
    return service.ingest_observations(
        db, sensor, body.observations, source=body.capture_source, authenticated_sensor=True,
        batch_id=body.batch_id, capture_id=body.capture_id, input_method=body.input_method,
        sensor_processed_at=body.sensor_processed_at, received_at=telemetry.utc_now(),
    )


@router.post("/communications", response_model=CommunicationIngestStats)
def post_communications(
    body: CommunicationsIngestRequest,
    sensor: AuthenticatedSensor,
    db: DbSession,
):
    return service.ingest_communications(
        db, sensor, body.communications, source=body.capture_source, authenticated_sensor=True,
        batch_id=body.batch_id, capture_id=body.capture_id, input_method=body.input_method,
        sensor_processed_at=body.sensor_processed_at, received_at=telemetry.utc_now(),
    )


@router.post("/batches", response_model=BatchIngestStats)
def post_batch(body: BatchIngestRequest, sensor: AuthenticatedSensor, db: DbSession):
    if not body.observations and not body.communications:
        raise HTTPException(status_code=422, detail="An ingestion batch must contain observations or communications")
    sensor_id = sensor.id
    result = service.ingest_bundle(
        db, sensor, body.observations, body.communications, source=body.capture_source,
        authenticated_sensor=True, batch_id=body.batch_id, capture_id=body.capture_id,
        input_method=body.input_method, sensor_processed_at=body.sensor_processed_at, received_at=telemetry.utc_now(),
    )
    if body.batch_id:
        result.receipt_batch_id = body.batch_id
        result.receipt_sensor_id = sensor_id
    return result
