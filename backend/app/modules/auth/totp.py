"""RFC 6238 TOTP (Time-Based One-Time Password) çok faktörlü kimlik doğrulama — sıfır dış bağımlılık."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
import urllib.parse


def generate_totp_secret(num_bytes: int = 20) -> str:
    """Base32 kodlu (dolgusuz) 160-bit kriptografik TOTP gizli anahtarı üretir."""
    raw = secrets.token_bytes(num_bytes)
    return base64.b32encode(raw).decode("ascii").rstrip("=")


def _decode_b32(secret: str) -> bytes:
    cleaned = secret.strip().upper().replace(" ", "")
    pad = (-len(cleaned)) % 8
    return base64.b32decode(cleaned + ("=" * pad), casefold=True)


def totp_code(secret: str, timestamp: float | None = None, step: int = 30, digits: int = 6) -> str:
    """Belirtilen zaman damgası için 6 haneli RFC 6238 TOTP kodu üretir."""
    ts = int(time.time() if timestamp is None else timestamp)
    counter = ts // step
    key = _decode_b32(secret)
    digest = hmac.new(key, struct.pack("!Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    binary = struct.unpack("!I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(binary % (10**digits)).zfill(digits)


def verify_totp(secret: str | None, code: str | None, *, timestamp: float | None = None, window: int = 1) -> bool:
    """Kullanıcının girdiği 6 haneli TOTP kodunu ±`window` adım (varsayılan ±30 sn) toleransla doğrular."""
    if not secret or not code:
        return False
    cleaned = code.strip().replace(" ", "")
    if len(cleaned) != 6 or not cleaned.isdigit():
        return False
    ts = time.time() if timestamp is None else timestamp
    for delta in range(-window, window + 1):
        candidate = totp_code(secret, timestamp=ts + delta * 30)
        if hmac.compare_digest(candidate, cleaned):
            return True
    return False


def build_otpauth_uri(secret: str, email: str, issuer: str = "FactoryGuard Lite") -> str:
    label = urllib.parse.quote(f"{issuer}:{email}")
    params = urllib.parse.urlencode({"secret": secret, "issuer": issuer, "algorithm": "SHA1", "digits": "6", "period": "30"})
    return f"otpauth://totp/{label}?{params}"
