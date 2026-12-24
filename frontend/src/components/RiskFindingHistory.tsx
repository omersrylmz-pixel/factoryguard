import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useLang } from "../i18n";
import { api } from "../services/api";
import type { Page, RiskHistoryEvent, RiskStatus } from "../types/api";
import { Button, Empty, ErrorBox } from "./ui";

const limit = 15;
const eventLabels: Record<string, [string, string]> = {
  created: ["Oluşturuldu", "Created"],
  evaluated: ["Kanıt veya puan güncellendi", "Evidence or score updated"],
  auto_resolved: ["Otomatik çözüldü", "Automatically resolved"],
  reopened: ["Yeni kanıtla yeniden açıldı", "Reopened on new evidence"],
  baseline_approved: ["Akış baseline’ı onaylandı", "Flow baseline approved"],
  user_decision: ["Kullanıcı kararı", "User decision"],
  "risk.status_change": ["Kaydedilmiş kullanıcı kararı", "Recorded user decision"],
  "catalog.integrity.annotate": ["Katalog bütünlüğü notu eklendi", "Catalog integrity note added"],
  "catalog.integrity.rollback": ["Katalog notu geri alındı", "Catalog note rolled back"],
};
const reasonLabels: Record<string, [string, string]> = {
  rule_matched: ["Kural koşulu karşılandı", "Rule conditions matched"],
  material_assessment_changed: ["Hesaba katılan veri değişti", "Assessment inputs changed"],
  newer_observation_after_resolution: ["Çözümden sonra yeni olay zamanı kaydedildi", "Observation time is newer than the resolution"],
  new_identity_confirmation_after_resolution: ["Çözümden sonra yeni kimlik teyidi kaydedildi", "Identity confirmation was recorded after resolution"],
  inventory_approved: ["Envanter kaydı açıkça onaylandı", "Inventory record explicitly approved"],
  identity_fields_confirmed: ["Tür ve üretici ayrı ayrı teyit edildi", "Type and manufacturer independently confirmed"],
  catalog_identity_evidence_changed: ["Katalog eşleşmesine dayanak olan kimlik değişti", "Identity evidence for the catalog match changed"],
  explicit_baseline_approval: ["Aynı kayıtlı akış açıkça onaylandı", "The same communication record was explicitly approved"],
  asset_seen_by_operational_sensor: ["Güncel cihaz gözlemi kaydedildi", "New operational asset observation"],
  manual_resolution: ["Analist bulguyu kapattı", "Analyst resolved the finding"],
  manual_reopening: ["Analist bulguyu yeniden açtı", "Analyst reopened the finding"],
  manual_disposition: ["Analist bir durum kararı verdi", "Analyst set a disposition"],
  review_started: ["Analist incelemeyi başlattı", "Analyst started review"],
  user_note_updated: ["Analist notu güncelledi", "Analyst updated the note"],
};

export function RiskFindingHistory({ organizationId, findingId, statusLabels }: {
  organizationId: string; findingId: string; statusLabels: Record<RiskStatus, string>;
}) {
  const { t, locale } = useLang();
  const [offset, setOffset] = useState(0);
  const history = useQuery({
    queryKey: ["risks", organizationId, "history", findingId, offset],
    queryFn: () => api<Page<RiskHistoryEvent>>(`/risks/${encodeURIComponent(findingId)}/history?limit=${limit}&offset=${offset}`),
  });
  const events = history.data?.items ?? [];
  return <section className="border-t border-fg-border pt-3" aria-label={t("Bulgu geçmişi", "Finding history")}>
    <h3 className="mb-2 text-sm font-semibold">{t("Bulgu geçmişi", "Finding history")}</h3>
    {history.isLoading && <p role="status" className="text-xs">{t("Geçmiş yükleniyor…", "Loading history…")}</p>}
    {history.isError && <ErrorBox error={history.error} />}
    {history.isSuccess && events.length === 0 && <Empty>{t("Bu bulgu için saklanan geçmiş kaydı yok.", "No recorded history for this finding.")}</Empty>}
    <ol className="divide-y divide-fg-border">
      {events.map(item => {
        const data = item.metadata;
        const title = eventLabels[data.event ?? item.action];
        const reason = data.reason && reasonLabels[data.reason];
        const note = data.after?.resolution_note;
        return <li key={item.id} className="space-y-1 py-2 text-xs">
          <div className="flex flex-wrap justify-between gap-x-2">
            <strong>{title ? t(...title) : item.action}</strong>
            <time className="font-mono" dateTime={item.occurred_at}>
              {new Date(item.occurred_at).toLocaleString(locale, { timeZone: "UTC" })} UTC
            </time>
          </div>
          <div className="text-fg-secondary">
            {item.user_id ? `${t("Kullanıcı", "User")} ${item.user_id}` : data.actor === "system" ? t("Sistem", "System") : "—"}
            {reason && <> · {t(...reason)}</>}
          </div>
          {(data.old_status || data.new_status) && <div>{data.old_status ? statusLabels[data.old_status] : "—"} → {data.new_status ? statusLabels[data.new_status] : "—"}</div>}
          {(data.old_score != null || data.new_score != null) && <div>{t("Puan", "Score")} · {data.old_score ?? "—"} → {data.new_score ?? "—"}</div>}
          {note && note !== data.before?.resolution_note && <p className="break-words">{note}</p>}
          {(data.before || data.after || data.decision_evidence != null) && <details>
            <summary className="cursor-pointer">{t("Saklanan kanıt ve karar verisi", "Recorded evidence and decision data")}</summary>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words">{JSON.stringify(data, null, 2)}</pre>
          </details>}
        </li>;
      })}
    </ol>
    {(offset > 0 || offset + events.length < (history.data?.total ?? 0)) && <div className="mt-2 flex gap-2">
      <Button size="sm" variant="ghost" disabled={offset === 0} onClick={() => setOffset(offset - limit)}>{t("Daha yeni", "Newer")}</Button>
      <Button size="sm" variant="ghost" disabled={offset + events.length >= (history.data?.total ?? 0)} onClick={() => setOffset(offset + limit)}>{t("Daha eski", "Older")}</Button>
    </div>}
  </section>;
}
