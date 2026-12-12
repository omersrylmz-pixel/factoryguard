import type { CommunicationEdge } from "../types/api";

export type FirewallVendor = "fortigate" | "paloalto" | "cisco" | "nftables";

/**
 * IEC 62443 Zone & Conduit güvenlik duvarı kuralları üreticisi.
 *
 * Sıfır-Güven (Zero-Trust) Güvenlik Kilidi:
 * Yalnızca mühendis tarafından doğrulanıp `is_baseline_approved === true` olarak işaretlenmiş
 * bilinen-iyi (known-good) akışlar için izin (allowlist) kuralı üretir. Onaylı akış yoksa
 * yetkisiz veya zararlı OT trafiğini yanlışlıkla beyaz listeye almamak için kural üretimini kilitler.
 */
export function buildFirewallRules(edges: CommunicationEdge[], vendor: FirewallVendor): string {
  if (edges.length === 0) {
    return "# BLOCKED: No communication flows observed yet.";
  }

  const approved = edges.filter((e) => e.is_baseline_approved);
  if (approved.length === 0) {
    return [
      "# BLOCKED (ZERO-TRUST SAFETY LOCK): 0 baseline-approved communication flows.",
      "# FactoryGuard Lite refuses to generate allowlist conduit policies from unapproved traffic",
      "# to prevent accidentally allowlisting unauthorized or malicious OT sessions.",
      "# Action: Verify and approve known-good plant flows as Baseline first.",
    ].join("\n");
  }

  const targetEdges = approved;

  if (vendor === "fortigate") {
    const lines = [
      "# FactoryGuard Lite — IEC 62443 Conduit Policy (FortiOS / FortiGate Rugged)",
      "config firewall policy",
    ];
    targetEdges.forEach((e, idx) => {
      const proto = e.protocol.replace(/\?+$/, "").toUpperCase();
      const port = e.target_port ?? 502;
      lines.push(
        `    edit ${100 + idx}`,
        `        set name "OT_CONDUIT_${proto}_${port}_${idx + 1}"`,
        `        set srcintf "ot-zone-src"`,
        `        set dstintf "ot-zone-dst"`,
        `        set srcaddr "${e.source_ip ?? e.source_label}"`,
        `        set dstaddr "${e.target_ip ?? e.target_label}"`,
        `        set action accept`,
        `        set schedule "always"`,
        `        set service "${proto}_TCP_${port}"`,
        `        set logtraffic all`,
        `        set comments "Baseline flow: ${e.source_label} -> ${e.target_label} (${proto}:${port})"`,
        `    next`,
      );
    });
    lines.push(
      "    edit 999",
      '        set name "OT_DEFAULT_DENY_UNAPPROVED"',
      '        set srcintf "any"',
      '        set dstintf "any"',
      '        set srcaddr "all"',
      '        set dstaddr "all"',
      "        set action deny",
      "        set logtraffic all",
      "    next",
      "end",
    );
    return lines.join("\n");
  }

  if (vendor === "paloalto") {
    const lines = [
      "# FactoryGuard Lite — IEC 62443 Conduit Policy (Palo Alto Networks PAN-OS)",
    ];
    targetEdges.forEach((e, idx) => {
      const proto = e.protocol.replace(/\?+$/, "").toLowerCase();
      const port = e.target_port ?? 502;
      const ruleName = `OT-CONDUIT-${idx + 1}-${proto.toUpperCase()}`;
      lines.push(
        `set rulebase security rules ${ruleName} from OT-L2-SUPERVISORY to OT-L1-CONTROL`,
        `set rulebase security rules ${ruleName} source ${e.source_ip ?? "any"} destination ${e.target_ip ?? "any"}`,
        `set rulebase security rules ${ruleName} application ${proto} service service-tcp-${port} action allow log-end yes`,
      );
    });
    lines.push(
      "set rulebase security rules OT-CONDUIT-DEFAULT-DENY from any to any source any destination any application any service any action deny log-end yes",
    );
    return lines.join("\n");
  }

  if (vendor === "cisco") {
    const lines = [
      "! FactoryGuard Lite — IEC 62443 Conduit ACL (Cisco Industrial Ethernet / IOS-XE)",
      "ip access-list extended OT_PURDUE_CONDUIT_ACL",
    ];
    targetEdges.forEach((e) => {
      const proto = e.protocol.replace(/\?+$/, "").toUpperCase();
      const port = e.target_port ?? 502;
      const src = e.source_ip ? `host ${e.source_ip}` : "any";
      const dst = e.target_ip ? `host ${e.target_ip}` : "any";
      lines.push(
        ` remark Allow ${proto} from ${e.source_label} to ${e.target_label}`,
        ` permit tcp ${src} ${dst} eq ${port}`,
      );
    });
    lines.push(" remark Block all unapproved cross-zone OT traffic", " deny ip any any log");
    return lines.join("\n");
  }

  const lines = [
    "# FactoryGuard Lite — IEC 62443 Conduit Ruleset (Linux nftables)",
    "table inet factoryguard_ot_conduit {",
    "  chain forward {",
    "    type filter hook forward priority 0; policy drop;",
    "    ct state established,related accept",
  ];
  targetEdges.forEach((e) => {
    const proto = e.protocol.replace(/\?+$/, "").toUpperCase();
    const port = e.target_port ?? 502;
    const src = e.source_ip ?? "0.0.0.0/0";
    const dst = e.target_ip ?? "0.0.0.0/0";
    lines.push(
      `    ip saddr ${src} ip daddr ${dst} tcp dport ${port} accept comment "${proto}: ${e.source_label} -> ${e.target_label}"`,
    );
  });
  lines.push(
    '    log prefix "[FG-OT-CONDUIT-DROP] " flags all counter drop',
    "  }",
    "}",
  );
  return lines.join("\n");
}
