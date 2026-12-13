from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from sqlalchemy import func, select

from app.core.deps import CurrentUser, DbSession, client_ip
from app.core.security import hash_password
from app.models import Membership, Organization, User
from app.modules.audit.service import changes, record
from app.schemas.common import Name

router = APIRouter(prefix="/organizations", tags=["organizations"])


class OrganizationCreate(BaseModel):
    name: Name


class OrganizationUpdate(BaseModel):
    name: Name | None = None


class OrganizationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    plan: str
    created_at: datetime


class OrganizationWithRole(OrganizationOut):
    role: str


class MemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    full_name: str
    role: str
    is_active: bool


_ALLOWED_ASSIGNABLE_ROLES = ("admin", "analyst", "viewer")


class MemberCreateRequest(BaseModel):
    email: EmailStr
    full_name: Name
    password: str = Field(min_length=8, max_length=128)
    role: str = "analyst"

    @field_validator("role")
    @classmethod
    def _validate_role(cls, v: str) -> str:
        val = v.strip().lower()
        if val not in _ALLOWED_ASSIGNABLE_ROLES:
            raise ValueError(f"Rol şunlardan biri olmalı: {', '.join(_ALLOWED_ASSIGNABLE_ROLES)}")
        return val


class MemberUpdateRequest(BaseModel):
    role: str | None = None
    is_active: bool | None = None

    @field_validator("role")
    @classmethod
    def _validate_role(cls, v: str | None) -> str | None:
        if v is None:
            return None
        val = v.strip().lower()
        if val not in _ALLOWED_ASSIGNABLE_ROLES:
            raise ValueError(f"Rol şunlardan biri olmalı: {', '.join(_ALLOWED_ASSIGNABLE_ROLES)}")
        return val


def _membership_or_404(db, org_id: uuid.UUID, user: User) -> Membership:
    m = db.get(Membership, (org_id, user.id))
    if m is None:
        # Varlığı sızdırmamak için 403 yerine 404.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Organizasyon bulunamadı")
    return m


@router.get("", response_model=list[OrganizationWithRole])
def list_organizations(db: DbSession, user: CurrentUser):
    rows = db.execute(
        select(Organization, Membership.role)
        .join(Membership, Membership.organization_id == Organization.id)
        .where(Membership.user_id == user.id)
        .order_by(Organization.name)
    ).all()
    return [OrganizationWithRole(**OrganizationOut.model_validate(o).model_dump(), role=r) for o, r in rows]


@router.post("", response_model=OrganizationWithRole, status_code=status.HTTP_201_CREATED)
def create_organization(body: OrganizationCreate, request: Request, db: DbSession, user: CurrentUser):
    org = Organization(name=body.name)
    db.add(org)
    db.flush()
    db.add(Membership(organization_id=org.id, user_id=user.id, role="owner"))
    record(db, "organization.create", user_id=user.id, organization_id=org.id, target_type="organization",
           target_id=org.id, metadata={"name": org.name}, ip_address=client_ip(request))
    db.commit()
    return OrganizationWithRole(**OrganizationOut.model_validate(org).model_dump(), role="owner")


@router.get("/{org_id}", response_model=OrganizationWithRole)
def get_organization(org_id: uuid.UUID, db: DbSession, user: CurrentUser):
    m = _membership_or_404(db, org_id, user)
    org = db.get(Organization, org_id)
    return OrganizationWithRole(**OrganizationOut.model_validate(org).model_dump(), role=m.role)


@router.patch("/{org_id}", response_model=OrganizationOut)
def update_organization(org_id: uuid.UUID, body: OrganizationUpdate, request: Request, db: DbSession,
                        user: CurrentUser):
    m = _membership_or_404(db, org_id, user)
    if m.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Bu işlem için yetkiniz yok")
    org = db.get(Organization, org_id)
    updates = body.model_dump(exclude_unset=True, exclude_none=True)
    diff = changes(org, updates)
    for k, v in updates.items():
        setattr(org, k, v)
    if diff:
        record(db, "organization.update", user_id=user.id, organization_id=org.id, target_type="organization",
               target_id=org.id, metadata={"changes": diff}, ip_address=client_ip(request))
    db.commit()
    return org


