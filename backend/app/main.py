"""FactoryGuard Lite API — modüler monolith giriş noktası."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.core.config import get_settings
from app.core.db import get_engine
from app.modules.assets.router import router as assets_router
from app.modules.audit.router import router as audit_router
from app.modules.auth.router import router as auth_router
from app.modules.communications.router import router as communications_router
from app.modules.ingestion.router import router as ingestion_router
from app.modules.maintenance import maintenance_scheduler_loop
from app.modules.organizations.router import router as org_router
from app.modules.reports.router import router as reports_router
from app.modules.risk_engine.router import router as risks_router
from app.modules.sensors.router import router as sensors_router
from app.modules.sensors.enrollment import router as sensor_enrollment_router
from app.modules.sites.router import router as site_router
from app.modules.vulnerabilities.router import router as vulnerabilities_router
from app.modules.zones.router import router as zone_router

VERSION = "0.2.0"


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    s = get_settings()
    task: asyncio.Task[None] | None = None
    if s.env != "test" and s.enable_background_scheduler:
        task = asyncio.create_task(maintenance_scheduler_loop(s.scheduler_interval_seconds))
    try:
        yield
    finally:
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="FactoryGuard Lite API",
        version=VERSION,
        lifespan=_lifespan,
        # Production'da şema keşfini kapat.
        docs_url=None if settings.env == "production" else "/api/docs",
        openapi_url=None if settings.env == "production" else "/api/openapi.json",
    )
    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PATCH", "DELETE"],
            allow_headers=["Authorization", "Content-Type", "X-Organization-ID"],
        )

    api = APIRouter(prefix="/api/v1")
    for r in (
        auth_router,
        org_router,
        site_router,
        zone_router,
        sensors_router,
        sensor_enrollment_router,
        ingestion_router,
        assets_router,
        communications_router,
        risks_router,
        vulnerabilities_router,
        reports_router,
        audit_router,
    ):
        api.include_router(r)

    @api.get("/health", tags=["system"])
    def health():
        try:
            with get_engine().connect() as conn:
                conn.execute(text("SELECT 1"))
            db = "ok"
        except Exception:  # noqa: BLE001 — sağlık kontrolü hatayı yutup durum bildirir
            db = "unavailable"
        return {"status": "ok" if db == "ok" else "degraded", "database": db, "version": VERSION}

    app.include_router(api)
    return app


app = create_app()
