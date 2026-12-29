// SIEM WordPress panel - type definitions

// Canonical alerts types (selective re-export to avoid conflicts with legacy types)
import type { Severity as CanonicalSeverity } from './canonical-alerts';
export type { CanonicalAlertEvent, AlertWithMeta, AlertGroup, AlertFilters as CanonicalAlertFilters, AlertMetrics as CanonicalAlertMetrics, PaginatedAlerts } from './canonical-alerts';
export type { Severity } from './canonical-alerts';

// Severity is re-exported from canonical-alerts
export type AlertState = 'open' | 'ack' | 'resolved' | 'muted';
export type SiteStatus = 'connected' | 'no_heartbeat' | 'revoked' | 'pending' | 'removed';
export type Environment = 'prod' | 'staging';
export type MuteTimespan = '15m' | '1h' | '24h' | 'indefinite';
export type AlertType = 'auth.bruteforce' | 'auth.success_from_new_ip' | 'roles.privilege_escalation' |
  'users.new_admin_created' | 'plugin.installed_or_activated' | 'plugin.deactivated_security' | 
  'plugin.vuln_match' | 'core.update_available_critical' | 'file.editor_usage' | 'file.editor_enabled' |
  'config.exposed_backup_files' | 'restapi.sensitive_route_access' |
  'option.siteurl_or_home_changed' | 'bruteforce_ip' | 'bruteforce_user' | 'login_new_ip' | 
  'password_reset_spike' | 'new_admin_created' | 'privilege_escalation' | 'plugin_activated' | 
  'security_plugin_disabled' | 'file_editor_used' | 'siteurl_changed' | 'rest_access_no_auth' | 
  'core_security_update' | 'plugin_cve' | 'theme_cve' | 'theme_changed' | 'suspicious_upload' | 
  'core_integrity_breach' | 'user_registration_enabled' | 'elevated_default_role' | 'email_spike' |
  'directory_listing' | 'app_password_created' | 'admin_user_exists';

export interface Actor {
  ip: string;
  user_id?: string;
  username?: string;
  ua?: string;
}

export interface AlertObject {
  type: string;
  id: string;
  path?: string;
}

export interface AlertDetails {
  key?: string;
  cve_id?: string;
  cvss?: number;
  fixed_in?: string;
}

export interface AlertNote {
  by: string;
  ts: string;
  text: string;
}

export interface AlertHistoryEntry {
  ts: string;
  action: string;
  by: string;
  reason?: string;
}

export interface Alert {
  id: string;
  ts: string;
  site: string;
  alert_type: string;
  severity: CanonicalSeverity;
  state: AlertState;
  actor: Actor;
  object: AlertObject;
  details?: AlertDetails;
  evidence?: string[];
  remediation?: string;
  dedupe_key: string;
  notes: AlertNote[];
  history: AlertHistoryEntry[];
  summary?: string;
}

export interface Site {
  id: string;
  domain: string;
  name: string;
  environment: Environment;
  client: string;
  tags: string[];
  status: SiteStatus;
  plugin_version?: string;
  last_heartbeat?: string;
  queue_size: number;
  last_delivery?: string;
  api_key: string;
  pair_code?: string;
  favicon?: string;
  criticalAlerts?: number;
  openAlerts?: number;
}

export interface FilterState {
  search?: string;
  severity?: CanonicalSeverity[];
  state?: AlertState[];
  site?: string[];
  alertType?: string[];
  dateRange?: {
    from: Date;
    to: Date;
  };
}

export interface KPIData {
  totalAlerts: number;
  criticalPercentage: number;
}

export interface SavedView {
  id: string;
  name: string;
  filters: FilterState;
  userId: string;
  isDefault?: boolean;
}

// SIEM WordPress Extended Types
export interface IngestionStatus {
  siteId: string;
  lastHeartbeat?: string;
  pluginVersion?: string;
  queueSize: number;
  lastError?: string;
  latency?: number;
  errorCount24h: number;
}

export interface AlertConfiguration {
  alertType: AlertType;
  enabled: boolean;
  severity: CanonicalSeverity;
  thresholds?: Record<string, number>;
  dedupeMinutes: number;
}

export interface NotificationRule {
  id: string;
  name: string;
  enabled: boolean;
  conditions: {
    severities?: CanonicalSeverity[];
    states?: AlertState[];
    sites?: string[];
    alert_types?: AlertType[];
  };
  actions: {
    email?: {
      enabled: boolean;
      address: string;
      template?: string;
    };
    webhook?: {
      enabled: boolean;
      url: string;
      method?: 'POST' | 'PUT';
      headers?: Record<string, string>;
    };
  };
}

export interface MuteRule {
  id: string;
  alertType?: AlertType;
  siteId?: string;
  path?: string;
  reason: string;
  expiresAt?: string;
  createdBy: string;
  createdAt: string;
}

export interface CVEEnrichment {
  enabled: boolean;
  endpoint: string;
  token?: string;
  cvssThreshold: number;
  lastRun?: string;
  foundCount?: number;
}

export interface DomainOnboarding {
  domain: string;
  name: string;
  environment: Environment;
  client: string;
  tags: string[];
  siteId?: string;
  apiKey?: string;
  pairCode?: string;
}

export interface ReportConfig {
  period: 'weekly' | 'monthly';
  clients: string[];
  sites: string[];
  includeCritical: boolean;
  includeConfiguration: boolean;
  format: 'pdf' | 'csv' | 'json';
}

export type UserRole = 'admin' | 'user' | 'siem_manager';

export interface UserPreferences {
  theme: 'dark' | 'light' | 'system';
  language: 'es' | 'en';
  timezone: string;
  dateFormat: string;
  tableDensity: 'compact' | 'normal' | 'spacious';
  fontSize: 'small' | 'medium' | 'large';
  notifications: {
    email: boolean;
    browser: boolean;
    sound: boolean;
  };
}