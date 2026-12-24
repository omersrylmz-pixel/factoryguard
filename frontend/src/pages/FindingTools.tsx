import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Badge, Button, Card, CopyButton, Empty, ErrorBox, Field, Input } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api } from "../services/api";
import type { KevSeedOut, RiskRulesCatalog, VulnerabilityCatalogItem } from "../types/api";
import { ruleCatalogPresentation } from "./riskLabels";

export function FindingTools({ ruleFilter, setRuleFilter }: {
  ruleFilter: string; setRuleFilter: (key: string) => void;
}) {
  const { activeOrg, canAdmin, canEditAssets } = useAuth();
  const { t } = useLang();
  const qc = useQueryClient();
  const [showRulesCatalog, setShowRulesCatalog] = useState(false);
  const [showCveCatalog, setShowCveCatalog] = useState(false);

  // Yeni CVE ekleme formu
  const [cveId, setCveId] = useState("");
  const [cveVendor, setCveVendor] = useState("");
  const [cveProduct, setCveProduct] = useState("");
  const [cveVersion, setCveVersion] = useState("");
  const [cveCvss, setCveCvss] = useState("8.8");
  const [cveDesc, setCveDesc] = useState("");
  const [cveRec, setCveRec] = useState("");


  const rules = useQuery({
    queryKey: ["risks", activeOrg?.id, "rules-catalog"],
    queryFn: () => api<RiskRulesCatalog>("/risks/rules"),
    enabled: !!activeOrg,
  });
  const ruleCatalog = ruleCatalogPresentation(rules, t);
  const rulesList = ruleCatalog.rules;
  const cveCatalogQuery = useQuery({
    queryKey: ["vulnerabilities-catalog", activeOrg?.id],
    queryFn: () => api<VulnerabilityCatalogItem[]>("/vulnerabilities/catalog"),
    enabled: !!activeOrg && showCveCatalog,
  });
  const addCveMut = useMutation({
    mutationFn: (body: {
      cve_id: string;
      vendor: string;
      product: string;
      version_exact: string;
      cvss: number;
      description: string;
      recommendation: string | null;
    }) => api<VulnerabilityCatalogItem>("/vulnerabilities/catalog", { method: "POST", body }),
    onSuccess: async () => {
      setCveId("");
      setCveVendor("");
      setCveProduct("");
      setCveVersion("");
      setCveDesc("");
      setCveRec("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["vulnerabilities-catalog", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["risks", activeOrg?.id] }),
      ]);
    },
  });

  const seedKevMut = useMutation({
    mutationFn: () => api<KevSeedOut>("/vulnerabilities/seed-kev", { method: "POST" }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["vulnerabilities-catalog", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["risks", activeOrg?.id] }),
      ]);
    },
  });

  const evalMut = useMutation({
    mutationFn: () => api<Record<string, number>>("/risks/evaluate", { method: "POST" }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["risks", activeOrg?.id] });
    },
  });

  function handleAddCve(e: FormEvent) {
    e.preventDefault();
    if (!cveId.trim() || !cveVendor.trim() || !cveProduct.trim() || !cveVersion.trim()) return;
    addCveMut.mutate({
      cve_id: cveId.trim().toUpperCase(),
      vendor: cveVendor.trim(),
      product: cveProduct.trim(),
      version_exact: cveVersion.trim(),
      cvss: Math.min(10, Math.max(0, Number(cveCvss) || 7.5)),
      description: cveDesc.trim() || t("Endüstriyel firmware güvenlik açığı", "Industrial firmware vulnerability"),
      recommendation: cveRec.trim() || null,
    });
  }


  return <div className="fg-finding-tools space-y-4">
    <div className="fg-findings-actions">
      <Button variant="secondary" aria-expanded={showRulesCatalog} onClick={() => setShowRulesCatalog(!showRulesCatalog)}>
        {t("Kural kataloğu", "Rule catalog")} · {ruleCatalog.value}
      </Button>
      <Button variant="secondary" aria-expanded={showCveCatalog} onClick={() => setShowCveCatalog(!showCveCatalog)}>
        {t("CVE kataloğu", "CVE catalog")}
      </Button>
      {canEditAssets && <Button variant="secondary" disabled={evalMut.isPending} onClick={() => evalMut.mutate()}>
        {evalMut.isPending ? t("Hesaplanıyor…", "Evaluating…") : t("Risk motorunu çalıştır", "Run risk engine")}
      </Button>}
    </div>
    {evalMut.isError && <ErrorBox error={evalMut.error} />}
    {evalMut.isSuccess && <p role="status">{t("Risk değerlendirmesi tamamlandı.", "Risk evaluation completed.")}</p>}
    {ruleCatalog.hint && <p role="status">{ruleCatalog.hint}</p>}
    {rulesList.length > 0 && <section className="fg-finding-reference">
      <h2>{t("MITRE ATT&CK® for ICS bağlamsal eşlemeleri", "MITRE ATT&CK® for ICS context mappings")}</h2>
      <p className="fg-findings-muted">{t(
        "Bu eşlemeler inceleme bağlamı sağlar. Bir eşleme saldırının gerçekleştiğini göstermez.",
        "These mappings provide review context. A mapping does not establish that an attack took place.",
      )}</p>
      <ul>
        {rulesList.filter(rule => rule.mitre_tactic_id || rule.mitre_technique_id).map(rule => (
          <li key={rule.rule_key}>
            <button type="button" aria-pressed={ruleFilter === rule.rule_key}
              onClick={() => setRuleFilter(ruleFilter === rule.rule_key ? "" : rule.rule_key)}>
              <span className="font-mono">{rule.rule_id}</span>
              <span>{rule.mitre_tactic_name ?? rule.mitre_tactic_id ?? "—"} · {rule.mitre_technique_name ?? rule.mitre_technique_id ?? "—"}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>}

      {/* Deterministik Kural Kataloğu */}
      {showRulesCatalog && (
        <Card
          title={typeof ruleCatalog.value === "number" ? t(
            `Deterministik OT Risk Kural Kataloğu (${rulesList.length} Aktif Kural)`,
            `Deterministic OT Risk Rule Catalog (${rulesList.length} Active Rules)`,
          ) : t("Deterministik OT Risk Kural Kataloğu", "Deterministic OT Risk Rule Catalog")}
          subtitle={t(
            "Kara kutu tahmin değil; kanıta dayalı deterministik endüstriyel güvenlik kuralları",
            "Evidence-based deterministic industrial security rules without black-box guessing",
          )}
        >
          {ruleCatalog.hint && <Empty>{ruleCatalog.hint}</Empty>}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {rulesList.map((r) => (
              <div
                key={r.rule_id}
                className="rounded-[4px] border border-fg-border bg-fg-elevated p-3.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-fg-accent">{r.rule_id}</span>
                  <Badge tone="teal">{r.finding_category}</Badge>
                </div>
                <div className="mt-1.5 font-semibold text-fg-text">{r.name}</div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500">{r.rule_key}</div>
                <p className="mt-2 leading-relaxed text-slate-600">{r.triggering_condition}</p>
                <div className="mt-2 border-t border-fg-border pt-1.5 text-[11px] text-slate-700">
                  {r.description}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* ICS-CERT / CVE Endüstriyel Zafiyet Kataloğu & Firmware Eşleştirme */}
      {showCveCatalog && (
        <Card
          title={t(
            `Endüstriyel Zafiyet Kataloğu (ICS-CERT / CVE) — ${cveCatalogQuery.data?.length ?? "—"} Kayıt`,
            `Industrial Vulnerability Catalog (ICS-CERT / CVE) — ${cveCatalogQuery.data?.length ?? "—"} Advisories`,
          )}
          subtitle={t(
            "Üretici, model ve tam firmware sürümü eşleştiğinde otomatik KNOWN_VULNERABILITY bulgusu üretilir",
            "Automatically generates KNOWN_VULNERABILITY findings when vendor, model and exact firmware version match",
          )}
        >
          <div className="space-y-4">
            {canAdmin && (
              <form
                onSubmit={handleAddCve}
                className="space-y-3 rounded-[4px] border border-fg-border bg-fg-elevated p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-fg-text">
                    {t(
                      "Kataloğa Yeni Endüstriyel CVE Ekle & Envanteri Tara",
                      "Add New Industrial CVE Advisory & Scan Inventory",
                    )}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={seedKevMut.isPending}
                      onClick={() => seedKevMut.mutate()}
                    >
                      {seedKevMut.isPending
                        ? t("KEV Yükleniyor…", "Seeding KEV…")
                        : t("+ CISA KEV / ICS-CERT Yükle", "+ Load CISA KEV / ICS-CERT")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setCveId("FG-DEMO-001");
                        setCveVendor("FactoryGuard Demo Lab");
                        setCveProduct("Synthetic Controller");
                        setCveVersion("1.0.0");
                        setCveCvss("5.0");
                        setCveDesc(
                          t(
                            "Sentetik katalog örneği. Gerçek bir güvenlik açığı kaydı değildir.",
                            "Synthetic catalog example for training. It does not represent a real vulnerability.",
                          ),
                        );
                        setCveRec("");
                      }}
                    >
                      {t("Sentetik Örnek Doldur", "Fill Synthetic Example")}
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                  <Field label={t("Katalog kimliği *", "Catalog ID *")}>
                    <Input
                      required
                      placeholder="FG-DEMO-001"
                      value={cveId}
                      onChange={(e) => setCveId(e.target.value)}
                    />
                  </Field>
                  <Field label={t("Üretici *", "Vendor *")}>
                    <Input
                      required
                      placeholder="FactoryGuard Demo Lab"
                      value={cveVendor}
                      onChange={(e) => setCveVendor(e.target.value)}
                    />
                  </Field>
                  <Field label={t("Model / Ürün *", "Model / Product *")}>
                    <Input
                      required
                      placeholder="Synthetic Controller"
                      value={cveProduct}
                      onChange={(e) => setCveProduct(e.target.value)}
                    />
                  </Field>
                  <Field label={t("Tam Firmware Sürümü *", "Exact Firmware *")}>
                    <Input
                      required
                      placeholder="1.0.0"
                      value={cveVersion}
                      onChange={(e) => setCveVersion(e.target.value)}
                    />
                  </Field>
                  <Field label="CVSS (0-10) *">
                    <Input
                      required
                      type="number"
                      step="0.1"
                      min="0"
                      max="10"
                      value={cveCvss}
                      onChange={(e) => setCveCvss(e.target.value)}
                    />
                  </Field>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <Field label={t("Zafiyet Açıklaması *", "Vulnerability Description *")}>
                    <Input
                      required
                      placeholder={t("Teknik etki özeti...", "Technical impact summary...")}
                      value={cveDesc}
                      onChange={(e) => setCveDesc(e.target.value)}
                    />
                  </Field>
                  <Field label={t("Önerilen Yama / Önlem", "Recommended Patch / Mitigation")}>
                    <Input
                      placeholder={t("Firmware güncelleme veya ağ izolasyonu...", "Firmware update or network isolation...")}
                      value={cveRec}
                      onChange={(e) => setCveRec(e.target.value)}
                    />
                  </Field>
                  <div className="flex items-end">
                    <Button type="submit" className="w-full" disabled={addCveMut.isPending}>
                      {addCveMut.isPending
                        ? t("Eşleştiriliyor…", "Matching…")
                        : t("+ CVE Ekle & Otomatik Eşleştir", "+ Add CVE & Match Firmware")}
                    </Button>
                  </div>
                </div>
                <ErrorBox error={addCveMut.error} />
              </form>
            )}

            {cveCatalogQuery.isLoading ? (
              <Empty>{t("Katalog yükleniyor…", "Loading catalog…")}</Empty>
            ) : cveCatalogQuery.isError ? (
              <Empty>{t("Katalog alınamadı.", "Catalog could not be loaded.")}</Empty>
            ) : (cveCatalogQuery.data ?? []).length === 0 ? (
              <Empty>{t("Katalog boş.", "The catalog is empty.")}</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-2.5">{t("Katalog kimliği", "Catalog ID")}</th>
                      <th className="px-4 py-2.5">CVSS</th>
                      <th className="px-4 py-2.5">{t("Üretici & Model", "Vendor & Model")}</th>
                      <th className="px-4 py-2.5">Firmware</th>
                      <th className="px-4 py-2.5">{t("Açıklama & Çözüm", "Description & Mitigation")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {(cveCatalogQuery.data ?? []).map((v) => (
                      <tr key={v.id} className="hover:bg-fg-elevated">
                        <td className="px-4 py-2.5 font-mono font-bold whitespace-nowrap text-fg-accent">
                          <div className="flex items-center gap-1.5">
                            <span>{v.cve_id}</span>
                            <CopyButton
                              value={v.cve_id}
                              label={t("CVE kodunu kopyala", "Copy CVE ID")}
                            />
                          </div>
                          {v.integrity_status === "invalid_catalog" && <Badge tone="amber">{t("Geçersiz ürün eşleşmesi", "Invalid product mapping")}</Badge>}
                          {v.integrity_status === "synthetic" && <Badge tone="slate">{t("Sentetik", "Synthetic")}</Badge>}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <Badge tone={v.cvss >= 9 ? "red" : v.cvss >= 7 ? "amber" : "teal"}>
                            CVSS {v.cvss.toFixed(1)}
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className="font-semibold text-fg-text">{v.vendor}</span> ·{" "}
                          <span className="text-slate-600">{v.product}</span>
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap text-fg-text">
                          {v.version_exact || "—"}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          <div>{v.description}</div>
                          {v.recommendation && (
                            <div className="mt-0.5 text-[11px] font-medium text-fg-accent">
                              {t("Öneri", "Mitigation")}: {v.recommendation}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Card>
      )}

  </div>;
}
