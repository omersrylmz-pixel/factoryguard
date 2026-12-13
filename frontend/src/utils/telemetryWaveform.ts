import type { CommunicationEdge } from "../types/api";

export interface WaveformMarker {
  x: number;
  y: number;
  proto: string;
  label: string;
}

export interface TelemetryWaveform {
  ch1Path: string;
  ch2Path: string;
  totalFlows: number;
  totalSessions: number;
  approvedSessions: number;
  approvalPct: number;
  modeLabel: string;
  markers: WaveformMarker[];
}

const WIDTH = 680;
const BASELINE_Y = 124;
const PEAK_Y = 24;
const BINS = 18;

function cleanProto(raw: string): string {
  return (raw || "UNKNOWN").replace(/\?+$/, "").toUpperCase();
}

function pointsToSmoothPath(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length === 0) return `M 0 ${BASELINE_Y} L ${WIDTH} ${BASELINE_Y}`;
  if (points.length === 1) return `M 0 ${points[0].y} L ${WIDTH} ${points[0].y}`;
  const parts = [`M ${points[0].x} ${points[0].y.toFixed(1)}`];
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const midX = ((prev.x + curr.x) / 2).toFixed(1);
    parts.push(`C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x} ${curr.y.toFixed(1)}`);
  }
  return parts.join(" ");
}

/**
 * Gözlemlenen gerçek ağ akışlarından (`CommunicationEdge[]`) deterministik, sıfır-simülasyonlu
 * SVG osiloskop eğrileri üretir. Hiç akış yoksa düz sıfır-sinyal çizgisi (`y = 124`) döndürür.
 */
export function buildTelemetryWaveform(
  edges: ReadonlyArray<CommunicationEdge>,
  selectedProto = "ALL",
): TelemetryWaveform {
  const targetProto = selectedProto.toUpperCase();
  const filtered =
    targetProto === "ALL"
      ? [...edges]
      : edges.filter((e) => cleanProto(e.protocol) === targetProto);

  if (filtered.length === 0) {
    const flat = `M 0 ${BASELINE_Y} L ${WIDTH} ${BASELINE_Y}`;
    return {
      ch1Path: flat,
      ch2Path: flat,
      totalFlows: 0,
      totalSessions: 0,
      approvedSessions: 0,
      approvalPct: 0,
      modeLabel: targetProto === "ALL" ? "0 SESSIONS OBSERVED" : `${targetProto} · 0 SESSIONS`,
      markers: [],
    };
  }

  const sorted = [...filtered].sort(
    (a, b) =>
      new Date(a.first_seen_at).getTime() - new Date(b.first_seen_at).getTime() ||
      a.id.localeCompare(b.id),
  );

  const binTotal = new Array<number>(BINS).fill(0);
  const binApproved = new Array<number>(BINS).fill(0);
  const binTopEdge = new Array<CommunicationEdge | null>(BINS).fill(null);

  sorted.forEach((edge, idx) => {
    const binIdx = Math.min(BINS - 1, Math.floor((idx * BINS) / sorted.length));
    const sessions = Math.max(1, edge.connection_count);
    binTotal[binIdx] += sessions;
    if (edge.is_baseline_approved) {
      binApproved[binIdx] += sessions;
    }
    const prevTop = binTopEdge[binIdx];
    if (!prevTop || sessions > prevTop.connection_count) {
      binTopEdge[binIdx] = edge;
    }
  });

  const peakBin = Math.max(1, ...binTotal);
  const stepX = WIDTH / (BINS - 1);

  const ch1Pts: { x: number; y: number }[] = [];
  const ch2Pts: { x: number; y: number }[] = [];

  for (let i = 0; i < BINS; i += 1) {
    const x = Math.round(i * stepX);
    const ratio1 = binTotal[i] / peakBin;
    const ratio2 = binApproved[i] / peakBin;
    const y1 = BASELINE_Y - ratio1 * (BASELINE_Y - PEAK_Y);
    const y2 = BASELINE_Y - ratio2 * (BASELINE_Y - (PEAK_Y + 12));
    ch1Pts.push({ x, y: y1 });
    ch2Pts.push({ x, y: Math.min(BASELINE_Y, Math.max(y1, y2)) });
  }

  // En yüksek oturum hacmine sahip en fazla 4 protokol/akış tepesine gerçek veri işaretçisi koy
  const candidateMarkers: { bin: number; sessions: number; proto: string }[] = [];
  const seenProtos = new Set<string>();
  for (let i = 1; i < BINS - 1; i += 1) {
    const top = binTopEdge[i];
    if (!top || binTotal[i] <= 0) continue;
    const proto = cleanProto(top.protocol);
    candidateMarkers.push({ bin: i, sessions: binTotal[i], proto });
  }
  candidateMarkers.sort((a, b) => b.sessions - a.sessions);

  const markers: WaveformMarker[] = [];
  for (const cand of candidateMarkers) {
    if (markers.length >= 4) break;
    if (targetProto === "ALL" && seenProtos.has(cand.proto) && candidateMarkers.length > 4) {
      continue;
    }
    if (markers.some((m) => Math.abs(m.x - ch1Pts[cand.bin].x) < 95)) {
      continue;
    }
    seenProtos.add(cand.proto);
    const pt = ch1Pts[cand.bin];
    markers.push({
      x: Math.min(WIDTH - 48, Math.max(48, pt.x)),
      y: Math.max(30, Math.round(pt.y)),
      proto: cand.proto,
      label: `${cand.proto} · ${cand.sessions}s`,
    });
  }

  const totalSessions = sorted.reduce((acc, e) => acc + Math.max(1, e.connection_count), 0);
  const approvedSessions = sorted
    .filter((e) => e.is_baseline_approved)
    .reduce((acc, e) => acc + Math.max(1, e.connection_count), 0);
  const approvalPct = totalSessions > 0 ? Math.round((approvedSessions / totalSessions) * 100) : 0;

  return {
    ch1Path: pointsToSmoothPath(ch1Pts),
    ch2Path: pointsToSmoothPath(ch2Pts),
    totalFlows: sorted.length,
    totalSessions,
    approvedSessions,
    approvalPct,
    modeLabel:
      targetProto === "ALL"
        ? `${sorted.length} FLOWS · ${totalSessions} SESSIONS`
        : `${targetProto} · ${sorted.length} FLOWS · ${totalSessions} SESSIONS`,
    markers,
  };
}
