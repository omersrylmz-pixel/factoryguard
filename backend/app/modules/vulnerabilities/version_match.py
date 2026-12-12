"""Endüstriyel firmware sürüm ve sürüm aralığı (semver / wildcard) eşleştirici.

Desteklenen `version_exact` / kural ifadeleri:
- Tam eşleşme: `"2.9.2"`, `"v2.9.2"`, `"V4.5.1"`
- Wildcard: `"*"`, `"2.9.*"`, `"2.9.x"`
- Karşılaştırma ve aralık: `"<2.9.4"`, `"<=4.5.0"`, `">=2.0.0,<2.9.4"`, `">1.0,<=1.8.3"`
- Çoklu seçenek (`||` veya `;`): `"2.9.1 || 2.9.2"`
"""
from __future__ import annotations

import re

_NUM_RE = re.compile(r"\d+")


def _parse_version_tuple(raw: str) -> tuple[int, ...] | None:
    cleaned = raw.strip().lower().lstrip("v")
    nums = [int(m) for m in _NUM_RE.findall(cleaned)]
    return tuple(nums) if nums else None


def _pad_pair(a: tuple[int, ...], b: tuple[int, ...]) -> tuple[tuple[int, ...], tuple[int, ...]]:
    n = max(len(a), len(b))
    return a + (0,) * (n - len(a)), b + (0,) * (n - len(b))


def _match_single_clause(fw: str, clause: str) -> bool:
    c = clause.strip().lower()
    if not c:
        return False
    if c == "*":
        return True

    fw_clean = fw.strip().lower().lstrip("v")

    # Wildcard: 2.9.* or 2.9.x
    if c.endswith((".*", ".x")):
        prefix = c[:-2].lstrip("v")
        return fw_clean == prefix or fw_clean.startswith(prefix + ".")

    # Comparison operators: <=, >=, <, >, ==, =
    for op in ("<=", ">=", "==", "<", ">", "="):
        if c.startswith(op):
            rhs_str = c[len(op) :].strip()
            lhs_t = _parse_version_tuple(fw_clean)
            rhs_t = _parse_version_tuple(rhs_str)
            if lhs_t is None or rhs_t is None:
                return fw_clean == rhs_str.lstrip("v") if op in ("=", "==") else False
            la, rb = _pad_pair(lhs_t, rhs_t)
            if op == "<=":
                return la <= rb
            if op == ">=":
                return la >= rb
            if op == "<":
                return la < rb
            if op == ">":
                return la > rb
            return la == rb

    # Exact string match (ignoring leading 'v')
    if fw_clean == c.lstrip("v"):
        return True

    return False


def matches_firmware_version(asset_firmware: str | None, catalog_expr: str | None) -> bool:
    """Cihaz firmware sürümünün katalogdaki tam sürüm veya sürüm aralığı ifadesiyle eşleşip eşleşmediğini döndürür."""
    if not asset_firmware or not catalog_expr:
        return False
    fw = asset_firmware.strip()
    expr = catalog_expr.strip()
    if not fw or not expr:
        return False

    # OR grupları ('||' veya ';')
    or_groups = [g.strip() for g in re.split(r"\|\||;", expr) if g.strip()]
    for group in or_groups:
        # AND koşulları (',') — ör: ">=2.0.0,<2.9.4"
        and_clauses = [c.strip() for c in group.split(",") if c.strip()]
        if and_clauses and all(_match_single_clause(fw, cl) for cl in and_clauses):
            return True
    return False
