import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { useLang } from "../../i18n";
import { api } from "../../services/api";
import type { FleetOverview } from "../../types/api";
import { Badge, Button, Card, Empty } from "../ui";

interface Props {
  orgId: string | undefined;
}

export function MultiSiteFleetCard({ orgId }: Props) {
  const { t } = useLang();
  const fleetQuery = useQuery({
    queryKey: ["fleet-overview", orgId],
    queryFn: () => api<FleetOverview>(`/organizations/${orgId}/fleet-overview`),
    enabled: !!orgId,
  });

  const fleet = fleetQuery.data;
  const sites = fleet?.sites ?? [];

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
        fleet && (
          <Badge
            tone={
              fleet.average_health_score >= 75
                ? "emerald"
                : fleet.average_health_score >= 45
                  ? "amber"
                  : "red"
            }
            dot
          >
            {t(
              `Filo Ort. Skor: ${fleet.average_health_score}/100`,
              `Fleet Avg Score: ${fleet.average_health_score}/100`,
            )}
          </Badge>
        )
      }
      noPadding
    >
      {fleetQuery.isLoading ? (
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
                const tone =
                  st.health_score >= 75 ? "emerald" : st.health_score >= 45 ? "amber" : "red";
                return (
                  <tr key={st.site_id} className="hover:bg-[#F8FAFC]">
                    <td className="px-5 py-2.5">
                      <div className="font-semibold text-[#1C2434]">{st.site_name}</div>
                      <div className="font-mono text-[10.5px] text-slate-500">
                        {st.industry ?? t("Endüstriyel Tesis", "Industrial Plant")} · {st.timezone}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      <Badge tone={tone} dot>
                        {st.grade} · {st.health_score}/100
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      <span className="font-semibold text-[#1C2434]">
                        {st.verified_assets}/{st.total_assets}
                      </span>{" "}
                      <span className="text-slate-500">(%{st.verified_pct})</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      <Badge tone={st.sensors_online > 0 ? "emerald" : "slate"} dot>
                        {st.sensors_online}/{st.sensors_total} {t("Aktif", "Online")}
                      </Badge>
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
