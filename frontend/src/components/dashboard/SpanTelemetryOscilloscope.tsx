import { useMemo, useState } from "react";
import { useLang } from "../../i18n";
import type { CommunicationEdge } from "../../types/api";
import { buildTelemetryWaveform } from "../../utils/telemetryWaveform";
import { Button, Card } from "../ui";

interface ProtoStat {
  flows: number;
  conns: number;
  approved: number;
  isHint: boolean;
}

interface Props {
  edges: CommunicationEdge[];
  protoStats: Map<string, ProtoStat>;
  connectedSensors: number;
  totalSensors: number;
  canEditAssets: boolean;
  hasPrimarySensor: boolean;
  isScanningDpi: boolean;
  isApprovingBaseline: boolean;
  onScanDpi: () => void;
  onApproveProtocolBaseline: (proto: string) => void;
  onOpenTopology: (proto: string) => void;
  onOpenLiveLogs: () => void;
}

const SPECTRUM_PROTOCOLS = [
  { proto: "MODBUS", port: ":502" },
  { proto: "S7COMM", port: ":102" },
  { proto: "ENIP", port: ":44818" },
  { proto: "OPCUA", port: ":4840" },
  { proto: "BACNET", port: ":47808" },
  { proto: "DNP3", port: ":20000" },
  { proto: "PROFINET", port: "L2/RT" },
] as const;

