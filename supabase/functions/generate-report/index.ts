import { classifySuspiciousQuery as classifyQueryEvidence, withSuspiciousQueryPresentation, suspiciousQueryCategoryTitle } from '../_shared/suspicious-query-presentation.ts';
import { countRecordedRequestBlocks } from '../_shared/alert-block-evidence.ts';
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
// PDF: este motor no genera PDF (ver generatePDFReport); usar render-report.
import { Document, Packer, Paragraph, TextRun, Table, TableCell, TableRow, AlignmentType, WidthType, HeadingLevel, BorderStyle, VerticalAlign } from "https://esm.sh/docx@8.5.0";
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';
import { escapeHtmlDeep, safeCssColor, safeImageSrc } from '../_shared/html-escape.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function normalizeReportDateRange(range: { start: string; end: string }): { start: string; end: string } {
  return {
    start: isDateOnly(range.start) ? `${range.start}T00:00:00.000Z` : range.start,
    end: isDateOnly(range.end) ? `${range.end}T23:59:59.999Z` : range.end,
  };
}

interface ReportRequest {
  type: 'security';
  format: 'html' | 'csv' | 'json' | 'pdf' | 'docx';
  dateRange?: { start: string; end: string };
  filters?: {
    dateRange?: { start: string; end: string };
    sites?: string[];
    severity?: string[];
  };
  sites?: string[];
  severity?: string[];
  status?: string[];
  eventTypes?: string[];
  branding?: {
    companyName?: string;
    logo?: string;
    primaryColor?: string;
    includeFooterSupport?: boolean;
    supportPhone?: string;
    supportEmail?: string;
  };
  sections?: {
    executiveSummary?: boolean;
    charts?: boolean;
    detailedAlerts?: boolean;
    recommendations?: boolean;
    cveInfo?: boolean;
    ipBlockingHistory?: boolean;
  };
  templateSections?: Array<{ id: string; order: number; name: string; title?: string; description?: string; displayMode?: string; topN?: number; showTable?: boolean; showChart?: boolean; showAutoText?: boolean }>;
  coverTitle?: string;
  coverSubtitle?: string;
  footerText?: string;
  customObservations?: string;
  reportName?: string;
  language?: 'es' | 'en';
  startDate?: string;
  endDate?: string;
  save?: boolean;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization')!;
    const token = authHeader?.replace('Bearer ', '') || '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      {
        global: {
          headers: {
            Authorization: authHeader || '',
          },
        },
        auth: {
          persistSession: false,
        },
      }
    );

    const requestData: ReportRequest = await req.json();

    // Support service role key auth (from schedule-reports cron)
    let userId: string;
    if (token === serviceRoleKey && (requestData as any).user_id) {
      userId = (requestData as any).user_id;
      console.log('🔑 Service role auth - using provided user_id:', userId);
    } else {
      const { data: { user } } = await getUserEnforcingMfa(supabaseClient, req, token);
      if (!user) {
        throw new HttpError(401, 'Unauthorized');
      }
      userId = user.id;
    }
    
    // ============= INPUT VALIDATION =============
    console.log('🔍 Validating report request:', {
      format: requestData.format,
      dateRange: requestData.dateRange,
      sites: requestData.sites?.length,
      severity: requestData.severity,
      status: requestData.status,
      includeFooterSupport: requestData.branding?.includeFooterSupport,
      supportEmail: requestData.branding?.supportEmail,
      supportPhone: requestData.branding?.supportPhone,
      save: requestData.save ?? true
    });
    
    // Validate date range
    if (!requestData.dateRange?.start || !requestData.dateRange?.end) {
      throw new HttpError(400, 'Date range is required. Please provide both start and end dates.');
    }
    
    // Validate date format
    const startDate = new Date(requestData.dateRange.start);
    const endDate = new Date(requestData.dateRange.end);
    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      throw new HttpError(400, 'Invalid date format. Please provide dates in ISO format.');
    }
    
    if (startDate > endDate) {
      // Auto-swap dates instead of erroring
      console.log('⚠️ Start date after end date, swapping...');
      requestData.dateRange = { start: requestData.dateRange.end, end: requestData.dateRange.start };
    }

    requestData.dateRange = normalizeReportDateRange(requestData.dateRange);
    
    // Validate arrays (ensure defaults if not provided)
    if (!requestData.severity || requestData.severity.length === 0) {
      requestData.severity = ['critical', 'high', 'medium', 'low'];
      console.log('⚠️ No severity filter provided, using all severities');
    }
    
    if (!requestData.status || requestData.status.length === 0) {
      requestData.status = ['open', 'acknowledged', 'resolved'];
      console.log('⚠️ No status filter provided, using all statuses');
    }
    
    // Validate logo size (max 2.5MB for base64)
    if (requestData.branding?.logo) {
      const logoBase64 = requestData.branding.logo;
      const base64Length = logoBase64.replace(/^data:image\/[a-z]+;base64,/, '').length;
      const sizeInBytes = (base64Length * 3) / 4;
      const sizeInMB = sizeInBytes / (1024 * 1024);
      
      console.log(`📸 Logo size: ${sizeInMB.toFixed(2)} MB`);
      
      if (sizeInMB > 2.5) {
        throw new HttpError(400, `Logo size (${sizeInMB.toFixed(2)} MB) exceeds limit of 2 MB. Please use a smaller image.`);
      }
    }
    
    // Validate branding
    if (!requestData.branding?.companyName?.trim()) {
      throw new HttpError(400, 'Company name is required for report branding.');
    }
    
    console.log('✅ Validation passed, generating report...');

    // Generate report based on type and format
    const reportData = await generateReportData(supabaseClient, userId, requestData);
    let result;

    switch (requestData.format) {
      case 'html':
        result = await generateHTMLReport(reportData, requestData);
        break;
      case 'pdf':
        result = await generatePDFReport(reportData, requestData);
        break;
      case 'docx':
        result = await generateDOCXReport(reportData, requestData);
        break;
      case 'csv':
        result = await generateCSVReport(reportData, requestData);
        break;
      case 'json':
        result = await generateJSONReport(reportData, requestData);
        break;
      default:
        throw new HttpError(400, 'Unsupported format');
    }

    // Save to report history (unless save=false for preview mode)
    const shouldSave = requestData.save !== false; // Default to true
    
    if (shouldSave) {
      console.log('💾 Saving report to history...');
      
      const { data: insertedReport, error: insertError } = await supabaseClient
        .from('report_history')
        .insert({
          user_id: userId,
          name: requestData.reportName || 'Informe de Seguridad',
          report_type: requestData.type,
          file_format: requestData.format,
          file_size: result.content.length,
          parameters: requestData,
          status: 'completed',
          branding_config: requestData.branding || {},
          sections_config: requestData.sections || {},
          date_range_start: requestData.dateRange?.start,
          date_range_end: requestData.dateRange?.end,
          sites_filter: requestData.sites,
          severity_filter: requestData.severity,
          status_filter: requestData.status,
          event_types_filter: requestData.eventTypes
        })
        .select()
        .single();

      if (insertError) {
        console.error('❌ Error inserting report:', insertError);
      } else {
        console.log('✅ Report saved to history');
        
        // Upload report file to Supabase Storage
        const serviceClient = createClient(
          Deno.env.get('SUPABASE_URL') ?? '',
          Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
          { auth: { persistSession: false } }
        );
        
        const storagePath = `${userId}/${insertedReport.id}.${requestData.format}`;
        const isBinary = ['pdf', 'docx'].includes(requestData.format);
        
        let fileBody: Uint8Array | string;
        let contentType: string;
        
        if (isBinary) {
          // Decode base64 content back to binary for storage
          const binaryStr = atob(result.content);
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
          }
          fileBody = bytes;
          contentType = result.contentType;
        } else {
          fileBody = result.content;
          contentType = result.contentType;
        }
        
        const { error: uploadError } = await serviceClient.storage
          .from('reports')
          .upload(storagePath, fileBody, {
            contentType,
            upsert: true
          });
        
        if (uploadError) {
          console.error('❌ Error uploading to Storage:', uploadError);
        } else {
          // Save the storage path in download_url
          await supabaseClient
            .from('report_history')
            .update({ download_url: storagePath })
            .eq('id', insertedReport.id);
          
          console.log('✅ Report uploaded to Storage:', storagePath);
        }
        
        // La retención FIFO (por ORGANIZACIÓN) la aplica el trigger de BD
        // after_insert_report_cleanup → cleanup_reports_by_limit, que corre en
        // este mismo INSERT. No se duplica aquí para no borrar dos veces.
        // (Limpieza de ficheros huérfanos de Storage desplazados por FIFO:
        // follow-up de higiene; SQL no puede borrar de Storage.)
      }
    } else {
      console.log('👁️ Preview mode - NOT saving to history');
    }

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error) {
    console.error('Error generating report:', error);
    const status = error instanceof HttpError ? error.status : 500;
    return new Response(
      JSON.stringify({ error: error instanceof HttpError ? error.message : 'Could not generate the report' }),
      { 
        status, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );
  }
});

async function generateReportData(supabase: any, userId: string, request: ReportRequest) {
  console.log('Fetching report data for user:', userId);
  
  // Store date range for later use in report
  const dateRange = request.dateRange || request.filters?.dateRange;
  if (dateRange) {
    request.startDate = dateRange.start;
    request.endDate = dateRange.end;
  }
  
// Get user's sites
// Sin api_key ni pair_code: los datos acaban en el informe (HTML, CSV, JSON).
const { data: sites } = await supabase
  .from('sites')
  .select('id, user_id, domain, name, environment, client, tags, status, plugin_version, last_heartbeat, created_at, updated_at, organization_id, avatar_url, description, contact_email, is_demo, heartbeat_timeout_hours')
  .eq('user_id', userId);

const userSiteIds = (sites || []).map((s: any) => s.id);

if (!userSiteIds.length) {
  console.log('No sites found for user');
  return {
    sites: [],
    alerts: [],
    mitigationLogs: [],
    blockedIps: [],
    kpis: {
      totalAlerts: 0,
      criticalAlerts: 0,
      highAlerts: 0,
      openAlerts: 0,
      resolvedAlerts: 0,
      blockedAlerts: 0,
      criticalPercentage: 0,
      totalMitigations: 0,
      activeBlocks: 0,
      expiredBlocks: 0,
      totalBlockedIps: 0
    },
    generatedAt: new Date().toISOString(),
    dateRange: request.filters?.dateRange || request.dateRange
  };
}

// Fetch active silences to exclude from report
console.log('🔇 Fetching active alert silences');
const { data: activeSilences } = await supabase
  .from('alert_silences')
  .select('alert_type, site_id')
  .or('expires_at.is.null,expires_at.gt.now()');

const silencedTypes = activeSilences?.map(s => s.alert_type).filter(Boolean) || [];
console.log('🔇 Found silenced alert types:', silencedTypes);

// Use canonical alerts table - FILTER BY USER'S SITES
let alertsQuery = supabase
  .from('alerts')
  .select('*')
  .in('site_id', userSiteIds);

// FILTER OUT silenced alert types
if (silencedTypes.length > 0) {
  alertsQuery = alertsQuery.not('event_type', 'in', `(${silencedTypes.join(',')})`);
}

// Apply additional filters
const sitesFilter = request.sites || request.filters?.sites;
if (sitesFilter?.length) {
  alertsQuery = alertsQuery.in('site_id', sitesFilter);
}

const severityFilter = request.severity || request.filters?.severity;
if (severityFilter?.length) {
  alertsQuery = alertsQuery.in('severity', severityFilter);
}

if (request.status?.length) {
  alertsQuery = alertsQuery.in('status', request.status);
}

if (request.eventTypes?.length) {
  alertsQuery = alertsQuery.in('event_type', request.eventTypes);
}

// Use the dateRange already declared at the beginning of the function
if (dateRange) {
  alertsQuery = alertsQuery
    .gte('occurred_at', dateRange.start)
    .lte('occurred_at', dateRange.end);
}

const { data: alerts, error: alertsError } = await alertsQuery.order('occurred_at', { ascending: false }).limit(10000);

if (alertsError) {
  console.error('Error fetching alerts:', alertsError);
}

console.log('Fetched alerts:', alerts?.length || 0);

// Get unique analyst IDs (assigned_to and resolved_by)
const analystIds = new Set<string>();
alerts?.forEach((alert: any) => {
  if (alert.assigned_to) analystIds.add(alert.assigned_to);
  if (alert.resolved_by) analystIds.add(alert.resolved_by);
});

// Fetch analyst profiles
const { data: analysts } = await supabase
  .from('profiles')
  .select('user_id, full_name, email')
  .in('user_id', Array.from(analystIds));

// Create analyst map
const analystMap = new Map(
  (analysts || []).map((a: any) => [
    a.user_id, 
    a.full_name || a.email?.split('@')[0] || 'Unknown'
  ])
);

// Enrich alerts with site info and analyst names
const siteMap = new Map((sites || []).map((s: any) => [s.id, { name: s.name || s.domain || 'Unknown Site', domain: s.domain }]));
const enrichedAlerts = (alerts || []).map((a: any) => ({
  ...a,
  siteName: siteMap.get(a.site_id)?.name || 'Unknown Site',
  siteDomain: siteMap.get(a.site_id)?.domain || '',
  assignedToName: a.assigned_to ? analystMap.get(a.assigned_to) : null,
  resolvedByName: a.resolved_by ? analystMap.get(a.resolved_by) : null
}));

  // Get mitigation logs with date filter
  let mitigationQuery = supabase
    .from('mitigation_logs')
    .select('*')
    .in('site_id', userSiteIds)
    .order('created_at', { ascending: false });
  
  if (dateRange) {
    mitigationQuery = mitigationQuery
      .gte('created_at', dateRange.start)
      .lte('created_at', dateRange.end);
  }
  
  const { data: mitigationLogs } = await mitigationQuery.limit(5000);

  // Get blocked IPs: blocked in period OR still active during the period
  let blockedIpsQuery = supabase
    .from('blocked_ips')
    .select('*')
    .in('site_id', userSiteIds)
    .order('blocked_at', { ascending: false });
  
  if (dateRange) {
    blockedIpsQuery = blockedIpsQuery
      .or(`and(blocked_at.gte.${dateRange.start},blocked_at.lte.${dateRange.end}),and(is_active.eq.true,or(expires_at.is.null,expires_at.gte.${dateRange.start}))`);
  }
  
  const { data: blockedIps } = await blockedIpsQuery.limit(5000);

  // Logging for debugging
  console.log('Report Data Summary:', {
    alerts: alerts?.length || 0,
    mitigationLogs: mitigationLogs?.length || 0,
    blockedIps: blockedIps?.length || 0,
    sites: sites?.length || 0,
    dateRange
  });

  // Calculate KPIs
  const totalAlerts = alerts?.length || 0;
  const criticalAlerts = alerts?.filter(a => a.severity === 'critical').length || 0;
  const highAlerts = alerts?.filter(a => a.severity === 'high').length || 0;
  const openAlerts = alerts?.filter(a => a.status === 'open').length || 0;
  const resolvedAlerts = alerts?.filter(a => a.status === 'resolved').length || 0;
  const blockedAlerts = countRecordedRequestBlocks(alerts || []);
  
  // Mitigation KPIs
  const totalMitigations = mitigationLogs?.length || 0;
  const activeBlocks = blockedIps?.filter(ip => ip.is_active).length || 0;
  const expiredBlocks = blockedIps?.filter(ip => !ip.is_active).length || 0;
  const totalBlockedIps = blockedIps?.length || 0;

return {
  sites: sites || [],
  alerts: enrichedAlerts || [],
  mitigationLogs: mitigationLogs || [],
  blockedIps: blockedIps || [],
  kpis: {
    totalAlerts,
    criticalAlerts,
    highAlerts,
    openAlerts,
    resolvedAlerts,
    blockedAlerts,
    criticalPercentage: totalAlerts > 0 ? Math.round((criticalAlerts / totalAlerts) * 100) : 0,
    totalMitigations,
    activeBlocks,
    expiredBlocks,
    totalBlockedIps
  },
  generatedAt: new Date().toISOString(),
  dateRange: request.filters?.dateRange || request.dateRange
};
}

