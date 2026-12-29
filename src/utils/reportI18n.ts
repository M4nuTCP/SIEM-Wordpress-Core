/**
 * Report I18N Dictionary
 * Used by both client-side renderer and edge function renderer.
 */

export interface ReportI18nStrings {
  // HTML
  htmlTitle: string;
  // Cover
  logoPlaceholder: string;
  preparedFor: string;
  reportDate: string;
  monitoredSites: string;
  // KPIs
  kpisTitle: string;
  // Daily Activity
  dailyTitle: string;
  dailySub: string;
  dailyChartTitle: string;
  // Threat Types
  threatTitle: string;
  threatCount: string; // "{count} alerts recorded"
  // Updates
  updatesTitle: string;
  updatesSub: string;
  updatesSubMonth: string;
  updatesCount: string; // "{count} updates"
  updatesEmpty: string;
  colPluginTheme: string;
  colVersion: string;
  colSite: string;
  colDate: string;
  badgeSecurity: string;
  badgeFeature: string;
  badgeBugfix: string;
  // Alerts
  alertsTitle: string;
  alertsCount: string; // "{count} alerts"
  alertsEmpty: string;
  colSeverity: string;
  colTitle: string;
  colDomain: string;
  colSourceIP: string;
  colStatus: string;
  sevCritical: string;
  sevHigh: string;
  sevMedium: string;
  sevLow: string;
  sevInfo: string;
  sevCriticalPlural: string;
  sevHighPlural: string;
  sevMediumPlural: string;
  sevLowPlural: string;
  sevInfoPlural: string;
  statusResolved: string;
  statusReview: string;
  statusOpen: string;
  // Blocked IPs
  blockedTitle: string;
  blockedTotal: string;
  blockedActive: string;
  blockedExpired: string;
  statusActive: string;
  statusExpired: string;
  permanent: string;
  blockedEmpty: string;
  colState: string;
  colIP: string;
  colDuration: string;
  colBlocked: string;
  colExpires: string;
  // Mitigations
  mitigationsTitle: string;
  mitigationsCount: string; // "{count} actions"
  mitigationsEmpty: string;
  totalMitigations: string;
  resolved: string;
  inFollowUp: string;
  colAction: string;
  colReason: string;
  actionBlock: string;
  actionRateLimit: string;
  actionQuarantine: string;
  // Severity Chart
  sevChartTitle: string;
  sevChartTotal: string; // "{count} total alerts"
  sevChartCenter: string; // "ALERTS"
  // Conclusion
  conclusionTitle: string;
  // Days without open critical alerts (section id: uptime)
  uptimeTitle: string;
  availability: string;
  sitesMonitored: string;
  noIncidents: string;
  daysDown: string; // "{count} day(s) with open critical alerts"
  dailyStatus: string;
  online: string;
  downtime: string;
  // Timeline
  timelineTitle: string;
  timelineCount: string; // "{count} events"
  // Footer
  protectedBy: string;
  // Date locale
  dateLocale: string;
  months: string[];
}