export function SpanTelemetryOscilloscope({
  edges,
  protoStats,
  connectedSensors,
  totalSensors,
  canEditAssets,
  hasPrimarySensor,
  isScanningDpi,
  isApprovingBaseline,
  onScanDpi,
  onApproveProtocolBaseline,
  onOpenTopology,
  onOpenLiveLogs,
}: Props) {
  const { t } = useLang();
  const [selectedOscProto, setSelectedOscProto] = useState<string>("ALL");
  const [showCh1, setShowCh1] = useState(true);
  const [showCh2, setShowCh2] = useState(true);

  const wave = useMemo(
    () => buildTelemetryWaveform(edges, selectedOscProto),
    [edges, selectedOscProto],
  );

  const selectedOscEdges = useMemo(
    () =>
      selectedOscProto === "ALL"
        ? edges
        : edges.filter(
            (e) => e.protocol.replace(/\?+$/, "").toUpperCase() === selectedOscProto,
          ),
    [edges, selectedOscProto],
  );
  const selectedOscUnapproved = selectedOscEdges.filter((e) => !e.is_baseline_approved).length;

  return (
    <Card
      className="lg:col-span-7"
      title={t(
        "Veri Güdümlü SPAN Oturum Osiloskopu & L7 Protokol Kumandası",
        "Data-Driven SPAN Session Oscilloscope & L7 Protocol Controller",
      )}
      subtitle={t(
        "Eğriler doğrudan veritabanındaki gerçek L7 oturum hacimlerinden ve baseline onay oranından çizilir (simülasyon içermez)",
        "Waveforms are plotted directly from observed L7 session volumes and baseline approval ratios (zero synthetic curves)",
      )}
      actions={
        <div className="flex items-center gap-1.5">
          {selectedOscProto !== "ALL" && (
            <Button size="sm" variant="secondary" onClick={() => setSelectedOscProto("ALL")}>
              {t("Tüm Spektrum", "All Spectrum")}
            </Button>
          )}
          {hasPrimarySensor && canEditAssets && (
            <Button size="sm" variant="outline" disabled={isScanningDpi} onClick={onScanDpi}>
              {isScanningDpi
                ? t("Taranıyor…", "Scanning…")
                : t("⚡ Örnek 7-Protokol DPI Çalıştır", "⚡ Run Sample 7-Protocol DPI")}
            </Button>
          )}
        </div>
      }
    >
      <div className="rounded-md border border-white/[0.08] bg-[#09090B] p-3.5 text-white">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCh1((v) => !v)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-0.5 transition ${
                showCh1
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-400"
                  : "border-white/[0.08] bg-[#18181B] text-zinc-500"
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${showCh1 ? "bg-sky-400" : "bg-zinc-600"}`} />
              CH1: {selectedOscProto} SESSIONS ({wave.totalSessions})
            </button>
            <button
              type="button"
              onClick={() => setShowCh2((v) => !v)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-0.5 transition ${
                showCh2
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  : "border-white/[0.08] bg-[#18181B] text-zinc-500"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${showCh2 ? "bg-emerald-400" : "bg-zinc-600"}`}
              />
              CH2: BASELINE APPROVED (%{wave.approvalPct})
            </button>
          </div>
          <span className="text-zinc-400 tabular-nums">
            SENSORS: <strong className="text-emerald-400">{connectedSensors}/{totalSensors}</strong> ·{" "}
            <strong className="text-sky-300">{wave.modeLabel}</strong>
          </span>
        </div>

        <svg viewBox="0 0 680 145" className="h-36 w-full select-none">
          <defs>
            <linearGradient id="osc-sky-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="osc-emerald-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10B981" stopOpacity="0.2" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {[25, 55, 85, 115].map((y) => (
            <line
              key={y}
              x1="0"
              y1={y}
              x2="680"
              y2={y}
              stroke="#18181B"
              strokeWidth="1"
              strokeDasharray="3,3"
            />
          ))}
          {[68, 136, 204, 272, 340, 408, 476, 544, 612].map((x) => (
            <line key={x} x1={x} y1="0" x2={x} y2="140" stroke="#18181B" strokeWidth="1" />
          ))}

          {showCh2 && (
            <>
              <path
                d={`${wave.ch2Path} L 680 140 L 0 140 Z`}
                fill="url(#osc-emerald-fill)"
              />
              <path d={wave.ch2Path} fill="none" stroke="#10B981" strokeWidth="1.8" />
            </>
          )}

          {showCh1 && (
            <>
              <path
                d={`${wave.ch1Path} L 680 140 L 0 140 Z`}
                fill="url(#osc-sky-fill)"
              />
              <path d={wave.ch1Path} fill="none" stroke="#38BDF8" strokeWidth="2.4" />
            </>
          )}

          {wave.totalFlows === 0 ? (
            <text
              x="340"
              y="74"
              textAnchor="middle"
              fill="#71717A"
              className="font-mono text-[10px] font-semibold"
            >
              {t(
                "GÖZLEMLENEN OTURUM YOK — PCAP YÜKLEYİN VEYA SENSÖR WATCH SERVİSİNİ BAŞLATIN",
                "0 OBSERVED SESSIONS — UPLOAD PCAP OR START SENSOR WATCH DAEMON",
              )}
            </text>
          ) : (
            wave.markers.map((pt) => {
              const active = selectedOscProto === pt.proto;
              return (
                <g
                  key={`${pt.proto}-${pt.x}`}
                  onClick={() =>
                    setSelectedOscProto((cur) => (cur === pt.proto ? "ALL" : pt.proto))
                  }
                  className="cursor-pointer"
                >
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={active ? "6" : "4.2"}
                    fill={active ? "#38BDF8" : "#09090B"}
                    stroke="#38BDF8"
                    strokeWidth="2"
                  />
                  <rect
                    x={pt.x - 42}
                    y={pt.y - 23}
                    width="84"
                    height="15"
                    rx="3"
                    fill={active ? "#2563EB" : "#111113"}
                    stroke={active ? "#60A5FA" : "rgba(255,255,255,0.16)"}
                  />
                  <text
                    x={pt.x}
                    y={pt.y - 13}
                    textAnchor="middle"
                    fill="#FFFFFF"
                    className="font-mono text-[7.5px] font-bold"
                  >
                    {pt.label}
                  </text>
                </g>
              );
            })
          )}
        </svg>

        <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-white/[0.08] pt-3 sm:grid-cols-4 xl:grid-cols-7">
          {SPECTRUM_PROTOCOLS.map((item) => {
            const stat = protoStats.get(item.proto);
            const isSeen = Boolean(stat && stat.flows > 0);
            const isSelected = selectedOscProto === item.proto;
            return (
              <button
                key={item.proto}
                type="button"
                onClick={() =>
                  setSelectedOscProto((cur) => (cur === item.proto ? "ALL" : item.proto))
                }
                className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-left font-mono text-[10px] transition ${
                  isSelected
                    ? "border-blue-500 bg-blue-600/20 text-white ring-1 ring-blue-500/40"
                    : isSeen
                      ? "border-emerald-500/25 bg-emerald-500/[0.07] text-zinc-200 hover:border-emerald-500/50"
                      : "border-white/[0.08] bg-[#111113] text-zinc-400 hover:border-white/[0.2]"
                }`}
              >
                <div className="flex items-center justify-between font-bold">
                  <span>{item.proto}</span>
                  <span className="text-[9px] opacity-75">{item.port}</span>
                </div>
                <div className="mt-0.5 text-[9px] text-emerald-400 tabular-nums">
                  {isSeen ? `${stat!.flows}f · ${stat!.conns}s` : t("0 oturum", "0 sessions")}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#111113] px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="rounded border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400">
              {selectedOscProto}
            </span>
            <span className="text-zinc-300 tabular-nums">
              {t(
                `${selectedOscEdges.length} aktif akış · ${selectedOscUnapproved} baseline onayı bekliyor`,
                `${selectedOscEdges.length} active flows · ${selectedOscUnapproved} pending baseline approval`,
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {canEditAssets && selectedOscUnapproved > 0 && (
              <Button
                size="sm"
                variant="outline"
                disabled={isApprovingBaseline}
                onClick={() => onApproveProtocolBaseline(selectedOscProto)}
              >
                {t(
                  `✓ ${selectedOscProto === "ALL" ? "Tümünü" : selectedOscProto} Baseline Onayla (${selectedOscUnapproved})`,
                  `✓ Approve ${selectedOscProto} Baseline (${selectedOscUnapproved})`,
                )}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onOpenTopology(selectedOscProto)}
            >
              {t("Topolojide Aç →", "Open in Topology →")}
            </Button>
            <Button size="sm" variant="secondary" onClick={onOpenLiveLogs}>
              {t("Canlı Log Tablosu →", "Live Log Table →")}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
