// ─── Report Template Config ──────────────────────────────────────
// JSON schema for configurable security report templates.
// Stored in report_templates.sections (JSONB column).

export interface CoverConfig {
  bgColor: string;
  bgImage?: string | null;
  logo?: string | null;
  agencyName: string;
  agencySubtitle: string;
  reportTitle: string;
  reportLabel: string;
  whiteLabel?: boolean;
}

export interface KpiItem {
  id: 'kpi_attacks' | 'kpi_blocked' | 'kpi_ips' | 'kpi_updates' | 'kpi_resolved';
  active: boolean;
  label: string;
}

export interface KpisConfig {
  visible: boolean;
  items: KpiItem[];
}

export interface DailyActivityConfig {
  visible: boolean;
  footerNote: string;
}

export interface ThreatTypesConfig {
  visible: boolean;
  maxItems: number;
  showDescription: boolean;
}

export interface UpdatesConfig {
  visible: boolean;
  columns: {
    name: boolean;
    version: boolean;
    site: boolean;
    date: boolean;
  };
}

export interface Part2DividerConfig {
  visible: boolean;
  title: string;
  body: string;
}

export interface AlertsConfig {
  visible: boolean;
  severityFilter: ('critical' | 'high' | 'medium' | 'low' | 'info')[];
  columns: {
    severity: boolean;
    domain: boolean;
    description: boolean;
    ip: boolean;
    date: boolean;
    status: boolean;
  };
}

export interface BlockedIPsConfig {
  visible: boolean;
  showStatStrip: boolean;
  columns: {
    ip: boolean;
    reason: boolean;
    duration: boolean;
    blockedAt: boolean;
    expires: boolean;
    site: boolean;
    status: boolean;
  };
}

export interface MitigationsConfig {
  visible: boolean;
  showStatStrip: boolean;
  columns: {
    ip: boolean;
    action: boolean;
    reason: boolean;
    site: boolean;
    date: boolean;
  };
}

export interface SeverityChartConfig {
  visible: boolean;
}

export interface ConclusionConfig {
  visible: boolean;
  text: string;
}

export interface UptimeConfig {
  visible: boolean;
}

export interface TimelineConfig {
  visible: boolean;
  maxItems: number;
}

export interface FooterConfig {
  visible: boolean;
  brandName: string;
  lines: string[];
  disclaimer: string;
}

export interface SectionOrderConfig {
  part1: string[];
  part2: string[];
}

export interface ReportTemplateConfig {
  cover: CoverConfig;
  sectionOrder: SectionOrderConfig;
  kpis: KpisConfig;
  dailyActivity: DailyActivityConfig;
  threatTypes: ThreatTypesConfig;
  updates: UpdatesConfig;
  part2Divider: Part2DividerConfig;
  alerts: AlertsConfig;
  blockedIPs: BlockedIPsConfig;
  mitigations: MitigationsConfig;
  severityChart: SeverityChartConfig;
  conclusion: ConclusionConfig;
  uptime: UptimeConfig;
  timeline: TimelineConfig;
  footer: FooterConfig;
}

// ─── Default Config (all enabled) ────────────────────────────────

