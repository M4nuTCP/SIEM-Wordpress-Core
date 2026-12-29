import { DEMO_ALERTS, DEMO_SITES } from '@/data/demoData';

// Forma canónica de las alertas demo (la misma que consume la tabla del
// SIEM demo y el drawer). Estructural, no exhaustiva: los mocks arrastran
// campos extra sin problema.
export interface DemoCanonicalAlert {
  schema_version: string;
  event_version: string;
  event_uuid: string;
  site_id: string;
  domain: string;
  event_type: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  occurred_at: string;
  detected_at: string;
  dedup_key: string;
  summary: string;
  description: string;
  details: Record<string, unknown>;
  created_at: string;
  last_seen_at: string;
  id: string;
  count: number;
  status: 'open' | 'acknowledged' | 'resolved';
  site_name?: string;
  remediation: { summary: string; steps: string[] };
  source: { ip?: string; username?: string };
}

// Mapeo puro de DEMO_ALERTS a la forma canónica. Es constante, así que se
// calcula una vez a nivel de módulo y lo comparten el SIEM demo y el detalle
// por dominio.
export const DEMO_CANONICAL_ALERTS: DemoCanonicalAlert[] = DEMO_ALERTS.map(alert => ({
  schema_version: "1.0",
  event_version: "1.0",
  event_uuid: alert.id,
  site_id: alert.site,
  domain: DEMO_SITES.find(s => s.id === alert.site)?.domain || "company.example",
  event_type: alert.alert_type,
  severity: alert.severity as DemoCanonicalAlert['severity'],
  occurred_at: alert.ts,
  detected_at: alert.ts,
  dedup_key: `${alert.alert_type}-${alert.site}`,
  summary: alert.summary,
  description: Array.isArray(alert.evidence) && alert.evidence.length > 0 ? alert.evidence[0] : alert.summary,
  details: alert.details as Record<string, unknown>,
  created_at: alert.ts,
  last_seen_at: alert.ts,
  id: alert.id,
  count: 1,
  status: alert.state === 'open' ? 'open' : alert.state === 'ack' ? 'acknowledged' : 'resolved',
  site_name: DEMO_SITES.find(s => s.id === alert.site)?.name,
  remediation: {
    summary: alert.remediation,
    steps: [alert.remediation]
  },
  source: {
    ip: alert.actor?.ip,
    username: alert.actor?.username
  }
}));
