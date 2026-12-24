"""Validated managed-service configuration. Secrets are loaded separately."""
from __future__ import annotations

import json
import ipaddress
import os
import re
import stat
from dataclasses import dataclass
from math import isfinite
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import urlsplit
from uuid import UUID

from sensor.delivery import DeliveryLimits

if TYPE_CHECKING:
    import ssl


class ConfigError(ValueError):
    """Fixed configuration error code safe for display."""


def protected_file(path: Path) -> None:
    mode = path.lstat().st_mode
    if not stat.S_ISREG(mode) or os.name == "posix" and mode & 0o027:
        raise ConfigError("protected_file_required")


def backend_origin(value: str, allow_loopback_http: bool = False) -> str:
    try:
        if not isinstance(value, str) or any(char.isspace() or ord(char) < 32 for char in value) or "\\" in value:
            raise ValueError()
        address = urlsplit(value)
        if (address.username is not None or not address.hostname or address.query or address.fragment
                or address.port == 0 or "?" in value or "#" in value):
            raise ValueError()
        host = address.hostname
        try:
            ipaddress.ip_address(host)
        except ValueError:
            labels = host.rstrip(".").encode("idna").decode("ascii").split(".")
            if not all(re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?", label) for label in labels):
                raise ValueError() from None
        if address.scheme != "https" and not (
            address.scheme == "http" and allow_loopback_http and address.hostname in ("localhost", "127.0.0.1", "::1")
        ):
            raise ValueError()
    except (ValueError, TypeError, UnicodeError):
        raise ConfigError("invalid_backend_url") from None
    return value.rstrip("/")


def tls_context(ca_file: Path | None = None) -> ssl.SSLContext:
    import ssl

    context = ssl.create_default_context()
    if ca_file is not None:
        context.load_verify_locations(cafile=str(ca_file))
    return context


def token_file(explicit: Path | None = None) -> Path | None:
    directory = os.environ.get("CREDENTIALS_DIRECTORY")
    return explicit if explicit is not None else Path(directory) / "sensor-token" if directory else None


def load_token(path: Path | None) -> str:
    if path is None:
        raise ConfigError("credential_missing")
    try:
        protected_file(path)
        if os.name == "posix" and path.stat().st_mode & 0o077:
            raise ConfigError("credential_permissions")
        with path.open(encoding="utf-8") as stream:
            value = stream.read(1025).strip()
    except (OSError, UnicodeError):
        raise ConfigError("credential_unreadable") from None
    if not value.startswith("fg_snr_") or len(value) <= 7 or len(value) > 256 or any(char.isspace() for char in value):
        raise ConfigError("credential_invalid")
    return value


@dataclass(frozen=True)
class InstallationConfig:
    profile: str
    sensor_id: str
    api_url: str
    checkpoint: Path
    logs: Path | None
    spool: Path | None
    ca_file: Path | None
    interval: float
    limits: DeliveryLimits


def read_config(path: Path) -> dict:
    protected_file(path)
    with path.open(encoding="utf-8") as stream:
        body = stream.read(32769)
    if len(body) > 32768:
        raise ConfigError("config_invalid")
    try:
        raw = json.loads(body)
    except ValueError:
        raise ConfigError("config_invalid") from None
    allowed = {"schema_version", "profile", "sensor_id", "api_url", "checkpoint", "logs", "spool", "ca_file",
               "interval_seconds", "limits", "allow_loopback_http"}
    if not isinstance(raw, dict) or raw.get("schema_version") != 1 or raw.keys() - allowed:
        raise ConfigError("config_invalid")
    return raw


def configured_path(raw: dict, name: str) -> Path | None:
    value = raw.get(name)
    if value is None:
        return None
    if not isinstance(value, str) or not Path(value).is_absolute() or "\x00" in value:
        raise ConfigError("absolute_path_required")
    return Path(value)


def queue_limits(raw: dict) -> DeliveryLimits:
    values = raw.get("limits", {})
    defaults = DeliveryLimits()
    if not isinstance(values, dict) or values.keys() - DeliveryLimits.__dataclass_fields__.keys():
        raise ConfigError("invalid_queue_limits")
    for name, value in values.items():
        kind = type(getattr(defaults, name))
        if isinstance(value, bool) or not isinstance(value, (int, float) if kind is float else int):
            raise ConfigError("invalid_queue_limits")
    try:
        return DeliveryLimits(**values)
    except (ValueError, OverflowError):
        raise ConfigError("invalid_queue_limits") from None


def service_identity(raw: dict) -> tuple[str, float]:
    try:
        sensor_id = str(UUID(raw["sensor_id"]))
        interval = raw.get("interval_seconds", 15)
        if isinstance(interval, bool) or not isinstance(interval, (int, float)) or not isfinite(interval) or interval <= 0:
            raise ValueError()
    except (KeyError, ValueError, TypeError, AttributeError, OverflowError):
        raise ConfigError("invalid_identity_or_interval") from None
    return sensor_id, interval


def parse_config(raw: dict) -> InstallationConfig:
    profile = raw.get("profile")
    if profile not in ("live_zeek", "archive"):
        raise ConfigError("invalid_profile")
    sensor_id, interval = service_identity(raw)
    logs, spool, ca_file = (configured_path(raw, name) for name in ("logs", "spool", "ca_file"))
    if profile == "live_zeek" and (logs is None or spool is not None) or profile == "archive" and (spool is None or logs is not None):
        raise ConfigError("profile_source_mismatch")
    checkpoint = configured_path(raw, "checkpoint") or Path("/var/lib/factoryguard-sensor/checkpoints.sqlite3")
    return InstallationConfig(profile, sensor_id, backend_origin(raw.get("api_url"), raw.get("allow_loopback_http") is True),
                              checkpoint, logs, spool, ca_file, interval, queue_limits(raw))