async function generateHTMLReport(rawData: any, rawRequest: ReportRequest) {
  console.log('Generating HTML report');

  // Every string from the database (alerts and IPs reported by the sites) and
  // from the template is escaped once here, before any of it reaches markup.
  const data = escapeHtmlDeep(rawData);
  const request = escapeHtmlDeep(rawRequest);

  const branding = {
    companyName: request.branding?.companyName || 'Your Company',
    primaryColor: safeCssColor(rawRequest.branding?.primaryColor, '#1e3a8a'),
    logo: safeImageSrc(rawRequest.branding?.logo),
    includeFooterSupport: request.branding?.includeFooterSupport || false,
    supportPhone: request.branding?.supportPhone || '',
    supportEmail: request.branding?.supportEmail || ''
  };

  console.log('🧩 Branding received in HTML generator:', request.branding);

  const lang = request.language === 'en' ? 'en' : 'es';
  const locale = lang === 'en' ? 'en-US' : 'es-ES';

  const generatedDate = new Date(data.generatedAt).toLocaleDateString(locale, { 
    year: 'numeric', 
    month: 'long', 
    day: 'numeric' 
  });
  
  const html = buildSecurityReport(data, branding, generatedDate, lang, locale, request);

  // Use custom report name if provided, otherwise use default
  const customName = rawRequest.reportName?.trim() 
    ? rawRequest.reportName.replace(/[^a-zA-Z0-9\-_\s]/g, '').replace(/\s+/g, '-')
    : `${lang === 'en' ? 'security-report' : 'informe-seguridad'}-${new Date().toISOString().split('T')[0]}`;
  
  return {
    content: html,
    filename: `${customName}.html`,
    contentType: 'text/html'
  };
}

// ═══════════════════════════════════════════════════
// THREAT TYPE CLASSIFICATION (mirrors client-side reportDataFetcher)
// ═══════════════════════════════════════════════════

const THREAT_TYPE_DISPLAY: Record<string, string> = {
  'auth.bruteforce': 'Intentos de acceso no autorizado',
  'auth.bruteforce_ip': 'Intentos de acceso no autorizado',
  'auth.bruteforce_user': 'Fuerza bruta contra usuario',
  'brute_force_alert': 'Intentos de acceso no autorizado',
  'auth.success_from_new_ip': 'Acceso desde nueva ubicación',
  'scanner_detected': 'Robots explorando vulnerabilidades',
  'scanner_detected_alert': 'Robots explorando vulnerabilidades',
  'suspicious_query.sql_injection': 'Patrón de inyección SQL',
  'suspicious_query.xss': 'Patrón de XSS',
  'suspicious_query.path_traversal': 'Patrón de travesía de rutas',
  'suspicious_query.lfi_rfi': 'Patrón de inclusión de archivos',
  'suspicious_query.rce': 'Patrón de ejecución de código',
  'suspicious_query.generic': 'Patrón sospechoso',
  'suspicious_query.ambiguous_template': 'Plantilla sin resolver',
  'file.editor_used': 'Uso del editor de archivos',
  'file_editor_alert': 'Uso del editor de archivos',
  'file_security_alert': 'Cambios no autorizados en archivos',
  'core.files_modified': 'Cambios no autorizados en archivos',
  'permission_change_alert': 'Cambios de permisos de usuario',
  'user_management_alert': 'Gestión de usuarios sospechosa',
  'config.wp_config_modified': 'Cambios de configuración sospechosos',
  'config.htaccess_modified': 'Cambios de configuración sospechosos',
  'config.exposed_backup_files': 'Archivos de respaldo expuestos',
  'auto_ip_block': 'Bloqueo automático de IP',
  'roles.privilege_escalation': 'Escalada de privilegios',
  'users.new_admin_created': 'Nuevo administrador creado',
  'restapi.sensitive_route_access': 'Acceso a API sensible',
  'plugin.vuln_match': 'Plugin con vulnerabilidad conocida',
};

const NON_THREAT_EVENT_TYPES_EF = new Set([
  // Edge function names
  'core_update_alert', 'check_component_update', 'plugin_change_alert',
  'theme_change_alert',
  // Actual DB event_type values
  'plugin_update', 'plugin_updated', 'plugin_installed', 'plugin_activated',
  'plugin_deactivated', 'plugin_deleted', 'plugin_change',
  'theme_update', 'theme_updated', 'theme_installed', 'theme_switched',
  'theme_change', 'theme_deleted',
  'core_updated', 'wordpress_core_update',
  'component_installed', 'component_deleted',
  'system_notification',
  // System prefixed
  'system.auto_update_plugin', 'system.auto_update_theme',
  'system.manual_update_plugin', 'system.manual_update_theme',
]);

function isNonThreatEventEF(eventType: string): boolean {
  return NON_THREAT_EVENT_TYPES_EF.has(eventType) || eventType.startsWith('system.');
}

function classifySuspiciousQueryEF(alert: any): string {
  return classifyQueryEvidence(alert);
}