export const DEFAULT_TEMPLATE_CONFIG: ReportTemplateConfig = {
  cover: {
    bgColor: '#0f172a',
    bgImage: null,
    logo: null,
    agencyName: 'Nombre de la Empresa Gestora',
    agencySubtitle: 'Servicio de seguridad WordPress',
    reportTitle: 'Informe de Seguridad WordPress',
    reportLabel: 'Informe mensual de seguridad',
    whiteLabel: true,
  },
  sectionOrder: {
    part1: ['kpis', 'severityChart', 'dailyActivity', 'uptime', 'threatTypes', 'updates', 'conclusion'],
    part2: ['part2Divider', 'alerts', 'blockedIPs', 'timeline'],
  },
  kpis: {
    visible: true,
    items: [
      { id: 'kpi_attacks', active: true, label: 'Alertas registradas' },
      { id: 'kpi_blocked', active: true, label: 'Alertas con bloqueo' },
      { id: 'kpi_ips', active: true, label: 'IPs bloqueadas' },
      { id: 'kpi_updates', active: true, label: 'Plugins actualizados' }, { id: 'kpi_resolved', active: false, label: 'Alertas resueltas' },
    ],
  },
  dailyActivity: {
    visible: true,
    footerNote: '',
  },
  threatTypes: {
    visible: true,
    maxItems: 6,
    showDescription: true,
  },
  updates: {
    visible: true,
    columns: { name: true, version: true, site: true, date: true },
  },
  part2Divider: {
    visible: true,
    title: 'Detalle técnico del periodo',
    body: 'Este apartado está pensado para equipos técnicos o responsables que quieran revisar en detalle cada evento de seguridad registrado durante el mes. Toda la información está organizada por categoría y ordenada por severidad.',
  },
  alerts: {
    visible: true,
    severityFilter: ['critical', 'high', 'medium', 'low', 'info'],
    columns: { severity: true, domain: true, description: true, ip: true, date: true, status: true },
  },
  blockedIPs: {
    visible: true,
    showStatStrip: true,
    columns: { ip: true, reason: true, duration: true, blockedAt: true, expires: true, site: true, status: true },
  },
  mitigations: {
    visible: false,
    showStatStrip: true,
    columns: { ip: true, action: true, reason: true, site: true, date: true },
  },
  severityChart: {
    visible: true,
  },
  conclusion: {
    visible: true,
    text: 'Durante el periodo analizado se detectaron {numero_alertas} alertas de seguridad. Se bloquearon {ips_bloqueadas} IPs maliciosas de forma automática. El sistema de protección se mantiene activo y operativo, garantizando la seguridad de los {sitios_monitorizados} sitios monitorizados.',
  },
  uptime: {
    visible: true,
  },
  timeline: {
    visible: true,
    maxItems: 0,
  },
  footer: {
    visible: true,
    brandName: 'Nombre de la Empresa Gestora',
    lines: [
      'Generado el {date}',
      'Próximo informe: {nextReportDate}',
    ],
    disclaimer: 'Este informe es confidencial y está destinado exclusivamente al cliente indicado. Los datos reflejan la actividad registrada durante el periodo indicado.',
  },
};

// ─── Report Data (injected by SIEM at generation time) ───────────

export interface ReportThreatType {
  type: string;
  displayName: string;
  description: string;
  count: number;
  severity: 'critical' | 'high' | 'medium' | 'low';
}

export interface ReportUpdate {
  name: string;
  category: string;
  versionFrom: string;
  versionTo: string;
  type: 'security' | 'feature' | 'bugfix';
  site: string;
  date: string;
}

export interface ReportAlert {
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  summary: string;
  domain: string;
  description: string;
  sourceIP: string;
  date: string;
  status: 'resolved' | 'acknowledged' | 'open';
}

export interface ReportBlockedIP {
  ip: string;
  reason: string;
  duration: string;
  blockedAt: string;
  expiresAt: string | null;
  site: string;
  status: 'active' | 'expired';
}

export interface ReportMitigation {
  ip: string;
  action: 'block' | 'rate_limit' | 'quarantine';
  reason: string;
  site: string;
  date: string;
}

export interface ReportUptimeDay {
  date: string;
  up: boolean;
}

export interface ReportTimelineEvent {
  date: string;
  title: string;
  description: string;
  severity?: 'critical' | 'high' | 'medium' | 'low' | 'info';
}

export interface ReportData {
  client: { name: string };
  period: { label: string; start: string; end: string };
  sites: string[];
  stats: {
    totalAttacks: number;
    /** Alerts with an explicit recorded request block; never derived from status. */
    blockedAttacks: number;
    /** Resolved investigations in the same alert scope. Independent of blocks. */
    resolvedAlerts?: number;
    blockedIPs: number;
    pluginsUpdated: number;
  };
  dailyActivity: number[];
  threatTypes: ReportThreatType[];
  updates: ReportUpdate[];
  alerts: ReportAlert[];
  blockedIPs: ReportBlockedIP[];
  mitigations: ReportMitigation[];
  uptimeDaily?: ReportUptimeDay[];
  timelineEvents?: ReportTimelineEvent[];
}

// ─── Sample Data for Preview ─────────────────────────────────────

