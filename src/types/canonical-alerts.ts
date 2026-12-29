// Canonical Alert Types for WordPress Plugin Integration
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface CanonicalAlertEvent {
  schema_version: string;
  event_version: string;
  event_uuid: string;
  site_id: string;
  domain: string;
  event_type: string;
  severity: Severity;
  occurred_at: string;
  detected_at: string;
  dedup_key: string;
  summary: string;
  description: string;
  metrics?: { count?: number; window_seconds?: number };
  source?: { 
    ip?: string; 
    username?: string; 
    path?: string; 
    method?: string; 
    ua?: string; 
    asn?: string; 
    country?: string; 
    user_id?: number | string;
  };
  details?: Record<string, unknown>;
  remediation: { 
    summary: string; 
    steps: string[]; 
    action_url?: string;
  };
  ui?: { 
    group?: string; 
    icon?: string; 
    color?: string;
  };
  trace?: { 
    request_id?: string; 
    plugin_version?: string; 
    wordpress_version?: string; 
    php_version?: string;
  };
}

export interface AlertWithMeta extends CanonicalAlertEvent {
  created_at: string;
  last_seen_at: string;
  id?: string; // For compatibility with existing components
  count?: number; // For compatibility with existing components
  status: 'open' | 'acknowledged' | 'resolved'; // Now required field
  site_name?: string; // For compatibility with existing components
  resolved_at?: string; // Timestamp when alert was resolved
  acknowledged_at?: string; // Timestamp when alert was acknowledged
  resolved_by?: string; // User ID who resolved the alert
  read_at?: string | null; // Per-user read timestamp from alert_read_state
}

export interface AlertGroup {
  dedup_key: string;
  site_id: string;
  domain: string;
  event_type: string;
  severity: Severity;
  summary: string;
  first_seen_at: string;
  last_seen_at: string;
  total_count: number;
  sample_event_uuid: string;
}

export interface AlertFilters {
  severity?: Severity[];
  event_type?: string[];
  domain?: string[];
  country?: string[];
  site_id?: string;
  status?: ('open' | 'acknowledged' | 'resolved')[];
  search?: string;
  date_from?: string;
  date_to?: string;
  hour_from?: string;
  hour_to?: string;
}

export interface AlertMetrics {
  totalAlerts: number;
  criticalAlerts: number;
  highAlerts: number;
  mediumAlerts: number;
  lowAlerts: number;
  infoAlerts: number;
  openAlerts: number;
  resolvedAlerts: number;
  alertsLast24h: number;
  totalGroups: number;
}

export interface PaginatedAlerts {
  alerts: AlertWithMeta[];
  groups: AlertGroup[];
  total: number;
  page: number;
  per_page: number;
  has_more: boolean;
}