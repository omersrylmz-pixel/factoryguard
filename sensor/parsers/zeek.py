"""Zeek log okuyucu.

Zeek iki formatta log yazabilir:
  * JSON (LogAscii::use_json=T) — satır başına bir JSON nesnesi
  * TSV (varsayılan) — '#fields' başlığıyla sekmeyle ayrılmış

Bu modül yalnızca okur; hiçbir ağ işlemi yapmaz.
"""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

log = logging.getLogger(__name__)

SUPPORTED_LOGS = ("conn", "dns", "dhcp", "modbus", "dnp3", "s7comm")


def _parse_tsv_value(value: str, unset: str, empty: str):
    if value == unset:
        return None
    if value == empty:
        return ""
    return value


@dataclass
class ZeekHeader:
    separator: str = "\t"
    unset: str = "-"
    empty: str = "(empty)"
    fields: list[str] | None = None
    types: list[str] | None = None


def parse_zeek_line(line: str, header: ZeekHeader) -> dict | None:
    line = line.rstrip("\r\n")
    if not line:
        return None
    if line.startswith("#"):
        if line.startswith("#separator "):
            separator = line.split(" ", 1)[1].encode().decode("unicode_escape")
            if separator:
                header.separator = separator
                header.fields = header.types = None
            return None
        key, sep, value = line.partition(header.separator)
        if sep and key == "#unset_field":
            header.unset = value
        elif sep and key == "#empty_field":
            header.empty = value
        elif sep and key == "#fields":
            header.fields = value.split(header.separator)
        elif sep and key == "#types":
            header.types = value.split(header.separator)
        return None
    if line.lstrip().startswith("{"):
        record = json.loads(line)
        return record if isinstance(record, dict) else None
    if header.fields is None:
        raise ValueError("başlıksız TSV satırı")
    values = line.split(header.separator)
    if len(values) != len(header.fields):
        raise ValueError("TSV alan sayısı uyumsuz")
    record = {}
    for index, (key, value) in enumerate(zip(header.fields, values)):
        value = _parse_tsv_value(value, header.unset, header.empty)
        kind = header.types[index] if header.types and index < len(header.types) else ""
        if value not in (None, ""):
            try:
                if kind in ("count", "port", "int"):
                    value = int(value)
                elif kind in ("time", "interval", "double"):
                    value = float(value)
                elif kind.startswith(("set[", "vector[")):
                    value = value.split(",")
            except ValueError:
                pass
        record[key] = value
    return record


def read_zeek_log(path: Path) -> Iterator[dict]:
    """Return complete Zeek records and report malformed rows."""
    path = Path(path)
    header = ZeekHeader()
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for lineno, raw in enumerate(fh, 1):
            try:
                record = parse_zeek_line(raw, header)
            except ValueError as exc:
                log.warning("%s:%d bozuk Zeek satırı atlandı: %s", path.name, lineno, exc)
                continue
            if record is not None:
                yield record


def discover_logs(log_dir: Path) -> dict[str, Path]:
    """Dizindeki desteklenen Zeek loglarını bulur (conn.log veya conn.json)."""
    found: dict[str, Path] = {}
    for name in SUPPORTED_LOGS:
        for ext in (".log", ".json"):
            p = Path(log_dir) / f"{name}{ext}"
            if p.exists():
                found[name] = p
                break
    return found