export const SAMPLE_REPORT_DATA: ReportData = {
  client: { name: 'Empresa Cliente' },
  period: { label: 'Febrero 2026', start: '2026-02-01', end: '2026-02-28' },
  sites: ['shop.example', 'blog.example', 'app.example'],
  stats: {
    totalAttacks: 247,
    blockedAttacks: 231,
    resolvedAlerts: 220,
    blockedIPs: 42,
    pluginsUpdated: 9,
  },
  dailyActivity: [18, 10, 14, 8, 22, 9, 7, 5, 20, 11, 18, 100, 60, 28, 45, 22, 13, 17, 8, 6, 21, 38, 12, 9, 7, 6, 5, 4],
  threatTypes: [
    { type: 'brute_force_login', displayName: 'Intentos de acceso no autorizado', description: 'Alguien intentó adivinar la contraseña del panel de administración de tu WordPress de forma repetida y automatizada.', count: 168, severity: 'high' },
    { type: 'scanner', displayName: 'Robots explorando vulnerabilidades', description: 'Programas automáticos que buscan puntos débiles en tu web para intentar explotarlos más adelante.', count: 70, severity: 'medium' },
    { type: 'injection', displayName: 'Intentos de inyección maliciosa', description: 'Intentos de insertar código dañino en formularios o en la URL de tu web para manipular la base de datos o mostrar contenido falso.', count: 42, severity: 'medium' },
    { type: 'file_change', displayName: 'Cambios no autorizados en archivos', description: 'Se detectaron modificaciones sospechosas en archivos del servidor que no habían sido realizadas por el equipo de mantenimiento.', count: 12, severity: 'low' },
    { type: 'vuln_plugin', displayName: 'Vulnerabilidades en plugins', description: 'Extensiones instaladas con fallos de seguridad conocidos que podrían ser aprovechados por atacantes externos.', count: 10, severity: 'low' },
    { type: 'config_change', displayName: 'Cambios de configuración sospechosos', description: 'Alteraciones en la configuración de WordPress o del servidor fuera del horario habitual de mantenimiento.', count: 8, severity: 'low' },
  ],
  updates: [
    { name: 'WooCommerce Payments', category: 'Pasarela de pago', versionFrom: '7.2.1', versionTo: '7.3.0', type: 'security', site: 'shop.example', date: '2026-02-03' },
    { name: 'Contact Form 7', category: 'Formularios de contacto', versionFrom: '5.7.6', versionTo: '5.8.1', type: 'security', site: 'app.example', date: '2026-02-05' },
    { name: 'WooCommerce', category: 'Tienda online', versionFrom: '8.4.0', versionTo: '8.5.1', type: 'feature', site: 'shop.example', date: '2026-02-10' },
    { name: 'Elementor', category: 'Constructor de páginas', versionFrom: '3.18.3', versionTo: '3.19.0', type: 'feature', site: 'blog.example', date: '2026-02-12' },
    { name: 'Yoast SEO', category: 'SEO', versionFrom: '21.8', versionTo: '22.0', type: 'feature', site: 'shop.example', date: '2026-02-15' },
    { name: 'UpdraftPlus', category: 'Copias de seguridad', versionFrom: '1.23.12', versionTo: '1.23.13', type: 'bugfix', site: 'app.example', date: '2026-02-18' },
    { name: 'Jetpack', category: 'Suite de seguridad', versionFrom: '12.8', versionTo: '12.9', type: 'security', site: 'blog.example', date: '2026-02-20' },
    { name: 'WP Rocket', category: 'Caché y velocidad', versionFrom: '3.15.1', versionTo: '3.15.4', type: 'bugfix', site: 'shop.example', date: '2026-02-23' },
    { name: 'Wordfence Security', category: 'Seguridad adicional', versionFrom: '7.10.4', versionTo: '7.11.0', type: 'feature', site: 'app.example', date: '2026-02-25' },
  ],
  alerts: [
    { severity: 'critical', summary: 'Vulnerabilidad crítica en WooCommerce Payments', domain: 'shop.example', description: 'Vulnerabilidad crítica en plugin WooCommerce Payments — acceso admin sin contraseña', sourceIP: '—', date: '2026-02-03T14:22:00Z', status: 'resolved' },
    { severity: 'critical', summary: 'Ataque masivo al panel de acceso', domain: 'shop.example', description: 'Ataque masivo al panel de acceso — 2.847 intentos en 15 minutos', sourceIP: '203.0.113.47', date: '2026-02-12T09:14:00Z', status: 'resolved' },
    { severity: 'critical', summary: 'Modificación no autorizada de configuración', domain: 'blog.example', description: 'Modificación no autorizada en archivo de configuración del servidor', sourceIP: '—', date: '2026-02-15T02:33:00Z', status: 'acknowledged' },
    { severity: 'high', summary: 'Intentos de acceso fallidos al admin', domain: 'shop.example', description: 'Múltiples intentos de acceso fallidos al panel de administración', sourceIP: '203.0.113.77', date: '2026-02-05T08:22:00Z', status: 'resolved' },
    { severity: 'high', summary: 'Inyección de código malicioso', domain: 'shop.example', description: 'Intento de inyección de código malicioso en la tienda', sourceIP: '198.51.100.212', date: '2026-02-07T14:05:00Z', status: 'resolved' },
    { severity: 'high', summary: 'Escaneo masivo de vulnerabilidades', domain: 'blog.example', description: 'Robot analizando vulnerabilidades del sitio de forma masiva', sourceIP: '198.51.100.91', date: '2026-02-09T11:30:00Z', status: 'resolved' },
    { severity: 'high', summary: 'Fallo de seguridad en formulario', domain: 'app.example', description: 'Fallo de seguridad en formulario de contacto — código malicioso insertado', sourceIP: '—', date: '2026-02-11T10:15:00Z', status: 'resolved' },
    { severity: 'high', summary: 'Acceso a archivos internos', domain: 'shop.example', description: 'Intento de acceso a archivos internos del servidor', sourceIP: '198.51.100.167', date: '2026-02-13T09:41:00Z', status: 'resolved' },
  ],
  blockedIPs: [
    { ip: '203.0.113.47', reason: 'Fuerza bruta masiva (2.847 intentos)', duration: 'permanent', blockedAt: '2026-02-12T09:14:00Z', expiresAt: null, site: 'shop.example', status: 'active' },
    { ip: '203.0.113.77', reason: 'Brute force login repetido', duration: '7 días', blockedAt: '2026-02-05T08:22:00Z', expiresAt: '2026-02-12T08:22:00Z', site: 'shop.example', status: 'expired' },
    { ip: '198.51.100.212', reason: 'SQL Injection detectado', duration: 'permanent', blockedAt: '2026-02-07T14:05:00Z', expiresAt: null, site: 'shop.example', status: 'active' },
    { ip: '198.51.100.91', reason: 'Escáner agresivo (WPScan)', duration: '24 horas', blockedAt: '2026-02-09T11:30:00Z', expiresAt: '2026-02-10T11:30:00Z', site: 'blog.example', status: 'expired' },
    { ip: '198.51.100.167', reason: 'Path traversal detectado', duration: 'permanent', blockedAt: '2026-02-13T09:41:00Z', expiresAt: null, site: 'shop.example', status: 'active' },
    { ip: '198.51.100.100', reason: 'Creación de usuario admin no autorizado', duration: 'permanent', blockedAt: '2026-02-18T22:45:00Z', expiresAt: null, site: 'shop.example', status: 'active' },
    { ip: '203.0.113.121', reason: 'Credential stuffing (412 intentos)', duration: '7 días', blockedAt: '2026-02-21T08:07:00Z', expiresAt: '2026-02-28T08:07:00Z', site: 'app.example', status: 'active' },
  ],
  mitigations: [
    { ip: '203.0.113.47', action: 'block', reason: 'Umbral fuerza bruta superado (50 req/min)', site: 'shop.example', date: '2026-02-12T09:14:00Z' },
    { ip: '203.0.113.77', action: 'block', reason: 'Login fallido repetido', site: 'shop.example', date: '2026-02-05T08:22:00Z' },
    { ip: '198.51.100.212', action: 'block', reason: 'Patrón SQL Injection detectado', site: 'shop.example', date: '2026-02-07T14:05:00Z' },
    { ip: '198.51.100.91', action: 'rate_limit', reason: 'Escáner automático detectado', site: 'blog.example', date: '2026-02-09T11:30:00Z' },
    { ip: '198.51.100.167', action: 'block', reason: 'Path traversal detectado', site: 'shop.example', date: '2026-02-13T09:41:00Z' },
    { ip: '198.51.100.100', action: 'block', reason: 'Creación de usuario admin no autorizado', site: 'shop.example', date: '2026-02-18T22:45:00Z' },
  ],
  uptimeDaily: [
    ...Array.from({ length: 28 }, (_, i) => ({
      date: `2026-02-${String(i + 1).padStart(2, '0')}`,
      up: i !== 11, // Day 12 had a downtime
    })),
  ],
  timelineEvents: [
    { date: '2026-02-03T14:22:00Z', title: 'Vulnerabilidad crítica detectada', description: 'Plugin WooCommerce Payments con acceso admin sin contraseña. Actualización aplicada automáticamente.', severity: 'critical' },
    { date: '2026-02-05T08:22:00Z', title: 'Ataque de fuerza bruta bloqueado', description: 'IP 203.0.113.77 bloqueada tras múltiples intentos de login fallidos.', severity: 'high' },
    { date: '2026-02-10T10:00:00Z', title: 'Actualización de WooCommerce', description: 'WooCommerce actualizado de 8.4.0 a 8.5.1 en shop.example.', severity: 'info' },
    { date: '2026-02-12T09:14:00Z', title: 'Ataque masivo mitigado', description: '2.847 intentos en 15 minutos desde IP 203.0.113.47. Bloqueada permanentemente.', severity: 'critical' },
    { date: '2026-02-15T02:33:00Z', title: 'Archivo de configuración modificado', description: 'Cambio no autorizado en blog.example detectado y puesto en revisión.', severity: 'high' },
    { date: '2026-02-20T12:00:00Z', title: 'Jetpack actualizado', description: 'Actualización de seguridad de Jetpack 12.8 → 12.9 en blog.example.', severity: 'info' },
  ],
};

