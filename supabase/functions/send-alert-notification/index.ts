import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { appUrl } from '../_shared/app-config.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { languageFor, languagesByEmail, type MailLanguage } from '../_shared/recipient-language.ts';
import nodemailer from "npm:nodemailer@6.9.10";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const severityColors: Record<string, string> = {
  critical: '#ef4444',
  high: '#dc2626',
  medium: '#ea580c',
  low: '#d97706',
  info: '#2563eb',
};

const severityAccentColors: Record<string, string> = {
  critical: '#ef4444',
  high: '#ef4444',
  medium: '#f97316',
  low: '#f59e0b',
  info: '#3b82f6',
};

const TEXTS = {
  es: {
    locale: 'es-ES',
    severity: { critical: 'CRÍTICA', high: 'ALTA', medium: 'MEDIA', low: 'BAJA', info: 'INFO' } as Record<string, string>,
    unknownSeverity: 'DESCONOCIDA', unknownDomain: 'dominio desconocido',
    heartbeatTitle: 'Señal del plugin no confirmada', defaultTitle: 'Alerta de seguridad', alert: 'Alerta',
    attempts: 'intentos', in: 'en',
    eventType: 'Tipo de evento', domain: 'Dominio', severityLabel: 'Severidad', date: 'Fecha', sourceIp: 'IP origen', user: 'Usuario',
    country: 'País de origen', path: 'Ruta atacada', method: 'Método HTTP', volume: 'Volumen',
    recommended: 'Respuesta recomendada', techContext: 'Contexto técnico',
    defaultDescription: 'SIEM WordPress ha detectado un evento que requiere revisión.',
    open: 'Abrir alerta en SIEM WordPress',
    footerBefore: 'Notificación automática de', footerAfter: 'Revisa el incidente antes de cerrarlo o escalarlo.',
    subject: 'Alerta de seguridad - {dominio} - {severidad}',
  },
  en: {
    locale: 'en-GB',
    severity: { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM', low: 'LOW', info: 'INFO' } as Record<string, string>,
    unknownSeverity: 'UNKNOWN', unknownDomain: 'unknown domain',
    heartbeatTitle: 'Plugin signal not confirmed', defaultTitle: 'Security alert', alert: 'Alert',
    attempts: 'attempts', in: 'in',
    eventType: 'Event type', domain: 'Domain', severityLabel: 'Severity', date: 'Date', sourceIp: 'Source IP', user: 'User',
    country: 'Source country', path: 'Attacked path', method: 'HTTP method', volume: 'Volume',
    recommended: 'Recommended response', techContext: 'Technical context',
    defaultDescription: 'SIEM WordPress has detected an event that needs review.',
    open: 'Open the alert in SIEM WordPress',
    footerBefore: 'Automatic notification from', footerAfter: 'Review the incident before closing or escalating it.',
    subject: 'Security alert - {dominio} - {severidad}',
  },
};

function safe(val: any, fallback = 'N/A'): string {
  if (val === null || val === undefined || val === '') return fallback;
  return String(val);
}

function stripProtocol(domain: any, fallback: string): string {
  return safe(domain, fallback)
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '');
}

