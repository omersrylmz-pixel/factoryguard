import { Link } from "react-router";
import type { ReactNode } from "react";
import { useLang } from "../i18n";
import type { AssetDetail, AuditLog, Criticality, EvidenceScope, RiskStatus } from "../types/api";
import { evidenceScopeLabel, explicitBaselineLabel, flowContributionSummary, provenanceLabel } from "../utils/telemetryStatus";
import { classificationReason, fieldStatus, macVendorHint } from "./assetRecords";
import { deviceTypeLabel, FORM_FACTORS, IDENTITY_FIELDS, intelligenceSourceLabel, type FormFactor, type IdentityField } from "./assetTaxonomy";
import { IndustrialDevice } from "./dashboard/IndustrialDevice";
import { recordedDestinationPorts } from "./deviceVisuals";
import { CopyButton, Empty, ErrorBox, formatDate } from "./ui";
import { LoadingSkeleton } from "./foundation";
import { protocolText } from "./network/NetworkPanels";

export function PlainSeverity({ value }: { value: Criticality }) {
  const { t } = useLang();
  const [tr, en] = { critical: ["Kritik", "Critical"], high: ["Yüksek", "High"], medium: ["Orta", "Medium"], low: ["Düşük", "Low"] }[value];
  return <span className={value === "critical" ? "text-fg-danger" : value === "high" ? "text-fg-warning" : ""}>{t(tr, en)}</span>;
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="fg-asset-facts">{rows.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value == null || value === "" ? "—" : value}</dd></div>)}</dl>;
}