// ─── English Default Config ──────────────────────────────────────

export const DEFAULT_TEMPLATE_CONFIG_EN: ReportTemplateConfig = {
  ...DEFAULT_TEMPLATE_CONFIG,
  cover: {
    ...DEFAULT_TEMPLATE_CONFIG.cover,
    agencyName: 'Agency Name',
    agencySubtitle: 'WordPress Security Service',
    reportTitle: 'WordPress Security Report',
    reportLabel: 'Monthly security report',
  },
  kpis: {
    visible: true,
    items: [
      { id: 'kpi_attacks', active: true, label: 'Recorded alerts' },
      { id: 'kpi_blocked', active: true, label: 'Alerts with recorded blocks' },
      { id: 'kpi_ips', active: true, label: 'IPs blocked' },
      { id: 'kpi_updates', active: true, label: 'Plugins updated' }, { id: 'kpi_resolved', active: false, label: 'Resolved alerts' },
    ],
  },
  part2Divider: {
    visible: true,
    title: 'Technical details for the period',
    body: 'This section is intended for technical teams or managers who want to review in detail each security event recorded during the month. All information is organized by category and sorted by severity.',
  },
  conclusion: {
    visible: true,
    text: 'During the analyzed period, {numero_alertas} security alerts were detected. {ips_bloqueadas} malicious IPs were automatically blocked. The protection system remains active and operational, ensuring the security of the {sitios_monitorizados} monitored sites.',
  },
  footer: {
    visible: true,
    brandName: 'Agency Name',
    lines: [
      'Generated on {date}',
      'Next report: {nextReportDate}',
    ],
    disclaimer: 'This report is confidential and intended solely for the indicated client. The data reflects the activity recorded during the indicated period.',
  },
};

export function getDefaultConfigForLanguage(lang: string): ReportTemplateConfig {
  return lang === 'en' ? DEFAULT_TEMPLATE_CONFIG_EN : DEFAULT_TEMPLATE_CONFIG;
}

// ─── Helper: Check if sections JSONB is new format ───────────────

export function isNewTemplateConfig(sections: unknown): sections is ReportTemplateConfig {
  return typeof sections === 'object' && sections !== null && 'cover' in sections && 'kpis' in sections;
}