@router.get("/{org_id}/members", response_model=list[MemberOut])
def list_members(org_id: uuid.UUID, db: DbSession, user: CurrentUser):
    m = _membership_or_404(db, org_id, user)
    if m.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Bu işlem için yetkiniz yok")
    rows = db.execute(
        select(User, Membership.role)
        .join(Membership, Membership.user_id == User.id)
        .where(Membership.organization_id == org_id)
        .order_by(User.email)
    ).all()
    return [MemberOut(user_id=u.id, email=u.email, full_name=u.full_name, role=r, is_active=u.is_active)
            for u, r in rows]


@router.post("/{org_id}/members", response_model=MemberOut, status_code=status.HTTP_201_CREATED)
def add_member(
    org_id: uuid.UUID,
    body: MemberCreateRequest,
    request: Request,
    db: DbSession,
    user: CurrentUser,
):
    m = _membership_or_404(db, org_id, user)
    if m.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Bu işlem için yetkiniz yok")

    email_norm = str(body.email).strip().lower()
    target_user = db.scalar(select(User).where(func.lower(User.email) == email_norm))
    if target_user is None:
        target_user = User(
            email=email_norm,
            full_name=body.full_name,
            password_hash=hash_password(body.password),
            is_active=True,
        )
        db.add(target_user)
        db.flush()

    existing = db.get(Membership, (org_id, target_user.id))
    if existing is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Bu kullanıcı zaten organizasyon üyesi")

    db.add(Membership(organization_id=org_id, user_id=target_user.id, role=body.role))
    record(
        db,
        "member.add",
        user_id=user.id,
        organization_id=org_id,
        target_type="user",
        target_id=target_user.id,
        metadata={"email": target_user.email, "role": body.role},
        ip_address=client_ip(request),
    )
    db.commit()
    return MemberOut(
        user_id=target_user.id,
        email=target_user.email,
        full_name=target_user.full_name,
        role=body.role,
        is_active=target_user.is_active,
    )


@router.patch("/{org_id}/members/{member_user_id}", response_model=MemberOut)
def update_member(
    org_id: uuid.UUID,
    member_user_id: uuid.UUID,
    body: MemberUpdateRequest,
    request: Request,
    db: DbSession,
    user: CurrentUser,
):
    caller_m = _membership_or_404(db, org_id, user)
    if caller_m.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Bu işlem için yetkiniz yok")

    target_m = db.get(Membership, (org_id, member_user_id))
    target_u = db.get(User, member_user_id)
    if target_m is None or target_u is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Üye bulunamadı")

    if target_m.role == "owner":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Organizasyon sahibinin rolü veya durumu değiştirilemez")

    meta: dict[str, object] = {"email": target_u.email}
    if body.role is not None and body.role != target_m.role:
        meta["old_role"] = target_m.role
        meta["new_role"] = body.role
        target_m.role = body.role

    if body.is_active is not None and body.is_active != target_u.is_active:
        meta["is_active"] = body.is_active
        target_u.is_active = body.is_active

    record(
        db,
        "member.update",
        user_id=user.id,
        organization_id=org_id,
        target_type="user",
        target_id=target_u.id,
        metadata=meta,
        ip_address=client_ip(request),
    )
    db.commit()
    return MemberOut(
        user_id=target_u.id,
        email=target_u.email,
        full_name=target_u.full_name,
        role=target_m.role,
        is_active=target_u.is_active,
    )


class MaintenanceRunRequest(BaseModel):
    retention_days: int | None = Field(default=None, ge=1, le=3650)


@router.post("/{org_id}/maintenance/run")
def trigger_organization_maintenance(
    org_id: uuid.UUID,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    body: MaintenanceRunRequest | None = None,
) -> dict[str, object]:
    """Zamanlanmış risk motoru değerlendirmesini ve veri saklama (retention) temizliğini çalıştırır."""
    from app.modules.maintenance import run_organization_maintenance

    caller_m = _membership_or_404(db, org_id, user)
    if caller_m.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Bu işlem için yetkiniz yok")

    days = body.retention_days if body else None
    result = run_organization_maintenance(db, org_id, retention_days=days)
    record(
        db,
        "organization.maintenance_run",
        user_id=user.id,
        organization_id=org_id,
        target_type="organization",
        target_id=org_id,
        metadata={
            "retention_days": result["retention_days"],
            "observations_purged": result["observations_purged"],
            "audit_logs_purged": result["audit_logs_purged"],
        },
        ip_address=client_ip(request),
    )
    db.commit()
    return result


