// Backend Pydantic şemalarının TypeScript karşılıkları.

export type Role = "owner" | "admin" | "analyst" | "viewer";
export type Criticality = "low" | "medium" | "high" | "critical";

export interface OrgMembership {
  id: string;
  name: string;
  role: Role;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  mfa_enabled?: boolean;
}

export interface MfaSetupOut {
  secret: string;
  otpauth_uri: string;
  mfa_enabled: boolean;
}

export interface MaintenanceRunOut {
  organization_id: string;
  retention_days: number;
  cutoff_iso: string;
  observations_purged: number;
  audit_logs_purged: number;
  risk_evaluation: Record<string, number>;
}

export interface MeResponse {
  user: User;
  organizations: OrgMembership[];
}

export interface TokenResponse extends MeResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export interface Organization {
  id: string;
  name: string;
  plan: string;
  created_at: string;
  role: Role;
}

export interface Member {
  user_id: string;
  email: string;
  full_name: string;
  role: Role;
  is_active: boolean;
}

export interface Site {
  id: string;
  organization_id: string;
  name: string;
  industry: string | null;
  timezone: string;
  created_at: string;
}

export interface Zone {
  id: string;
  organization_id: string;
  site_id: string;
  name: string;
  description: string | null;
  criticality: Criticality;
  created_at: string;
}