export const REPORT_I18N: Record<string, ReportI18nStrings> = {
  es: {
    htmlTitle: 'Informe de Seguridad',
    logoPlaceholder: 'Tu logo aquí',
    preparedFor: 'Preparado para',
    reportDate: 'Fecha del informe',
    monitoredSites: 'Sitios monitorizados',
    kpisTitle: 'Lo que ha pasado este mes',
    dailyTitle: 'Actividad por día',
    dailySub: 'Cada barra = un día',
    dailyChartTitle: 'Alertas registradas — distribución diaria',
    threatTitle: 'Tipos de alerta',
    threatCount: '{count} alertas registradas',
    updatesTitle: 'Mantenimiento realizado',
    updatesSub: 'Plugins y temas actualizados',
    updatesSubMonth: 'Plugins y temas actualizados este mes',
    updatesCount: '{count} actualizaciones',
    updatesEmpty: 'Sin datos de mantenimiento en este periodo',
    colPluginTheme: 'Plugin / Tema',
    colVersion: 'Versión',
    colSite: 'Sitio',
    colDate: 'Fecha',
    badgeSecurity: 'Seguridad',
    badgeFeature: 'Funcional',
    badgeBugfix: 'Corrección',
    alertsTitle: 'Alertas detectadas',
    alertsCount: '{count} alertas',
    alertsEmpty: 'Sin alertas en este periodo para las severidades seleccionadas',
    colSeverity: 'Severidad',
    colTitle: 'Título',
    colDomain: 'Dominio',
    colSourceIP: 'IP origen',
    colStatus: 'Estado',
    sevCritical: 'Crítico',
    sevHigh: 'Alto',
    sevMedium: 'Medio',
    sevLow: 'Bajo',
    sevInfo: 'Info',
    sevCriticalPlural: 'críticas',
    sevHighPlural: 'altas',
    sevMediumPlural: 'medias',
    sevLowPlural: 'bajas',
    sevInfoPlural: 'info',
    statusResolved: 'Resuelto',
    statusReview: 'Revisión',
    statusOpen: 'Abierto',
    blockedTitle: 'IPs Bloqueadas',
    blockedTotal: 'Bloqueadas total',
    blockedActive: 'Bloqueos activos',
    blockedExpired: 'Bloqueos expirados',
    statusActive: 'ACTIVO',
    statusExpired: 'EXPIRADO',
    permanent: 'Permanente',
    blockedEmpty: 'Sin IPs bloqueadas en este periodo',
    colState: 'Estado',
    colIP: 'IP',
    colDuration: 'Duración',
    colBlocked: 'Bloqueada',
    colExpires: 'Expira',
    mitigationsTitle: 'Mitigaciones',
    mitigationsCount: '{count} acciones aplicadas en el periodo',
    mitigationsEmpty: 'Sin mitigaciones automáticas en este periodo',
    totalMitigations: 'Total mitigaciones',
    resolved: 'Resueltas',
    inFollowUp: 'En seguimiento',
    colAction: 'Acción',
    colReason: 'Motivo',
    actionBlock: 'Bloqueo',
    actionRateLimit: 'Rate limit',
    actionQuarantine: 'Cuarentena',
    sevChartTitle: 'Distribución por severidad',
    sevChartTotal: '{count} alertas totales',
    sevChartCenter: 'ALERTAS',
    conclusionTitle: 'Conclusión',
    uptimeTitle: 'Días sin alertas críticas abiertas',
    availability: 'Porcentaje de días',
    sitesMonitored: 'Sitios monitorizados',
    noIncidents: 'Sin alertas críticas abiertas',
    daysDown: '{count} día{s} con alertas críticas abiertas',
    dailyStatus: 'Estado diario del periodo',
    online: 'Sin alertas críticas abiertas',
    downtime: 'Con alertas críticas abiertas',
    timelineTitle: 'Línea temporal de eventos',
    timelineCount: '{count} eventos',
    protectedBy: 'Protegido por SIEM WordPress',
    dateLocale: 'es-ES',
    months: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  },
  en: {
    htmlTitle: 'Security Report',
    logoPlaceholder: 'Your logo here',
    preparedFor: 'Prepared for',
    reportDate: 'Report date',
    monitoredSites: 'Monitored sites',
    kpisTitle: 'What happened this month',
    dailyTitle: 'Daily activity',
    dailySub: 'Each bar = one day',
    dailyChartTitle: 'Recorded alerts — daily distribution',
    threatTitle: 'Alert types',
    threatCount: '{count} alerts recorded',
    updatesTitle: 'Maintenance performed',
    updatesSub: 'Updated plugins and themes',
    updatesSubMonth: 'Plugins and themes updated this month',
    updatesCount: '{count} updates',
    updatesEmpty: 'No maintenance data for this period',
    colPluginTheme: 'Plugin / Theme',
    colVersion: 'Version',
    colSite: 'Site',
    colDate: 'Date',
    badgeSecurity: 'Security',
    badgeFeature: 'Feature',
    badgeBugfix: 'Bugfix',
    alertsTitle: 'Detected alerts',
    alertsCount: '{count} alerts',
    alertsEmpty: 'No alerts in this period for the selected severities',
    colSeverity: 'Severity',
    colTitle: 'Title',
    colDomain: 'Domain',
    colSourceIP: 'Source IP',
    colStatus: 'Status',
    sevCritical: 'Critical',
    sevHigh: 'High',
    sevMedium: 'Medium',
    sevLow: 'Low',
    sevInfo: 'Info',
    sevCriticalPlural: 'critical',
    sevHighPlural: 'high',
    sevMediumPlural: 'medium',
    sevLowPlural: 'low',
    sevInfoPlural: 'info',
    statusResolved: 'Resolved',
    statusReview: 'Review',
    statusOpen: 'Open',
    blockedTitle: 'Blocked IPs',
    blockedTotal: 'Total blocked',
    blockedActive: 'Active blocks',
    blockedExpired: 'Expired blocks',
    statusActive: 'ACTIVE',
    statusExpired: 'EXPIRED',
    permanent: 'Permanent',
    blockedEmpty: 'No blocked IPs in this period',
    colState: 'Status',
    colIP: 'IP',
    colDuration: 'Duration',
    colBlocked: 'Blocked',
    colExpires: 'Expires',
    mitigationsTitle: 'Mitigations',
    mitigationsCount: '{count} actions applied in the period',
    mitigationsEmpty: 'No automatic mitigations in this period',
    totalMitigations: 'Total mitigations',
    resolved: 'Resolved',
    inFollowUp: 'In follow-up',
    colAction: 'Action',
    colReason: 'Reason',
    actionBlock: 'Block',
    actionRateLimit: 'Rate limit',
    actionQuarantine: 'Quarantine',
    sevChartTitle: 'Severity distribution',
    sevChartTotal: '{count} total alerts',
    sevChartCenter: 'ALERTS',
    conclusionTitle: 'Conclusion',
    uptimeTitle: 'Days without open critical alerts',
    availability: 'Share of days',
    sitesMonitored: 'Monitored sites',
    noIncidents: 'No open critical alerts',
    daysDown: '{count} day{s} with open critical alerts',
    dailyStatus: 'Daily status for the period',
    online: 'No open critical alerts',
    downtime: 'Open critical alerts',
    timelineTitle: 'Event timeline',
    timelineCount: '{count} events',
    protectedBy: 'Protected by SIEM WordPress',
    dateLocale: 'en-GB',
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  },
};

export function getReportStrings(lang: string): ReportI18nStrings {
  return REPORT_I18N[lang] || REPORT_I18N['es'];
}
