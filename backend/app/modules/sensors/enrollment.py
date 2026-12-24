"""Sensor enrollment, staged credential activation and revocation."""

from datetime import timedelta
import secrets
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert

from app.core.config import get_settings
from app.core.deps import AdminTenant, DbSession, ROLE_RANK, client_ip
from app.core.security import hash_token, new_sensor_credential
from app.models import Membership, PairingAttempts, Sensor, SensorPairing, Site, User
from app.modules.audit.service import record
from app.modules.ingestion.source_policy import SourceProfile
from app.modules.sensors import telemetry

router = APIRouter(prefix="/sensors", tags=["sensors"])


class PairingCodeOut(BaseModel):
    sensor_id: UUID
    pairing_code: str
    expires_at: str


class PairingIdentity(BaseModel):
    sensor_id: UUID
    organization_id: UUID
    site_id: UUID
    site_name: str
    source_profile: SourceProfile


class PairingClaimOut(PairingIdentity):
    sensor_token: str
    previous_fingerprint: str | None


def _refuse():
    return HTTPException(401, "Sensor pairing was not accepted")


def _locked_sensor(db, sensor_id, organization_id):
    return db.scalar(select(Sensor).where(Sensor.id == sensor_id, Sensor.organization_id == organization_id)
                     .with_for_update().execution_options(populate_existing=True))


def _admin_sensor(db, ctx, sensor_id):
    sensor = _locked_sensor(db, sensor_id, ctx.organization_id)
    if sensor is None:
        raise HTTPException(404, "Sensör bulunamadı")
    return sensor


def _audit(db, action, sensor, user_id, request):
    record(db, action, user_id=user_id, organization_id=sensor.organization_id, target_type="sensor",
           target_id=sensor.id, ip_address=client_ip(request), metadata={"result": "success"})


def _require_issuer(db, pairing):
    if pairing.created_by is None:
        raise _refuse()
    user = db.get(User, pairing.created_by)
    membership = db.get(Membership, (pairing.organization_id, pairing.created_by))
    if user is None or not user.is_active or membership is None or ROLE_RANK[membership.role] < ROLE_RANK["admin"]:
        raise _refuse()


def _cancel_open(db, sensor, now):
    db.execute(update(SensorPairing).where(
        SensorPairing.sensor_id == sensor.id, SensorPairing.organization_id == sensor.organization_id,
        SensorPairing.cancelled_at.is_(None), SensorPairing.activated_at.is_(None),
    ).values(cancelled_at=now, candidate_hash=None))


def _limit_attempts(context, db, request, now):
    limit = get_settings().sensor_pairing_max_attempts_per_minute
    bucket = int(now.timestamp()) // 60
    key = hash_token(f"{context}:{client_ip(request) or 'unknown'}")
    db.execute(delete(PairingAttempts).where(PairingAttempts.bucket < bucket - 2))
    statement = insert(PairingAttempts).values(bucket=bucket, source_hash=key, attempts=1)
    allowed = db.scalar(statement.on_conflict_do_update(
        index_elements=[PairingAttempts.bucket, PairingAttempts.source_hash],
        set_={"attempts": PairingAttempts.attempts + 1}, where=PairingAttempts.attempts < limit,
    ).returning(PairingAttempts.attempts))
    # The rate check survives authentication and transaction failures.
    db.commit()
    if allowed is None:
        raise HTTPException(429, "Sensor pairing temporarily limited",
                            headers={"Retry-After": str(60 - int(now.timestamp()) % 60)})


def _identity(db, sensor):
    site_name = db.scalar(select(Site.name).where(
        Site.id == sensor.site_id, Site.organization_id == sensor.organization_id,
    ))
    if site_name is None:
        raise _refuse()
    return PairingIdentity(sensor_id=sensor.id, organization_id=sensor.organization_id,
                           site_id=sensor.site_id, site_name=site_name, source_profile=sensor.source_profile)


def _lock_candidate(db, field, fingerprint):
    match = db.execute(select(SensorPairing.id, SensorPairing.sensor_id, SensorPairing.organization_id)
                       .where(field == fingerprint)).one_or_none()
    if match is None:
        raise _refuse()
    sensor = _locked_sensor(db, match.sensor_id, match.organization_id)
    if sensor is None or sensor.status == "revoked":
        raise _refuse()
    db.execute(select(func.set_config("app.current_org_id", str(sensor.organization_id), True)))
    pairing = db.scalar(select(SensorPairing).where(
        SensorPairing.id == match.id, field == fingerprint,
    ).with_for_update().execution_options(populate_existing=True))
    if pairing is None or pairing.cancelled_at is not None:
        raise _refuse()
    return sensor, pairing


