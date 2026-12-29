export interface ReportSection {
  id: string;
  name: string;
  icon: string;
  enabled: boolean;
  order: number;
  title?: string;
  description?: string;
  displayMode: 'summary' | 'detailed';
  topN?: number;
  showTable: boolean;
  showChart: boolean;
  showAutoText: boolean;
}

export const DEFAULT_SECTIONS: ReportSection[] = [
  { id: 'cover', name: 'Portada', icon: 'FileText', enabled: true, order: 0, displayMode: 'summary', showTable: false, showChart: false, showAutoText: false },
  { id: 'executive_summary', name: 'Resumen ejecutivo', icon: 'BarChart3', enabled: true, order: 1, displayMode: 'summary', showTable: false, showChart: true, showAutoText: true },
  { id: 'security_status', name: 'Estado general de seguridad', icon: 'Shield', enabled: true, order: 2, displayMode: 'summary', showTable: false, showChart: true, showAutoText: true },
  { id: 'period_summary', name: 'Resumen del periodo', icon: 'Calendar', enabled: true, order: 3, displayMode: 'summary', showTable: true, showChart: false, showAutoText: true },
  { id: 'alerts_detected', name: 'Alertas detectadas', icon: 'AlertTriangle', enabled: true, order: 4, displayMode: 'detailed', showTable: true, showChart: true, showAutoText: true },
  { id: 'critical_alerts', name: 'Alertas críticas', icon: 'AlertOctagon', enabled: true, order: 5, displayMode: 'detailed', topN: 10, showTable: true, showChart: false, showAutoText: true },
  { id: 'alerts_by_severity', name: 'Alertas por severidad', icon: 'BarChart2', enabled: true, order: 6, displayMode: 'summary', showTable: true, showChart: true, showAutoText: false },
  { id: 'info_events', name: 'Eventos informativos', icon: 'Info', enabled: false, order: 7, displayMode: 'summary', topN: 20, showTable: true, showChart: false, showAutoText: false },
  { id: 'auto_mitigations', name: 'Mitigaciones automáticas', icon: 'Zap', enabled: true, order: 8, displayMode: 'summary', showTable: true, showChart: false, showAutoText: true },
  { id: 'blocked_ips', name: 'IPs bloqueadas', icon: 'Ban', enabled: true, order: 9, displayMode: 'detailed', topN: 20, showTable: true, showChart: false, showAutoText: true },
  { id: 'vulnerabilities_detected', name: 'Vulnerabilidades detectadas', icon: 'Bug', enabled: true, order: 10, displayMode: 'detailed', showTable: true, showChart: false, showAutoText: true },
  { id: 'vulnerabilities_fixed', name: 'Vulnerabilidades corregidas', icon: 'CheckCircle', enabled: false, order: 11, displayMode: 'summary', showTable: true, showChart: false, showAutoText: false },
  { id: 'vulnerable_plugins', name: 'Plugins vulnerables', icon: 'Package', enabled: true, order: 12, displayMode: 'detailed', showTable: true, showChart: false, showAutoText: true },
  { id: 'vulnerable_themes', name: 'Temas vulnerables', icon: 'Palette', enabled: false, order: 13, displayMode: 'summary', showTable: true, showChart: false, showAutoText: false },
  { id: 'core_status', name: 'Estado del core WordPress', icon: 'Globe', enabled: true, order: 14, displayMode: 'summary', showTable: false, showChart: false, showAutoText: true },
  { id: 'wp_changes', name: 'Cambios en WordPress', icon: 'FileEdit', enabled: false, order: 15, displayMode: 'summary', showTable: true, showChart: false, showAutoText: false },
  { id: 'uptime', name: 'Días sin alertas críticas abiertas', icon: 'Activity', enabled: false, order: 16, displayMode: 'summary', showTable: false, showChart: true, showAutoText: true },
  { id: 'incidents', name: 'Incidentes destacados', icon: 'Flame', enabled: true, order: 17, displayMode: 'detailed', topN: 5, showTable: true, showChart: false, showAutoText: true },
  { id: 'recommendations', name: 'Recomendaciones de seguridad', icon: 'Lightbulb', enabled: true, order: 18, displayMode: 'summary', showTable: false, showChart: false, showAutoText: true },
  { id: 'pending_actions', name: 'Acciones pendientes', icon: 'ListTodo', enabled: false, order: 19, displayMode: 'summary', showTable: true, showChart: false, showAutoText: false },
  { id: 'conclusion', name: 'Conclusión final', icon: 'FileCheck', enabled: true, order: 20, displayMode: 'summary', showTable: false, showChart: false, showAutoText: true },
];

export interface ReportTemplate {
  id: string;
  user_id: string;
  organization_id: string | null;
  name: string;
  description: string | null;
  logo_url: string | null;
  company_name: string | null;
  primary_color: string;
  secondary_color: string;
  footer_text: string | null;
  cover_title: string | null;
  cover_subtitle: string | null;
  language: string;
  date_format: string;
  sections: ReportSection[];
  custom_observations: string | null;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface ReportAutomation {
  id: string;
  user_id: string;
  organization_id: string | null;
  template_id: string;
  name: string;
  site_ids: string[];
  frequency: 'weekly' | 'monthly' | 'quarterly' | 'custom';
  day_of_execution: number;
  hour_of_execution: number;
  minute_of_execution?: number;
  timezone: string;
  period_type: string;
  report_format?: 'pdf' | 'html';
  report_filename?: string | null;
  email_enabled: boolean;
  recipients: string[];
  email_subject: string | null;
  email_body: string | null;
  smtp_account_id?: string | null;
  enabled: boolean;
  last_run: string | null;
  next_run: string | null;
  created_at: string;
  updated_at: string;
  // Joined
  template?: ReportTemplate;
  // From latest report_history
  last_send_status?: string | null;
  last_report_status?: string | null;
}

export interface ReportHistoryEntry {
  id: string;
  name: string;
  report_type: string;
  file_format: string;
  file_size: number | null;
  generated_at: string;
  status: string;
  error_message: string | null;
  download_url: string | null;
  template_id: string | null;
  automation_id: string | null;
  generation_type: string;
  recipients_sent: string[];
  send_status: string;
  period_start: string | null;
  period_end: string | null;
  date_range_start: string | null;
  date_range_end: string | null;
  sites_filter: string[] | null;
}

export interface ReportDeliveryEntry {
  id: string;
  organization_id: string;
  automation_id: string | null;
  report_name: string;
  report_format: string;
  period_start: string | null;
  period_end: string | null;
  sites_filter: string[] | null;
  recipients: string[];
  send_status: string;
  error_message: string | null;
  file_size: number | null;
  generation_params: Record<string, any>;
  created_at: string;
}

export type ReportTab = 'generate' | 'templates' | 'automations' | 'deliveries';
