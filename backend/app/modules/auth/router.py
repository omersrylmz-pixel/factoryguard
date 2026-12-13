"""Auth endpoint'leri.

Access token yanıt gövdesinde döner (istemci bellekte tutar). Refresh token yalnızca
HttpOnly + SameSite=Strict cookie olarak, sadece /api/v1/auth yoluna gönderilir; JavaScript okuyamaz.
"""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Cookie, HTTPException, Request, Response, status

from app.core.config import get_settings
from app.core.deps import CurrentUser, DbSession, client_ip
from app.core.security import create_access_token
from app.models import User
from app.modules.audit.service import record
from app.modules.auth import service
from app.modules.auth.schemas import (
    LoginRequest,
    MeResponse,
    MfaCodeRequest,
    MfaSetupOut,
    TokenResponse,
    UserOut,
)
from app.modules.auth.totp import build_otpauth_uri, generate_totp_secret, verify_totp

router = APIRouter(prefix="/auth", tags=["auth"])

REFRESH_COOKIE = "fg_refresh"
COOKIE_PATH = "/api/v1/auth"


def _set_cookie(response: Response, raw: str) -> None:
    s = get_settings()
    response.set_cookie(
        REFRESH_COOKIE,
        raw,
        max_age=s.refresh_token_days * 86400,
        httponly=True,
        secure=s.cookie_secure,
        samesite="strict",
        path=COOKIE_PATH,
    )


def _clear_cookie(response: Response) -> None:
    response.delete_cookie(REFRESH_COOKIE, path=COOKIE_PATH, httponly=True, samesite="strict",
                           secure=get_settings().cookie_secure)


def _token_response(db, user: User) -> TokenResponse:
    token, expires = create_access_token(user.id)
    return TokenResponse(
        access_token=token,
        expires_in=expires,
        user=UserOut(
            id=user.id,
            email=user.email,
            full_name=user.full_name,
            mfa_enabled=bool(user.mfa_enabled),
        ),
        organizations=service.user_organizations(db, user.id),
    )


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, request: Request, response: Response, db: DbSession):
    email = body.email.lower()
    ip = client_ip(request)
    if service.throttle.is_locked(email) or service.is_user_db_locked(db, email):
        record(db, "auth.login_locked", metadata={"email": email}, ip_address=ip)
        db.commit()
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Çok fazla başarısız deneme. Lütfen daha sonra tekrar deneyin.",
        )
    user, found = service.authenticate(db, email, body.password)
    if user is None:
        service.throttle.fail(email)
        service.record_user_login_failure(found)
        record(
            db,
            "auth.login_failed",
            user_id=found.id if found else None,
            metadata={"email": email},
            ip_address=ip,
        )
        db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "E-posta veya parola hatalı")

    if user.mfa_enabled:
        if not verify_totp(user.mfa_secret, body.totp_code):
            service.throttle.fail(email)
            service.record_user_login_failure(user)
            record(
                db,
                "auth.mfa_failed",
                user_id=user.id,
                metadata={"email": email},
                ip_address=ip,
            )
            db.commit()
            raise HTTPException(
                status.HTTP_401_UNAUTHORIZED,
                "MFA doğrulama kodu gerekli veya geçersiz",
            )

    service.throttle.reset(email)
    service.clear_user_login_failures(user)
    raw = service.issue_refresh_token(db, user.id)
    record(db, "auth.login", user_id=user.id, target_type="user", target_id=user.id, ip_address=ip)
    db.commit()
    _set_cookie(response, raw)
    return _token_response(db, user)


@router.post("/refresh", response_model=TokenResponse)
def refresh(
    request: Request,
    response: Response,
    db: DbSession,
    fg_refresh: Annotated[str | None, Cookie()] = None,
):
    if not fg_refresh:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Oturum bulunamadı")
    try:
        user, raw = service.rotate_refresh_token(db, fg_refresh)
    except service.RefreshError as exc:
        if exc.reason == "reuse_detected":
            record(db, "auth.refresh_reuse_detected", user_id=exc.user_id, ip_address=client_ip(request))
        db.commit()
        _clear_cookie(response)
        # Cookie temizliğinin istemciye ulaşması için yanıtı doğrudan döndür.
        resp = Response(status_code=status.HTTP_401_UNAUTHORIZED,
                        content='{"detail":"Oturum süresi doldu, tekrar giriş yapın"}',
                        media_type="application/json")
        _clear_cookie(resp)
        return resp
    db.commit()
    _set_cookie(response, raw)
    return _token_response(db, user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    db: DbSession,
    fg_refresh: Annotated[str | None, Cookie()] = None,
):
    if fg_refresh:
        user_id = service.revoke_token(db, fg_refresh)
        if user_id:
            record(db, "auth.logout", user_id=user_id, ip_address=client_ip(request))
        db.commit()
    resp = Response(status_code=status.HTTP_204_NO_CONTENT)
    _clear_cookie(resp)
    return resp