function buildAlertEmailHtml(alert: any, lang: MailLanguage): string {
  const t = TEXTS[lang];
  const color = severityColors[alert.severity] || '#6b7280';
  const accentColor = severityAccentColors[alert.severity] || color;
  const label = t.severity[alert.severity] || alert.severity?.toUpperCase() || t.unknownSeverity;
  const date = new Date(alert.occurred_at || alert.created_at).toLocaleString(t.locale, { timeZone: 'UTC', timeZoneName: 'short' });
  const displayDomain = stripProtocol(alert.domain, t.unknownDomain);
  const emailTitle = alert.event_type === 'heartbeat_lost'
    ? (alert.summary || t.heartbeatTitle)
    : (alert.summary || t.defaultTitle);

  const sourceIp = safe(alert.source?.ip || alert.details?.ip_address);
  const username = safe(alert.source?.username);
  const country = safe(alert.source?.country);
  const path = safe(alert.source?.path);
  const ua = safe(alert.source?.ua);
  const method = safe(alert.source?.method);

  const count = alert.metrics?.count;
  const windowSec = alert.metrics?.window_seconds;
  const metricsText = count ? `${count} ${t.attempts}${windowSec ? ` ${t.in} ${windowSec}s` : ''}` : null;

  const remediation = alert.remediation || {};
  const remSummary = remediation.summary || '';
  const remSteps: string[] = remediation.steps || [];

  const wpVersion = alert.trace?.wordpress_version;
  const pluginVersion = alert.trace?.plugin_version;
  const phpVersion = alert.trace?.php_version;

  // Build detail rows
  const detailRows = [
    { label: t.eventType, value: alert.event_type },
    { label: t.domain, value: displayDomain },
    { label: t.severityLabel, value: `<span style="background:${color};color:#fff;padding:2px 8px;border-radius:0;font-size:11px;font-weight:600;">${label}</span>`, isHtml: true },
    { label: t.date, value: date },
    { label: t.sourceIp, value: sourceIp },
    username !== 'N/A' ? { label: t.user, value: username } : null,
    country !== 'N/A' ? { label: t.country, value: country } : null,
    path !== 'N/A' ? { label: t.path, value: path } : null,
    method !== 'N/A' ? { label: t.method, value: method } : null,
    metricsText ? { label: t.volume, value: metricsText } : null,
    ua !== 'N/A' ? { label: 'User-Agent', value: `<span style="font-size:11px;word-break:break-all;">${ua}</span>`, isHtml: true } : null,
  ].filter(Boolean);

  const detailRowsHtml = detailRows.map((r: any) => `
    <tr>
      <td style="padding:10px 0;color:#71717a;width:138px;vertical-align:top;font-size:13px;border-bottom:1px solid #f4f4f5;">${r.label}</td>
      <td style="padding:10px 0;color:#18181b;font-size:13px;border-bottom:1px solid #f4f4f5;">${r.isHtml ? r.value : escapeHtml(r.value)}</td>
    </tr>`).join('');

  const remediationHtml = remSummary || remSteps.length > 0 ? `
      <div style="margin-top:18px;padding:16px;background:#f8fafc;border:1px solid #e4e4e7;border-radius:0;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:#18181b;text-transform:uppercase;letter-spacing:.04em;">${t.recommended}</p>
        ${remSummary ? `<p style="margin:0 0 10px;font-size:13px;line-height:1.55;color:#52525b;">${escapeHtml(remSummary)}</p>` : ''}
        ${remSteps.length > 0 ? `<ol style="margin:0;padding-left:18px;color:#52525b;font-size:13px;line-height:1.6;">${remSteps.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol>` : ''}
      </div>` : '';

  // Technical context
  let techHtml = '';
  if (wpVersion || pluginVersion || phpVersion) {
    const techItems = [
      wpVersion ? `WordPress ${wpVersion}` : null,
      phpVersion ? `PHP ${phpVersion}` : null,
      pluginVersion ? `SIEM WordPress Plugin ${pluginVersion}` : null,
    ].filter(Boolean);
    techHtml = `
      <div style="margin-top:14px;padding:12px 14px;background:#ffffff;border:1px solid #e4e4e7;border-radius:0;">
        <p style="margin:0;font-size:11px;color:#71717a;line-height:1.45;">${t.techContext} · ${escapeHtml(techItems.join(' · '))}</p>
      </div>`;
  }

  const eventUuid = alert.event_uuid;
  const siemUrl = eventUuid
    ? `${appUrl()}/app/siem?alert=${encodeURIComponent(String(eventUuid))}`
    : `${appUrl()}/app/siem`;

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
</head>
<body style="margin:0;padding:0;font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;background:#f4f4f5;color:#18181b;">
  <div style="display:none;max-height:0;overflow:hidden;color:transparent;">
	    ${t.alert} ${label}: ${escapeHtml(emailTitle)}
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f5;margin:0;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#ffffff;border-radius:0;overflow:hidden;">
          <tr>
            <td style="background:#325FE8;padding:22px 26px;color:#ffffff;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <p style="margin:0 0 8px;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#dbe5ff;font-weight:700;">SIEM WordPress Alert</p>
	                    <h1 style="margin:0;font-size:21px;line-height:1.25;font-weight:800;color:#ffffff;">${escapeHtml(emailTitle)}</h1>
                  </td>
                  <td align="right" style="width:116px;vertical-align:top;">
                    <span style="display:inline-block;background:${accentColor};color:#ffffff;padding:7px 10px;border-radius:0;font-size:11px;font-weight:800;letter-spacing:.06em;">${label}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:26px;">
              <table style="width:100%;border-collapse:collapse;">
                ${detailRowsHtml}
              </table>
              <div style="border-left:3px solid #325FE8;padding:12px 14px;background:#fafafa;border-radius:0;margin-top:18px;">
                <p style="margin:0;font-size:14px;color:#3f3f46;line-height:1.6;">${escapeHtml(alert.description || t.defaultDescription)}</p>
              </div>
              ${remediationHtml}
              ${techHtml}
              <div style="margin-top:24px;">
                <a href="${siemUrl}" style="display:inline-block;width:100%;box-sizing:border-box;text-align:center;padding:12px 22px;background:#325FE8;color:#ffffff;text-decoration:none;border-radius:0;font-size:14px;font-weight:700;">${t.open}</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 26px;background:#fafafa;border-top:1px solid #e4e4e7;">
              <p style="margin:0;font-size:12px;line-height:1.55;color:#71717a;">
                ${t.footerBefore} <a href="${appUrl()}" style="color:#325FE8;text-decoration:none;font-weight:700;">SIEM WordPress</a>. ${t.footerAfter}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Cuerpos por defecto que precarga el editor de reglas (NotificationRuleEditor).
// Texto por defecto que el editor de reglas guarda tal cual; si el email_body
// coincide con uno de ellos, se considera "sin personalizar" y se envía la
// plantilla HTML enriquecida.
const DEFAULT_BODIES = [
  `Se ha detectado una alerta de seguridad en tu sitio WordPress.

🌐 Dominio: {dominio}
🔴 Severidad: {severidad}
📋 Tipo: {tipo}
📝 Descripción: {descripcion}
📅 Fecha: {fecha}

Accede al panel SIEM para revisar los detalles completos.

— SIEM WordPress`,
  `A security alert has been detected on your WordPress site.

🌐 Domain: {dominio}
🔴 Severity: {severidad}
📋 Type: {tipo}
📝 Description: {descripcion}
📅 Date: {fecha}

Open the SIEM panel to review the full details.

— SIEM WordPress`,
];

function normalizeBody(text: string): string {
  return String(text).replace(/\r\n/g, '\n').trim();
}

function isCustomBody(emailBody: unknown): emailBody is string {
  if (typeof emailBody !== 'string') return false;
  const normalized = normalizeBody(emailBody);
  if (!normalized) return false;
  return !DEFAULT_BODIES.some((def) => normalizeBody(def) === normalized);
}

// Email con el cuerpo redactado por el usuario en la regla: conserva la carcasa
// corporativa (cabecera con severidad, CTA al SIEM y pie) y sustituye el bloque
// de detalles por su texto, con variables ya resueltas y HTML escapado.
function buildCustomBodyEmailHtml(alert: any, renderedBody: string, lang: MailLanguage): string {
  const t = TEXTS[lang];
  const color = severityColors[alert.severity] || '#6b7280';
  const accentColor = severityAccentColors[alert.severity] || color;
  const label = t.severity[alert.severity] || alert.severity?.toUpperCase() || t.unknownSeverity;
  const emailTitle = alert.event_type === 'heartbeat_lost'
    ? (alert.summary || t.heartbeatTitle)
    : (alert.summary || t.defaultTitle);

  const eventUuid = alert.event_uuid;
  const siemUrl = eventUuid
    ? `${appUrl()}/app/siem?alert=${encodeURIComponent(String(eventUuid))}`
    : `${appUrl()}/app/siem`;

  const bodyHtml = escapeHtml(renderedBody).replace(/\n/g, '<br>');

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
</head>
<body style="margin:0;padding:0;font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;background:#f4f4f5;color:#18181b;">
  <div style="display:none;max-height:0;overflow:hidden;color:transparent;">
    ${t.alert} ${label}: ${escapeHtml(emailTitle)}
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f5;margin:0;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#ffffff;border-radius:0;overflow:hidden;">
          <tr>
            <td style="background:#325FE8;padding:22px 26px;color:#ffffff;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <p style="margin:0 0 8px;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#dbe5ff;font-weight:700;">SIEM WordPress Alert</p>
                    <h1 style="margin:0;font-size:21px;line-height:1.25;font-weight:800;color:#ffffff;">${escapeHtml(emailTitle)}</h1>
                  </td>
                  <td align="right" style="width:116px;vertical-align:top;">
                    <span style="display:inline-block;background:${accentColor};color:#ffffff;padding:7px 10px;border-radius:0;font-size:11px;font-weight:800;letter-spacing:.06em;">${label}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:26px;">
              <p style="margin:0;font-size:14px;color:#3f3f46;line-height:1.7;">${bodyHtml}</p>
              <div style="margin-top:24px;">
                <a href="${siemUrl}" style="display:inline-block;width:100%;box-sizing:border-box;text-align:center;padding:12px 22px;background:#325FE8;color:#ffffff;text-decoration:none;border-radius:0;font-size:14px;font-weight:700;">${t.open}</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 26px;background:#fafafa;border-top:1px solid #e4e4e7;">
              <p style="margin:0;font-size:12px;line-height:1.55;color:#71717a;">
                ${t.footerBefore} <a href="${appUrl()}" style="color:#325FE8;text-decoration:none;font-weight:700;">SIEM WordPress</a>. ${t.footerAfter}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function replaceVariables(template: string, alert: any, lang: MailLanguage): string {
  const t = TEXTS[lang];
  const date = new Date(alert.occurred_at || alert.created_at).toLocaleString(t.locale, { timeZone: 'UTC', timeZoneName: 'short' });
  const remediation = alert.remediation?.summary || '';
  const count = alert.metrics?.count;
  const windowSec = alert.metrics?.window_seconds;
  const metricsText = count ? `${count} ${t.attempts}${windowSec ? ` ${t.in} ${windowSec}s` : ''}` : 'N/A';

  return template
    .replace(/\{dominio\}/g, alert.domain || t.unknownDomain)
    .replace(/\{severidad\}/g, t.severity[alert.severity] || alert.severity || '')
    .replace(/\{tipo\}/g, alert.event_type || '')
    .replace(/\{descripcion\}/g, alert.description || '')
    .replace(/\{ip\}/g, alert.source?.ip || alert.details?.ip_address || 'N/A')
    .replace(/\{usuario\}/g, alert.source?.username || 'N/A')
    .replace(/\{pais\}/g, alert.source?.country || 'N/A')
    .replace(/\{ruta\}/g, alert.source?.path || 'N/A')
    .replace(/\{remediacion\}/g, remediation)
    .replace(/\{intentos\}/g, metricsText)
    .replace(/\{wordpress\}/g, alert.trace?.wordpress_version || 'N/A')
    .replace(/\{fecha\}/g, date)
    .replace(/\{periodo\}/g, '');
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    // Endpoint interno: solo lo invocan alert-processor y check-heartbeat-timeouts
    // con la service role key. Sin este check, cualquier usuario autenticado (de
    // cualquier org) podía enviar emails con contenido arbitrario a los
    // destinatarios de una regla ajena usando el SMTP de esa org.
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!serviceRoleKey || authHeader !== `Bearer ${serviceRoleKey}`) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { alert, rule_id } = await req.json();
    if (!alert || !rule_id) {
      return new Response(JSON.stringify({ error: 'alert and rule_id required' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Get the rule with its SMTP account
    const { data: rule, error: ruleError } = await supabase
      .from('notification_rules')
      .select('*, smtp_accounts(*)')
      .eq('id', rule_id)
      .single();

    if (ruleError || !rule) {
      console.error('Rule not found:', ruleError);
      return new Response(JSON.stringify({ error: 'Rule not found' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }


    const smtp = rule.smtp_accounts;
    if (!smtp) {
      return new Response(JSON.stringify({ error: 'SMTP account not found' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const recipients = rule.recipients || [];
    if (recipients.length === 0) {
      return new Response(JSON.stringify({ sent: 0, reason: 'no_recipients' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Build the e-mail in the language of each recipient: the text of the rule
    // when it was customised, the default HTML template otherwise.
    const languages = await languagesByEmail(supabase, recipients);
    const buildMessage = (lang: MailLanguage) => ({
      html: isCustomBody(rule.email_body)
        ? buildCustomBodyEmailHtml(alert, replaceVariables(normalizeBody(rule.email_body), alert, lang), lang)
        : buildAlertEmailHtml(alert, lang),
      subject: alert.event_type === 'heartbeat_lost'
        ? `[SIEM WordPress] ${alert.summary || `${TEXTS[lang].heartbeatTitle}: ${stripProtocol(alert.domain, TEXTS[lang].unknownDomain)}`}`
        : replaceVariables(rule.email_subject || TEXTS[lang].subject, alert, lang),
    });

    // Configure nodemailer
    const isSecure = smtp.encryption === 'ssl' || smtp.port === 465;
    const transportConfig: any = {
      host: smtp.host,
      port: smtp.port,
      secure: isSecure,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 10000,
    };
    if ((smtp.encryption === 'starttls' || smtp.encryption === 'tls') && !isSecure) {
      transportConfig.requireTLS = true;
    }
    if (smtp.username && smtp.password) {
      transportConfig.auth = { user: smtp.username, pass: smtp.password };
    }

    const transporter = nodemailer.createTransport(transportConfig);

    let sent = 0;
    let failed = 0;
    for (const recipient of recipients) {
      try {
        const message = buildMessage(languageFor(languages, recipient));
        await transporter.sendMail({
          from: smtp.from_name ? `${smtp.from_name} <${smtp.from_email}>` : smtp.from_email,
          to: recipient,
          subject: message.subject,
          html: message.html,
        });
        sent++;
      } catch (err: any) {
        console.error(`Failed to send to ${recipient}:`, err.message);
        failed++;
      }
    }

    console.log(`[send-alert-notification] rule=${rule.name}: sent=${sent}, failed=${failed}`);

    return new Response(JSON.stringify({ sent, failed }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error: any) {
    console.error('[send-alert-notification] Error:', error.message);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
