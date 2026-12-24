"""Display-only finding titles backed by the existing evidence record."""

from sqlalchemy import and_, case, func, literal

from app.models import RiskFinding
from app.modules.vulnerabilities.integrity import VERIFIED_FIELDS

# Each entry carries equivalent Python and SQL checks for an existing evidence field.
# The order distinguishes individual branches of rules that emit multiple findings.
TITLE_VARIANTS = (
    ("NEW_ASSET", "identity", "Yeni cihaz gözlemlendi", "New device observed"),
    ("UNKNOWN_OT_ASSET", "observed_protocols", "Cihaz kimliği teyit edilmedi", "Device identity unconfirmed"),
    ("UNEXPECTED_COMMUNICATION", "modbus_write_functions", "Modbus işlev etiketi gözlemlendi", "Modbus function label observed"),
    ("UNEXPECTED_COMMUNICATION", "baseline", "Baseline onayı bulunmayan OT iletişimi", "OT communication without baseline approval"),
    ("UNAPPROVED_REMOTE_PATH", "remote_admin_service", "Uzak yönetim portu gözlemlendi", "Remote management port observed"),
    ("UNAPPROVED_REMOTE_PATH", "external", "Genel IP içeren iletişim gözlemlendi", "Communication involving a public IP observed"),
    ("KNOWN_VULNERABILITY", "cve_id", "Yerel zafiyet kataloğu eşleşmesi", "Local vulnerability catalog match"),
    ("ASSET_NOT_SEEN", "sensor_id", "Pasif sensör gözlem aralığı", "Passive sensor observation gap"),
    ("PURDUE_VIOLATION", "communication_id", "Purdue yerleşimi incelemesi", "Purdue placement review"),
    ("CLEARTEXT_OT_ADMIN", "cleartext_service", "Düz metin servisi veya port ipucu", "Cleartext service or port hint"),
    ("DANGEROUS_OT_COMMAND", "ot_write_commands", "OT kontrol işlevi etiketi gözlemlendi", "OT control function label observed"),
)

FALLBACKS = {
    "NEW_ASSET": ("Cihaz envanteri incelemesi", "Device inventory review"),
    "UNKNOWN_OT_ASSET": ("Cihaz kimliği incelemesi", "Device identity review"),
    "UNEXPECTED_COMMUNICATION": ("OT iletişimi incelemesi", "OT communication review"),
    "UNAPPROVED_REMOTE_PATH": ("İletişim yolu incelemesi", "Communication path review"),
    "KNOWN_VULNERABILITY": ("Katalog kaydı incelemesi", "Catalog record review"),
    "ASSET_NOT_SEEN": ("Cihaz gözlemi incelemesi", "Device observation review"),
    "PURDUE_VIOLATION": ("Ağ yerleşimi incelemesi", "Network placement review"),
    "CLEARTEXT_OT_ADMIN": ("Servis kanıtı incelemesi", "Service evidence review"),
    "DANGEROUS_OT_COMMAND": ("Kontrol işlevi incelemesi", "Control function review"),
}

DATA = RiskFinding.evidence["supporting_data"]
_ARRAYS = {"observed_protocols", "modbus_write_functions", "ot_write_commands"}


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _condition(field, data):
    if field == "identity":
        return any(_text(data.get(key)) for key in ("ip_address", "mac_address", "hostname"))
    if field == "baseline":
        return data.get("is_baseline_approved") is False and _text(data.get("communication_id"))
    if field == "external":
        return data.get("external_ip_involved") is True
    if field in _ARRAYS:
        return isinstance(data.get(field), list) and bool(data[field])
    return _text(data.get(field))


def _condition_sql(field):
    def present(key):
        return and_(func.jsonb_typeof(DATA[key]) == "string", func.btrim(DATA[key].astext) != "")
    if field == "identity":
        return present("ip_address") | present("mac_address") | present("hostname")
    if field == "baseline":
        return and_(DATA["is_baseline_approved"] == literal(False, type_=DATA.type), present("communication_id"))
    if field == "external":
        return DATA["external_ip_involved"] == literal(True, type_=DATA.type)
    if field in _ARRAYS:
        return func.jsonb_array_length(case((func.jsonb_typeof(DATA[field]) == "array", DATA[field]), else_=literal([], type_=DATA.type))) > 0
    return present(field)


def short_title(finding):
    data = (finding.evidence or {}).get("supporting_data")
    data = data if isinstance(data, dict) else {}
    for rule, field, tr, en in TITLE_VARIANTS:
        if finding.rule_key == rule and _condition(field, data):
            if rule == "KNOWN_VULNERABILITY" and (finding.evidence or {}).get("vulnerability_verification") != VERIFIED_FIELDS:
                break
            return {"tr": tr, "en": en}
    tr, en = FALLBACKS.get(finding.rule_key, (finding.title, finding.title))
    return {"tr": tr, "en": en}


def searchable_title(language):
    index = 0 if language == "tr" else 1
    choices = []
    for rule, field, tr, en in TITLE_VARIANTS:
        condition = _condition_sql(field)
        if rule == "KNOWN_VULNERABILITY":
            condition = and_(condition, RiskFinding.evidence["vulnerability_verification"].astext == VERIFIED_FIELDS)
        choices.append((and_(RiskFinding.rule_key == rule, condition), (tr, en)[index]))
    choices.extend((RiskFinding.rule_key == rule, translation[index]) for rule, translation in FALLBACKS.items())
    return case(*choices, else_=RiskFinding.title)
