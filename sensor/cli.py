"""FactoryGuard sensör CLI.

Kullanım:
  python -m sensor.cli normalize --logs <zeek_log_dizini> --sensor-id sensor-001 --out out.json
  python -m sensor.cli doctor --config /etc/factoryguard/sensor.json --json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
from math import isfinite
import os
import sys
from pathlib import Path
from uuid import UUID

from sensor import SENSOR_VERSION
from sensor.delivery import CollectionPaused, DeliveryLimits
from sensor.normalizer.normalize import Normalizer
from sensor.parsers.zeek import discover_logs, read_zeek_log

# Sıra önemli: DNS hostname eşlemesi cihazlar oluştuktan sonra yapılır.
ORDER = ("conn", "dhcp", "modbus", "dnp3", "s7comm", "dns")


def run(log_dir: Path, sensor_id: str, *, track_sessions: bool = False) -> dict:
    logs = discover_logs(log_dir)
    if "conn" not in logs:
        raise FileNotFoundError(f"{log_dir} içinde conn.log bulunamadı")
    n = Normalizer(sensor_id, stream_key=str(log_dir.resolve()) if track_sessions else None)
    for name in ORDER:
        if name in logs:
            handler = getattr(n, f"add_{name}")
            for ordinal, rec in enumerate(read_zeek_log(logs[name])):
                if name == "conn" and track_sessions:
                    n.add_conn(rec, position=f"{logs[name].name}:{ordinal}")
                else:
                    handler(rec)
    return {
        "sensor_id": sensor_id,
        "schema_version": "0.1",
        "logs_used": sorted(logs),
        "observations": n.observations(),
        "communications": n.communications(),
        "stats": {"devices": len(n.devices), "communications": len(n.comms), "rejected_records": n.rejected},
    }


def main(argv=None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    p = argparse.ArgumentParser(prog="factoryguard-sensor")
    p.add_argument("--version", action="version", version=SENSOR_VERSION)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("version", help="Sensör sürümünü göster")
    pairing = sub.add_parser("pair", help="Yönetilen sensörü güvenli şekilde eşleştir veya anahtarını yenile")
    pairing.add_argument("--config", type=Path, default=Path("/etc/factoryguard/sensor.json"))
    pairing.add_argument("--credential-file", type=Path, default=Path("/etc/factoryguard/sensor.token"))
    pairing.add_argument("--api-url")
    pairing_input = pairing.add_mutually_exclusive_group()
    pairing_input.add_argument("--code-file", type=Path)
    pairing_input.add_argument("--stdin", action="store_true")
    pairing_input.add_argument("--resume", action="store_true")
    for command, label in (("doctor", "Kurulum ön kontrolü"), ("serve", "Yönetilen sensör servisi")):
        managed = sub.add_parser(command, help=label)
        managed.add_argument("--config", type=Path, default=Path("/etc/factoryguard/sensor.json"))
        managed.add_argument("--credential-file", type=Path)
        if command == "doctor":
            managed.add_argument("--json", action="store_true")
            managed.add_argument("--check-backend", action="store_true", help="Yapılandırılmış backend'e kimliksiz HTTPS kontrolü")

    s = sub.add_parser("normalize", help="Zeek loglarını normalize JSON'a çevir")
    s.add_argument("--logs", required=True, type=Path)
    s.add_argument("--sensor-id", required=True)
    s.add_argument("--out", type=Path)

    e = sub.add_parser("export", help="Zeek loglarını normalize edip Backend API'ye aktar")
    e.add_argument("--logs", required=True, type=Path)
    e.add_argument("--sensor-id", required=True)
    e.add_argument("--api-url", default=os.environ.get("FG_API_URL", "http://127.0.0.1:8000"))
    e.add_argument("--token", default=os.environ.get("FG_SENSOR_TOKEN"), help=argparse.SUPPRESS)

    w = sub.add_parser("watch", help="Sürekli çalışan pasif SPAN sensör izleme ve aktarım servisi")
    w.add_argument("--logs", type=Path, help="İzlenecek Zeek log dizini")
    w.add_argument("--pcap-spool", type=Path, help="İzlenecek PCAP/PCAPNG spool dizini")
    w.add_argument("--sensor-id", required=True)
    w.add_argument("--server-sensor-id", default=os.environ.get("FG_SENSOR_SERVER_ID"),
                   help="Eski yerel takma ad kullanılıyorsa kayıtlı sunucu sensör UUID'si")
    w.add_argument("--api-url", default=os.environ.get("FG_API_URL", "http://127.0.0.1:8000"))
    w.add_argument("--token", default=os.environ.get("FG_SENSOR_TOKEN"), help=argparse.SUPPRESS)
    w.add_argument("--interval", type=float, default=15.0, help="Tarama ve heartbeat aralığı (saniye)")
    w.add_argument("--checkpoint", type=Path, default=os.environ.get("FG_SENSOR_CHECKPOINT_PATH"))
    w.add_argument("--once", action="store_true", help="Tek bir döngü çalıştırıp çık (cron/test için)")
    w.add_argument("--resume-delivery", action="store_true", help="Kimlik sorunu giderildikten sonra teslim beklemesini kaldır")
    defaults = DeliveryLimits()
    for name in (
        "queue_bytes", "queue_batches", "min_disk_free", "age_warning_seconds",
        "retry_min_seconds", "retry_max_seconds", "quarantine_bytes", "quarantine_batches", "send_interval_seconds",
    ):
        default = getattr(defaults, name)
        w.add_argument("--" + name.replace("_", "-"), type=type(default),
                       default=os.environ.get("FG_SENSOR_" + name.upper(), default))

    a = p.parse_args(argv)
    if a.cmd == "version":
        print(SENSOR_VERSION)
        return 0
    if a.cmd == "pair":
        import sqlite3
        from sensor.config import ConfigError
        from sensor.pairing import pair, read_pairing_code
        try:
            result = pair(a.config, a.credential_file, api_url=a.api_url, resume=a.resume,
                          code_input=lambda: read_pairing_code(a.code_file, a.stdin))
        except (ConfigError, CollectionPaused) as exc:
            logging.error("Sensor pairing stopped (%s)", exc)
            return 2
        except (OSError, TypeError, ValueError, KeyError, EOFError, sqlite3.Error):
            logging.error("Sensor pairing could not finish. Check local files and resume a pending pairing.")
            return 2
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    if a.cmd == "doctor":
        from sensor.doctor import run_doctor
        result = run_doctor(a.config, a.credential_file, a.check_backend)
        if a.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            print(f"FactoryGuard {SENSOR_VERSION} · {result['overall_status']}")
            for check in result["checks"]:
                print(f"[{check['status']}] {check['id']} · {check['message']}")
                if check["status"] == "fail" and check["remediation"]:
                    print(f"  {check['remediation']}")
        return 2 if result["blocking_errors"] else 0
    if a.cmd == "serve":
        from sensor.config import ConfigError, load_token, parse_config, read_config, tls_context, token_file
        from sensor.daemon import SensorWatchDaemon
        from sensor.exporter.http_exporter import SensorExporter
        try:
            config = parse_config(read_config(a.config))
            exporter = SensorExporter(config.api_url, load_token(token_file(a.credential_file)),
                                      tls=tls_context(config.ca_file))
            watch = SensorWatchDaemon(config.sensor_id, exporter, logs_dir=config.logs, pcap_spool_dir=config.spool,
                                      interval_seconds=config.interval, checkpoint_path=config.checkpoint,
                                      limits=config.limits, archive_only=config.profile == "archive")
            watch.serve_forever()
        except (ConfigError, CollectionPaused) as exc:
            logging.error("Managed sensor setup failed (%s)", exc)
            return 2
        except (OSError, ValueError, UnicodeError):
            logging.error("Managed sensor could not load configuration, credentials or TLS trust")
            return 2
        return 0
    if a.cmd == "watch":
        from sensor.daemon import SensorWatchDaemon
        from sensor.exporter.http_exporter import SensorExporter
        if not a.token:
            logging.error("--token veya FG_SENSOR_TOKEN ortam değişkeni gerekli")
            return 2
        if not a.logs and not a.pcap_spool:
            logging.error("En az bir kaynak belirtilmeli: --logs veya --pcap-spool")
            return 2
        try:
            expected_sensor_id = str(UUID(a.server_sensor_id or a.sensor_id))
            limits = DeliveryLimits(**{name: getattr(a, name) for name in DeliveryLimits.__dataclass_fields__})
            if not isfinite(a.interval) or a.interval <= 0:
                raise ValueError("interval")
            exporter = SensorExporter(api_base_url=a.api_url, sensor_token=a.token)
            daemon = SensorWatchDaemon(a.sensor_id, exporter, logs_dir=a.logs, pcap_spool_dir=a.pcap_spool,
                                       checkpoint_path=a.checkpoint, interval_seconds=a.interval, limits=limits,
                                       expected_sensor_id=expected_sensor_id)
        except ValueError:
            logging.error("watch, kayıtlı sensör UUID'si, geçerli sensör anahtarı ve pozitif ayarlar gerektirir")
            return 2
        except CollectionPaused as exc:
            logging.error("Sensör checkpoint açılmadı: %s", exc)
            return 2
        try:
            if a.resume_delivery:
                daemon.resume_delivery()
            if a.once:
                summary = daemon.run_cycle()
                sys.stdout.write(json.dumps(summary, ensure_ascii=False, indent=2) + "\n")
            else:
                daemon.serve_forever()
        except CollectionPaused as exc:
            logging.error("Sensör checkpoint kullanılamıyor: %s", exc)
            return 2
        return 0

    result = run(a.logs, a.sensor_id, track_sessions=a.cmd == "export")
    if a.cmd == "normalize":
        text = json.dumps(result, ensure_ascii=False, indent=2)
        if a.out:
            a.out.write_text(text, encoding="utf-8")
            logging.info("Yazıldı: %s  %s", a.out, result["stats"])
        else:
            sys.stdout.write(text + "\n")
        return 0

    if not a.token:
        logging.error("--token veya FG_SENSOR_TOKEN ortam değişkeni gerekli")
        return 2
    from sensor.exporter.http_exporter import SensorExporter
    exporter = SensorExporter(api_base_url=a.api_url, sensor_token=a.token)
    result["capture_source"] = "historical"
    result["input_method"] = "archive_export"
    result["capture_id"] = hashlib.sha256(str(a.logs.resolve()).encode()).hexdigest()
    result["batch_id"] = hashlib.sha256(json.dumps(result, sort_keys=True).encode()).hexdigest()
    resp = exporter.export_normalized_bundle(result)
    sys.stdout.write(json.dumps(resp, ensure_ascii=False, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
