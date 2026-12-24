"""Sensör HTTP veri aktarıcısı (exporter) — dış bağımlılıksız (stdlib urllib).

Görevleri:
1. Normalize edilmiş gözlemleri (`POST /api/v1/ingest/observations`) ve iletişimleri
   (`POST /api/v1/ingest/communications`) `X-Sensor-Token` başlığıyla backend'e göndermek.
2. Periyodik veya tek seferlik heartbeat (`POST /api/v1/sensors/heartbeat`) göndermek.
3. Ağ ve HTTP hatalarını yakalayıp anlaşılır şekilde loglamak.
"""
from __future__ import annotations

import json
import hashlib
import http.client
import socket
import time
import urllib.error
import urllib.request
from functools import partial
from ssl import SSLContext
from typing import Any, Callable

from sensor.delivery import retry_after_seconds

TransportFn = Callable[[str, dict[str, Any] | None, dict[str, str], float], dict[str, Any]]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _default_transport(
    url: str,
    payload: dict[str, Any] | None,
    headers: dict[str, str],
    timeout: float,
    *,
    context: SSLContext | None = None,
) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else b"{}"
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    handlers = [_NoRedirect()]
    if context is not None:
        handlers.extend((urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=context)))
    with urllib.request.build_opener(*handlers).open(req, timeout=timeout) as resp:
        body = resp.read().decode("utf-8")
        return json.loads(body) if body else {}


class SensorExportError(RuntimeError):
    """A classified error containing no response body or credential."""

    def __init__(self, category: str, *, retry_after=None, permanent=False, auth=False):
        super().__init__(category)
        self.category = category
        self.retry_after = retry_after
        self.permanent = permanent
        self.auth = auth


class SensorExporter:
    def __init__(
        self,
        api_base_url: str,
        sensor_token: str,
        timeout: float = 10.0,
        transport: TransportFn | None = None,
        *,
        tls: SSLContext | None = None,
    ) -> None:
        if not sensor_token or not sensor_token.startswith("fg_snr_"):
            raise ValueError("Geçerli bir sensör anahtarı (fg_snr_...) gerekli")
        self.api_base_url = api_base_url.rstrip("/")
        self.sensor_token = sensor_token
        self.timeout = timeout
        self._transport = transport or partial(_default_transport, context=tls)

    def destination_binding(self) -> str:
        return hashlib.sha256(f"{self.api_base_url}\n{self.sensor_token}".encode()).hexdigest()

    def _post(self, path: str, payload: dict[str, Any] | None = None, sensor_id=None) -> dict[str, Any]:
        url = f"{self.api_base_url}{path}"
        headers = {"X-Sensor-Token": self.sensor_token}
        if sensor_id is not None:
            headers["X-Expected-Sensor-Id"] = sensor_id
        try:
            result = self._transport(url, payload, headers, self.timeout)
        except urllib.error.HTTPError as exc:
            retry = retry_after_seconds(exc.headers.get("Retry-After") if exc.headers else None)
            code = exc.headers.get("X-FactoryGuard-Error") if exc.headers else None
            exc.close()
            if exc.code in (401, 403):
                category = code if code in ("sensor_revoked", "sensor_identity_mismatch") else "invalid_credentials"
                raise SensorExportError(category, auth=True) from None
            if exc.code == 429:
                raise SensorExportError("rate_limited", retry_after=retry) from None
            if exc.code in (400, 409, 413, 415, 422):
                category = "batch_conflict" if exc.code == 409 else "schema_rejected"
                raise SensorExportError(category, permanent=True) from None
            category = "connection_timeout" if exc.code in (408, 504) else "server_error" if exc.code >= 500 else "endpoint_error"
            raise SensorExportError(category, retry_after=retry) from None
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as exc:
            cause = exc.reason if isinstance(exc, urllib.error.URLError) else exc
            raise SensorExportError("connection_timeout" if isinstance(cause, (TimeoutError, socket.timeout))
                                    else "backend_unreachable") from None
        except (ValueError, UnicodeError):
            raise SensorExportError("receipt_invalid") from None
        if not isinstance(result, dict):
            raise SensorExportError("receipt_invalid")
        return result

    def send_heartbeat(self, version: str = "0.1.0", *, queue_health=None, sensor_id=None) -> dict[str, Any]:
        body = {"version": version}
        if queue_health is not None:
            body["queue_health"] = queue_health
        return self._post("/api/v1/sensors/heartbeat", body, sensor_id=sensor_id)

    def export_normalized_bundle(
        self, bundle: dict[str, Any], *, sensor_id=None, require_receipt=False, chunk_interval=0,
    ) -> dict[str, Any]:
        """`sensor.cli.run` çıktısını (observations + communications) backend'e aktarır."""
        obs = bundle.get("observations") or []
        comms = bundle.get("communications") or []
        obs_result: dict[str, Any] | None = None
        comm_result: dict[str, Any] | None = None
        identity = {"capture_source": bundle.get("capture_source", "unknown")}
        for field in ("input_method", "sensor_processed_at"):
            if bundle.get(field) is not None:
                identity[field] = bundle[field]
        if bundle.get("capture_id"):
            identity["capture_id"] = bundle["capture_id"]
        if bundle.get("batch_id") and (obs or comms):
            responses = []
            for index in range(max((len(obs) + 999) // 1000, (len(comms) + 1999) // 2000)):
                if index and chunk_interval:
                    time.sleep(chunk_interval)
                body = {
                    **identity,
                    "batch_id": f"{bundle['batch_id']}:{index}",
                    "observations": obs[index * 1000:(index + 1) * 1000],
                    "communications": comms[index * 2000:(index + 1) * 2000],
                }
                response = self._post("/api/v1/ingest/batches", body, sensor_id=sensor_id)
                if require_receipt:
                    if (response.get("receipt_batch_id") != body["batch_id"]
                            or sensor_id is not None and response.get("receipt_sensor_id") != sensor_id):
                        raise SensorExportError("receipt_invalid")
                    for key in ("observations", "communications"):
                        stats = response.get(key)
                        if body[key] and (not isinstance(stats, dict) or stats.get("received") != len(body[key])):
                            raise SensorExportError("receipt_invalid")
                responses.append(response)
            return responses[0] if len(responses) == 1 else {"batches": responses}

        if obs:
            obs_result = self._post("/api/v1/ingest/observations", {
                "observations": obs, **identity,
            })
        if comms:
            comm_result = self._post("/api/v1/ingest/communications", {
                "communications": comms, **identity,
            })
        if not obs and not comms:
            self.send_heartbeat()

        return {
            "observations": obs_result,
            "communications": comm_result,
        }
