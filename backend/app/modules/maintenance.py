"""Periyodik arka plan bakım görevleri: zamanlanmış risk değerlendirmesi ve veri saklama (retention) temizliği."""
from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.models import AssetObservation, AuditLog, Organization
from app.modules.risk_engine.lifecycle import LIFECYCLE_PREFIX, MANUAL_ACTION
from app.modules.risk_engine.service import evaluate_organization_risks

log = logging.getLogger(__name__)


def run_organization_maintenance(
    db: Session,
    organization_id: uuid.UUID,
    retention_days: int | None = None,
) -> dict[str, Any]:
    """Tek bir organizasyon için zamanlanmış risk motorunu çalıştırır ve süresi dolan ham gözlemleri temizler."""
    days = retention_days if retention_days is not None else get_settings().retention_days
    cutoff = datetime.now(UTC) - timedelta(days=max(1, days))

    obs_del = db.execute(
        delete(AssetObservation).where(
            AssetObservation.organization_id == organization_id,
            AssetObservation.observed_at < cutoff,
        )
    )
    observations_purged = int(obs_del.rowcount or 0)

    audit_del = db.execute(
        delete(AuditLog).where(
            AuditLog.organization_id == organization_id,
            AuditLog.created_at < cutoff,
            ~AuditLog.action.startswith(LIFECYCLE_PREFIX),
            AuditLog.action.not_in((MANUAL_ACTION, "risk.bulk_status", "catalog.integrity.annotate", "catalog.integrity.rollback")),
        )
    )
    audit_logs_purged = int(audit_del.rowcount or 0)
    db.commit()

    risk_stats = evaluate_organization_risks(db, organization_id)

    return {
        "organization_id": str(organization_id),
        "retention_days": days,
        "cutoff_iso": cutoff.isoformat(),
        "observations_purged": observations_purged,
        "audit_logs_purged": audit_logs_purged,
        "risk_evaluation": risk_stats,
    }


def run_all_organizations_maintenance() -> int:
    """Tüm kayıtlı organizasyonlar için periyodik risk değerlendirmesi ve saklama temizliği yürütür."""
    session_factory = get_sessionmaker()
    processed = 0
    with session_factory() as db:
        org_ids = list(db.scalars(select(Organization.id)).all())
        for org_id in org_ids:
            try:
                run_organization_maintenance(db, org_id)
                processed += 1
            except Exception as exc:  # noqa: BLE001
                db.rollback()
                log.warning("Organizasyon arka plan bakımı başarısız (%s): %s", org_id, exc)
    return processed


async def maintenance_scheduler_loop(interval_seconds: int) -> None:
    """FastAPI lifespan içinde çalışan asenkron periyodik bakım döngüsü."""
    wait_s = max(15, interval_seconds)
    while True:
        await asyncio.sleep(wait_s)
        try:
            await asyncio.to_thread(run_all_organizations_maintenance)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            log.warning("Arka plan zamanlayıcı döngüsü hatası: %s", exc)
