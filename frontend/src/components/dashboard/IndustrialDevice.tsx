import { useId, useState } from "react";
import { useLang } from "../../i18n";
import { illustrationKind } from "./dashboardData";
import { deviceIllustrationFor, deviceImageUrl, deviceSizes, illustrationLabel, type DeviceSize, type DeviceType } from "./deviceAssets";

const sizes = { sm: 44, md: 78, lg: 132, detail: 220 };

export function IndustrialDevice({ type, deviceType, formFactor, size = "md", description, decorative = false, selected = false, eager = false, frameWidth }: {
  type: DeviceType; size?: DeviceSize; description?: string;
  deviceType?: string | null; formFactor?: string | null;
  decorative?: boolean; selected?: boolean; eager?: boolean; frameWidth?: number;
}) {
  const { t } = useLang();
  const illustration = deviceIllustrationFor(type, deviceType, formFactor);
  const src = deviceImageUrl(illustration.asset, size);
  const label = description ?? illustrationLabel(illustration.type, formFactor, t);
  return <DeviceImage key={src} src={src} fallbackType={illustration.svgType} aspect={illustration.aspect} size={size}
    label={label} decorative={decorative} selected={selected} eager={eager} frameWidth={frameWidth} />;
}

function DeviceImage({ src, fallbackType, aspect, size, label, decorative, selected, eager, frameWidth }: {
  src: string; fallbackType: DeviceType; aspect: number; size: DeviceSize; label: string;
  decorative: boolean; selected: boolean; eager: boolean; frameWidth?: number;
}) {
  const [state, setState] = useState<"loading" | "ready" | "fallback">("loading");
  const { width, height, image } = deviceSizes[size];
  const slotWidth = frameWidth ?? width;
  const slotHeight = Math.round(height * slotWidth / width);
  // The WebP is square, while the visible artwork fills at most 92% of its longest axis.
  const square = Math.min(slotWidth / Math.min(1, aspect), slotHeight / Math.min(1, 1 / aspect));
  return (
    <span data-image-state={state} aria-busy={state === "loading" && !decorative ? true : undefined}
      className={`relative grid max-w-full shrink-0 place-items-center overflow-hidden rounded-(--fg-radius) ${selected ? "bg-fg-accent/8" : ""}`}
      style={{ width: slotWidth, height: slotHeight }}>
      {state === "loading" && <span aria-hidden="true" className="absolute inset-1 rounded-(--fg-radius) bg-fg-elevated/40" />}
      {state === "fallback"
        ? <span role={decorative ? undefined : "img"} aria-label={decorative ? undefined : label} className="absolute inset-0 grid place-items-center">
            <IndustrialDeviceSvg type={fallbackType} size={size} />
          </span>
        : <img src={src} alt={decorative ? "" : label} width={image} height={image}
            loading={eager ? "eager" : "lazy"} decoding="async" onLoad={() => setState("ready")} onError={() => setState("fallback")}
            className="absolute top-1/2 left-1/2 block max-w-none -translate-x-1/2 -translate-y-1/2 object-contain"
            style={{ width: square, height: square }} />}
    </span>
  );
}

