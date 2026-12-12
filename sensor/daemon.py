"""Sürekli çalışan pasif sensör izleme servisi (daemon).

Görevleri:
1. Canlı Zeek log dizinini (`conn.log`, `modbus.log`, `dnp3.log`, `s7comm.log`, `dns.log`, `dhcp.log`)
   veya gelen `.pcap`/`.pcapng` spool dizinini periyodik olarak taramak.
2. Dosya içerik özeti (SHA-256) değiştiğinde otomatik normalize edip `SensorExporter` ile backend'e aktarmak.
3. Yeni trafik olmasa bile her döngüde `send_heartbeat()` çağırarak sensör sağlık durumunu canlı tutmak.
4. Geçici ağ/HTTP hatalarında çökmek yerine loglayıp bir sonraki döngüde yeniden denemek.
5. Saha ağına **0 paket** göndermek (yalnızca diskteki Zeek loglarını / PCAP dosyalarını okur).
"""
from __future__ import annotations

import hashlib
import logging
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from sensor.exporter.http_exporter import SensorExporter, SensorExportError
from sensor.parsers.pcap_binary import parse_pcap_bytes
from sensor.parsers.zeek import discover_logs

log = logging.getLogger(__name__)


def _hash_files(paths: list[Path]) -> str:
    h = hashlib.sha256()
    for p in sorted(paths):
        h.update(p.name.encode("utf-8"))
        try:
            h.update(p.read_bytes())
        except OSError:
            continue
    return h.hexdigest()


@dataclass
class SensorWatchDaemon:
    sensor_id: str
    exporter: SensorExporter
    zeek_runner: Callable[[Path, str], dict[str, Any]]
    logs_dir: Path | None = None
    pcap_spool_dir: Path | None = None
    interval_seconds: float = 15.0
    version: str = "0.2.0"
    _last_zeek_digest: str | None = field(default=None, init=False, repr=False)
    _processed_pcaps: dict[str, str] = field(default_factory=dict, init=False, repr=False)

    def run_cycle(self) -> dict[str, Any]:
        """Tek bir izleme/aktarım döngüsü çalıştırır ve özet istatistik döndürür."""
        summary: dict[str, Any] = {
            "zeek_exported": False,
            "pcaps_exported": 0,
            "heartbeat_sent": False,
            "errors": [],
        }

        exported_any = False

        # 1. Zeek log dizini kontrolü
        if self.logs_dir and self.logs_dir.exists():
            discovered = discover_logs(self.logs_dir)
            if "conn" in discovered:
                digest = _hash_files(list(discovered.values()))
                if digest != self._last_zeek_digest:
                    try:
                        bundle = self.zeek_runner(self.logs_dir, self.sensor_id)
                        self.exporter.export_normalized_bundle(bundle)
                        self._last_zeek_digest = digest
                        summary["zeek_exported"] = True
                        exported_any = True
                        log.info("Zeek log paketi aktarıldı: %s", bundle.get("stats"))
                    except (SensorExportError, OSError, ValueError) as exc:
                        log.warning("Zeek log aktarımı başarısız (sonraki döngüde denenecek): %s", exc)
                        summary["errors"].append(str(exc))

        # 2. PCAP spool dizini kontrolü
        if self.pcap_spool_dir and self.pcap_spool_dir.exists():
            pcap_files = sorted(
                p
                for p in self.pcap_spool_dir.iterdir()
                if p.is_file() and p.suffix.lower() in (".pcap", ".pcapng")
            )
            for pcap_path in pcap_files:
                try:
                    raw = pcap_path.read_bytes()
                except OSError as exc:
                    summary["errors"].append(str(exc))
                    continue
                digest = hashlib.sha256(raw).hexdigest()
                if self._processed_pcaps.get(pcap_path.name) == digest:
                    continue
                try:
                    bundle = parse_pcap_bytes(raw, sensor_id=self.sensor_id)
                    self.exporter.export_normalized_bundle(bundle)
                    self._processed_pcaps[pcap_path.name] = digest
                    summary["pcaps_exported"] += 1
                    exported_any = True
                    log.info("PCAP spool dosyası aktarıldı (%s): %s", pcap_path.name, bundle.get("stats"))
                except (SensorExportError, ValueError) as exc:
                    log.warning("PCAP spool aktarımı başarısız (%s): %s", pcap_path.name, exc)
                    summary["errors"].append(f"{pcap_path.name}: {exc}")

        # 3. Veri değişmediyse bile sensör sağlık durumunu korumak için heartbeat gönder
        if not exported_any:
            try:
                self.exporter.send_heartbeat(version=self.version)
                summary["heartbeat_sent"] = True
            except SensorExportError as exc:
                log.warning("Sensör heartbeat gönderilemedi: %s", exc)
                summary["errors"].append(str(exc))

        return summary

    def serve_forever(self, max_cycles: int | None = None) -> None:
        """Servis durdurulana (veya `max_cycles` dolana) kadar periyodik izleme döngüsünü çalıştırır."""
        cycles = 0
        log.info(
            "FactoryGuard pasif sensör servisi başlatıldı (sensor_id=%s, interval=%.1fs)",
            self.sensor_id,
            self.interval_seconds,
        )
        while True:
            self.run_cycle()
            cycles += 1
            if max_cycles is not None and cycles >= max_cycles:
                break
            time.sleep(self.interval_seconds)
