import { posturePresentation, sensorCountNotes } from "../../utils/telemetryStatus";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { useLang } from "../../i18n";
import { api } from "../../services/api";
import type { FleetOverview, SiteFleetItem } from "../../types/api";
import { downloadCsvFile } from "../../utils/download";
import { Badge, Button, Card, Empty } from "../ui";

interface Props {
  orgId: string | undefined;
}

type FleetCsvSite = Pick<SiteFleetItem, "site_id" | "site_name" | "industry" | "timezone" | "grade" | "health_score"
  | "verified_assets" | "total_assets" | "verified_pct" | "sensors_online" | "sensors_total"
  | "open_critical" | "open_high" | "open_total">;

export function buildFleetCsvRows(sites: ReadonlyArray<FleetCsvSite>): (string | number)[][] {
  return sites.map((st) => [
    st.site_name,
    st.industry ?? "Industrial Plant",
    st.timezone,
    st.grade ?? "",
    st.health_score ?? "",
    st.verified_assets,
    st.total_assets,
    st.verified_pct ?? "",
    st.sensors_online,
    st.sensors_total,
    st.open_critical,
    st.open_high,
    st.open_total,
  ]);
}

export function MultiSiteFleetCard({ orgId }: Props) {
  const { t } = useLang();
  const fleetQuery = useQuery({
    queryKey: ["fleet-overview", orgId, "sensor"],
    queryFn: () => api<FleetOverview>(`/organizations/${orgId}/fleet-overview?scope=sensor`),
    enabled: !!orgId,
    refetchInterval: 30_000,
  });

  const fleet = fleetQuery.isError ? undefined : fleetQuery.data;
  const sites = fleet?.sites ?? [];

  function handleExportFleetCsv() {
    if (sites.length === 0) return;
    downloadCsvFile(
      "factoryguard-multisite-fleet.csv",
      [
        "Site Name",
        "Industry",
        "Timezone",
        "Grade",
        "Health Score",
        "Verified Assets",
        "Total Assets",
        "Verified %",
        "Online Sensors",
        "Total Sensors",
        "Open Critical",
        "Open High",
        "Open Total",
      ],
      buildFleetCsvRows(sites),
    );
  }

  return (
    <Card
      title={t(
        `Çok Tesisli (Multi-Site) Fabrika Filo Konsolu (${sites.length} Tesis)`,
        `Multi-Site Plant Fleet Console (${sites.length} Sites)`,
      )}
      subtitle={t(
        "Tüm üretim tesislerinin güvenlik duruş notu, envanter doğrulama yüzdesi, çevrimiçi pasif sensör sayısı ve açık kritik risk kırılımı",
        "Per-site security posture grade, inventory verification ratio, online passive sensors and open critical/high risk breakdown",
      )}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {fleet?.average_health_score != null && (
            <Badge tone="teal" dot>
              {t(`Puanlanan tesis ortalaması: ${fleet.average_health_score}/100 (${fleet.scored_sites}/${fleet.total_sites})`,
                `Scored site average: ${fleet.average_health_score}/100 (${fleet.scored_sites}/${fleet.total_sites})`)}
            </Badge>
          )}
          {sites.length > 0 && (
            <Button size="sm" variant="secondary" onClick={handleExportFleetCsv}>
              {t("↓ Filo CSV", "↓ Export Fleet CSV")}
            </Button>
          )}
        </div>
      }
      noPadding
    >
      {fleetQuery.isError ? (
        <div className="p-5"><Empty>{t("Filo verileri alınamadı.", "Fleet request failed.")}</Empty></div>
      ) : fleetQuery.isLoading ? (
        <div className="p-5">
          <Empty>{t("Filo verileri yükleniyor…", "Loading fleet posture…")}</Empty>
        </div>
      ) : sites.length === 0 ? (
        <div className="p-5">
          <Empty>
            {t(
              "Henüz kayıtlı fabrika bulunmuyor. Ayarlar ekranından tesis ekleyebilirsiniz.",
              "No plant sites registered yet. Add sites in Settings.",
            )}
          </Empty>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-[#F7F9FC] text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-2.5">{t("Tesis / Fabrika", "Plant Site")}</th>
                <th className="px-4 py-2.5">{t("Duruş Notu", "Posture Grade")}</th>
                <th className="px-4 py-2.5">{t("Varlık Doğrulama", "Asset Verification")}</th>
                <th className="px-4 py-2.5">{t("Pasif Sensörler", "Passive Sensors")}</th>
                <th className="px-4 py-2.5">{t("Açık Riskler", "Open Risks")}</th>
                <th className="px-5 py-2.5 text-right">{t("Hızlı Geçiş", "Quick Jump")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {sites.map((st) => {
                const presentation = posturePresentation(st, false, t);
                return (
                  <tr key={st.site_id} className="hover:bg-[#F8FAFC]">
                    <td className="px-5 py-2.5">
                      <div className="font-semibold text-[#1C2434]">{st.site_name}</div>
                      <div className="font-mono text-[10.5px] text-slate-500">
                        {st.industry ?? t("Endüstriyel Tesis", "Industrial Plant")} · {st.timezone}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      <Badge tone={presentation.tone} dot>
                        {presentation.label}{presentation.score != null && ` · ${presentation.value}`}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      <span className="font-semibold text-[#1C2434]">
                        {st.verified_assets}/{st.total_assets}
                      </span>{" "}
                      {st.verified_pct != null && <span className="text-slate-500">({t(`%${st.verified_pct}`, `${st.verified_pct}%`)})</span>}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      <Badge tone={st.sensor_health?.requires_attention ? "amber" : st.sensors_online > 0 ? "emerald" : "slate"} dot>
                        {st.sensors_total ? t(`${st.sensors_online}/${st.sensors_total} çevrimiçi`, `${st.sensors_online}/${st.sensors_total} online`) : t("Sensör yok", "No sensor")}
                      </Badge>
                      {st.sensor_health && <div className="text-xs">{sensorCountNotes(st.sensor_health, t)}</div>}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      {st.open_critical + st.open_high > 0 ? (
                        <Badge tone="red">
                          {st.open_critical}C / {st.open_high}H ({st.open_total})
                        </Badge>
                      ) : (
                        <Badge tone="emerald">
                          {st.open_total} {t("Açık", "Open")}
                        </Badge>
                      )}
                    </td>
                    <td className="px-5 py-2.5 text-right whitespace-nowrap">
                      <Link to={`/assets?site_id=${st.site_id}`}>
                        <Button size="sm" variant="secondary">
                          {t("Tesis Envanteri →", "Site Inventory →")}
                        </Button>
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