function getDisplayName(eventType: string, language = 'es'): string {
  return suspiciousQueryCategoryTitle(eventType, language) || THREAT_TYPE_DISPLAY[eventType] || eventType.replace(/[._]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

// ═══════════════════════════════════════════════════
// SVG CHART HELPERS (inline, html2canvas-safe)
// ═══════════════════════════════════════════════════

function svgDonut(segments: {value: number, color: string, label: string}[], size = 150): string {
  const total = segments.reduce((s, seg) => s + seg.value, 0);
  if (total === 0) return '<div style="padding:24px;text-align:center;color:#94a3b8;font-size:13px">No data</div>';
  const r = 52, cx = size/2, cy = size/2, sw = 22;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  let arcs = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#f1f5f9" stroke-width="${sw}"/>`;
  segments.filter(s => s.value > 0).forEach(seg => {
    const pct = seg.value / total;
    const dash = pct * circ;
    arcs += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${seg.color}" stroke-width="${sw}" stroke-dasharray="${dash} ${circ-dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})"/>`;
    offset += dash;
  });
  arcs += `<text x="${cx}" y="${cy-4}" text-anchor="middle" font-size="24" font-weight="700" fill="#1e293b" font-family="sans-serif">${total}</text>`;
  arcs += `<text x="${cx}" y="${cy+12}" text-anchor="middle" font-size="9" fill="#94a3b8" font-family="sans-serif" text-transform="uppercase" letter-spacing="1">TOTAL</text>`;

  let legend = '<div style="display:flex;flex-direction:column;gap:8px">';
  segments.filter(s => s.value > 0).forEach(seg => {
    const pct = Math.round((seg.value/total)*100);
    legend += `<div style="display:flex;align-items:center;gap:10px;font-size:12px;font-family:sans-serif"><div style="width:10px;height:10px;border-radius:2px;background:${seg.color};flex-shrink:0"></div><span style="color:#64748b;flex:1">${seg.label}</span><strong style="color:#1e293b">${seg.value}</strong><span style="color:#94a3b8;font-size:11px">(${pct}%)</span></div>`;
  });
  legend += '</div>';

  return `<div style="display:flex;align-items:center;gap:32px;padding:16px 0"><svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">${arcs}</svg>${legend}</div>`;
}

function svgHBars(items: {label: string, value: number, color: string}[], barWidth = 320): string {
  if (items.length === 0) return '';
  const max = Math.max(...items.map(i => i.value), 1);
  const bh = 26, gap = 6, labelW = 150;
  const h = items.length * (bh + gap);
  let bars = '';
  items.forEach((item, i) => {
    const y = i * (bh + gap);
    const w = Math.max((item.value / max) * barWidth, 3);
    bars += `<text x="${labelW - 10}" y="${y+bh/2+4}" text-anchor="end" font-size="11" fill="#64748b" font-family="sans-serif">${item.label}</text>`;
    bars += `<rect x="${labelW}" y="${y}" width="${w}" height="${bh}" rx="4" fill="${item.color}" opacity="0.9"/>`;
    bars += `<text x="${labelW + w + 8}" y="${y+bh/2+4}" font-size="11" font-weight="700" fill="#1e293b" font-family="sans-serif">${item.value}</text>`;
  });
  return `<div style="padding:8px 0"><svg viewBox="0 0 ${labelW + barWidth + 60} ${h}" width="100%" height="${h}" xmlns="http://www.w3.org/2000/svg">${bars}</svg></div>`;
}

function svgProgressBar(value: number, max: number, color: string, height = 10): string {
  const pct = max > 0 ? Math.min((value / max) * 100, 100) : 0;
  return `<div style="display:flex;align-items:center;gap:12px"><div style="flex:1;height:${height}px;background:#f1f5f9;border-radius:${height/2}px;overflow:hidden"><div style="width:${pct}%;height:100%;background:${color};border-radius:${height/2}px"></div></div><span style="font-size:12px;font-weight:700;color:#1e293b;min-width:40px;text-align:right">${Math.round(pct)}%</span></div>`;
}

// ═══════════════════════════════════════════════════
// IP BLOCKING HISTORY SECTION
// ═══════════════════════════════════════════════════

function generateIPBlockingHistorySection(data: any, L: any, locale: string, lang: 'es' | 'en' = 'es'): string {
  const history: any[] = [];

  if (data.blockedIps) {
    data.blockedIps.forEach((ip: any) => {
      history.push({ type: 'block', date: new Date(ip.blocked_at), ip_address: ip.ip_address, reason: ip.reason || L.noNote, duration: ip.block_duration || '-', executed_by: ip.blocked_by_user_id ? 'Manual' : L.autoSystem, is_active: ip.is_active });
      if (!ip.is_active && ip.updated_at && new Date(ip.updated_at) > new Date(ip.blocked_at)) {
        history.push({ type: 'unblock', date: new Date(ip.updated_at), ip_address: ip.ip_address, reason: ip.unblock_reason || L.noNote, duration: '-', executed_by: L.autoSystem, is_active: false });
      }
    });
  }

  if (data.mitigationLogs) {
    data.mitigationLogs.forEach((log: any) => {
      if (log.action === 'ip_blocked' || log.action === 'block') {
        history.push({ type: 'block', date: new Date(log.created_at), ip_address: log.ip_address, reason: log.details?.reason || L.autoSystem, duration: log.duration || '-', executed_by: log.executed_by || L.autoSystem, is_active: true });
      } else if (log.action === 'ip_unblocked' || log.action === 'unblock') {
        history.push({ type: 'unblock', date: new Date(log.created_at), ip_address: log.ip_address, reason: log.details?.reason || L.autoSystem, duration: '-', executed_by: log.executed_by || L.autoSystem, is_active: false });
      }
    });
  }

  history.sort((a, b) => b.date.getTime() - a.date.getTime());
  const unique = history.filter((item, index, arr) => {
    const dup = arr.findIndex((o, oi) => oi < index && o.ip_address === item.ip_address && o.type === item.type && Math.abs(o.date.getTime() - item.date.getTime()) < 5000);
    return dup === -1;
  });

  const rows = unique.length > 0
    ? unique.map(ev => {
        const badge = ev.type === 'block'
          ? `<span style="display:inline-block;padding:2px 8px;border-radius:3px;font-size:10px;font-weight:700;background:#fef2f2;color:#991b1b">${L.blocked}</span>`
          : `<span style="display:inline-block;padding:2px 8px;border-radius:3px;font-size:10px;font-weight:700;background:#f0fdf4;color:#14532d">${L.unblocked}</span>`;
        return `<tr><td>${ev.date.toLocaleString(locale)}</td><td style="font-family:monospace;font-size:12px;font-weight:600">${ev.ip_address}</td><td>${badge}</td><td>${ev.reason}</td><td>${ev.duration}</td><td>${ev.executed_by}</td></tr>`;
      }).join('')
    : `<tr><td colspan="6" style="text-align:center;padding:24px;color:#94a3b8">${L.noHistory}</td></tr>`;

  return `
    <div style="margin-top:24px">
      <div style="font-size:14px;font-weight:700;color:#1e293b;margin-bottom:12px">${L.ipBlockingHistory}</div>
      <table class="rtbl"><thead><tr><th>${L.date}</th><th>${L.ipAddress}</th><th>${L.action}</th><th>${L.reason}</th><th>${L.duration}</th><th>${L.executedBy}</th></tr></thead><tbody>${rows}</tbody></table>
    </div>`;
}

// ═══════════════════════════════════════════════════
// MAIN HTML REPORT BUILDER
// ═══════════════════════════════════════════════════

function buildSecurityReport(data: any, branding: any, generatedDate: string, lang: 'es' | 'en', locale: string, request: ReportRequest): string {
  const companyName = branding?.companyName || 'Security Report';
  const primaryColor = branding?.primaryColor || '#1e3a8a';
  const logoBase64 = branding?.logo;
  const showSupportFooter = branding?.includeFooterSupport && (branding?.supportPhone?.trim() || branding?.supportEmail?.trim());

  // Sites
  const allDomains = new Set<string>();
  data.sites?.forEach((s: any) => { if (s.domain) allDomains.add(s.domain); });
  data.alerts?.forEach((a: any) => { if (a.siteDomain) allDomains.add(a.siteDomain); });
  const sitesDisplay = allDomains.size > 0 ? Array.from(allDomains).join(', ') : companyName;

  // Dates
  const startDate = request.startDate || request.dateRange?.start;
  const endDate = request.endDate || request.dateRange?.end;
  const fmtDate = (d: string | undefined) => d ? new Date(d).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' }) : '—';

  // Translations
  const L = lang === 'en' ? {
    reportTitle: 'Security Report', subtitle: 'Threat analysis and protection status',
    generatedOn: 'Generated on', confidential: 'Confidential Document',
    execSummary: 'Executive Summary', detailedAlerts: 'Threat Log',
    mitigationActions: 'Automatic Mitigations', ipBlockingHistory: 'IP Blocking History',
    timeline: 'Event Timeline', conclusions: 'Conclusions',
    site: 'Site', alert: 'Alert', severity: 'Severity', status: 'Status',
    type: 'Type', date: 'Date', assignedTo: 'Assigned To', resolvedBy: 'Resolved By',
    ipAddress: 'IP Address', reason: 'Reason', duration: 'Duration',
    blockedAt: 'Blocked At', totalAlerts: 'Total Alerts',
    criticalAlerts: 'Critical', highAlerts: 'High', resolvedAlerts: 'Resolution Rate',
    blockedIps: 'Blocked IPs', activeBlocks: 'Active Blocks',
    mitigations: 'Avg Response', protectedSite: 'Protected Site',
    reportPeriod: 'Report Period', generationDate: 'Generation Date',
    systemStatus: 'Site connection',
    noAlerts: 'No alerts found', noIps: 'No blocked IPs',
    noMitigations: 'No mitigation actions', noEvents: 'No events',
    active: 'Active', expired: 'Expired', blocked: 'Blocked', unblocked: 'Unblocked',
    unassigned: 'Unassigned', noNote: 'No note', pending: 'Pending',
    autoSystem: 'Auto System', noHistory: 'No history',
    action: 'Action', executedBy: 'Executed By',
    requiresAttention: 'Requires Attention', activeMonitoring: 'Active Monitoring',
    resolved: 'resolved', automatic: 'automatic',
    threatType: 'Threat Type', analyst: 'Analyst', resolutionTime: 'Resolution Time',
    distribution: 'Threat Distribution', toc: 'Table of Contents',
    aboutReport: 'About this report', contact: 'Contact',
    protectedSites: 'Protected Sites',
    resolutionRate: 'Resolution Rate',
    confidentialDoc: 'CONFIDENTIAL DOCUMENT',
    generatedWith: 'Generated with SIEM WordPress',
    aboutText: 'Built from the security events recorded for these sites during the period.',
    badgeAlert: 'Alert', badgeMitigation: 'Mitigation',
    avgResponseTime: 'Avg mitigation time',
  } : {
    reportTitle: 'Informe de Seguridad', subtitle: 'Análisis de amenazas y estado de protección',
    generatedOn: 'Generado el', confidential: 'Documento Confidencial',
    execSummary: 'Resumen ejecutivo', detailedAlerts: 'Registro de amenazas',
    mitigationActions: 'Mitigaciones automáticas', ipBlockingHistory: 'Historial de Bloqueos/Desbloqueos de IPs',
    timeline: 'Línea temporal de eventos', conclusions: 'Conclusiones',
    site: 'Sitio', alert: 'Alerta', severity: 'Severidad', status: 'Estado',
    type: 'Tipo', date: 'Fecha', assignedTo: 'Asignado a', resolvedBy: 'Resuelto por',
    ipAddress: 'Dirección IP', reason: 'Razón', duration: 'Duración',
    blockedAt: 'Fecha bloqueo', totalAlerts: 'Total alertas',
    criticalAlerts: 'Críticas', highAlerts: 'Altas', resolvedAlerts: 'Tasa resolución',
    blockedIps: 'IPs bloqueadas', activeBlocks: 'Bloqueos activos',
    mitigations: 'Tiempo respuesta', protectedSite: 'Sitio protegido',
    reportPeriod: 'Período', generationDate: 'Fecha generación',
    systemStatus: 'Conexión de los sitios',
    noAlerts: 'No se encontraron alertas', noIps: 'No hay IPs bloqueadas',
    noMitigations: 'Sin acciones de mitigación', noEvents: 'Sin eventos',
    active: 'Activo', expired: 'Expirado', blocked: 'Bloqueado', unblocked: 'Desbloqueado',
    unassigned: 'Sin asignar', noNote: 'Sin nota', pending: 'Pendiente',
    autoSystem: 'Sistema automático', noHistory: 'Sin historial',
    action: 'Acción', executedBy: 'Ejecutado por',
    requiresAttention: 'Requiere atención', activeMonitoring: 'Monitoreo activo',
    resolved: 'resueltas', automatic: 'automático',
    threatType: 'Tipo de amenaza', analyst: 'Analista', resolutionTime: 'Tiempo resolución',
    distribution: 'Distribución de amenazas', toc: 'Índice de contenido',
    aboutReport: 'Acerca de este informe', contact: 'Contacto',
    protectedSites: 'Sitios protegidos',
    resolutionRate: 'Tasa de resolución',
    confidentialDoc: 'DOCUMENTO CONFIDENCIAL',
    generatedWith: 'Generado con SIEM WordPress',
    aboutText: 'Elaborado con los eventos de seguridad registrados en estos sitios durante el período.',
    badgeAlert: 'Alerta', badgeMitigation: 'Mitigación',
    avgResponseTime: 'Tiempo promedio mitigación',
  };

  // KPIs
  const totalAlerts = data.alerts?.length || 0;
  const criticalAlerts = data.alerts?.filter((a: any) => a.severity === 'critical').length || 0;
  const highAlerts = data.alerts?.filter((a: any) => a.severity === 'high').length || 0;
  const mediumAlerts = data.alerts?.filter((a: any) => a.severity === 'medium').length || 0;
  const lowAlerts = data.alerts?.filter((a: any) => a.severity === 'low').length || 0;
  const resolvedAlerts = data.alerts?.filter((a: any) => a.status === 'resolved').length || 0;
  const blockedAlerts = countRecordedRequestBlocks(data.alerts || []);
  const openAlerts = totalAlerts - resolvedAlerts;
  const totalBlockedIps = data.blockedIps?.length || 0;
  const activeBlocks = data.blockedIps?.filter((ip: any) => ip.is_active).length || 0;
  const totalMitigations = data.mitigationLogs?.length || 0;
  const resolutionRate = totalAlerts > 0 ? Math.round((resolvedAlerts / totalAlerts) * 100) : 0;

  const resolvedWithTime = data.alerts?.filter((a: any) => a.status === 'resolved' && a.resolved_at && a.occurred_at) || [];
  let avgResponseMinutes = 0;
  if (resolvedWithTime.length > 0) {
    const totalMin = resolvedWithTime.reduce((sum: number, a: any) => sum + ((new Date(a.resolved_at).getTime() - new Date(a.occurred_at).getTime()) / 60000), 0);
    avgResponseMinutes = Math.round(totalMin / resolvedWithTime.length);
  }
  const avgResponseDisplay = avgResponseMinutes > 0 ? (avgResponseMinutes >= 60 ? `${Math.floor(avgResponseMinutes / 60)}h ${avgResponseMinutes % 60}m` : `${avgResponseMinutes}m`) : '—';

  // Alert rows. Cap de filas para no generar un HTML inmanejable con miles de
  // alertas. Los KPIs de arriba usan data.alerts completo, así que siguen
  // exactos; solo se limita la tabla. Respeta el topN de la plantilla si es
  // menor que el tope duro.
  const ALERTS_TABLE_CAP = 1000;
  const alertsSectionTopN = request.templateSections?.find((s: any) => s.id === 'alerts_detected')?.topN;
  const alertRowLimit = Math.min(
    alertsSectionTopN && alertsSectionTopN > 0 ? alertsSectionTopN : ALERTS_TABLE_CAP,
    ALERTS_TABLE_CAP,
  );
  const alertsForTable = (data.alerts || []).slice(0, alertRowLimit);
  const alertsShown = alertsForTable.length;
  const alertRows = alertsForTable.length > 0
    ? alertsForTable.map((alert: any) => {
        const title = withSuspiciousQueryPresentation(alert, lang).summary || (lang === 'es' ? 'Sin título' : 'No title');
        const typeLabel = (alert.event_type || 'N/A').split('_').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
        const createdAt = new Date(alert.occurred_at).toLocaleString(locale, { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
        const assignedTo = alert.assignedToName || `<span style="color:#94a3b8">${L.unassigned}</span>`;

        let resTime = `<span style="color:#94a3b8">${L.pending}</span>`;
        if (alert.resolved_at && alert.occurred_at) {
          const dm = Math.round((new Date(alert.resolved_at).getTime() - new Date(alert.occurred_at).getTime()) / 60000);
          resTime = dm >= 60 ? `<strong style="color:#059669">${Math.floor(dm/60)}h ${dm%60}m</strong>` : `<strong style="color:#059669">${dm} min</strong>`;
        }

        const note = ((alert.resolution_note || '') + '').trim();
        const noteHtml = note ? `<div style="margin-top:6px;padding:6px 10px;background:#f8fafc;border-left:3px solid ${primaryColor};border-radius:4px;font-size:11px;color:#475569">${note}</div>` : '';

        return `<tr${alert.status === 'resolved' ? ' style="opacity:0.7"' : ''}>
          <td style="white-space:nowrap;font-size:11px">${createdAt}${noteHtml}</td>
          <td><strong style="font-size:12px">${title}</strong><br><span style="font-size:10px;color:#94a3b8">${typeLabel}</span></td>
          <td><span class="badge badge-${alert.severity}">${alert.severity.toUpperCase()}</span></td>
          <td><span class="badge badge-${alert.status}">${alert.status.toUpperCase()}</span></td>
          <td style="font-size:12px">${assignedTo}</td>
          <td>${resTime}</td>
        </tr>`;
      }).join('')
    : `<tr><td colspan="6" style="text-align:center;padding:32px;color:#94a3b8">${L.noAlerts}</td></tr>`;

  // IP rows
  const ipRows = data.blockedIps?.length > 0
    ? data.blockedIps.map((ip: any) => {
        const blockedAt = new Date(ip.blocked_at).toLocaleString(locale, { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
        const statusBadge = ip.is_active
          ? `<span class="badge badge-active">${L.active}</span>`
          : `<span class="badge badge-expired">${L.expired}</span>`;
        const reason = ip.reason || (lang === 'es' ? 'Actividad sospechosa' : 'Suspicious activity');
        const duration = ip.block_duration || (lang === 'es' ? 'Permanente' : 'Permanent');
        return `<tr><td style="font-family:monospace;font-size:12px;font-weight:600">${ip.ip_address}</td><td>${reason}</td><td>${statusBadge}</td><td><strong>${duration}</strong></td><td style="font-size:11px">${blockedAt}</td></tr>`;
      }).join('')
    : `<tr><td colspan="5" style="text-align:center;padding:24px;color:#94a3b8">${L.noIps}</td></tr>`;

  // Mitigation rows
  const mitigationRows = data.mitigationLogs?.length > 0
    ? data.mitigationLogs.map((log: any) => {
        const dt = new Date(log.created_at).toLocaleString(locale);
        const actionLabel = log.action === 'block' ? (lang === 'en' ? 'Block' : 'Bloqueo') : log.action === 'unblock' ? (lang === 'en' ? 'Unblock' : 'Desbloqueo') : log.action;
        return `<tr><td style="font-size:11px">${dt}</td><td style="font-family:monospace;font-size:12px">${log.ip_address || 'N/A'}</td><td><span class="badge badge-info">${actionLabel}</span></td><td>${log.details?.reason || log.executed_by || L.autoSystem}</td></tr>`;
      }).join('')
    : `<tr><td colspan="4" style="text-align:center;padding:24px;color:#94a3b8">${L.noMitigations}</td></tr>`;

  // Timeline
  const timeline: any[] = [];
  data.alerts?.forEach((a: any) => timeline.push({ type: 'alert', date: new Date(a.occurred_at), data: a }));
  data.mitigationLogs?.forEach((l: any) => timeline.push({ type: 'mitigation', date: new Date(l.created_at), data: l }));
  timeline.sort((a, b) => b.date.getTime() - a.date.getTime());

  const timelineItems = timeline.length > 0
    ? timeline.slice(0, 100).map(item => {
        if (item.type === 'alert') {
          const ri = item.data.resolved_at && item.data.resolvedByName
            ? `<div style="font-size:10px;color:#059669;margin-top:4px">✓ ${lang === 'en' ? 'Resolved by' : 'Resuelto por'} ${item.data.resolvedByName}</div>` : '';
          return `<div class="tl-item"><div class="tl-dot" style="background:${item.data.severity === 'critical' ? '#dc2626' : item.data.severity === 'high' ? '#f97316' : '#3b82f6'}"></div><div class="tl-content"><div class="tl-date">${item.date.toLocaleString(locale)}</div><div style="font-size:12px"><span class="badge badge-${item.data.severity}" style="margin-right:6px">${item.data.severity}</span><strong>${item.data.summary || ''}</strong></div>${ri}</div></div>`;
        }
        return `<div class="tl-item"><div class="tl-dot" style="background:#325FE8"></div><div class="tl-content"><div class="tl-date">${item.date.toLocaleString(locale)}</div><div style="font-size:12px"><span class="badge badge-info" style="margin-right:6px">${L.badgeMitigation}</span><strong>IP ${item.data.ip_address} — ${item.data.action}</strong></div></div></div>`;
      }).join('')
    : `<div style="text-align:center;padding:32px;color:#94a3b8">${L.noEvents}</div>`;

   // TOC — normalize templateSections to array (could be object from legacy templates)
   const rawSections = Array.isArray(request.templateSections) ? request.templateSections : [];
   const enabledSections = rawSections.filter(s => s.id !== 'cover').sort((a, b) => a.order - b.order);
  const tocItems = enabledSections.map((s, i) => `<div style="display:flex;align-items:baseline;gap:8px;padding:6px 0;border-bottom:1px dotted #e2e8f0"><span style="font-weight:700;color:${primaryColor};min-width:24px">${String(i+1).padStart(2,'0')}</span><span style="flex:1;font-size:13px;color:#1e293b">${s.title || s.name}</span></div>`).join('');

  // Section content builder
  const sectionsHtml = buildOrderedSections(data, request, {
    totalAlerts, criticalAlerts, highAlerts, mediumAlerts, lowAlerts,
    resolvedAlerts, blockedAlerts, openAlerts, totalBlockedIps, activeBlocks,
    totalMitigations, resolutionRate, avgResponseDisplay,
    alertRows, alertsShown, ipRows, mitigationRows, timelineItems, timeline
  }, L, lang, locale, branding);

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>${L.reportTitle} — ${companyName}</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;font-size:13px;color:#1e293b;background:#fff;line-height:1.6;-webkit-font-smoothing:antialiased}
  .doc{max-width:794px;margin:0 auto;background:#fff}

  /* ── COVER ── */
  .cover{min-height:1080px;display:flex;flex-direction:column;justify-content:center;padding:60px 56px;position:relative;overflow:hidden;background:linear-gradient(160deg,${primaryColor} 0%,${primaryColor}dd 40%,${primaryColor}aa 100%);color:#fff}
  .cover::before{content:'';position:absolute;top:-20%;right:-10%;width:60%;height:140%;border-radius:50%;background:rgba(255,255,255,0.04)}
  .cover-logo{height:48px;width:auto;object-fit:contain;margin-bottom:40px;position:relative;z-index:1;border-radius:6px;padding:6px;background:rgba(255,255,255,0.12)}
  .cover-brand{font-size:11px;text-transform:uppercase;letter-spacing:3px;font-weight:600;opacity:0.6;margin-bottom:8px;position:relative;z-index:1}
  .cover-title{font-size:34px;font-weight:800;letter-spacing:-0.5px;line-height:1.2;position:relative;z-index:1;margin-bottom:8px}
  .cover-subtitle{font-size:15px;opacity:0.8;font-weight:400;position:relative;z-index:1;margin-bottom:48px}
  .cover-meta{display:grid;grid-template-columns:repeat(2,1fr);gap:1px;background:rgba(255,255,255,0.1);border-radius:8px;overflow:hidden;position:relative;z-index:1}
  .cover-meta-cell{padding:18px 22px;background:rgba(255,255,255,0.06)}
  .cover-meta-label{font-size:9px;text-transform:uppercase;letter-spacing:1.5px;opacity:0.55;margin-bottom:4px;font-weight:600}
  .cover-meta-value{font-size:13px;font-weight:600}
  .cover-conf{position:absolute;bottom:32px;left:56px;font-size:9px;text-transform:uppercase;letter-spacing:2px;opacity:0.4;z-index:1}

  /* ── TOC ── */
  .toc-section{padding:40px 56px}
  .toc-title{font-size:18px;font-weight:800;color:#1e293b;margin-bottom:20px;padding-bottom:8px;border-bottom:2px solid ${primaryColor}}

  /* ── CONTENT AREA ── */
  .content{padding:0 56px 40px}

  /* ── SECTION HEADERS ── */
  .sec-header{display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:2px solid ${primaryColor};margin-bottom:20px;margin-top:32px}
  .sec-title{font-size:17px;font-weight:700;color:#1e293b}
  .sec-count{font-size:11px;font-weight:600;color:#64748b;background:#f1f5f9;padding:3px 12px;border-radius:12px}
  .sec-desc{font-size:13px;color:#64748b;margin-bottom:16px;line-height:1.7}

  /* ── KPI CARDS ── */
  .kpi-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:20px}
  .kpi-card{padding:20px;border:1px solid #e2e8f0;border-radius:8px;background:#fff;position:relative;overflow:hidden}
  .kpi-card::before{content:'';position:absolute;top:0;left:0;right:0;height:3px;background:${primaryColor}}
  .kpi-label{font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#64748b;font-weight:600;margin-bottom:8px}
  .kpi-val{font-size:32px;font-weight:800;color:#1e293b;line-height:1;margin-bottom:4px}
  .kpi-sub{font-size:11px;color:#94a3b8;font-weight:500}
  .kpi-sub.good{color:#059669}
  .kpi-sub.bad{color:#dc2626}
  .kpi-sub.warn{color:#d97706}

  /* ── TABLES ── */
  .rtbl{width:100%;border-collapse:collapse;font-size:12px}
  .rtbl thead{background:#f8fafc}
  .rtbl th{padding:10px 14px;text-align:left;font-size:9px;text-transform:uppercase;letter-spacing:1px;font-weight:700;color:#64748b;border-bottom:2px solid #e2e8f0}
  .rtbl td{padding:10px 14px;border-bottom:1px solid #f1f5f9;vertical-align:top}
  .rtbl tr:nth-child(even) td{background:#fafbfc}
  .rtbl tr:last-child td{border-bottom:none}

  /* ── BADGES ── */
  .badge{display:inline-block;padding:2px 8px;border-radius:3px;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px}
  .badge-critical{background:#fef2f2;color:#991b1b;border:1px solid #fecaca}
  .badge-high{background:#fff7ed;color:#9a3412;border:1px solid #fed7aa}
  .badge-medium{background:#fefce8;color:#854d0e;border:1px solid #fef08a}
  .badge-low{background:#f0f9ff;color:#075985;border:1px solid #bae6fd}
  .badge-info{background:#f8fafc;color:#475569;border:1px solid #e2e8f0}
  .badge-open{background:#fef2f2;color:#991b1b;border:1px solid #fecaca}
  .badge-acknowledged{background:#fefce8;color:#854d0e;border:1px solid #fef08a}
  .badge-resolved{background:#f0fdf4;color:#14532d;border:1px solid #bbf7d0}
  .badge-active{background:#fef2f2;color:#991b1b;border:1px solid #fecaca}
  .badge-expired{background:#f8fafc;color:#475569;border:1px solid #e2e8f0}

  /* ── TIMELINE ── */
  .tl-container{position:relative;padding-left:28px;margin-top:12px}
  .tl-container::before{content:'';position:absolute;left:6px;top:0;bottom:0;width:2px;background:#e2e8f0}
  .tl-item{position:relative;margin-bottom:10px;padding:10px 14px;border:1px solid #f1f5f9;border-radius:6px;background:#fff}
  .tl-dot{position:absolute;left:-25px;top:14px;width:8px;height:8px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 2px #e2e8f0}
  .tl-content{min-height:20px}
  .tl-date{font-size:10px;color:#94a3b8;margin-bottom:2px}

  /* ── RECOMMENDATION ITEM ── */
  .rec-item{padding:12px 16px;margin-bottom:8px;border-radius:6px;font-size:13px;border-left:3px solid ${primaryColor};background:#f8fafc;line-height:1.6}

  /* ── CONCLUSION BOX ── */
  .conclusion-box{padding:24px;background:#f8fafc;border-radius:8px;border:1px solid #e2e8f0;font-size:14px;line-height:1.8;color:#334155;margin-top:12px}

  /* ── FOOTER ── */
  .report-footer{background:#0f172a;padding:36px 56px;color:#94a3b8}
  .footer-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:28px;margin-bottom:28px}
  .footer-col h4{font-size:10px;text-transform:uppercase;letter-spacing:1.5px;color:#60a5fa;margin-bottom:10px;font-weight:700}
  .footer-col p{font-size:12px;line-height:1.7;color:#94a3b8}
  .footer-divider{height:1px;background:#1e293b;margin-bottom:20px}
  .footer-bottom{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px}
  .footer-bottom p{font-size:10px;color:#64748b}
  .footer-conf{display:inline-block;padding:3px 10px;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.2);border-radius:3px;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:#f87171}

  /* ── CHART AREA ── */
  .chart-row{display:flex;gap:24px;align-items:flex-start;flex-wrap:wrap;margin-bottom:16px}
  .chart-box{flex:1;min-width:280px}

  /* ── STATUS INDICATOR ── */
  .status-ok{display:inline-flex;align-items:center;gap:6px;padding:6px 14px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;font-size:12px;font-weight:600;color:#15803d}
  .status-ok::before{content:'';width:8px;height:8px;border-radius:50%;background:#22c55e}
</style>
</head>
<body>
<div class="doc">

  <!-- ═══ COVER PAGE ═══ -->
  <div data-pdf-section="cover" class="cover">
    ${logoBase64 ? `<img src="${logoBase64}" alt="Logo" class="cover-logo"/>` : ''}
    <div class="cover-brand">${companyName}</div>
    <div class="cover-title">${request.coverTitle || L.reportTitle}</div>
    <div class="cover-subtitle">${request.coverSubtitle || L.subtitle}</div>
    <div class="cover-meta">
      <div class="cover-meta-cell"><div class="cover-meta-label">${L.protectedSite}</div><div class="cover-meta-value">${sitesDisplay}</div></div>
      <div class="cover-meta-cell"><div class="cover-meta-label">${L.reportPeriod}</div><div class="cover-meta-value">${fmtDate(startDate)} — ${fmtDate(endDate)}</div></div>
      <div class="cover-meta-cell"><div class="cover-meta-label">${L.generationDate}</div><div class="cover-meta-value">${generatedDate}</div></div>
      <div class="cover-meta-cell"><div class="cover-meta-label">${L.systemStatus}</div><div class="cover-meta-value"><span class="status-ok" style="background:rgba(255,255,255,0.1);border-color:rgba(255,255,255,0.2);color:#fff">${connectedSites(data, lang)}</span></div></div>
    </div>
    <div class="cover-conf">${L.confidential}</div>
  </div>

  <!-- ═══ TABLE OF CONTENTS ═══ -->
  ${enabledSections.length > 0 ? `
  <div data-pdf-section="toc" class="toc-section">
    <div class="toc-title">${L.toc}</div>
    ${tocItems}
  </div>` : ''}

  <!-- ═══ SECTIONS ═══ -->
  <div class="content">
    ${sectionsHtml}
  </div>

  <!-- ═══ FOOTER ═══ -->
  <div data-pdf-section="footer" class="report-footer">
    <div class="footer-grid">
      <div class="footer-col"><h4>${L.aboutReport}</h4><p>${L.aboutText}</p></div>
      ${showSupportFooter ? `<div class="footer-col"><h4>${L.contact}</h4><p>${branding.supportEmail ? branding.supportEmail + '<br/>' : ''}${branding.supportPhone || ''}</p></div>` : ''}
      <div class="footer-col"><h4>${L.protectedSites}</h4><p>${connectedSites(data, lang)}<br/>${L.resolutionRate}: ${resolutionRate}%</p></div>
    </div>
    ${request.footerText ? `<div style="margin-bottom:16px;font-size:12px;color:#94a3b8">${request.footerText}</div>` : ''}
    <div class="footer-divider"></div>
    <div class="footer-bottom">
      <div class="footer-conf">${L.confidentialDoc}</div>
      <p>${L.generatedWith}</p>
    </div>
  </div>

</div>
</body>
</html>`;
}

// ═══════════════════════════════════════════════════
// ORDERED SECTIONS BUILDER
// ═══════════════════════════════════════════════════

/** Sites the panel sees as connected, out of the total, e.g. "3/4 connected". */
function connectedSites(data: any, lang: string): string {
  const sites = data.sites || [];
  const active = sites.filter((s: any) => s.status === 'active').length;
  return `${active}/${sites.length} ${lang === 'es' ? 'conectados' : 'connected'}`;
}

function buildOrderedSections(data: any, request: ReportRequest, vars: any, L: any, lang: string, locale: string, branding: any): string {
  const {
    totalAlerts, criticalAlerts, highAlerts, mediumAlerts, lowAlerts,
    resolvedAlerts, blockedAlerts, openAlerts, totalBlockedIps, activeBlocks,
    totalMitigations, resolutionRate, avgResponseDisplay,
    alertRows, alertsShown, ipRows, mitigationRows, timelineItems, timeline
  } = vars;
  const primaryColor = branding?.primaryColor || '#1e3a8a';

  // Build section configs map from template
  const cfgMap = new Map<string, any>();
  request.templateSections?.forEach(s => cfgMap.set(s.id, s));
  const cfg = (id: string) => cfgMap.get(id) || {};

  // Alert type distribution for charts — use threat classifier, exclude non-threat events
  const typeCounts: Record<string, number> = {};
  data.alerts?.forEach((a: any) => {
    const eventType = a.event_type || 'unknown';
    if (isNonThreatEventEF(eventType) || a.severity === 'info') return;
    let key = eventType;
    if (key === 'suspicious_query' || key === 'suspicious_query_alert') {
      key = classifySuspiciousQueryEF(a);
    }
    const displayName = getDisplayName(key, lang);
    typeCounts[displayName] = (typeCounts[displayName] || 0) + 1;
  });
  const typeItems = Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, value], i) => ({
    label, value, color: ['#3b82f6','#f97316','#8b5cf6','#06b6d4','#ec4899','#14b8a6','#f59e0b','#6366f1'][i % 8]
  }));

  const severitySegments = [
    { value: criticalAlerts, color: '#dc2626', label: 'Critical' },
    { value: highAlerts, color: '#f97316', label: 'High' },
    { value: mediumAlerts, color: '#eab308', label: 'Medium' },
    { value: lowAlerts, color: '#0284c7', label: 'Low' },
  ];

  const renderers: Record<string, () => string> = {
    executive_summary: () => {
      const c = cfg('executive_summary');
      const title = c.title || L.execSummary;
      let html = `<div data-pdf-section="executive_summary">
        <div class="sec-header"><div class="sec-title">${title}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">${L.totalAlerts}</div><div class="kpi-val">${totalAlerts}</div><div class="kpi-sub">${lang === 'es' ? 'Detectadas en el período' : 'Detected in period'}</div></div>
          <div class="kpi-card"><div class="kpi-label">${L.criticalAlerts}</div><div class="kpi-val">${criticalAlerts}</div><div class="kpi-sub ${criticalAlerts > 0 ? 'bad' : 'good'}">${criticalAlerts > 0 ? L.requiresAttention : '✓ OK'}</div></div>
          <div class="kpi-card"><div class="kpi-label">${L.resolvedAlerts}</div><div class="kpi-val">${resolutionRate}%</div><div class="kpi-sub good">${resolvedAlerts} ${lang === 'es' ? 'de' : 'of'} ${totalAlerts} ${L.resolved}</div></div>
        </div>
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">${L.blockedIps}</div><div class="kpi-val">${totalBlockedIps}</div><div class="kpi-sub">${activeBlocks} ${L.active.toLowerCase()}</div></div>
          <div class="kpi-card"><div class="kpi-label">${L.mitigations}</div><div class="kpi-val">${avgResponseDisplay}</div><div class="kpi-sub">${L.avgResponseTime}</div></div>
          <div class="kpi-card"><div class="kpi-label">${L.protectedSites}</div><div class="kpi-val">${data.sites?.length || 0}</div><div class="kpi-sub">${connectedSites(data, lang)}</div></div>
        </div>`;
      if (c.showChart !== false && totalAlerts > 0) {
        html += `<div class="chart-row"><div class="chart-box">${svgDonut(severitySegments)}</div><div class="chart-box">${svgHBars(typeItems.slice(0, 5))}</div></div>`;
      }
      html += `</div>`;
      return html;
    },

    security_status: () => {
      const c = cfg('security_status');
      return `<div data-pdf-section="security_status">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Estado general de seguridad' : 'Overall Security Status')}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">${L.systemStatus}</div><div class="kpi-val" style="font-size:20px">${connectedSites(data, lang)}</div></div>
          <div class="kpi-card"><div class="kpi-label">${L.protectedSites}</div><div class="kpi-val">${data.sites?.length || 0}</div><div class="kpi-sub">${lang === 'es' ? 'Sitios monitoreados' : 'Monitored sites'}</div></div>
          <div class="kpi-card"><div class="kpi-label">${L.resolutionRate}</div><div class="kpi-val">${resolutionRate}%</div>${svgProgressBar(resolvedAlerts, totalAlerts, '#059669')}</div>
        </div>
      </div>`;
    },

    period_summary: () => {
      const c = cfg('period_summary');
      return `<div data-pdf-section="period_summary">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Resumen del periodo' : 'Period Summary')}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">${lang === 'es' ? 'Total alertas' : 'Total alerts'}</div><div class="kpi-val">${totalAlerts}</div></div>
          <div class="kpi-card"><div class="kpi-label">${lang === 'es' ? 'Resueltas' : 'Resolved'}</div><div class="kpi-val" style="color:#059669">${resolvedAlerts}</div></div>
          <div class="kpi-card"><div class="kpi-label">${lang === 'es' ? 'Pendientes' : 'Pending'}</div><div class="kpi-val" style="color:${openAlerts > 0 ? '#dc2626' : '#059669'}">${openAlerts}</div></div>
        </div>
        ${c.showTable !== false ? `<table class="rtbl"><thead><tr><th>${lang === 'es' ? 'Métrica' : 'Metric'}</th><th>${lang === 'es' ? 'Valor' : 'Value'}</th></tr></thead><tbody>
          <tr><td>${lang === 'es' ? 'Alertas críticas' : 'Critical alerts'}</td><td><strong>${criticalAlerts}</strong></td></tr>
          <tr><td>${lang === 'es' ? 'Alertas altas' : 'High alerts'}</td><td><strong>${highAlerts}</strong></td></tr>
          <tr><td>${lang === 'es' ? 'Alertas con bloqueo' : 'Alerts with recorded blocks'}</td><td><strong>${blockedAlerts}</strong></td></tr>
          <tr><td>${lang === 'es' ? 'IPs bloqueadas' : 'Blocked IPs'}</td><td><strong>${totalBlockedIps}</strong></td></tr>
          <tr><td>${lang === 'es' ? 'Mitigaciones automáticas' : 'Auto mitigations'}</td><td><strong>${totalMitigations}</strong></td></tr>
          <tr><td>${lang === 'es' ? 'Tiempo medio resolución' : 'Avg resolution time'}</td><td><strong>${avgResponseDisplay}</strong></td></tr>
        </tbody></table>` : ''}
      </div>`;
    },

    alerts_by_severity: () => {
      if (totalAlerts === 0) return '';
      const c = cfg('alerts_by_severity');
      return `<div data-pdf-section="alerts_by_severity">
        <div class="sec-header"><div class="sec-title">${c.title || L.distribution}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <div class="chart-row">
          <div class="chart-box">${svgDonut(severitySegments, 160)}</div>
          <div class="chart-box">${svgHBars(severitySegments.filter(s => s.value > 0).map(s => ({ label: s.label, value: s.value, color: s.color })), 280)}</div>
        </div>
        ${c.showTable !== false ? `<table class="rtbl"><thead><tr><th>${L.severity}</th><th>${lang === 'es' ? 'Cantidad' : 'Count'}</th><th>${lang === 'es' ? 'Porcentaje' : 'Percentage'}</th><th>${lang === 'es' ? 'Distribución' : 'Distribution'}</th></tr></thead><tbody>
          ${severitySegments.filter(s => s.value > 0).map(s => {
            const pct = Math.round((s.value/totalAlerts)*100);
            return `<tr><td><span class="badge badge-${s.label.toLowerCase()}">${s.label.toUpperCase()}</span></td><td><strong>${s.value}</strong></td><td>${pct}%</td><td>${svgProgressBar(s.value, totalAlerts, s.color, 8)}</td></tr>`;
          }).join('')}
        </tbody></table>` : ''}
      </div>`;
    },

    alerts_detected: () => {
      const c = cfg('alerts_detected');
      // alertRows ya viene capado (topN de la plantilla o el tope duro de 1000).
      const rows = alertsShown > 0 ? alertRows : `<tr><td colspan="6" style="text-align:center;padding:32px;color:#94a3b8">${L.noAlerts}</td></tr>`;
      const hidden = totalAlerts - alertsShown;
      const truncNote = hidden > 0
        ? `<div style="padding:8px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-top:none;font-size:11px;color:#64748b;text-align:center">${lang === 'es' ? `Mostrando las ${alertsShown} alertas más recientes de ${totalAlerts} del periodo` : `Showing the ${alertsShown} most recent of ${totalAlerts} alerts in the period`}</div>`
        : '';
      return `<div data-pdf-section="alerts_detected">
        <div class="sec-header"><div class="sec-title">${c.title || L.detailedAlerts}</div><div class="sec-count">${totalAlerts} ${lang === 'es' ? 'registros' : 'records'}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        ${c.showChart !== false && typeItems.length > 0 ? `<div style="margin-bottom:20px">${svgHBars(typeItems)}</div>` : ''}
        ${c.showTable !== false ? `<table class="rtbl"><thead><tr><th>${L.date}</th><th>${L.threatType}</th><th>${L.severity}</th><th>${L.status}</th><th>${L.analyst}</th><th>${L.resolutionTime}</th></tr></thead><tbody>${rows}</tbody></table>${truncNote}` : ''}
      </div>`;
    },

    critical_alerts: () => {
      const criticals = data.alerts?.filter((a: any) => a.severity === 'critical') || [];
      if (criticals.length === 0) return '';
      const c = cfg('critical_alerts');
      const topN = c.topN || 10;
      const rows = criticals.slice(0, topN).map((a: any) => {
        const dt = new Date(a.occurred_at).toLocaleString(locale, { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
        return `<tr><td style="font-size:11px">${dt}</td><td><strong>${a.summary || ''}</strong></td><td><span class="badge badge-${a.status}">${a.status.toUpperCase()}</span></td><td style="font-size:12px">${a.assignedToName || `<span style="color:#94a3b8">${L.unassigned}</span>`}</td></tr>`;
      }).join('');
      return `<div data-pdf-section="critical_alerts">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Alertas críticas' : 'Critical Alerts')}</div><div class="sec-count" style="background:#fef2f2;color:#991b1b">${criticals.length}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <table class="rtbl"><thead><tr><th>${L.date}</th><th>${L.threatType}</th><th>${L.status}</th><th>${L.analyst}</th></tr></thead><tbody>${rows}</tbody></table>
      </div>`;
    },

    info_events: () => {
      const infoAlerts = data.alerts?.filter((a: any) => a.severity === 'low' || a.event_type?.includes('info')) || [];
      if (infoAlerts.length === 0) return '';
      const c = cfg('info_events');
      const topN = c.topN || 20;
      const rows = infoAlerts.slice(0, topN).map((a: any) => {
        const dt = new Date(a.occurred_at).toLocaleString(locale, { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
        return `<tr><td style="font-size:11px">${dt}</td><td>${a.summary || ''}</td><td><span class="badge badge-info">${(a.event_type || '').replace(/_/g, ' ')}</span></td></tr>`;
      }).join('');
      return `<div data-pdf-section="info_events">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Eventos informativos' : 'Informational Events')}</div><div class="sec-count">${infoAlerts.length}</div></div>
        <table class="rtbl"><thead><tr><th>${L.date}</th><th>${lang === 'es' ? 'Descripción' : 'Description'}</th><th>${L.type}</th></tr></thead><tbody>${rows}</tbody></table>
      </div>`;
    },

    auto_mitigations: () => {
      const c = cfg('auto_mitigations');
      return `<div data-pdf-section="auto_mitigations">
        <div class="sec-header"><div class="sec-title">${c.title || L.mitigationActions}</div><div class="sec-count">${totalMitigations} ${lang === 'es' ? 'acciones' : 'actions'}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        ${c.showAutoText !== false ? `<div style="padding:12px 16px;background:#f0fdf4;border-radius:6px;border-left:3px solid #059669;font-size:13px;color:#15803d;margin-bottom:16px">${lang === 'es' ? `Se ejecutaron ${totalMitigations} acciones de mitigación automática. ${activeBlocks} bloqueos permanecen activos.` : `${totalMitigations} automatic mitigation actions executed. ${activeBlocks} blocks remain active.`}</div>` : ''}
        ${c.showTable !== false ? `<table class="rtbl"><thead><tr><th>${L.date}</th><th>${L.ipAddress}</th><th>${L.action}</th><th>${L.reason}</th></tr></thead><tbody>${mitigationRows}</tbody></table>` : ''}
      </div>`;
    },

    blocked_ips: () => {
      const c = cfg('blocked_ips');
      return `<div data-pdf-section="blocked_ips">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'IPs bloqueadas' : 'Blocked IPs')}</div><div class="sec-count">${totalBlockedIps} IPs</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        ${c.showTable !== false ? `<table class="rtbl"><thead><tr><th>${L.ipAddress}</th><th>${L.reason}</th><th>${L.status}</th><th>${L.duration}</th><th>${L.blockedAt}</th></tr></thead><tbody>${ipRows}</tbody></table>` : ''}
        ${generateIPBlockingHistorySection(data, L, locale, lang as 'es' | 'en')}
      </div>`;
    },

    vulnerabilities_detected: () => {
      const vulns = data.alerts?.filter((a: any) => a.event_type?.includes('vulnerability') || a.event_type?.includes('cve')) || [];
      const c = cfg('vulnerabilities_detected');
      const topN = c.topN || 20;
      if (vulns.length === 0) return `<div data-pdf-section="vulnerabilities_detected">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Vulnerabilidades detectadas' : 'Detected Vulnerabilities')}</div><div class="sec-count">0</div></div>
        <div style="text-align:center;padding:24px;color:#94a3b8;font-size:13px">${lang === 'es' ? 'No se detectaron vulnerabilidades en el periodo' : 'No vulnerabilities detected'}</div>
      </div>`;
      const rows = vulns.slice(0, topN).map((a: any) => `<tr><td style="font-size:11px">${new Date(a.occurred_at).toLocaleDateString(locale)}</td><td><strong>${a.summary}</strong></td><td><span class="badge badge-${a.severity}">${a.severity.toUpperCase()}</span></td><td><span class="badge badge-${a.status}">${a.status.toUpperCase()}</span></td></tr>`).join('');
      return `<div data-pdf-section="vulnerabilities_detected">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Vulnerabilidades detectadas' : 'Detected Vulnerabilities')}</div><div class="sec-count">${vulns.length}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <table class="rtbl"><thead><tr><th>${L.date}</th><th>${lang === 'es' ? 'Vulnerabilidad' : 'Vulnerability'}</th><th>${L.severity}</th><th>${L.status}</th></tr></thead><tbody>${rows}</tbody></table>
      </div>`;
    },

    vulnerabilities_fixed: () => {
      const fixed = data.alerts?.filter((a: any) => (a.event_type?.includes('vulnerability') || a.event_type?.includes('cve')) && a.status === 'resolved') || [];
      if (fixed.length === 0) return '';
      const c = cfg('vulnerabilities_fixed');
      const rows = fixed.slice(0, 15).map((a: any) => `<tr><td style="font-size:11px">${new Date(a.occurred_at).toLocaleDateString(locale)}</td><td><strong>${a.summary}</strong></td><td><span class="badge badge-resolved">RESOLVED</span></td></tr>`).join('');
      return `<div data-pdf-section="vulnerabilities_fixed">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Vulnerabilidades corregidas' : 'Fixed Vulnerabilities')}</div><div class="sec-count" style="background:#f0fdf4;color:#15803d">${fixed.length}</div></div>
        <table class="rtbl"><thead><tr><th>${L.date}</th><th>${lang === 'es' ? 'Vulnerabilidad' : 'Vulnerability'}</th><th>${L.status}</th></tr></thead><tbody>${rows}</tbody></table>
      </div>`;
    },

    vulnerable_plugins: () => {
      const pluginAlerts = data.alerts?.filter((a: any) => a.event_type?.includes('plugin') && (a.event_type?.includes('vuln') || a.severity === 'critical' || a.severity === 'high')) || [];
      if (pluginAlerts.length === 0) return '';
      const c = cfg('vulnerable_plugins');
      const rows = pluginAlerts.slice(0, 15).map((a: any) => `<tr><td style="font-size:11px">${new Date(a.occurred_at).toLocaleDateString(locale)}</td><td><strong>${a.summary}</strong></td><td><span class="badge badge-${a.severity}">${a.severity.toUpperCase()}</span></td></tr>`).join('');
      return `<div data-pdf-section="vulnerable_plugins">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Plugins vulnerables' : 'Vulnerable Plugins')}</div><div class="sec-count">${pluginAlerts.length}</div></div>
        <table class="rtbl"><thead><tr><th>${L.date}</th><th>Plugin</th><th>${L.severity}</th></tr></thead><tbody>${rows}</tbody></table>
      </div>`;
    },

    vulnerable_themes: () => {
      const themeAlerts = data.alerts?.filter((a: any) => a.event_type?.includes('theme') && (a.event_type?.includes('vuln') || a.severity === 'critical' || a.severity === 'high')) || [];
      if (themeAlerts.length === 0) return '';
      const c = cfg('vulnerable_themes');
      const rows = themeAlerts.slice(0, 15).map((a: any) => `<tr><td style="font-size:11px">${new Date(a.occurred_at).toLocaleDateString(locale)}</td><td><strong>${a.summary}</strong></td><td><span class="badge badge-${a.severity}">${a.severity.toUpperCase()}</span></td></tr>`).join('');
      return `<div data-pdf-section="vulnerable_themes">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Temas vulnerables' : 'Vulnerable Themes')}</div><div class="sec-count">${themeAlerts.length}</div></div>
        <table class="rtbl"><thead><tr><th>${L.date}</th><th>${lang === 'es' ? 'Tema' : 'Theme'}</th><th>${L.severity}</th></tr></thead><tbody>${rows}</tbody></table>
      </div>`;
    },

    core_status: () => {
      const c = cfg('core_status');
      const coreAlerts = data.alerts?.filter((a: any) => a.event_type?.includes('core_update') || a.event_type?.includes('wordpress_update')) || [];
      return `<div data-pdf-section="core_status">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Estado del core WordPress' : 'WordPress Core Status')}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <div style="padding:16px 20px;background:#f8fafc;border-radius:6px;border-left:3px solid #64748b;font-size:13px;color:#334155;margin-bottom:12px">
          ${lang === 'es' ? 'Eventos de actualización del core registrados en el período' : 'Core update events recorded in the period'}: ${coreAlerts.length}
        </div>
        ${coreAlerts.length > 0 ? `<table class="rtbl"><thead><tr><th>${L.date}</th><th>${lang === 'es' ? 'Evento' : 'Event'}</th><th>${L.severity}</th></tr></thead><tbody>${coreAlerts.slice(0, 5).map((a: any) => `<tr><td style="font-size:11px">${new Date(a.occurred_at).toLocaleDateString(locale)}</td><td>${a.summary}</td><td><span class="badge badge-${a.severity}">${a.severity.toUpperCase()}</span></td></tr>`).join('')}</tbody></table>` : ''}
      </div>`;
    },

    wp_changes: () => {
      const changeAlerts = data.alerts?.filter((a: any) => a.event_type?.includes('file_') || a.event_type?.includes('config_') || a.event_type?.includes('theme_change') || a.event_type?.includes('plugin_change')) || [];
      if (changeAlerts.length === 0) return '';
      const c = cfg('wp_changes');
      const rows = changeAlerts.slice(0, 15).map((a: any) => `<tr><td style="font-size:11px">${new Date(a.occurred_at).toLocaleString(locale, {day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}</td><td><strong>${a.summary}</strong></td><td><span class="badge badge-${a.severity}">${a.severity.toUpperCase()}</span></td></tr>`).join('');
      return `<div data-pdf-section="wp_changes">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Cambios en WordPress' : 'WordPress Changes')}</div><div class="sec-count">${changeAlerts.length}</div></div>
        <table class="rtbl"><thead><tr><th>${L.date}</th><th>${lang === 'es' ? 'Cambio' : 'Change'}</th><th>${L.severity}</th></tr></thead><tbody>${rows}</tbody></table>
      </div>`;
    },

    uptime: () => {
      const c = cfg('uptime');
      const totalSites = data.sites?.length || 0;
      const activeSites = data.sites?.filter((s: any) => s.status === 'active').length || 0;
      const uptimePct = totalSites > 0 ? Math.round((activeSites / totalSites) * 100) : 0;
      return `<div data-pdf-section="uptime">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Sitios en estado activo' : 'Sites in active status')}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">${lang === 'es' ? 'Porcentaje de sitios activos' : 'Share of active sites'}</div><div class="kpi-val" style="color:#059669">${uptimePct}%</div>${svgProgressBar(activeSites, totalSites, '#059669')}</div>
          <div class="kpi-card"><div class="kpi-label">${lang === 'es' ? 'Sitios activos' : 'Active sites'}</div><div class="kpi-val">${activeSites}/${totalSites}</div></div>
        </div>
      </div>`;
    },

    incidents: () => {
      const c = cfg('incidents');
      return `<div data-pdf-section="incidents">
        <div class="sec-header"><div class="sec-title">${c.title || L.timeline}</div><div class="sec-count">${timeline.length} ${lang === 'es' ? 'eventos' : 'events'}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <div class="tl-container">${timelineItems}</div>
      </div>`;
    },

    recommendations: () => {
      const c = cfg('recommendations');
      const recs = lang === 'es'
        ? [
          criticalAlerts > 0 ? '🔴 Priorizar la resolución de las alertas críticas detectadas.' : null,
          openAlerts > 3 ? '🟡 Revisar y resolver las alertas pendientes para mantener un estado de seguridad óptimo.' : null,
          totalBlockedIps > 0 ? '🔵 Revisar la vigencia y confirmación de los bloqueos de IP registrados.' : null,
          '🔵 Programar auditorías periódicas de seguridad para todos los sitios monitoreados.',
          '🔵 Actualizar plugins y temas de WordPress a sus últimas versiones.',
          '🔵 Revisar los permisos de archivos y directorios críticos.',
        ] : [
          criticalAlerts > 0 ? '🔴 Prioritize resolving detected critical alerts.' : null,
          openAlerts > 3 ? '🟡 Review and resolve pending alerts to maintain optimal security.' : null,
          totalBlockedIps > 0 ? '🔵 Review the validity and confirmation of recorded IP blocks.' : null,
          '🔵 Schedule regular security audits for all monitored sites.',
          '🔵 Update WordPress plugins and themes to their latest versions.',
          '🔵 Review file and directory permissions for critical paths.',
        ];
      return `<div data-pdf-section="recommendations">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Recomendaciones de seguridad' : 'Security Recommendations')}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <div style="padding:8px 0">${recs.filter(Boolean).map(r => `<div class="rec-item">${r}</div>`).join('')}</div>
      </div>`;
    },

    pending_actions: () => {
      const pending = data.alerts?.filter((a: any) => a.status === 'open' || a.status === 'acknowledged') || [];
      if (pending.length === 0) return '';
      const c = cfg('pending_actions');
      const topN = c.topN || 10;
      const rows = pending.slice(0, topN).map((a: any) => {
        const dt = new Date(a.occurred_at).toLocaleDateString(locale);
        return `<tr><td style="font-size:11px">${dt}</td><td><strong>${a.summary || ''}</strong></td><td><span class="badge badge-${a.severity}">${a.severity.toUpperCase()}</span></td><td><span class="badge badge-${a.status}">${a.status.toUpperCase()}</span></td></tr>`;
      }).join('');
      return `<div data-pdf-section="pending_actions">
        <div class="sec-header"><div class="sec-title">${c.title || (lang === 'es' ? 'Acciones pendientes' : 'Pending Actions')}</div><div class="sec-count" style="background:#fef2f2;color:#991b1b">${pending.length}</div></div>
        <table class="rtbl"><thead><tr><th>${L.date}</th><th>${L.threatType}</th><th>${L.severity}</th><th>${L.status}</th></tr></thead><tbody>${rows}</tbody></table>
      </div>`;
    },

    conclusion: () => {
      const c = cfg('conclusion');
      const text = request.customObservations || (lang === 'es'
        ? `Se registraron ${totalAlerts} alertas: ${resolvedAlerts} figuran como resueltas (${resolutionRate}%) y ${blockedAlerts} tienen un bloqueo de la petición registrado. Resolver una alerta no implica bloquear una petición ni descarta una explotación. Se registraron ${totalBlockedIps} bloqueos de IP, cuya aplicación y vigencia deben comprobarse por separado.`
        : `${totalAlerts} alerts were recorded: ${resolvedAlerts} are marked resolved (${resolutionRate}%) and ${blockedAlerts} have a recorded request block. Resolving an alert does not imply blocking a request or rule out exploitation. There are ${totalBlockedIps} recorded IP blocks; their application and validity must be checked separately.`);
      return `<div data-pdf-section="conclusion">
        <div class="sec-header"><div class="sec-title">${c.title || L.conclusions}</div></div>
        ${c.description ? `<div class="sec-desc">${c.description}</div>` : ''}
        <div class="conclusion-box">${text}</div>
      </div>`;
    },
  };

  // Default order
  const defaultOrder = [
    'executive_summary', 'security_status', 'period_summary', 'alerts_by_severity',
    'alerts_detected', 'critical_alerts', 'info_events', 'auto_mitigations', 'blocked_ips',
    'vulnerabilities_detected', 'vulnerabilities_fixed', 'vulnerable_plugins', 'vulnerable_themes',
    'core_status', 'wp_changes', 'uptime', 'incidents', 'recommendations', 'pending_actions', 'conclusion'
  ];

  const orderedIds = request.templateSections
    ? request.templateSections.sort((a, b) => a.order - b.order).map(s => s.id)
    : defaultOrder;

  let html = '';
  for (const id of orderedIds) {
    if (id === 'cover') continue;
    const renderer = renderers[id];
    if (renderer) html += renderer();
  }
  return html;
}

async function generateCSVReport(data: any, request: ReportRequest) {
  console.log('Generating CSV report');
  
  const lang = request.language === 'en' ? 'en' : 'es';
  
  // Helper to escape CSV values
  const esc = (val: any): string => {
    if (val === null || val === undefined) return '';
    const str = String(val).replace(/"/g, '""');
    return str.includes(',') || str.includes('"') || str.includes('\n') ? `"${str}"` : str;
  };

  const formatDate = (d: string | null) => {
    if (!d) return '';
    try { return new Date(d).toISOString().replace('T', ' ').substring(0, 19); } catch { return d; }
  };

  const sheets: string[] = [];

  // ═══════ SHEET 1: ALERTS ═══════
  const alertHeaders = lang === 'en'
    ? ['Event UUID','Site','Domain','Title','Description','Severity','Status','Event Type','Occurred At','Detected At','Created At','Source IP','Source Username','Source Country','Source ASN','Source User Agent','Metrics Count','Metrics Window (s)','Remediation Summary','Remediation Steps','Remediation URL','Assigned To','Resolved By','Resolved At','Acknowledged At','Resolution Note','Dedup Key','Last Seen']
    : ['UUID Evento','Sitio','Dominio','Título','Descripción','Severidad','Estado','Tipo Evento','Ocurrido','Detectado','Creado','IP Origen','Usuario Origen','País Origen','ASN Origen','User Agent','Nº Eventos','Ventana (s)','Remediación','Pasos Remediación','URL Acción','Asignado A','Resuelto Por','Resuelto','Reconocido','Nota Resolución','Clave Dedup','Última vez'];

  let alertsCsv = alertHeaders.map(esc).join(',') + '\n';

  if (data.alerts?.length) {
    data.alerts.forEach((a: any) => {
      const source = a.source || {};
      const metrics = a.metrics || {};
      const remediation = a.remediation || {};
      const steps = Array.isArray(remediation.steps) ? remediation.steps.join(' | ') : '';

      alertsCsv += [
        esc(a.event_uuid || a.id),
        esc(a.siteName),
        esc(a.siteDomain || a.domain),
        esc(a.summary),
        esc(a.description),
        esc(a.severity),
        esc(a.status),
        esc(a.event_type),
        esc(formatDate(a.occurred_at)),
        esc(formatDate(a.detected_at)),
        esc(formatDate(a.created_at)),
        esc(source.ip),
        esc(source.username),
        esc(source.country),
        esc(source.asn),
        esc(source.ua),
        esc(metrics.count),
        esc(metrics.window_seconds),
        esc(remediation.summary),
        esc(steps),
        esc(remediation.action_url),
        esc(a.assignedToName),
        esc(a.resolvedByName),
        esc(formatDate(a.resolved_at)),
        esc(formatDate(a.acknowledged_at)),
        esc(a.resolution_note),
        esc(a.dedup_key),
        esc(formatDate(a.last_seen_at)),
      ].join(',') + '\n';
    });
  }

  sheets.push(`### ${lang === 'en' ? 'ALERTS' : 'ALERTAS'} (${data.alerts?.length || 0}) ###\n${alertsCsv}`);

  // ═══════ SHEET 2: BLOCKED IPs ═══════
  if (data.blockedIps?.length) {
    const bipHeaders = lang === 'en'
      ? ['IP Address','Site ID','Reason','Duration','Status','Blocked At','Expires At','Unblock Reason']
      : ['Dirección IP','Site ID','Razón','Duración','Estado','Bloqueado','Expira','Razón Desbloqueo'];

    let bipCsv = bipHeaders.map(esc).join(',') + '\n';
    data.blockedIps.forEach((ip: any) => {
      bipCsv += [
        esc(ip.ip_address),
        esc(ip.site_id),
        esc(ip.reason),
        esc(ip.block_duration),
        esc(ip.is_active ? (lang === 'en' ? 'Active' : 'Activa') : (lang === 'en' ? 'Inactive' : 'Inactiva')),
        esc(formatDate(ip.blocked_at)),
        esc(formatDate(ip.expires_at)),
        esc(ip.unblock_reason),
      ].join(',') + '\n';
    });
    sheets.push(`\n### ${lang === 'en' ? 'BLOCKED IPs' : 'IPs BLOQUEADAS'} (${data.blockedIps.length}) ###\n${bipCsv}`);
  }

  // ═══════ SHEET 3: MITIGATION LOGS ═══════
  if (data.mitigationLogs?.length) {
    const mitHeaders = lang === 'en'
      ? ['IP Address','Action','Site ID','Alert ID','Duration','Executed By','Date','Details']
      : ['Dirección IP','Acción','Site ID','ID Alerta','Duración','Ejecutado Por','Fecha','Detalles'];

    let mitCsv = mitHeaders.map(esc).join(',') + '\n';
    data.mitigationLogs.forEach((log: any) => {
      const details = log.details ? JSON.stringify(log.details) : '';
      mitCsv += [
        esc(log.ip_address),
        esc(log.action),
        esc(log.site_id),
        esc(log.alert_id),
        esc(log.duration),
        esc(log.executed_by),
        esc(formatDate(log.created_at)),
        esc(details),
      ].join(',') + '\n';
    });
    sheets.push(`\n### ${lang === 'en' ? 'MITIGATION HISTORY' : 'HISTORIAL MITIGACIÓN'} (${data.mitigationLogs.length}) ###\n${mitCsv}`);
  }

  // ═══════ SHEET 4: KPIs SUMMARY ═══════
  if (data.kpis) {
    const k = data.kpis;
    const kpiHeaders = lang === 'en' ? ['Metric','Value'] : ['Métrica','Valor'];
    let kpiCsv = kpiHeaders.join(',') + '\n';
    const kpiRows = lang === 'en' ? [
      ['Total Alerts', k.totalAlerts],
      ['Critical Alerts', k.criticalAlerts],
      ['High Alerts', k.highAlerts],
      ['Open Alerts', k.openAlerts],
      ['Resolved Alerts', k.resolvedAlerts],
      ['Alerts with recorded blocks', countRecordedRequestBlocks(data.alerts || [])],
      ['Resolution Rate (%)', k.resolvedAlerts && k.totalAlerts ? Math.round((k.resolvedAlerts / k.totalAlerts) * 100) : 0],
      ['Total Mitigations', k.totalMitigations],
      ['Active IP Blocks', k.activeBlocks],
      ['Total Blocked IPs', k.totalBlockedIps],
    ] : [
      ['Total Alertas', k.totalAlerts],
      ['Alertas Críticas', k.criticalAlerts],
      ['Alertas Altas', k.highAlerts],
      ['Alertas Abiertas', k.openAlerts],
      ['Alertas Resueltas', k.resolvedAlerts],
      ['Alertas con bloqueo', countRecordedRequestBlocks(data.alerts || [])],
      ['Tasa Resolución (%)', k.resolvedAlerts && k.totalAlerts ? Math.round((k.resolvedAlerts / k.totalAlerts) * 100) : 0],
      ['Total Mitigaciones', k.totalMitigations],
      ['Bloqueos IP Activos', k.activeBlocks],
      ['Total IPs Bloqueadas', k.totalBlockedIps],
    ];
    kpiRows.forEach(([metric, value]) => { kpiCsv += `${esc(metric)},${esc(value)}\n`; });
    sheets.push(`\n### ${lang === 'en' ? 'SUMMARY KPIs' : 'RESUMEN KPIs'} ###\n${kpiCsv}`);
  }

  // ═══════ SHEET 5: SITES ═══════
  if (data.sites?.length) {
    const siteHeaders = lang === 'en'
      ? ['Name','Domain','Status','Plugin Version','Last Heartbeat','Created At']
      : ['Nombre','Dominio','Estado','Versión Plugin','Último Heartbeat','Creado'];
    let siteCsv = siteHeaders.map(esc).join(',') + '\n';
    data.sites.forEach((s: any) => {
      siteCsv += [
        esc(s.name),
        esc(s.domain),
        esc(s.status),
        esc(s.plugin_version),
        esc(formatDate(s.last_heartbeat)),
        esc(formatDate(s.created_at)),
      ].join(',') + '\n';
    });
    sheets.push(`\n### ${lang === 'en' ? 'MONITORED SITES' : 'SITIOS MONITORIZADOS'} (${data.sites.length}) ###\n${siteCsv}`);
  }

  const csvContent = sheets.join('\n');

  const customName = request.reportName?.trim() 
    ? request.reportName.replace(/[^a-zA-Z0-9\-_\s]/g, '').replace(/\s+/g, '-')
    : `${lang === 'en' ? 'security-report' : 'informe-seguridad'}-${new Date().toISOString().split('T')[0]}`;
  
  return {
    content: csvContent,
    filename: `${customName}.csv`,
    contentType: 'text/csv'
  };
}

async function generateJSONReport(data: any, request: ReportRequest) {
  console.log('Generating JSON report');
  
  const lang = request.language === 'en' ? 'en' : 'es';
  
  // Use custom report name if provided, otherwise use default
  const customName = request.reportName?.trim() 
    ? request.reportName.replace(/[^a-zA-Z0-9\-_\s]/g, '').replace(/\s+/g, '-')
    : `${lang === 'en' ? 'security-report' : 'informe-seguridad'}-${new Date().toISOString().split('T')[0]}`;
  
  return {
    content: JSON.stringify(data, null, 2),
    filename: `${customName}.json`,
    contentType: 'application/json'
  };
}

// Helper functions for PDF generation
function addPageNumber(doc: any, pageNum: number, totalPages: number) {
  const pageWidth = doc.internal.pageSize.width;
  const pageHeight = doc.internal.pageSize.height;
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(`Página ${pageNum} de ${totalPages}`, pageWidth / 2, pageHeight - 10, { align: 'center' });
}

function checkPageBreak(doc: any, currentY: number, neededSpace: number): number {
  const pageHeight = doc.internal.pageSize.height;
  if (currentY + neededSpace > pageHeight - 20) {
    doc.addPage();
    return 20; // Return to top margin
  }
  return currentY;
}

function drawKpiBox(doc: any, x: number, y: number, width: number, height: number, label: string, value: string, color: [number, number, number]) {
  // Draw box background
  doc.setFillColor(...color);
  doc.rect(x, y, width, height, 'F');
  
  // Draw border
  doc.setDrawColor(200);
  doc.rect(x, y, width, height, 'S');
  
  // Draw value (large)
  doc.setFontSize(24);
  doc.setTextColor(0);
  doc.text(value, x + width / 2, y + height / 2 - 5, { align: 'center' });
  
  // Draw label (small)
  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(label, x + width / 2, y + height / 2 + 8, { align: 'center' });
}

function drawTableHeader(doc: any, y: number, headers: string[], widths: number[], startX: number = 15) {
  doc.setFillColor(30, 58, 138); // Blue header
  doc.setTextColor(255);
  doc.setFontSize(9);
  doc.setFont(undefined, 'bold');
  
  let currentX = startX;
  headers.forEach((header, i) => {
    doc.rect(currentX, y, widths[i], 8, 'F');
    doc.text(header, currentX + 2, y + 5.5);
    currentX += widths[i];
  });
  
  doc.setFont(undefined, 'normal');
  return y + 8;
}

function drawTableRow(doc: any, y: number, values: string[], widths: number[], startX: number = 15, alternate: boolean = false) {
  if (alternate) {
    doc.setFillColor(245, 245, 245);
    let currentX = startX;
    widths.forEach(width => {
      doc.rect(currentX, y, width, 7, 'F');
      currentX += width;
    });
  }
  
  doc.setTextColor(0);
  doc.setFontSize(8);
  
  let currentX = startX;
  values.forEach((value, i) => {
    const text = value.length > 30 ? value.substring(0, 27) + '...' : value;
    doc.text(text, currentX + 2, y + 5);
    currentX += widths[i];
  });
  
  // Draw borders
  doc.setDrawColor(220);
  currentX = startX;
  widths.forEach(width => {
    doc.rect(currentX, y, width, 7, 'S');
    currentX += width;
  });
  
  return y + 7;
}

// Este motor no genera PDF. Los informes en PDF se generan con render-report
// (PDF nativo, _shared/report-pdf.ts).
async function generatePDFReport(_data: any, _request: ReportRequest): Promise<never> {
  throw new HttpError(400, 'This report type is not available in PDF. Create it from Reports > Generate or download it as HTML.');
}

async function generateDOCXReport(data: any, request: ReportRequest) {
  console.log('Generating DOCX report');
  
  const language = request.language || 'es';
  const locale = language === 'en' ? 'en-US' : 'es-ES';
  const companyName = request.branding?.companyName || 'SIEM WordPress';
  const primaryColor = request.branding?.primaryColor || '#1e3a8a';
  const pHex = primaryColor.replace('#', '');
  
  const alerts = (data.alerts || []).map((alert: any) => withSuspiciousQueryPresentation(alert, language));
  const blockedIps = data.blockedIps || [];
  const mitigationLogs = data.mitigationLogs || [];
  
  // KPI calculations
  const totalAlerts = alerts.length;
  const criticalAlerts = alerts.filter((a: any) => a.severity === 'critical').length;
  const highAlerts = alerts.filter((a: any) => a.severity === 'high').length;
  const mediumAlerts = alerts.filter((a: any) => a.severity === 'medium').length;
  const lowAlerts = alerts.filter((a: any) => a.severity === 'low').length;
  const resolvedAlerts = alerts.filter((a: any) => a.status === 'resolved').length;
  const blockedAlerts = countRecordedRequestBlocks(alerts);
  const openAlerts = alerts.filter((a: any) => a.status === 'open').length;
  const acknowledgedAlerts = alerts.filter((a: any) => a.status === 'acknowledged').length;
  const resolutionRate = totalAlerts > 0 ? Math.round((resolvedAlerts / totalAlerts) * 100) : 0;
  const activeBlocks = blockedIps.filter((ip: any) => ip.is_active).length;
  
  // Avg response time
  const resolvedWithTime = alerts.filter((a: any) => a.status === 'resolved' && a.resolved_at && a.occurred_at);
  let avgResponseMinutes = 0;
  if (resolvedWithTime.length > 0) {
    const totalMin = resolvedWithTime.reduce((sum: number, a: any) => {
      return sum + ((new Date(a.resolved_at).getTime() - new Date(a.occurred_at).getTime()) / (1000 * 60));
    }, 0);
    avgResponseMinutes = Math.round(totalMin / resolvedWithTime.length);
  }
  const avgResponseDisplay = avgResponseMinutes > 0 
    ? (avgResponseMinutes >= 60 ? `${Math.floor(avgResponseMinutes / 60)}h ${avgResponseMinutes % 60}m` : `${avgResponseMinutes}m`)
    : '-';
  
  const startDate = request.startDate || request.dateRange?.start;
  const endDate = request.endDate || request.dateRange?.end;
  const startFormatted = startDate ? new Date(startDate).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' }) : '';
  const endFormatted = endDate ? new Date(endDate).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' }) : '';
  const generatedDate = new Date().toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' });
  const firstSite = alerts.length > 0 && alerts[0].siteDomain ? alerts[0].siteDomain : (data.sites?.[0]?.domain || companyName);
  
  const cellPadding = { top: 60, bottom: 60, left: 100, right: 100 };
  
  // Helper to create styled header cell
  const headerCell = (text: string, width: number) => new TableCell({
    children: [new Paragraph({ children: [new TextRun({ text, bold: true, color: "FFFFFF", size: 16, font: "Calibri" })] })],
    shading: { fill: pHex },
    width: { size: width, type: WidthType.PERCENTAGE },
    verticalAlign: VerticalAlign.CENTER,
    margins: cellPadding,
  });
  
  // Helper for data cell with optional styling
  const dataCell = (text: string, width: number, opts?: { bold?: boolean; color?: string; shading?: string }) => new TableCell({
    children: [new Paragraph({ children: [new TextRun({ text, bold: opts?.bold, color: opts?.color || "333333", size: 16, font: "Calibri" })] })],
    width: { size: width, type: WidthType.PERCENTAGE },
    verticalAlign: VerticalAlign.CENTER,
    margins: cellPadding,
    shading: opts?.shading ? { fill: opts.shading } : undefined,
  });
  
  const sections: any[] = [];
  
  // ===== COVER SECTION =====
  sections.push(
    new Paragraph({ spacing: { after: 400 }, children: [] }),
    new Paragraph({
      spacing: { after: 100 },
      children: [new TextRun({ text: companyName.toUpperCase(), size: 20, color: pHex, font: "Calibri", bold: true, characterSpacing: 120 })],
    }),
    new Paragraph({
      spacing: { after: 80 },
      children: [new TextRun({ text: language === 'es' ? 'Informe de Seguridad' : 'Security Report', size: 48, bold: true, color: "1A1A2E", font: "Calibri" })],
    }),
    new Paragraph({
      spacing: { after: 300 },
      children: [new TextRun({ text: language === 'es' ? 'Análisis de amenazas y estado de protección' : 'Threat analysis and protection status', size: 22, color: "666666", font: "Calibri" })],
    }),
  );
  
  // Metadata table
  sections.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: { top: { style: BorderStyle.SINGLE, size: 1, color: "DDDDDD" }, bottom: { style: BorderStyle.SINGLE, size: 1, color: "DDDDDD" }, left: { style: BorderStyle.NONE }, right: { style: BorderStyle.NONE }, insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: "EEEEEE" }, insideVertical: { style: BorderStyle.SINGLE, size: 1, color: "EEEEEE" } },
      rows: [
        new TableRow({ children: [
          dataCell(language === 'es' ? 'SITIO PROTEGIDO' : 'PROTECTED SITE', 25, { bold: true, color: "999999" }),
          dataCell(firstSite, 25),
          dataCell(language === 'es' ? 'PERÍODO' : 'PERIOD', 25, { bold: true, color: "999999" }),
          dataCell(startFormatted && endFormatted ? `${startFormatted} — ${endFormatted}` : '—', 25),
        ]}),
        new TableRow({ children: [
          dataCell(language === 'es' ? 'GENERADO' : 'GENERATED', 25, { bold: true, color: "999999" }),
          dataCell(generatedDate, 25),
          dataCell(language === 'es' ? 'ESTADO' : 'STATUS', 25, { bold: true, color: "999999" }),
          dataCell(connectedSites(data, language), 25, { bold: true }),
        ]}),
      ],
    }),
    new Paragraph({ spacing: { after: 400 }, children: [] }),
  );
  
  // ===== EXECUTIVE SUMMARY =====
  sections.push(
    new Paragraph({
      spacing: { before: 200, after: 200 },
      children: [new TextRun({ text: `📊  ${language === 'es' ? 'RESUMEN EJECUTIVO' : 'EXECUTIVE SUMMARY'}`, size: 18, bold: true, color: pHex, font: "Calibri", characterSpacing: 60 })],
    }),
  );
  
  // KPI Table - 3 columns x 2 rows
  const kpiData = [
    [
      { label: language === 'es' ? 'Total Alertas' : 'Total Alerts', value: totalAlerts.toString(), desc: language === 'es' ? 'Detectadas en período' : 'Detected in period' },
      { label: language === 'es' ? 'Amenazas Críticas' : 'Critical Threats', value: criticalAlerts.toString(), desc: criticalAlerts > 0 ? '⚠' : '✓ OK' },
      { label: language === 'es' ? 'Amenazas Altas' : 'High Threats', value: highAlerts.toString(), desc: highAlerts > 0 ? '⚠' : '✓ OK' },
    ],
    [
      { label: language === 'es' ? 'Tasa Resolución' : 'Resolution Rate', value: `${resolutionRate}%`, desc: `${resolvedAlerts} / ${totalAlerts}` },
      { label: language === 'es' ? 'IPs Bloqueadas' : 'Blocked IPs', value: blockedIps.length.toString(), desc: `${activeBlocks} ${language === 'es' ? 'activos' : 'active'}` },
      { label: language === 'es' ? 'Tiempo Respuesta' : 'Response Time', value: avgResponseDisplay, desc: language === 'es' ? 'Promedio' : 'Average' },
    ],
  ];
  
  kpiData.forEach(row => {
    sections.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: { top: { style: BorderStyle.SINGLE, size: 2, color: pHex }, bottom: { style: BorderStyle.SINGLE, size: 1, color: "EEEEEE" }, left: { style: BorderStyle.SINGLE, size: 1, color: "EEEEEE" }, right: { style: BorderStyle.SINGLE, size: 1, color: "EEEEEE" }, insideVertical: { style: BorderStyle.SINGLE, size: 1, color: "EEEEEE" } },
        rows: [
          new TableRow({ children: row.map(kpi => new TableCell({
            width: { size: 33, type: WidthType.PERCENTAGE },
            margins: { top: 80, bottom: 80, left: 120, right: 120 },
            shading: { fill: "F8FAFC" },
            children: [
              new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: kpi.label.toUpperCase(), size: 12, bold: true, color: "999999", font: "Calibri", characterSpacing: 40 })] }),
              new Paragraph({ spacing: { after: 20 }, children: [new TextRun({ text: kpi.value, size: 36, bold: true, color: "1A1A2E", font: "Calibri" })] }),
              new Paragraph({ children: [new TextRun({ text: kpi.desc, size: 14, color: "888888", font: "Calibri" })] }),
            ],
          }))})
        ],
      }),
      new Paragraph({ spacing: { after: 80 }, children: [] }),
    );
  });
  
  sections.push(new Paragraph({ spacing: { after: 200 }, children: [] }));
  
  // ===== SEVERITY DISTRIBUTION =====
  if (totalAlerts > 0) {
    sections.push(
      new Paragraph({
        spacing: { after: 100 },
        children: [new TextRun({ text: language === 'es' ? 'Distribución de Severidad: ' : 'Severity Distribution: ', size: 18, bold: true, color: "333333", font: "Calibri" }),
          new TextRun({ text: `Critical: ${criticalAlerts}  |  High: ${highAlerts}  |  Medium: ${mediumAlerts}  |  Low: ${lowAlerts}`, size: 18, color: "666666", font: "Calibri" })],
      }),
      new Paragraph({ spacing: { after: 200 }, children: [] }),
    );
  }
  
  // ===== DETAILED ALERTS TABLE =====
  if (alerts.length > 0) {
    sections.push(
      new Paragraph({
        spacing: { before: 200, after: 200 },
        children: [
          new TextRun({ text: language === 'es' ? 'Registro de Amenazas' : 'Threat Log', size: 28, bold: true, color: "1A1A2E", font: "Calibri" }),
          new TextRun({ text: `  (${alerts.length} ${language === 'es' ? 'alertas' : 'alerts'})`, size: 18, color: "999999", font: "Calibri" }),
        ],
      })
    );
    
    const alertHeaderRow = new TableRow({
      children: [
        headerCell(language === 'es' ? 'Sitio' : 'Site', 12),
        headerCell(language === 'es' ? 'Alerta' : 'Alert', 22),
        headerCell(language === 'es' ? 'Tipo' : 'Type', 14),
        headerCell(language === 'es' ? 'Severidad' : 'Severity', 10),
        headerCell(language === 'es' ? 'Estado' : 'Status', 10),
        headerCell(language === 'es' ? 'Asignado' : 'Assigned', 10),
        headerCell(language === 'es' ? 'T. Resolución' : 'Res. Time', 10),
        headerCell(language === 'es' ? 'Fecha' : 'Date', 12),
      ],
    });
    
    const alertDataRows = alerts.map((alert: any, i: number) => {
      let resTime = '-';
      if (alert.resolved_at && alert.occurred_at) {
        const diffMin = Math.round((new Date(alert.resolved_at).getTime() - new Date(alert.occurred_at).getTime()) / (1000 * 60));
        resTime = diffMin >= 60 ? `${Math.floor(diffMin / 60)}h${diffMin % 60}m` : `${diffMin}m`;
      }
      const typeLabel = (alert.event_type || '').split('_').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
      const bg = i % 2 === 0 ? "F8FAFC" : undefined;
      
      // Severity color mapping
      const sevColors: Record<string, string> = { critical: "DC2626", high: "F97316", medium: "D97706", low: "0284C7" };
      const statusColors: Record<string, string> = { open: "DC2626", acknowledged: "D97706", resolved: "059669" };
      
      return new TableRow({
        children: [
          dataCell((alert.siteDomain || alert.siteName || 'N/A').substring(0, 20), 12, { shading: bg }),
          dataCell((alert.summary || alert.event_type || 'Alert').substring(0, 35), 22, { shading: bg }),
          dataCell(typeLabel.substring(0, 20), 14, { shading: bg }),
          dataCell((alert.severity || 'low').toUpperCase(), 10, { bold: true, color: sevColors[alert.severity] || "333333", shading: bg }),
          dataCell(alert.status || 'open', 10, { bold: true, color: statusColors[alert.status] || "333333", shading: bg }),
          dataCell(alert.assignedToName || '-', 10, { shading: bg }),
          dataCell(resTime, 10, { bold: resTime !== '-', color: resTime !== '-' ? "059669" : "999999", shading: bg }),
          dataCell(new Date(alert.occurred_at || alert.created_at).toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: '2-digit' }), 12, { shading: bg }),
        ],
      });
    });
    
    sections.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [alertHeaderRow, ...alertDataRows],
      }),
      new Paragraph({ spacing: { after: 300 }, children: [] }),
    );
  }
  
  // ===== BLOCKED IPs =====
  if (blockedIps.length > 0) {
    sections.push(
      new Paragraph({
        spacing: { before: 200, after: 200 },
        children: [
          new TextRun({ text: language === 'es' ? 'IPs Bloqueadas' : 'Blocked IPs', size: 28, bold: true, color: "1A1A2E", font: "Calibri" }),
          new TextRun({ text: `  (${blockedIps.length} IPs)`, size: 18, color: "999999", font: "Calibri" }),
        ],
      })
    );
    
    const ipRows = blockedIps.map((ip: any, i: number) => {
      const bg = i % 2 === 0 ? "F8FAFC" : undefined;
      return new TableRow({
        children: [
          dataCell(ip.ip_address || 'N/A', 18, { bold: true, shading: bg }),
          dataCell((ip.reason || 'Security').substring(0, 40), 28, { shading: bg }),
          dataCell(ip.block_duration || '-', 12, { shading: bg }),
          dataCell(ip.is_active ? (language === 'es' ? 'ACTIVO' : 'ACTIVE') : (language === 'es' ? 'EXPIRADO' : 'EXPIRED'), 12, { bold: true, color: ip.is_active ? "DC2626" : "999999", shading: bg }),
          dataCell(new Date(ip.blocked_at || ip.created_at).toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }), 15, { shading: bg }),
          dataCell(ip.expires_at ? new Date(ip.expires_at).toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: '2-digit' }) : (language === 'es' ? 'Permanente' : 'Permanent'), 15, { shading: bg }),
        ],
      });
    });
    
    sections.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({ children: [
            headerCell('IP', 18),
            headerCell(language === 'es' ? 'Razón' : 'Reason', 28),
            headerCell(language === 'es' ? 'Duración' : 'Duration', 12),
            headerCell(language === 'es' ? 'Estado' : 'Status', 12),
            headerCell(language === 'es' ? 'Fecha' : 'Date', 15),
            headerCell(language === 'es' ? 'Expiración' : 'Expires', 15),
          ]}),
          ...ipRows,
        ],
      }),
      new Paragraph({ spacing: { after: 300 }, children: [] }),
    );
  }
  
  // ===== MITIGATION ACTIONS =====
  if (mitigationLogs.length > 0) {
    sections.push(
      new Paragraph({
        spacing: { before: 200, after: 200 },
        children: [
          new TextRun({ text: language === 'es' ? 'Acciones de Mitigación' : 'Mitigation Actions', size: 28, bold: true, color: "1A1A2E", font: "Calibri" }),
          new TextRun({ text: `  (${mitigationLogs.length} ${language === 'es' ? 'acciones' : 'actions'})`, size: 18, color: "999999", font: "Calibri" }),
        ],
      })
    );
    
    const actionRows = mitigationLogs.map((log: any, i: number) => {
      const bg = i % 2 === 0 ? "F8FAFC" : undefined;
      return new TableRow({
        children: [
          dataCell(new Date(log.created_at).toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }), 20, { shading: bg }),
          dataCell(log.ip_address || 'N/A', 18, { bold: true, shading: bg }),
          dataCell(log.action || 'N/A', 27, { shading: bg }),
          dataCell(log.duration || (log.duration_seconds ? `${log.duration_seconds}s` : '-'), 15, { shading: bg }),
          dataCell(log.executed_by || (language === 'es' ? 'Sistema' : 'System'), 20, { shading: bg }),
        ],
      });
    });
    
    sections.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({ children: [
            headerCell(language === 'es' ? 'Fecha' : 'Date', 20),
            headerCell('IP', 18),
            headerCell(language === 'es' ? 'Acción' : 'Action', 27),
            headerCell(language === 'es' ? 'Duración' : 'Duration', 15),
            headerCell(language === 'es' ? 'Ejecutor' : 'Executor', 20),
          ]}),
          ...actionRows,
        ],
      }),
      new Paragraph({ spacing: { after: 300 }, children: [] }),
    );
  }
  
  // ===== STATUS SUMMARY =====
  sections.push(
    new Paragraph({ spacing: { before: 200, after: 100 }, children: [
      new TextRun({ text: language === 'es' ? 'Resumen de Estado' : 'Status Summary', size: 22, bold: true, color: "1A1A2E", font: "Calibri" }),
    ]}),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: { top: { style: BorderStyle.SINGLE, size: 1, color: "DDDDDD" }, bottom: { style: BorderStyle.SINGLE, size: 1, color: "DDDDDD" }, left: { style: BorderStyle.SINGLE, size: 1, color: "DDDDDD" }, right: { style: BorderStyle.SINGLE, size: 1, color: "DDDDDD" }, insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: "EEEEEE" }, insideVertical: { style: BorderStyle.SINGLE, size: 1, color: "EEEEEE" } },
      rows: [
        new TableRow({ children: [
          dataCell(language === 'es' ? 'Alertas Abiertas' : 'Open Alerts', 30, { bold: true, color: "666666" }),
          dataCell(openAlerts.toString(), 20, { bold: true, color: openAlerts > 0 ? "DC2626" : "059669" }),
          dataCell(language === 'es' ? 'Bloqueos Activos' : 'Active Blocks', 30, { bold: true, color: "666666" }),
          dataCell(activeBlocks.toString(), 20, { bold: true }),
        ]}),
        new TableRow({ children: [
          dataCell(language === 'es' ? 'En Proceso' : 'Acknowledged', 30, { bold: true, color: "666666" }),
          dataCell(acknowledgedAlerts.toString(), 20, { bold: true, color: "D97706" }),
          dataCell(language === 'es' ? 'Mitigaciones' : 'Mitigations', 30, { bold: true, color: "666666" }),
          dataCell(mitigationLogs.length.toString(), 20, { bold: true }),
        ]}),
        new TableRow({ children: [
          dataCell(language === 'es' ? 'Resueltas' : 'Resolved', 30, { bold: true, color: "666666" }),
          dataCell(resolvedAlerts.toString(), 20, { bold: true, color: "059669" }),
          dataCell(language === 'es' ? 'Sitios Protegidos' : 'Protected Sites', 30, { bold: true, color: "666666" }),
          dataCell((data.sites?.length || 0).toString(), 20, { bold: true }),
        ]}),
        new TableRow({ children: [
          dataCell(language === 'es' ? 'Alertas con bloqueo' : 'Alerts with recorded blocks', 30, { bold: true, color: "666666" }),
          dataCell(blockedAlerts.toString(), 20, { bold: true }),
          dataCell('', 30), dataCell('', 20),
        ]}),
      ],
    }),
    new Paragraph({ spacing: { after: 400 }, children: [] }),
  );
  
  // ===== FOOTER =====
  sections.push(
    new Paragraph({
      spacing: { before: 200 },
      border: { top: { style: BorderStyle.SINGLE, size: 1, color: "DDDDDD", space: 8 } },
      children: [
        new TextRun({ text: language === 'es' ? 'DOCUMENTO CONFIDENCIAL' : 'CONFIDENTIAL DOCUMENT', size: 14, bold: true, color: "DC2626", font: "Calibri" }),
      ],
    }),
    new Paragraph({
      spacing: { after: 40 },
      children: [
        new TextRun({ text: language === 'es' ? 'Este informe es confidencial y está destinado únicamente para uso interno.' : 'This report is confidential and intended for internal use only.', size: 14, color: "999999", font: "Calibri" }),
      ],
    }),
    new Paragraph({
      children: [
        new TextRun({ text: `© ${new Date().getFullYear()} ${companyName} — ${language === 'es' ? 'Generado el' : 'Generated on'} ${generatedDate}`, size: 14, color: "999999", font: "Calibri" }),
      ],
    }),
  );
  
  const doc = new Document({
    sections: [{
      children: sections,
    }],
  });
  
  const buffer = await Packer.toBuffer(doc);
  const docxBase64 = btoa(String.fromCharCode(...new Uint8Array(buffer)));
  
  const customName = request.reportName?.trim() 
    ? request.reportName.replace(/[^a-zA-Z0-9\-_\s]/g, '').replace(/\s+/g, '-')
    : `report_${Date.now()}`;
  
  return {
    content: docxBase64,
    filename: `${customName}.docx`,
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  };
}