function TechnicalTable({ label, columns, children }: { label: string; columns: string[]; children: ReactNode }) {
  return <div className="fg-asset-table-scroll" role="region" aria-label={label} tabIndex={0}>
    <table className="fg-asset-table"><thead><tr>{columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead><tbody>{children}</tbody></table>
  </div>;
}

function RawEvidence({ data }: { data: unknown }) {
  const { t } = useLang();
  return <details className="fg-asset-raw"><summary>{t("Teknik kaydı aç", "Open technical record")}</summary>
    <pre>{JSON.stringify(data, null, 2)}</pre></details>;
}

export function AssetGeneral({ asset, site, zone, sensor, communications, sessions, open, score, onEvidence, findingScope = "all" }: {
  asset: AssetDetail; site?: string; zone?: string; sensor?: string; communications: number;
  sessions: number | null; open: number; score: number | null; onEvidence: () => void;
  findingScope?: EvidenceScope;
}) {
  const { t } = useLang();
  const type = deviceTypeLabel(asset.device_type ?? asset.asset_type, t);
  const status = asset.field_evidence?.device_type?.status;
  const isUnknown = (asset.device_type ?? asset.asset_type) === "unknown_device";
  const address = (value: string | null, label: string) => value ? <span className="inline-flex items-center gap-1 font-mono">{value}<CopyButton value={value} label={label} /></span> : null;
  const identity = (field: IdentityField) => asset[field] ? <>{asset[field]} <small className="text-fg-secondary">· {fieldStatus(asset.field_evidence?.[field]?.status, t)}</small></> : null;
  return <>
    <div className="fg-asset-identity">
      <figure>
        <IndustrialDevice type={asset.asset_type} deviceType={asset.device_type} formFactor={asset.form_factor} size="detail" eager />
        <figcaption>{t("Temsilî görsel", "Representative illustration")}</figcaption>
      </figure>
      <section>
        <h2>{t("Cihaz kimliği", "Device identity")}</h2>
        <Facts rows={[
          [t("Cihaz türü", "Device type"), type], [t("Üretici", "Manufacturer"), identity("vendor")],
          [t("Model ailesi", "Model family"), identity("model_family")], [t("Model", "Model"), identity("model")],
          ["Firmware", identity("firmware_version")], [t("Seri numarası", "Serial number"), asset.serial_number],
          [t("IP adresi", "IP address"), address(asset.ip_address, t("IP adresini kopyala", "Copy IP address"))],
          [t("MAC adresi", "MAC address"), address(asset.mac_address, t("MAC adresini kopyala", "Copy MAC address"))],
        ]} />
      </section>
      <section>
        <h2>{t("Doğrulama", "Verification")}</h2>
        <p className="max-w-[32ch] leading-relaxed">
          {asset.is_verified ? t("Envanter kaydı onaylı.", "The inventory record is approved.")
            : t("Envanter kaydı onay bekliyor.", "The inventory record is pending approval.")}{" "}
          {isUnknown ? t("Cihaz türü belirsiz.", "The device type is unknown.")
            : status === "verified" ? t(`${type} türü teyit edildi.`, `The ${type} type is confirmed.`)
              : t(`${type} türü henüz teyit edilmedi.`, `The ${type} type is unconfirmed.`)}
        </p>
        <button type="button" className="fg-asset-link mt-4" onClick={onEvidence}>{t("Kanıtları incele →", "Review evidence →")}</button>
      </section>
    </div>
    <section className="fg-asset-section">
      <h2>{t("Tesis ve konum", "Site and location")}</h2>
      <div className="fg-asset-context">
        <Facts rows={[
          [t("Tesis", "Site"), site], [t("Üretim hattı", "Production line"), asset.production_line],
          [t("Bölge", "Zone"), zone], [t("Purdue seviyesi", "Purdue level"), asset.purdue_level],
        ]} />
        <Facts rows={[
          [t("İşlevsel rol", "Functional role"), asset.functional_role],
          [t("Kurulum konumu", "Installation location"), asset.installation_location],
          [t("Süreç açıklaması", "Process description"), asset.process_description],
          [t("Son sensör", "Last sensor"), sensor],
        ]} />
      </div>
    </section>
    <section className="fg-asset-section fg-asset-summary" aria-label={t("Risk ve iletişim özeti", "Risk and communications summary")}>
      <span>{t("Cihaz kritikliği", "Device criticality")} <strong><PlainSeverity value={asset.criticality} /></strong></span>
      <span>{t("En yüksek aktif bulgu puanı", "Highest active finding score")} <strong>{score == null ? "—" : `${score}/100`}</strong> · {evidenceScopeLabel(findingScope, t)}</span>
      <span>{t("Açık veya incelenen bulgular", "Open or investigating findings")} <strong>{open}</strong></span>
      <span>{t("İletişim ilişkisi", "Communication relationships")} <strong>{communications}</strong></span>
      <span>{t("Kayıtlı oturum", "Recorded sessions")} <strong>{sessions ?? "—"}</strong></span>
    </section>
  </>;
}

export function AssetEvidence({ asset }: { asset: AssetDetail }) {
  const { t } = useLang();
  const label = t("Alan kanıtları", "Field evidence");
  const unknownType = (asset.device_type ?? asset.asset_type) === "unknown_device";
  const value = (field: IdentityField) => {
    if (field === "device_type") return deviceTypeLabel(asset.device_type ?? asset.asset_type, t);
    if (field === "form_factor" && asset.form_factor && Object.hasOwn(FORM_FACTORS, asset.form_factor)) {
      const [tr, en] = FORM_FACTORS[asset.form_factor as FormFactor];
      return t(tr, en);
    }
    return asset[field];
  };
  const hint = macVendorHint(asset);
  const observations = [...asset.observations].sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
  const earliest = observations.find(item => Number.isFinite(Date.parse(item.observed_at)));
  const ports = recordedDestinationPorts(asset.communications);
  const portLabels = [...new Set(ports.map(p => `${p.port} · ${p.proto}`))];
  const source = (tag?: string) => tag ? intelligenceSourceLabel(tag, t) : "—";
  const provenance = (tag?: AssetDetail["observations"][number]["provenance"]) => tag && tag !== "unknown" ? provenanceLabel(tag, t) : "—";
  const evidenceRows = (Object.keys(IDENTITY_FIELDS) as IdentityField[]).map(field => {
    const evidence = asset.field_evidence?.[field];
    const [tr, en] = IDENTITY_FIELDS[field];
    return <tr key={field}>
      <th scope="row">{t(tr, en)}</th><td>{value(field) || "—"}</td>
      <td>{source(evidence?.source)}</td><td className={evidence?.status === "inferred" ? "text-fg-warning" : "text-fg-secondary"}>{fieldStatus(evidence?.status, t)}</td>
      <td className="font-mono">{formatDate(evidence?.recorded_at)}</td><td>{evidence?.verified_at
        ? <>{t("Teyit zamanı", "Confirmed at")} <time className="font-mono" dateTime={evidence.verified_at}>{formatDate(evidence.verified_at)}</time></> : "—"}</td>
    </tr>;
  });
  return <>
    <section className="fg-asset-section">
      <h2>{t("Sınıflandırma dayanağı", "Classification basis")}</h2>
      <p>{unknownType ? t("Cihaz türü belirsiz.", "The device type is unknown.")
        : value("device_type")}{" · "}{t("Tür teyidi", "Type confirmation")} {fieldStatus(asset.field_evidence?.device_type?.status, t)}</p>
      {asset.evidence_origin === "demo" && <p className="text-fg-secondary">{t("Kayıt kökeni: Demo", "Record origin: Demo")}</p>}
      {earliest && <p className="text-fg-secondary">{t("İlk mevcut gözlem", "Earliest available observation")} · {formatDate(earliest.observed_at)} · {provenance(earliest.provenance)}</p>}
      {asset.classification_reasons.length ? <ul className="ml-4 list-disc space-y-1 text-fg-secondary">
        {asset.classification_reasons.map((reason, index) => <li key={index}>{classificationReason(reason, t)}</li>)}</ul>
        : <p className="text-fg-secondary">{t("Sınıflandırma gerekçesi kaydedilmemiş.", "No classification rationale was recorded.")}</p>}
    </section>
    <TechnicalTable label={label} columns={[t("Alan", "Field"), t("Değer", "Value"), t("Kaynak", "Source"), t("Durum", "Status"), t("Zaman", "Time"), t("Ayrıntı", "Details")]}>
      {evidenceRows}
      <tr><th scope="row">Hostname</th><td className="font-mono">{asset.hostname || "—"}</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>
      <tr><th scope="row">{t("MAC üretici ipucu", "MAC vendor hint")}</th><td>{hint?.value ?? "—"}</td><td>{hint ? "MAC OUI" : "—"}</td>
        <td className={hint ? "text-fg-warning" : "text-fg-secondary"}>{hint ? fieldStatus("inferred", t) : "—"}</td><td>—</td><td>{hint?.reason ?? "—"}</td></tr>
      <tr><th scope="row">{t("Gözlemlenen protokoller", "Observed protocols")}</th><td>{asset.observed_protocols?.map(p => p.toUpperCase()).join(", ") || "—"}</td>
        <td>—</td><td>{asset.observed_protocols?.length ? t("Gözlem", "Observed") : "—"}</td><td>—</td><td>—</td></tr>
      <tr><th scope="row">{t("Kayıtlı hedef portlar", "Recorded destination ports")}</th><td className="font-mono">{portLabels.join(", ") || "—"}</td>
        <td>{ports.length ? t("İletişim kayıtları", "Communication records") : "—"}</td><td>—</td><td>—</td><td>—</td></tr>
    </TechnicalTable>
    {!!asset.classification_conflicts?.length && <section className="fg-asset-section">
      <h2>{t("Çelişen sınıflandırma önerileri", "Conflicting classification suggestions")}</h2>
      <ul>{asset.classification_conflicts.map((item, index) => <li key={`${item.observation_key}-${index}`} className="border-b border-fg-border py-2">
        {item.current ? deviceTypeLabel(item.current, t) : "—"} → {deviceTypeLabel(item.candidate, t)} · {item.hostname} · {source(item.source)} · {formatDate(item.observed_at)}
      </li>)}</ul>
    </section>}
    <section className="fg-asset-section">
      <h2>{t("Pasif gözlem kayıtları", "Passive observation records")}</h2>
      {!observations.length ? <p className="text-fg-secondary">{t("Pasif gözlem kaydı yok.", "No passive observations recorded.")}</p> :
        <ul>{[...observations].reverse().map(item => <li className="border-b border-fg-border py-2" key={item.id}>
          <time className="font-mono" dateTime={item.observed_at}>{formatDate(item.observed_at)}</time> · {provenance(item.provenance)}{item.source && ` · ${item.source}`}
          <RawEvidence data={item.evidence} />
        </li>)}</ul>}
    </section>
  </>;
}

export function AssetCommunications({ asset }: { asset: AssetDetail }) {
  const { t } = useLang();
  const title = t("Kayıtlı iletişimler", "Recorded communications");
  return <section className="fg-asset-section">
    <h2>{title} <span className="font-mono text-fg-secondary">{asset.communications.length}</span></h2>
    <Link className="fg-asset-link" to="/network">{t("Ağ haritası →", "Network map →")}</Link>
    {!asset.communications.length ? <Empty>{t("İletişim kaydı yok.", "No communications recorded.")}</Empty> :
      <TechnicalTable label={title} columns={[t("Yön", "Direction"), t("Karşı cihaz", "Peer"), "IP", t("Protokol", "Protocol"), t("Hedef port", "Destination port"),
        t("Oturum", "Sessions"), t("İlk gözlem", "First observed"), t("Son gözlem", "Last observed"), t("Veri kaynağı", "Data source"), "Baseline", t("Harita", "Map")]}>
        {asset.communications.map(c => <tr key={c.id}>
          <td>{c.direction === "outbound" ? t("Giden", "Outbound") : t("Gelen", "Inbound")}</td>
          <td>{c.peer_asset_id ? <Link to={`/assets/${encodeURIComponent(c.peer_asset_id)}`}>{c.peer_name || c.peer_ip || "—"}</Link> : c.peer_name || "—"}</td>
          <td className="font-mono">{c.peer_ip || "—"}</td><td>{protocolText(c)}</td><td className="font-mono">{c.target_port ?? "—"}</td>
          <td className="font-mono">{c.connection_count ?? "—"}</td><td>{formatDate(c.first_seen_at)}</td><td>{formatDate(c.last_seen_at)}</td>
          <td title={c.contributions?.length ? flowContributionSummary(c.contributions, t) : undefined}>{c.provenance && c.provenance !== "unknown" ? provenanceLabel(c.provenance, t) : "—"}</td>
          <td>{explicitBaselineLabel(c.is_baseline_approved, t)}</td>
          <td><Link className="fg-asset-link" to={`/network?relationship=${encodeURIComponent(c.id)}`}
            aria-label={t(`${c.peer_name || c.peer_ip || "—"} ilişkisini haritada aç`, `Open relationship with ${c.peer_name || c.peer_ip || "—"} on map`)}>↗</Link></td>
        </tr>)}
      </TechnicalTable>}
  </section>;
}

export function AssetFindings({ asset }: { asset: AssetDetail }) {
  const { t } = useLang();
  const title = t("Cihaza ait bulgular", "Device findings");
  const statuses: Record<RiskStatus, string> = { open: t("Açık", "Open"), investigating: t("İnceleniyor", "Investigating"),
    accepted: t("Kabul edildi", "Accepted"), resolved: t("Çözüldü", "Resolved"), false_positive: t("Yanlış pozitif", "False positive") };
  return <section className="fg-asset-section">
    <h2>{title}</h2>
    {!asset.risk_findings.length ? <Empty>{t("Bu cihaza ait bulgu kaydı yok.", "No findings recorded for this device.")}</Empty> :
      <TechnicalTable label={title} columns={[t("Başlık", "Title"), t("Önem", "Severity"), t("Kural", "Rule"), t("Puan", "Score"), t("Durum", "Status"), t("Teknik kanıt", "Technical evidence")]}>
        {asset.risk_findings.map(f => <tr key={f.id}>
          <td><Link className="fg-asset-link" to={`/risks?scope=${f.observation_scope ?? "unknown"}&status=&id=${encodeURIComponent(f.id)}`}>
            {!f.evidence.observation_scope && f.rule_key !== "KNOWN_VULNERABILITY" ? f.rule_key : f.title} ↗
          </Link></td><td><PlainSeverity value={f.severity} /></td>
          <td className="font-mono">{f.evidence?.rule_id || f.rule_key || "—"}</td><td className="font-mono">{f.score ?? "—"}</td><td>{f.evidence_status === "invalid_catalog"
            ? t("Geçersiz katalog · geçmiş", "Invalid catalog · historical")
            : f.evidence_status === "legacy_unconfirmed" ? t("Teyitsiz · geçmiş", "Unconfirmed · historical") : statuses[f.status] ?? "—"}</td>
          <td>{f.evidence.observation_scope ? f.evidence.what_observed || "—" : "—"}{f.evidence && Object.keys(f.evidence).length > 0 && <RawEvidence data={f.evidence} />}</td>
        </tr>)}
      </TechnicalTable>}
  </section>;
}

export function AssetHistory({ asset, audit, auditLoading, auditError, canReadAudit, limited }: {
  asset: AssetDetail; audit: AuditLog[]; auditLoading: boolean; auditError: unknown; canReadAudit: boolean; limited: boolean;
}) {
  const { t } = useLang();
  const fields = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};
  const events: { key: string; date: string; label: string; data?: unknown }[] = [
    { key: "first", date: asset.first_seen_at, label: t("İlk gözlem", "First observed") },
    { key: "last", date: asset.last_seen_at, label: t("Son gözlem", "Last observed") },
    ...audit.map(item => {
      const changes = fields(item.metadata.changes);
      const evidence = fields(changes.field_evidence);
      const previous = fields(evidence.old);
      const current = fields(evidence.new);
      const revoked = Object.keys(previous).some(key => fields(previous[key]).status === "verified" && fields(current[key]).status !== "verified");
      const confirmed = Object.keys(current).some(key => fields(current[key]).status === "verified" && fields(previous[key]).status !== "verified");
      const labels = [t("Envanter düzenlemesi", "Inventory edit")];
      if ("device_type" in changes || "asset_type" in changes) labels.push(t("Sınıflandırma değişikliği", "Classification changed"));
      if (confirmed) labels.push(t("Alan teyit edildi", "Field confirmed"));
      if (revoked) labels.push(t("Alan teyidi kaldırıldı", "Field confirmation removed"));
      return { key: item.id, date: item.created_at, label: labels.join(" · "), data: item.metadata.changes };
    }),
  ];
  for (const item of asset.classification_conflicts ?? []) events.push({
    key: `conflict-${item.observation_key}-${item.candidate}`, date: item.observed_at, label: t("Çelişen sınıflandırma önerisi", "Conflicting classification suggestion"), data: item,
  });
  // Current field confirmations may derive from older audit history than the available page.
  for (const [field, item] of Object.entries(asset.field_evidence ?? {})) {
    const label = Object.hasOwn(IDENTITY_FIELDS, field) ? IDENTITY_FIELDS[field as IdentityField] : [field, field];
    if (item.status === "verified" && item.verified_at) events.push({
      key: `verification-${field}`, date: item.verified_at,
      label: `${t(label[0], label[1])} · ${t("Mevcut alan teyidi", "Current field confirmation")}`,
    });
  }
  const ordered = events.filter(item => Number.isFinite(Date.parse(item.date))).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return <section className="fg-asset-section">
    <h2>{t("Kayıt geçmişi", "Record history")}</h2>
    {canReadAudit && <ErrorBox error={auditError} />}
    {auditLoading && <LoadingSkeleton label={t("Geçmiş yükleniyor…", "Loading history…")} />}
    {!canReadAudit && <p className="text-fg-secondary">{t("Denetim kayıtları yönetici yetkisi gerektirir.", "Audit records require administrator access.")}</p>}
    {canReadAudit && !auditError && !auditLoading && !audit.length && <p className="text-fg-secondary">{t("İncelenen denetim kayıtlarında bu cihaza ait düzenleme bulunamadı.", "No edits for this device were found in the available audit records.")}</p>}
    {limited && <p className="text-fg-secondary">{t("Son 200 kuruluş düzeyi envanter düzenlemesi incelendi.", "The most recent 200 organization inventory edits were checked.")}</p>}
    {!ordered.length ? <Empty>{t("Zaman damgalı geçmiş kaydı yok.", "No timestamped history recorded.")}</Empty> :
      <ol className="fg-asset-history">{ordered.map(item => <li key={item.key}>
        <time className="font-mono" dateTime={item.date}>{formatDate(item.date)}</time><span>{item.label}{item.data != null && <RawEvidence data={item.data} />}</span>
      </li>)}</ol>}
    {(asset.observations.length > 0 || asset.communications.length > 0) && <details className="fg-asset-raw mt-4">
      <summary>{t("UTC saatlerine göre gözlem ve ilişki özeti", "Observation and relationship summary by UTC hour")}</summary>
      <TechnicalTable label={t("Saatlik özet", "Hourly summary")} columns={[t("UTC saati", "UTC hour"), t("Gözlem kaydı", "Observation records"), t("Son gözlemi bu saatte olan ilişkiler", "Relationships last observed this hour")]}>
        {Array.from({length: 24}, (_, hour) => <tr key={hour}>
          <td className="font-mono">{String(hour).padStart(2, "0")}:00</td>
          <td>{asset.observations.filter(observation => new Date(observation.observed_at).getUTCHours() === hour).length}</td>
          <td>{asset.communications.filter(communication => new Date(communication.last_seen_at).getUTCHours() === hour).length}</td>
        </tr>)}
      </TechnicalTable>
    </details>}
    <h2 className="mt-6">{t("IP, MAC ve hostname geçmişi", "IP, MAC and hostname history")}</h2>
    {!asset.identifiers.length ? <p className="text-fg-secondary">{t("Kimlik geçmişi yok.", "No identifier history recorded.")}</p> :
      <TechnicalTable label={t("Kimlik geçmişi", "Identifier history")} columns={[t("Tür", "Type"), t("Değer", "Value"), t("İlk gözlem", "First observed"), t("Son gözlem", "Last observed")]}>
        {asset.identifiers.map(item => <tr key={item.id}>
          <td>{item.identifier_type.toUpperCase()}</td><td className="font-mono">{item.identifier_value}</td><td>{formatDate(item.first_seen_at)}</td><td>{formatDate(item.last_seen_at)}</td>
        </tr>)}
      </TechnicalTable>}
  </section>;
}