export interface AuditLog {
  id: string;
  user_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface InventoryCounts {
  total: number;
  verified: number;
  unverified: number;
  industrial: number;
}

export interface AssetPage extends Page<Asset> {
  counts: InventoryCounts;
}

export type CaptureProvenance = "sensor" | "historical" | "demo" | "unknown" | "mixed";
export type EvidenceScope = Exclude<CaptureProvenance, "mixed"> | "all";
export interface FlowContribution {
  provenance: CaptureProvenance;
  input_format: string;
  connection_count: number;
}
export type ObservationStatus = "fresh" | "stale" | "historical" | "demo" | "unknown" | "no_observations";

export type SensorSourceProfile = "archive" | "live_zeek";

export type SensorConnection = "awaiting_first_contact" | "online" | "offline" | "disabled" | "unknown";

export interface SensorHealth {
  overall_status: "normal" | "setup_pending" | "review" | "delayed" | "critical" | "disconnected" | "disabled" | "insufficient_data";
  connection_status: SensorConnection;
  observation_status: "current" | "delayed" | "no_observations" | "unmeasurable" | "not_applicable";
  delivery_status: "no_delivery" | "successful" | "pending" | "retrying" | "delayed" | "identity_issue" | "quarantined" | "unknown";
  queue: {
    status: "empty" | "backlog" | "aged" | "capacity" | "unknown";
    bytes_pct: number | null;
    batches_pct: number | null;
  };
  storage_status: string;
  data_quality_status: "accepted" | "delayed" | "attention" | "unknown";
  coverage_status: "gaps_detected" | "no_detected_gaps" | "unknown";
  measurement_freshness: "current" | "stale" | "unknown";
  active_reasons: { code: string; level: "critical" | "review" | "delayed" | "information" }[];
  missing_measurements: string[];
  requires_attention: boolean;
  evaluated_at: string;
  reported_at: string | null;
  last_authenticated_contact: string | null;
  last_operational_observation: string | null;
  last_successful_delivery: string | null;
  last_failed_delivery_attempt: string | null;
  last_sensor_admission_at: string | null;
}

export interface SensorHealthSummary extends Record<SensorConnection, number> {
  total: number;
  requires_attention: number;
}

export interface SensorInstallationProgress {
  pairing_status: "legacy" | "registered" | "awaiting_pairing" | "paired" | "revoked";
  paired_at: string | null;
  connection_status: SensorConnection;
  delivery_status: "received" | "pending";
  last_authenticated_delivery_at: string | null;
  observation_status: "accepted" | "pending" | "not_applicable";
  requires_attention: boolean;
}

export interface SensorPairingCode {
  sensor_id: string;
  pairing_code: string;
  expires_at: string;
}

export interface Sensor {
  id: string;
  organization_id: string;
  site_id: string;
  name: string;
  version: string;
  status: "active" | "offline" | "revoked";
  connectivity_status: "active" | "offline" | "revoked";
  is_connected: boolean;
  health?: SensorHealth;
  created_by?: string | null;
  installation?: SensorInstallationProgress;
  credential_fingerprint: string;
  last_seen_at: string | null;
  last_contact_at: string | null;
  last_heartbeat_at: string | null;
  last_ingested_at: string | null;
  last_queue_health_at?: string | null;
  queue_health_status?: "unknown" | "reported" | "stale";
  last_queue_health?: {
    pending_batches?: number | null;
    pending_records?: number | null;
    queue_bytes?: number | null;
    max_queue_bytes?: number | null;
    max_pending_batches?: number | null;
    oldest_event_at?: string | null;
    oldest_pending_at?: string | null;
    queue_age_seconds?: number | null;
    age_warning?: boolean | null;
    quarantined_batches?: number | null;
    storage_status?: string | null;
    coverage_gap_count?: number | null;
    last_successful_send_at?: string | null;
    last_failed_send_at?: string | null;
    last_error_category?: string | null;
    next_attempt_at?: string | null;
    retry_state?: string | null;
  } | null;
  source_profile?: SensorSourceProfile;
  last_operational_observation_at?: string | null;
  last_ingest_integrity?: {
    groups: { scope: CaptureProvenance; decision: string; time_quality: string; stored: number }[];
  } | null;
  last_observation_at: string | null;
  last_sensor_observation_at: string | null;
  last_historical_observation_at: string | null;
  last_ingestion_source: CaptureProvenance | null;
  observation_status: ObservationStatus;
  offline_threshold_seconds: number;
  observation_freshness_seconds: number;
  created_at: string;
}

export interface SensorEnrollResponse extends Sensor {
  sensor_token: string;
}

export interface DiscoveryRun {
  id: string;
  sensor_id: string;
  started_at: string;
  ended_at: string | null;
  status: string;
  devices_seen: number;
}

export interface SensorDetail extends Sensor {
  recent_runs: DiscoveryRun[];
}

export interface SensorUploadAnalyzeResult {
  observation_scope?: Exclude<EvidenceScope, "all">;
  filename: string;
  devices_discovered: number;
  assets_created: number;
  assets_updated: number;
  communications_created: number;
  communications_updated: number;
  open_risks_total: number;
}

export interface FieldEvidence {
  source: string;
  status: "verified" | "unverified" | "inferred";
  recorded_at?: string | null;
  verified_at?: string | null;
}

export interface AssetIntelligence {
  device_type?: string | null;
  device_category?: string | null;
  form_factor?: string | null;
  model_family?: string | null;
  functional_role?: string | null;
  production_line?: string | null;
  process_description?: string | null;
  installation_location?: string | null;
  field_evidence?: Record<string, FieldEvidence>;
}

export type AssetType =
  | "plc"
  | "hmi"
  | "scada_server"
  | "industrial_pc"
  | "network_device"
  | "engineering_workstation"
  | "server"
  | "computer"
  | "unknown_device";

export interface Asset extends AssetIntelligence {
  id: string;
  organization_id: string;
  site_id: string;
  zone_id: string | null;
  name: string | null;
  ip_address: string | null;
  mac_address: string | null;
  hostname: string | null;
  asset_type: AssetType;
  evidence_origin?: "demo" | "operational" | "unknown";
  vendor: string | null;
  model: string | null;
  serial_number: string | null;
  firmware_version: string | null;
  criticality: Criticality;
  confidence: number;
  is_verified: boolean;
  is_active: boolean;
  first_seen_at: string;
  last_seen_at: string;
  created_at: string;
  classification_label: string;
  vendor_status_label: string;
  observed_protocols?: string[];
  last_sensor_id?: string | null;
  scoped_last_observed_at?: string | null;
  is_external?: boolean;
  purdue_level?: string;
}

export interface AssetBulkVerifyResult {
  verified_count: number;
}

export interface AssetIdentifier {
  id: string;
  identifier_type: "ip" | "mac" | "hostname";
  identifier_value: string;
  first_seen_at: string;
  last_seen_at: string;
  confidence: number;
}

export interface AssetObservation {
  id: string;
  sensor_id: string;
  source: string;
  provenance: CaptureProvenance;
  evidence: Record<string, unknown>;
  confidence: number;
  observed_at: string;
}

export interface AssetCommunication {
  id: string;
  direction: "outbound" | "inbound";
  peer_asset_id: string;
  peer_ip: string | null;
  peer_name: string | null;
  protocol: string;
  protocol_confidence?: "observed" | "port_hint" | "none";
  provenance?: CaptureProvenance;
  contributions?: FlowContribution[];
  sensor_id?: string | null;
  source_port: number | null;
  target_port: number | null;
  connection_count: number;
  first_seen_at: string;
  last_seen_at: string;
  cross_zone?: boolean;
  is_baseline_approved?: boolean;
}

export interface AssetDetail extends Asset {
  observation_times?: Partial<Record<Exclude<EvidenceScope, "all">, string>>;
  classification_conflicts?: {
    current: string | null;
    candidate: string;
    hostname: string;
    source: string;
    observed_at: string;
    observation_key: string;
  }[];
  classification_reasons: string[];
  identifiers: AssetIdentifier[];
  observations: AssetObservation[];
  communications: AssetCommunication[];
  risk_findings: RiskFinding[];
}

export interface CsvImportResult {
  processed_rows: number;
  created: number;
  updated: number;
  errors: { row: number; error: string }[];
}

export type RiskStatus = "open" | "investigating" | "accepted" | "resolved" | "false_positive";
export type RiskRuleKey =
  | "NEW_ASSET"
  | "UNKNOWN_OT_ASSET"
  | "UNEXPECTED_COMMUNICATION"
  | "UNAPPROVED_REMOTE_PATH"
  | "KNOWN_VULNERABILITY"
  | "ASSET_NOT_SEEN"
  | "PURDUE_VIOLATION"
  | "CLEARTEXT_OT_ADMIN"
  | "DANGEROUS_OT_COMMAND";

export interface RiskFinding {
  evidence_status?: "current" | "invalid_catalog" | "legacy_unconfirmed";
  observation_scope?: Exclude<EvidenceScope, "all">;
  id: string;
  organization_id: string;
  asset_id: string;
  asset_ip: string | null;
  asset_name: string | null;
  site_id: string | null;
  rule_key: RiskRuleKey;
  title: string;
  short_title?: { tr: string; en: string } | null;
  source_asset_name?: string | null;
  target_asset_name?: string | null;
  description: string;
  severity: Criticality;
  score: number;
  confidence: number;
  score_explanation?: {
    model_version: string;
    evaluated_at: string | null;
    inputs: Record<string, string | number | boolean | null>;
    contributions: Record<string, number> | null;
    missing_fields: string[];
    evidence_reference: Record<string, unknown>;
  } | null;
  evidence: {
    rule_id?: string;
    rule_name?: string;
    finding_category?: "observation" | "potential_concern" | "verified_vulnerability_match";
    triggering_condition?: string;
    evaluated_at?: string;
    what_observed?: string;
    why_important?: string;
    supporting_data?: Record<string, unknown>;
    score_breakdown?: Record<string, number>;
    [key: string]: unknown;
  };
  recommendation: string;
  status: RiskStatus;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
}

export interface RiskHistoryEvent {
  id: string;
  occurred_at: string;
  action: string;
  user_id: string | null;
  metadata: {
    event?: string;
    reason?: string;
    actor?: "user" | "system";
    old_status?: RiskStatus | null;
    new_status?: RiskStatus | null;
    old_score?: number | null;
    new_score?: number | null;
    before?: { resolution_note?: string | null } | null;
    after?: { resolution_note?: string | null } | null;
    [key: string]: unknown;
  };
}

export interface CommunicationEdge {
  transport?: "tcp" | "udp" | null;
  id: string;
  site_id: string;
  source_asset_id: string;
  source_ip: string | null;
  source_label: string;
  source_type: AssetType;
  target_asset_id: string;
  target_ip: string | null;
  target_label: string;
  target_type: AssetType;
  protocol: string;
  protocol_confidence?: "observed" | "port_hint" | "none";
  provenance?: CaptureProvenance;
  contributions?: FlowContribution[];
  sensor_id?: string | null;
  source_port: number | null;
  target_port: number | null;
  connection_count: number;
  first_seen_at: string;
  last_seen_at: string;
  cross_zone?: boolean;
  is_baseline_approved?: boolean;
}

export interface BaselineApproveResult {
  approved_flows: number;
  risks_accepted: number;
}

export type PostureGrade = "A" | "B" | "C" | "D" | "F";

export interface PostureProjection {
  health_score: number;
  grade: PostureGrade;
}

export interface RiskPosture {
  health_score: number | null;
  grade: PostureGrade | null;
  status_label: string | null;
  evidence_status: "ready" | "insufficient_data" | "stale";
  evidence_reason: "fresh_sensor_observation" | "no_assets" | "no_sensor_observations" | "stale_sensor_observations";
  last_observation_at: string | null;
  last_sensor_observation_at: string | null;
  calculated_at: string;
  open_critical: number;
  open_high: number;
  open_medium: number;
  open_low: number;
  total_open: number;
  verified_asset_ratio: number | null;
  scope_asset_count?: number;
  formula_explanation?: string;
  penalty_breakdown?: Record<string, number>;
  projections: Record<string, PostureProjection>;
  affected_assets: Record<string, number>;
}

export interface RiskRuleDefinition {
  rule_id: string;
  rule_key: RiskRuleKey;
  name: string;
  finding_category: string;
  triggering_condition: string;
  description: string;
  mitre_tactic_id?: string | null;
  mitre_tactic_name?: string | null;
  mitre_technique_id?: string | null;
  mitre_technique_name?: string | null;
}

export interface KevSeedOut {
  inserted: number;
  existing: number;
  total_catalog: number;
}

export interface RiskRulesCatalog {
  scoring_model_version?: string;
  scoring_method?: "heuristic";
  scoring_weights: Record<string, number>;
  rules: RiskRuleDefinition[];
}

export interface VulnerabilityCatalogItem {
  integrity_status?: "current" | "invalid_catalog" | "synthetic";
  id: string;
  cve_id: string;
  cpe: string | null;
  vendor: string;
  product: string;
  version_exact: string;
  cvss: number;
  description: string;
  recommendation: string | null;
  published_at: string | null;
}

export interface RiskBulkStatusResult {
  updated_count: number;
  new_status: RiskStatus;
}

export interface GraphNode {
  id: string;
  site_id: string;
  zone_id: string | null;
  label: string;
  ip_address: string | null;
  asset_type: AssetType;
  device_type?: string | null;
  device_category?: string | null;
  form_factor?: string | null;
  purdue_level?: string | null;
  vendor?: string | null;
  classification_label: string;
  criticality: Criticality;
  is_verified: boolean;
}

export interface CommunicationGraph {
  nodes: GraphNode[];
  edges: CommunicationEdge[];
}

export interface Iec62443Requirement {
  code: string;
  title_tr: string;
  title_en: string;
  score: number | null;
  formula: string;
  evidence_tr: string;
  evidence_en: string;
}

export interface Iec62443Readiness {
  overall_readiness_pct: number | null;
  disclaimer_tr: string;
  disclaimer_en: string;
  requirements: Iec62443Requirement[];
}

export interface ReportSummary {
  scope?: EvidenceScope;
  generated_at: string;
  organization_id: string;
  organization_name: string;
  site_id: string | null;
  site_name: string | null;
  assets: InventoryCounts & {
    by_criticality: Record<string, number>;
    by_type: Record<string, number>;
    by_device_type?: Record<string, number>;
  };
  risks: {
    total: number;
    open_total: number;
    max_score: number;
    avg_open_score: number;
    by_severity: Record<string, number>;
    by_status: Record<string, number>;
    by_rule: Record<string, number>;
  };
  communications: {
    total_flows: number;
    approved_flows?: number;
    cross_zone_flows: number;
    protocols: Record<string, number>;
  };
  sensors: {
    total: number;
    active: number;
    offline: number;
    revoked: number;
  };
  iec62443?: Iec62443Readiness;
}

export interface SiemPushOut {
  mode: "udp_syslog" | "webhook";
  events_pushed: number;
  target: string;
}

export interface SiteFleetItem extends RiskPosture {
  site_id: string;
  site_name: string;
  industry: string | null;
  timezone: string;
  total_assets: number;
  verified_assets: number;
  verified_pct: number | null;
  sensors_total: number;
  sensors_online: number;
  sensor_health?: SensorHealthSummary;
  open_total: number;
}

export interface FleetOverview {
  organization_id: string;
  organization_name: string;
  total_sites: number;
  total_assets: number;
  total_open_risks: number;
  average_health_score: number | null;
  scored_sites: number;
  posture: RiskPosture;
  sensor_health?: SensorHealthSummary;
  sites: SiteFleetItem[];
}

export interface AsyncAnalysisJobOut {
  job_id: string;
  sensor_id: string;
  filename: string;
  status: "queued" | "running" | "completed" | "failed";
  submitted_at: string;
  completed_at: string | null;
  error: string | null;
  result: SensorUploadAnalyzeResult | null;
}

export interface SsoConfigOut {
  local_auth_enabled: boolean;
  totp_mfa_supported: boolean;
  ldap_enabled: boolean;
  ldap_server_url: string | null;
  oidc_enabled: boolean;
  oidc_issuer_url: string | null;
  oidc_provider_name: string | null;
}