class SiteFleetOut(BaseModel):
    site_id: uuid.UUID
    site_name: str
    industry: str | None
    timezone: str
    total_assets: int
    verified_assets: int
    verified_pct: int
    sensors_total: int
    sensors_online: int
    open_critical: int
    open_high: int
    open_total: int
    health_score: int
    grade: str


class FleetOverviewOut(BaseModel):
    organization_id: uuid.UUID
    organization_name: str
    total_sites: int
    total_assets: int
    total_open_risks: int
    average_health_score: int
    sites: list[SiteFleetOut]


@router.get("/{org_id}/fleet-overview", response_model=FleetOverviewOut)
def get_fleet_overview(
    org_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
) -> FleetOverviewOut:
    """Çok tesisli (Multi-Site) holding / MSSP konsolu için fabrika bazlı güvenlik duruşu ve sensör özeti."""
    from datetime import UTC
    from app.models import Asset, RiskFinding, Sensor, Site
    from app.modules.sensors.router import compute_connectivity

    _membership_or_404(db, org_id, user)
    org = db.get(Organization, org_id)
    sites = list(
        db.scalars(select(Site).where(Site.organization_id == org_id).order_by(Site.name)).all()
    )
    assets = list(db.scalars(select(Asset).where(Asset.organization_id == org_id)).all())
    sensors = list(db.scalars(select(Sensor).where(Sensor.organization_id == org_id)).all())
    open_risks = list(
        db.scalars(
            select(RiskFinding).where(
                RiskFinding.organization_id == org_id,
                RiskFinding.status.in_(("open", "investigating")),
            )
        ).all()
    )

    asset_site_map = {a.id: a.site_id for a in assets}
    now = datetime.now(UTC)

    site_items: list[SiteFleetOut] = []
    for s in sites:
        s_assets = [a for a in assets if a.site_id == s.id]
        s_verified = sum(1 for a in s_assets if a.is_verified)
        s_ver_pct = int(round((s_verified / len(s_assets)) * 100)) if s_assets else 100
        s_sensors = [sn for sn in sensors if sn.site_id == s.id]
        s_online = sum(1 for sn in s_sensors if compute_connectivity(sn, now=now)[1])

        s_risks = [r for r in open_risks if asset_site_map.get(r.asset_id) == s.id]
        crit = sum(1 for r in s_risks if r.severity == "critical")
        high = sum(1 for r in s_risks if r.severity == "high")
        med = sum(1 for r in s_risks if r.severity == "medium")
        low = sum(1 for r in s_risks if r.severity == "low")
        unver_penalty = min(15, round((1.0 - (s_verified / len(s_assets))) * 15)) if s_assets else 0
        deduction = crit * 18 + high * 10 + med * 4 + low * 1 + unver_penalty
        score = max(0, min(100, 100 - deduction))
        grade = "A" if score >= 85 else "B" if score >= 70 else "C" if score >= 55 else "D" if score >= 40 else "F"

        site_items.append(
            SiteFleetOut(
                site_id=s.id,
                site_name=s.name,
                industry=s.industry,
                timezone=s.timezone,
                total_assets=len(s_assets),
                verified_assets=s_verified,
                verified_pct=s_ver_pct,
                sensors_total=len(s_sensors),
                sensors_online=s_online,
                open_critical=crit,
                open_high=high,
                open_total=len(s_risks),
                health_score=score,
                grade=grade,
            )
        )

    avg_score = (
        int(round(sum(i.health_score for i in site_items) / len(site_items)))
        if site_items
        else 100
    )
    return FleetOverviewOut(
        organization_id=org_id,
        organization_name=org.name if org else "",
        total_sites=len(site_items),
        total_assets=len(assets),
        total_open_risks=len(open_risks),
        average_health_score=avg_score,
        sites=site_items,
    )