export function IndustrialDeviceSvg({ type, size = "md" }: { type: DeviceType; size?: DeviceSize }) {
  const id = useId();
  const face = `url(#${id}-face)`;
  const top = `url(#${id}-top)`;
  const screen = `url(#${id}-screen)`;
  const kind = illustrationKind(type);
  const slots = (x: number, y: number, count: number, step: number) => (
    Array.from({ length: count }, (_, i) => <path key={i} d={`M${x + i * step} ${y}v5`} stroke="#182533" strokeWidth="1.3" />)
  );
  const chassis = (x: number, y: number, w: number, h: number, d = 13) => (
    <>
      <path d={`M${x} ${y}l${d} -9h${w}l-${d} 9Z`} fill={top} stroke="#8a98a5" strokeWidth=".6" />
      <path d={`M${x + w} ${y}l${d} -9v${h}l-${d} 9Z`} fill="#273746" stroke="#687787" strokeWidth=".6" />
      <rect x={x} y={y} width={w} height={h} rx="1.4" fill={face} stroke="#8493a3" strokeWidth=".7" />
    </>
  );
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 124 78" width={sizes[size]} height={sizes[size] * 78 / 124}
      aria-hidden="true" focusable="false" className="h-auto max-w-full shrink-0">
      <defs>
        <linearGradient id={`${id}-face`} x2=".9" y2="1">
          <stop stopColor="#536476"/><stop offset="1" stopColor="#2b3846"/>
        </linearGradient>
        <linearGradient id={`${id}-top`} x2="0" y2="1">
          <stop stopColor="#a0acb6"/><stop offset="1" stopColor="#526371"/>
        </linearGradient>
        <linearGradient id={`${id}-screen`} x2="0" y2="1">
          <stop stopColor="#173648"/><stop offset="1" stopColor="#091722"/>
        </linearGradient>
      </defs>
      {kind === "plc" && <>
        <path d="M5 55h110v10H5z" fill={top} stroke="#718297"/><path d="M10 60h6m88 0h6" stroke="#182532" strokeWidth="3"/>
        {chassis(18, 26, 82, 39)}
        {[21, 45, 62, 79].map((x, i) => <g key={x}>
          <rect x={x} y="28" width={i === 0 ? 21 : 15} height="33" rx="1" fill="#354654" stroke="#80909c" strokeWidth=".55"/>
          {slots(x + 2, 30, i === 0 ? 6 : 4, 2.7)}
          {i ? <><rect x={x + 3} y="39" width="8" height="19" rx="1" fill="#667f90"/><path d={`M${x+5} 41v16m3-16v16`} stroke="#a0bac6"/></> : <rect x={x + 4} y="43" width="9" height="7" rx="1" fill="#162532"/>}
        </g>)}
      </>}
      {kind === "hmi" && <>
        {chassis(16, 22, 82, 45, 10)}
        <rect x="23" y="28" width="64" height="32" rx="2" fill={screen} stroke="#91a8b8" />
        <path d="M31 50h10V39h10v12h12V36h10v11h7" fill="none" stroke="#83a9b6" strokeWidth="1.4"/>
        <path d="M33 54h44m-18-21h13" stroke="#476771"/>
        <path d="M92 33v4m0 6v4m0 6v4" stroke="#a4b0bd" strokeWidth="1.3"/>
      </>}
      {kind === "scada" && <>
        {chassis(20, 23, 77, 43)}
        {[26, 39, 52].map(y => <g key={y}>
          <rect x="24" y={y} width="69" height="10" rx="1" fill="#192631" stroke="#7e8b9a" strokeWidth=".7"/>
          {slots(28, y + 2, 14, 3.4)}
          <path d={`M81 ${y+3}h7v4h-7z`} fill="#718695"/>
        </g>)}
      </>}
      {kind === "switch" && <>
        {chassis(14, 34, 91, 25)}
        {Array.from({length: 8}, (_,i) => <g key={i} transform={`translate(${19+i*10},40)`}>
          <rect width="8" height="11" rx="1" fill="#17252f" stroke="#9aabb5" strokeWidth=".7"/>
          <path d="M2 3h4v2H5v3H3V5H2Z" fill="#778591"/>
        </g>)}
      </>}
      {kind === "rtu" && <>
        {chassis(27, 24, 61, 43)}
        <rect x="32" y="32" width="26" height="17" rx="2" fill="#233843" stroke="#8193a3"/>
        <path d="M36 40h16m-16 4h10" stroke="#678b99"/>
        <path d="M81 34V12l7-5" fill="none" stroke="#8999a5" strokeWidth="2.6"/>
        {[33, 40, 47, 54, 61, 68, 75, 82].map(x => <rect key={x} x={x} y="54" width="4" height="7" rx=".8" fill="#172633" stroke="#8291a0" strokeWidth=".6"/>)}
      </>}
      {kind === "workstation" && <>
        {chassis(14, 21, 58, 33, 8)}
        <rect x="18" y="25" width="50" height="25" rx="1" fill={screen} stroke="#8da4b2" />
        <path d="M23 43l10-8 9 4 14-9h7m-34 26h25m-13-3v8m-11 1h25" fill="none" stroke="#768e9b" strokeWidth="1.4"/>
        {chassis(82, 28, 22, 37, 8)}
        <path d="M85 34h15m-15 4h15m-15 4h15m-15 13h15" stroke="#a1aab4" strokeWidth="1.2" />
      </>}
      {kind === "unknown" && <>
        {chassis(27, 23, 62, 43)}
        <rect x="32" y="28" width="52" height="30" rx="2" fill="#3d4e5a" stroke="#728491"/>
        <path d="M36 33h15m-15 4h15m-15 4h15m14-8v18m4-18v18m4-18v18m4-18v18" stroke="#8193a0" strokeWidth="1.2"/>
        <path d="M35 60h11m26 0h10" stroke="#14222f" strokeWidth="3"/>
      </>}
    </svg>
  );
}
