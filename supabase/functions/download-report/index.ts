import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface DownloadReportRequest {
  reportId: string;
}

/** Error whose message may be shown to the caller. */
class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization')!;
    const token = authHeader?.replace('Bearer ', '') || '';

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

    const { data: { user } } = await getUserEnforcingMfa(supabaseClient, req, token);

    if (!user) {
      throw new RequestError(401, 'Unauthorized');
    }

    const requestData: DownloadReportRequest = await req.json();
    console.log('[DOWNLOAD-REPORT] Downloading report:', requestData.reportId);

    // Get report details from database
    const { data: reportDetails, error: fetchError } = await supabaseClient
      .from('report_history')
      .select('*')
      .eq('id', requestData.reportId)
      .single();

    if (fetchError || !reportDetails) {
      console.error('[DOWNLOAD-REPORT] Report not found:', fetchError);
      throw new RequestError(404, 'Report not found or access denied');
    }

    // If report has a storage path, serve via signed URL. The user can write
    // download_url in their own rows, and the link is signed with the service
    // role, so only paths under the folder of the owner are accepted.
    const storagePath: string | null = reportDetails.download_url;
    const ownsPath = typeof storagePath === 'string' && Boolean(reportDetails.user_id) &&
      storagePath.startsWith(`${reportDetails.user_id}/`) && !storagePath.includes('..');
    if (ownsPath) {
      console.log('[DOWNLOAD-REPORT] Serving from Storage:', reportDetails.download_url);
      
      const serviceClient = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
        { auth: { persistSession: false } }
      );
      
      const { data: signedUrlData, error: signedUrlError } = await serviceClient.storage
        .from('reports')
        .createSignedUrl(reportDetails.download_url, 3600); // 1 hour expiry
      
      if (signedUrlError || !signedUrlData?.signedUrl) {
        console.error('[DOWNLOAD-REPORT] Error creating signed URL:', signedUrlError);
        // Fall through to regeneration
      } else {
        const format = reportDetails.file_format || 'html';
        const lang = (reportDetails.parameters as any)?.language === 'en' ? 'en' : 'es';
        const customName = reportDetails.name?.trim()
          ? reportDetails.name.replace(/[^a-zA-Z0-9\-_\s]/g, '').replace(/\s+/g, '-')
          : `${lang === 'en' ? 'security-report' : 'informe-seguridad'}-${new Date().toISOString().split('T')[0]}`;
        
        return new Response(JSON.stringify({
          signedUrl: signedUrlData.signedUrl,
          filename: `${customName}.${format}`,
          contentType: getContentType(format)
        }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    // Fallback: regenerate report for old reports without Storage file.
    console.log('[DOWNLOAD-REPORT] No Storage file, regenerating from parameters...');

    // Preferir re-generar el informe REAL re-invocando generate-report con los
    // parámetros guardados (save=false). El fallback local de más abajo produce
    // un HTML mínimo, así que solo se usa si no hay parámetros guardados.
    const savedParams = reportDetails.parameters as any;
    if (savedParams && typeof savedParams === 'object' && (savedParams.dateRange || savedParams.format)) {
      try {
        const regen = await supabaseClient.functions.invoke('generate-report', {
          body: { ...savedParams, save: false },
          headers: { Authorization: authHeader },
        });
        if (!regen.error && regen.data?.content) {
          return new Response(JSON.stringify(regen.data), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }
        console.error('[DOWNLOAD-REPORT] generate-report regen failed, using minimal fallback:', regen.error?.message);
      } catch (regenErr: any) {
        console.error('[DOWNLOAD-REPORT] generate-report regen threw:', regenErr?.message || regenErr);
      }
    }

    // Dynamic import for DOCX generation only when needed
    const { Document, Packer, Paragraph, AlignmentType, HeadingLevel } = await import("https://esm.sh/docx@8.5.0");

    const reportRequest = {
      type: 'security',
      format: reportDetails.file_format as 'html' | 'csv' | 'json' | 'pdf' | 'docx',
      reportName: reportDetails.name,
      dateRange: reportDetails.date_range_start && reportDetails.date_range_end ? {
        start: reportDetails.date_range_start,
        end: reportDetails.date_range_end
      } : { 
        start: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(), 
        end: new Date().toISOString() 
      },
      sites: reportDetails.sites_filter || [],
      severity: reportDetails.severity_filter || [],
      status: reportDetails.status_filter || [],
      eventTypes: reportDetails.event_types_filter || [],
      branding: reportDetails.branding_config || {
        companyName: 'SIEM WordPress',
        primaryColor: '#325FE8'
      },
      sections: reportDetails.sections_config || {
        executiveSummary: true,
        charts: true,
        detailedAlerts: true,
        recommendations: true,
        cveInfo: false
      },
      language: (reportDetails.parameters as any)?.language || 'es'
    };

    const reportData = await generateReportData(supabaseClient, user.id, reportRequest);
    let result;

    switch (reportRequest.format) {
      case 'html':
        result = generateHTMLReportFallback(reportData, reportRequest);
        break;
      case 'pdf':
        result = await generatePDFReportFallback(reportData, reportRequest);
        break;
      case 'docx':
        result = await generateDOCXReportFallback(reportData, reportRequest, Document, Packer, Paragraph, AlignmentType, HeadingLevel);
        break;
      case 'csv':
        result = generateCSVReportFallback(reportData, reportRequest);
        break;
      case 'json':
        result = generateJSONReportFallback(reportData, reportRequest);
        break;
      default:
        throw new RequestError(400, 'Unsupported format');
    }

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error) {
    console.error('[DOWNLOAD-REPORT] Error:', error);
    return new Response(
      JSON.stringify({ error: error instanceof RequestError ? error.message : 'Could not download the report' }),
      { 
        status: error instanceof RequestError ? error.status : 500, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );
  }
});

function getContentType(format: string): string {
  switch (format) {
    case 'html': return 'text/html';
    case 'csv': return 'text/csv';
    case 'json': return 'application/json';
    case 'pdf': return 'application/pdf';
    case 'docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    default: return 'application/octet-stream';
  }
}

// Simplified report data fetcher for fallback
async function generateReportData(supabase: any, userId: string, request: any) {
  const { data: sites } = await supabase
    .from('sites')
    .select('id, user_id, domain, name, environment, client, tags, status, plugin_version, last_heartbeat, created_at, updated_at, organization_id, avatar_url, description, contact_email, is_demo, heartbeat_timeout_hours')
    .eq('user_id', userId);

  const userSiteIds = (sites || []).map((s: any) => s.id);

  if (!userSiteIds.length) {
    return {
      sites: [], alerts: [], mitigationLogs: [], blockedIps: [],
      kpis: { totalAlerts: 0, criticalAlerts: 0, highAlerts: 0, openAlerts: 0, resolvedAlerts: 0, criticalPercentage: 0, totalMitigations: 0, activeBlocks: 0, expiredBlocks: 0, totalBlockedIps: 0 },
      generatedAt: new Date().toISOString(), dateRange: request.dateRange
    };
  }

  let alertsQuery = supabase.from('alerts').select('*').in('site_id', userSiteIds);
  if (request.sites?.length) alertsQuery = alertsQuery.in('site_id', request.sites);
  if (request.severity?.length) alertsQuery = alertsQuery.in('severity', request.severity);
  if (request.status?.length) alertsQuery = alertsQuery.in('status', request.status);
  if (request.eventTypes?.length) alertsQuery = alertsQuery.in('event_type', request.eventTypes);
  if (request.dateRange) {
    alertsQuery = alertsQuery.gte('occurred_at', request.dateRange.start).lte('occurred_at', request.dateRange.end);
  }

  const { data: alerts } = await alertsQuery.order('occurred_at', { ascending: false });

  const analystIds = new Set<string>();
  alerts?.forEach((a: any) => { if (a.assigned_to) analystIds.add(a.assigned_to); if (a.resolved_by) analystIds.add(a.resolved_by); });
  const { data: analysts } = await supabase.from('profiles').select('user_id, full_name, email').in('user_id', Array.from(analystIds));
  const analystMap = new Map((analysts || []).map((a: any) => [a.user_id, a.full_name || a.email?.split('@')[0] || 'Unknown']));

  const siteMap = new Map((sites || []).map((s: any) => [s.id, { name: s.name || s.domain || 'Unknown Site', domain: s.domain }]));
  const enrichedAlerts = (alerts || []).map((a: any) => ({ ...a, siteName: siteMap.get(a.site_id)?.name || 'Unknown Site', siteDomain: siteMap.get(a.site_id)?.domain || '', assignedToName: a.assigned_to ? analystMap.get(a.assigned_to) : null, resolvedByName: a.resolved_by ? analystMap.get(a.resolved_by) : null }));

  const { data: mitigationLogs } = await supabase.from('mitigation_logs').select('*').order('created_at', { ascending: false });
  const { data: blockedIps } = await supabase.from('blocked_ips').select('*').order('blocked_at', { ascending: false });

  const totalAlerts = alerts?.length || 0;
  const criticalAlerts = alerts?.filter((a: any) => a.severity === 'critical').length || 0;
  const highAlerts = alerts?.filter((a: any) => a.severity === 'high').length || 0;

  return {
    sites: sites || [], alerts: enrichedAlerts || [], mitigationLogs: mitigationLogs || [], blockedIps: blockedIps || [],
    kpis: { totalAlerts, criticalAlerts, highAlerts, openAlerts: alerts?.filter((a: any) => a.status === 'open').length || 0, resolvedAlerts: alerts?.filter((a: any) => a.status === 'resolved').length || 0, criticalPercentage: totalAlerts > 0 ? Math.round((criticalAlerts / totalAlerts) * 100) : 0, totalMitigations: mitigationLogs?.length || 0, activeBlocks: blockedIps?.filter((ip: any) => ip.is_active).length || 0, expiredBlocks: blockedIps?.filter((ip: any) => !ip.is_active).length || 0, totalBlockedIps: blockedIps?.length || 0 },
    generatedAt: new Date().toISOString(), dateRange: request.dateRange
  };
}

function generateHTMLReportFallback(data: any, request: any) {
  const html = `<!DOCTYPE html><html><head><title>${request.reportName || 'Security Report'}</title><meta charset="UTF-8"></head><body><h1>${request.branding?.companyName || 'Security Report'}</h1><p>Total Alerts: ${data.kpis.totalAlerts}</p><p>Critical Alerts: ${data.kpis.criticalAlerts}</p></body></html>`;
  const lang = request.language === 'en' ? 'en' : 'es';
  return { content: html, filename: `${lang === 'en' ? 'security-report' : 'informe-seguridad'}-${new Date().toISOString().split('T')[0]}.html`, contentType: 'text/html' };
}

function generateCSVReportFallback(data: any, _request: any) {
  const headers = 'Site,Alert,Severity,Status,Type,Date\n';
  const rows = data.alerts.map((a: any) => `${a.siteName},${a.summary},${a.severity},${a.status},${a.event_type},${a.occurred_at}`).join('\n');
  return { content: headers + rows, filename: `security-report-${new Date().toISOString().split('T')[0]}.csv`, contentType: 'text/csv' };
}

function generateJSONReportFallback(data: any, _request: any) {
  return { content: JSON.stringify(data, null, 2), filename: `security-report-${new Date().toISOString().split('T')[0]}.json`, contentType: 'application/json' };
}

// Este motor no genera PDF: los informes en PDF se generan con render-report.
async function generatePDFReportFallback(_data: any, _request: any): Promise<never> {
  throw new RequestError(400, 'This report type is not available in PDF. Create it from Reports > Generate or download it as HTML.');
}

async function generateDOCXReportFallback(data: any, request: any, Document: any, Packer: any, Paragraph: any, AlignmentType: any, HeadingLevel: any) {
  const sections = [
    new Paragraph({ text: request.branding?.companyName || 'Security Report', heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }),
    new Paragraph({ text: `Total Alerts: ${data.kpis.totalAlerts}` }),
    new Paragraph({ text: `Critical Alerts: ${data.kpis.criticalAlerts}` }),
  ];
  const doc = new Document({ sections: [{ properties: {}, children: sections }] });
  const buffer = await Packer.toBuffer(doc);
  const base64 = btoa(String.fromCharCode(...new Uint8Array(buffer)));
  return { content: base64, filename: `security-report-${new Date().toISOString().split('T')[0]}.docx`, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
}
