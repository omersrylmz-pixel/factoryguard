import { useState } from "react";
import { useLang } from "../../i18n";
import { Badge, Button } from "../ui";

export interface OnboardingReadinessInput {
  sitesCount: number;
  sensorsCount: number;
  totalAssets: number;
  verifiedCount: number;
  totalFlows: number;
  approvedFlowsCount: number;
}

export function computeOnboardingProgress(input: OnboardingReadinessInput) {
  const step1Done = input.sensorsCount > 0 && input.totalAssets > 0 && input.totalFlows > 0;
  const step2Done = input.totalAssets > 0 && input.verifiedCount >= input.totalAssets;
  const step3Done = input.totalFlows > 0 && input.approvedFlowsCount >= input.totalFlows;
  const completedSteps = [step1Done, step2Done, step3Done].filter(Boolean).length;
  const progressPct = Math.round((completedSteps / 3) * 100);
  return {
    step1Done,
    step2Done,
    step3Done,
    completedSteps,
    progressPct,
    allComplete: completedSteps === 3,
    isFreshEmptyDb: input.sitesCount === 0 || (input.totalAssets === 0 && input.totalFlows === 0),
  };
}

interface Props extends OnboardingReadinessInput {
  canEditAssets: boolean;
  isBusy: boolean;
  onStep1Capture: () => void;
  onStep2Verify: () => void;
  onStep3Baseline: () => void;
  onOpenSettings: () => void;
}

export function OnboardingWizard(props: Props) {
  const { t } = useLang();
  const state = computeOnboardingProgress(props);
  const [collapsed, setCollapsed] = useState(false);

  const unverifiedCount = Math.max(0, props.totalAssets - props.verifiedCount);
  const unapprovedFlows = Math.max(0, props.totalFlows - props.approvedFlowsCount);

  if (state.allComplete && collapsed) {
    return (
      <div className="flex items-center justify-between rounded-md border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2 text-xs">
        <span className="font-medium text-emerald-700 dark:text-emerald-300">
          {t(
            "✓ 3/3 OT Devreye Alma Adımı Tamamlandı (Pasif Keşif · Cihaz Doğrulama · IEC 62443 Baseline Kilidi)",
            "✓ 3/3 OT Commissioning Steps Completed (Passive Discovery · Asset Verification · IEC 62443 Baseline Lock)",
          )}
        </span>
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="cursor-pointer font-mono text-[11px] font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
        >
          {t("Rehberi Aç ▾", "Expand Guide ▾")}
        </button>
      </div>
    );
  }

  const steps = [
    {
      step: "01",
      done: state.step1Done,
      title: t("1. SPAN Portunu Bağla veya PCAP Yükle", "1. Connect SPAN Port or Upload PCAP"),
      desc:
        props.sitesCount === 0
          ? t(
              "Henüz fabrika tanımlı değil. Önce Ayarlar'dan fabrika ve pasif sensör oluşturun.",
              "No plant site configured yet. Create a site and passive sensor in Settings first.",
            )
          : props.sensorsCount === 0
            ? t(
                "Kayıtlı pasif sensör yok. Sensör anahtarı üretin veya 7/24 watch servisini başlatın.",
                "No passive sensor enrolled. Generate a sensor token or start the 24/7 watch daemon.",
              )
            : t(
                "18 endüstriyel protokolde 0-Tx pasif L7 trafik yakalayın.",
                "Capture 0-Tx passive L7 traffic across 18 industrial protocols.",
              ),
      cta:
        props.sitesCount === 0
          ? t("Fabrika Oluştur (Ayarlar) →", "Create Plant Site →")
          : props.sensorsCount === 0
            ? t("Pasif Sensör Kaydet →", "Enroll Passive Sensor →")
            : t("18-Protokol Örnek DPI Çalıştır ⚡", "Run Multi-Protocol Sample DPI ⚡"),
      onClick: props.sitesCount === 0 ? props.onOpenSettings : props.onStep1Capture,
    },
    {
      step: "02",
      done: state.step2Done,
      title: t("2. Keşfedilen OT Cihazlarını Doğrula", "2. Verify Discovered OT Devices"),
      desc: t(
        `${props.verifiedCount}/${props.totalAssets} varlık doğrulandı (${unverifiedCount} onay bekliyor).`,
        `${props.verifiedCount}/${props.totalAssets} assets verified (${unverifiedCount} pending).`,
      ),
      cta:
        unverifiedCount > 0 && props.canEditAssets
          ? t(`✓ ${unverifiedCount} Cihazı Hemen Doğrula`, `✓ Verify ${unverifiedCount} Devices Now`)
          : t("Envanteri İncele →", "Inspect Inventory →"),
      onClick: props.onStep2Verify,
    },
    {
      step: "03",
      done: state.step3Done,
      title: t("3. Baseline Kilitle & Conduit Kuralı Üret", "3. Lock Baseline & Generate Conduit Rules"),
      desc: t(
        `${props.approvedFlowsCount}/${props.totalFlows} akış baseline onaylı (Zero-Trust Firewall hazır).`,
        `${props.approvedFlowsCount}/${props.totalFlows} flows baseline approved (Zero-Trust Firewall ready).`,
      ),
      cta:
        unapprovedFlows > 0 && props.canEditAssets
          ? t(`✓ ${unapprovedFlows} Akışı Baseline Kilitle`, `✓ Lock ${unapprovedFlows} Flows as Baseline`)
          : t("Topoloji & Conduit Kuralları →", "Topology & Conduit Rules →"),
      onClick: props.onStep3Baseline,
    },
  ];

  return (
    <div className="rounded-md border border-zinc-200 bg-white p-3.5 dark:border-white/[0.08] dark:bg-[#111113]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="font-mono text-[11px] font-bold tracking-wider text-sky-500 uppercase">
            {state.isFreshEmptyDb
              ? t("İLK KURULUM SİHİRBAZI (0-TX DEVREYE ALMA)", "FIRST-RUN ONBOARDING WIZARD (0-TX SETUP)")
              : t("OT DEVREYE ALMA & BASELINE HAZIRLIK REHBERİ", "OT COMMISSIONING & BASELINE READINESS")}
          </span>
          <Badge tone={state.allComplete ? "emerald" : "amber"} dot>
            {state.completedSteps}/3 (%{state.progressPct})
          </Badge>
        </div>
        <div className="flex items-center gap-3">
          <div className="h-1.5 w-28 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${state.progressPct}%` }}
            />
          </div>
          {state.allComplete && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="cursor-pointer font-mono text-[11px] text-zinc-400 hover:text-zinc-200"
            >
              {t("Küçült ▴", "Collapse ▴")}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {steps.map((item) => (
          <div
            key={item.step}
            className="flex flex-col justify-between rounded-md border border-zinc-200 bg-zinc-50 p-3 dark:border-white/[0.08] dark:bg-[#18181B]"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-bold tracking-wider text-sky-400 uppercase">
                  {t(`ADIM ${item.step}`, `STEP ${item.step}`)}
                </span>
                <Badge tone={item.done ? "emerald" : "amber"} dot>
                  {item.done ? t("Tamamlandı", "Completed") : t("Aksiyon Bekliyor", "Action Needed")}
                </Badge>
              </div>
              <div className="mt-1 text-xs font-bold text-[#1C2434]">{item.title}</div>
              <p className="mt-0.5 text-[11px] text-[#64748B]">{item.desc}</p>
            </div>
            <div className="mt-2.5">
              <Button
                size="sm"
                variant={item.done ? "secondary" : "outline"}
                className="w-full"
                disabled={props.isBusy}
                onClick={item.onClick}
              >
                {item.cta}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