@router.post("/{sensor_id}/pairing", response_model=PairingCodeOut, status_code=201)
def issue_pairing(sensor_id: UUID, request: Request, response: Response, db: DbSession, ctx: AdminTenant):
    sensor = _admin_sensor(db, ctx, sensor_id)
    if sensor.status == "revoked":
        raise HTTPException(409, "Disabled sensor")
    now = telemetry.utc_now()
    _cancel_open(db, sensor, now)
    code = "fg_pair_" + secrets.token_urlsafe(32)
    expires_at = now + timedelta(seconds=get_settings().sensor_pairing_ttl_seconds)
    db.add(SensorPairing(sensor_id=sensor.id, organization_id=sensor.organization_id, created_by=ctx.user.id,
                         code_hash=hash_token(code), expires_at=expires_at))
    if sensor.pairing_state == "registered":
        sensor.pairing_state = "awaiting_pairing"
    _audit(db, "sensor.pairing_issued", sensor, ctx.user.id, request)
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return PairingCodeOut(sensor_id=sensor.id, pairing_code=code, expires_at=expires_at.isoformat())


@router.delete("/{sensor_id}/pairing", status_code=204)
def cancel_pairing(sensor_id: UUID, request: Request, db: DbSession, ctx: AdminTenant):
    sensor = _admin_sensor(db, ctx, sensor_id)
    _cancel_open(db, sensor, telemetry.utc_now())
    if sensor.pairing_state == "awaiting_pairing":
        sensor.pairing_state = "registered"
    _audit(db, "sensor.pairing_cancelled", sensor, ctx.user.id, request)
    db.commit()


@router.post("/{sensor_id}/revoke", status_code=204)
def revoke_sensor(sensor_id: UUID, request: Request, db: DbSession, ctx: AdminTenant):
    sensor = _admin_sensor(db, ctx, sensor_id)
    if sensor.status != "revoked":
        sensor.status = "revoked"
        _cancel_open(db, sensor, telemetry.utc_now())
        _audit(db, "sensor.revoked", sensor, ctx.user.id, request)
        db.commit()


@router.post("/pairing/claim", response_model=PairingClaimOut)
def claim(
    request: Request, response: Response, db: DbSession,
    x_pairing_code: Annotated[str | None, Header()] = None,
    x_expected_sensor_id: Annotated[str | None, Header()] = None,
):
    _limit_attempts("claim", db, request, telemetry.utc_now())
    if not x_pairing_code or len(x_pairing_code) != 51 or not x_pairing_code.startswith("fg_pair_"):
        raise _refuse()
    sensor, pairing = _lock_candidate(db, SensorPairing.code_hash, hash_token(x_pairing_code))
    now = telemetry.utc_now()
    if (pairing.expires_at <= now or pairing.consumed_at is not None
            or x_expected_sensor_id and x_expected_sensor_id != str(sensor.id)):
        raise _refuse()
    _require_issuer(db, pairing)
    credential, fingerprint = new_sensor_credential()
    pairing.candidate_hash = fingerprint
    pairing.consumed_at = now
    previous = sensor.credential_fingerprint if sensor.pairing_state in ("legacy", "paired") else None
    result = PairingClaimOut(**_identity(db, sensor).model_dump(), sensor_token=credential,
                             previous_fingerprint=previous)
    _audit(db, "sensor.pairing_claimed", sensor, pairing.created_by, request)
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return result


@router.post("/pairing/activate", response_model=PairingIdentity)
def activate(
    request: Request, response: Response, db: DbSession,
    x_sensor_token: Annotated[str | None, Header()] = None,
    x_expected_sensor_id: Annotated[str | None, Header()] = None,
    x_expected_source_profile: Annotated[str | None, Header()] = None,
):
    _limit_attempts("activate", db, request, telemetry.utc_now())
    if not x_sensor_token or len(x_sensor_token) != 55 or not x_sensor_token.startswith("fg_snr_"):
        raise _refuse()
    fingerprint = hash_token(x_sensor_token)
    sensor, pairing = _lock_candidate(db, SensorPairing.candidate_hash, fingerprint)
    if x_expected_sensor_id != str(sensor.id) or x_expected_source_profile != sensor.source_profile:
        raise _refuse()
    if pairing.activated_at is not None:
        if sensor.credential_fingerprint != fingerprint:
            raise _refuse()
    else:
        now = telemetry.utc_now()
        if pairing.expires_at <= now:
            raise _refuse()
        _require_issuer(db, pairing)
        rotated = sensor.pairing_state in ("legacy", "paired")
        sensor.credential_fingerprint = fingerprint
        sensor.pairing_state = "paired"
        sensor.paired_at = sensor.paired_at or now
        pairing.activated_at = now
        _audit(db, "sensor.credential_rotated" if rotated else "sensor.paired", sensor, pairing.created_by, request)
    result = _identity(db, sensor)
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return result