@router.get("/me", response_model=MeResponse)
def me(user: CurrentUser, db: DbSession):
    return MeResponse(
        user=UserOut(
            id=user.id,
            email=user.email,
            full_name=user.full_name,
            mfa_enabled=bool(user.mfa_enabled),
        ),
        organizations=service.user_organizations(db, user.id),
    )


@router.post("/mfa/setup", response_model=MfaSetupOut)
def mfa_setup(user: CurrentUser, request: Request, db: DbSession) -> MfaSetupOut:
    """Kullanıcı için yeni bir RFC 6238 TOTP gizli anahtarı üretir (henüz etkinleştirmez)."""
    secret = user.mfa_secret if (user.mfa_secret and not user.mfa_enabled) else generate_totp_secret()
    user.mfa_secret = secret
    record(db, "auth.mfa_setup", user_id=user.id, target_type="user", target_id=user.id, ip_address=client_ip(request))
    db.commit()
    return MfaSetupOut(
        secret=secret,
        otpauth_uri=build_otpauth_uri(secret, user.email),
        mfa_enabled=bool(user.mfa_enabled),
    )


@router.post("/mfa/enable", response_model=UserOut)
def mfa_enable(body: MfaCodeRequest, user: CurrentUser, request: Request, db: DbSession) -> UserOut:
    """Doğrulama kodunu kontrol ederek kullanıcı hesabında TOTP MFA'yı zorunlu hale getirir."""
    if not user.mfa_secret:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Önce /auth/mfa/setup çağrılmalıdır")
    if not verify_totp(user.mfa_secret, body.code):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Geçersiz TOTP doğrulama kodu")
    user.mfa_enabled = True
    record(db, "auth.mfa_enabled", user_id=user.id, target_type="user", target_id=user.id, ip_address=client_ip(request))
    db.commit()
    return UserOut(id=user.id, email=user.email, full_name=user.full_name, mfa_enabled=True)


@router.post("/mfa/disable", response_model=UserOut)
def mfa_disable(body: MfaCodeRequest, user: CurrentUser, request: Request, db: DbSession) -> UserOut:
    """Geçerli TOTP kodu doğrulamasıyla MFA'yı devre dışı bırakır."""
    if not user.mfa_enabled or not user.mfa_secret:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "MFA zaten devre dışı")
    if not verify_totp(user.mfa_secret, body.code):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Geçersiz TOTP doğrulama kodu")
    user.mfa_enabled = False
    user.mfa_secret = None
    record(db, "auth.mfa_disabled", user_id=user.id, target_type="user", target_id=user.id, ip_address=client_ip(request))
    db.commit()
    return UserOut(id=user.id, email=user.email, full_name=user.full_name, mfa_enabled=False)


@router.get("/sso-config")
def get_sso_config() -> dict[str, object]:
    """Kurumsal kimlik doğrulama yeteneklerini (Yerel Argon2id, RFC 6238 TOTP, LDAP/AD ve OIDC SSO) döndürür."""
    s = get_settings()
    ldap_enabled = bool(s.ldap_server_url and s.ldap_base_dn)
    oidc_enabled = bool(s.oidc_issuer_url and s.oidc_client_id)
    return {
        "local_auth_enabled": True,
        "totp_mfa_supported": True,
        "ldap_enabled": ldap_enabled,
        "ldap_server_url": s.ldap_server_url if ldap_enabled else None,
        "oidc_enabled": oidc_enabled,
        "oidc_issuer_url": s.oidc_issuer_url if oidc_enabled else None,
        "oidc_provider_name": s.oidc_provider_name if oidc_enabled else None,
    }

