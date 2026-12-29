import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { computeV2Signature, timingSafeEqual, V2_WINDOW_SECONDS } from '../_shared/delegated-login-v2.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-site-id, x-siemwp-token, x-siemwp-timestamp, x-siemwp-nonce, x-signature-v2',
};

const ROUTE = '/delegated-login-callback';

function json(data: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

function nullableIp(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length > 0 ? s : null;
}

const severityColor: Record<string, string> = { high: '#ea580c', medium: '#d97706', info: '#3b82f6' };

// Inserta una alerta canónica del acceso delegado en la timeline del sitio y
// dispara el pipeline de notificaciones (fire-and-forget). Autocontenido para no
// acoplar esta función al helper compartido grande.
async function insertAuditAlert(supabase: any, siteId: string, severity: string, title: string, message: string, details: Record<string, unknown>): Promise<boolean> {
  const { data: site } = await supabase.from('sites').select('domain').eq('id', siteId).maybeSingle();
  const now = new Date().toISOString();
  const alert = {
    event_uuid: crypto.randomUUID(),
    site_id: siteId,
    domain: site?.domain || 'unknown',
    event_type: 'system_notification',
    severity,
    occurred_at: now,
    detected_at: now,
    dedup_key: `${siteId}_delegated_login_${Date.now()}`,
    summary: title,
    description: message,
    details,
    source: details.ip_address ? { ip: details.ip_address } : null,
    remediation: {
      summary: 'Review the delegated login log',
      steps: ['Confirm that the login was legitimate', 'Check who issued it in the panel', 'Disable delegated login for the site if needed'],
    },
    ui: { group: 'System', icon: '🔐', color: severityColor[severity] || '#6b7280' },
    status: 'open',
  };

  const { data: inserted, error } = await supabase.from('alerts').insert(alert).select().single();
  if (error || !inserted) {
    console.error('[delegated-login-callback] alert insert failed:', error?.message);
    return false;
  }
  try {
    const url = Deno.env.get('SUPABASE_URL') ?? '';
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    fetch(`${url}/functions/v1/alert-processor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
      body: JSON.stringify({ action: 'process_alert', data: inserted }),
    }).catch((err) => console.error('[delegated-login-callback] notify trigger failed:', err?.message));
  } catch (_) { /* best-effort: la fila de alerta ya está persistida */ }
  return true;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  try {
    const siteId = req.headers.get('x-site-id') || '';
    const token = req.headers.get('x-siemwp-token') || '';
    const timestamp = req.headers.get('x-siemwp-timestamp') || '';
    const nonce = req.headers.get('x-siemwp-nonce') || '';
    const signature = req.headers.get('x-signature-v2') || '';
    const rawBody = await req.text();

    if (!siteId || !token || !timestamp || !nonce || !signature) {
      return json({ success: false, error: 'Authentication failed' }, 401);
    }
    if (!/^\d+$/.test(timestamp) || Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > V2_WINDOW_SECONDS) {
      return json({ success: false, error: 'Authentication failed' }, 401);
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const { data: site } = await supabase
      .from('sites')
      .select('id, api_key, organization_id, status, signing_secret_revoked_at')
      .eq('id', siteId)
      .maybeSingle();
    if (!site) return json({ success: false, error: 'Authentication failed' }, 401);
    // El callback del plugin solo vale para un sitio activo con el secreto de
    // firma vigente.
    if (site.status !== 'active' || site.signing_secret_revoked_at) {
      return json({ success: false, error: 'Authentication failed' }, 401);
    }

    // Factor 2: el bearer del canal debe ser un token vigente del sitio.
    const { data: tokenRow } = await supabase
      .from('site_tokens')
      .select('site_id')
      .eq('site_id', siteId)
      .eq('token_hash', token)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (!tokenRow) return json({ success: false, error: 'Authentication failed' }, 401);

    // Firma v2 (HMAC con el signing_secret = api_key), tiempo constante.
    const expected = await computeV2Signature('POST', ROUTE, timestamp, nonce, rawBody, site.api_key);
    if (!timingSafeEqual(expected, signature)) {
      return json({ success: false, error: 'Authentication failed' }, 401);
    }

    let payload: any = {};
    try { payload = JSON.parse(rawBody); } catch { return json({ success: false, error: 'Invalid body' }, 400); }

    const outcome = String(payload?.outcome || '');
    const correlationId = String(payload?.correlation_id || '');
    const wpUserId = Number(payload?.wp_user_id) || null;
    const wpLogin = typeof payload?.wp_user_login === 'string' ? payload.wp_user_login : null;
    const redeemIp = nullableIp(payload?.redeem_ip);
    const redeemUa = typeof payload?.user_agent === 'string' ? payload.user_agent : null;

    // Localiza la fila emitida por su correlation_id.
    const { data: tokenRecord } = correlationId
      ? await supabase
          .from('delegated_login_tokens')
          .select('id, status, metadata')
          .eq('site_id', siteId)
          .eq('correlation_id', correlationId)
          .maybeSingle()
      : { data: null };

    // Idempotencia / anti-replay del callback: si este desenlace ya se procesó
    // para esta fila, no dupliques auditoría ni alerta. El nonce lo consume el
    // plugin en el push; aquí deduplicamos por correlation_id + outcome.
    const priorMeta = (tokenRecord?.metadata && typeof tokenRecord.metadata === 'object')
      ? tokenRecord.metadata as Record<string, any> : {};
    const processed: string[] = Array.isArray(priorMeta.processed_outcomes) ? priorMeta.processed_outcomes : [];
    if (tokenRecord?.id && processed.includes(outcome)) {
      return json({ success: true, duplicate: true });
    }

    const isSuccess = outcome === 'delegated_login_redeem';
    const isReplay = outcome === 'replay_detected';

    // Estado nuevo de la fila. Un replay del canje no debe degradar un 'redeemed'
    // válido ya registrado.
    const nextStatus = isSuccess ? 'redeemed'
      : isReplay ? (tokenRecord?.status === 'redeemed' ? 'redeemed' : 'replay_detected')
      : outcome === 'expired' ? 'expired'
      : 'revoked';

    // ORDEN CRÍTICO: la auditoría se persiste ANTES de marcar processed_outcomes.
    // El plugin trata cualquier 2xx como "auditado" y descarta el evento (no hay
    // cron de reconciliación). Si marcáramos processed_outcomes primero y el
    // insert de auditoría fallara, devolveríamos 2xx sin registro y el reintento
    // quedaría dedupeado → login de admin sin auditar. Persistir primero y
    // devolver 5xx ante fallo hace que el plugin reintente contra un estado aún
    // no dedupeado.

    // 1) Auditoría append-only: es el registro de seguridad y decide el 2xx.
    const { error: auditError } = await supabase.from('security_audit_log').insert({
      action_type: isSuccess ? 'delegated_login_redeem' : 'delegated_login_denied',
      resource_type: 'site',
      resource_id: siteId,
      ip_address: redeemIp,
      user_agent: redeemUa,
      correlation_id: correlationId || null,
      metadata: { outcome, wp_user_id: wpUserId, wp_user_login: wpLogin },
    });
    if (auditError) {
      console.error('[delegated-login-callback] security_audit_log insert failed:', auditError.message);
      return json({ success: false, error: 'Audit persistence failed' }, 502);
    }

    // 2) Alerta SIEM en la timeline. Best-effort a propósito: la auditoría ya
    //    está persistida y un 5xx aquí forzaría un reintento que DUPLICARÍA la
    //    fila de security_audit_log (el marcador processed_outcomes aún no se ha
    //    escrito). Se registra el fallo para observabilidad.
    const severity = isSuccess ? 'info' : isReplay ? 'high' : 'medium';
    const title = isSuccess
      ? `Delegated login to wp-admin (${wpLogin || 'admin'})`
      : isReplay
        ? 'Attempt to reuse a delegated login link'
        : 'Delegated login rejected';
    const alertOk = await insertAuditAlert(
      supabase,
      siteId,
      severity,
      title,
      isSuccess
        ? `An administrator session was opened with a delegated login from ${redeemIp || 'an unknown IP'}.`
        : `A delegated login link was used with the outcome "${outcome}" from ${redeemIp || 'an unknown IP'}.`,
      {
        kind: 'delegated_login',
        outcome,
        wp_user_id: wpUserId,
        wp_user_login: wpLogin,
        ip_address: redeemIp,
        user_agent: redeemUa,
        correlation_id: correlationId,
      },
    );
    if (!alertOk) {
      console.error('[delegated-login-callback] alerta de timeline no insertada (auditoría sí persistida), correlation_id:', correlationId);
    }

    // 3) SOLO tras persistir la auditoría marcamos processed_outcomes (dedup) y
    //    actualizamos la fila del token. Best-effort: si falla, la auditoría ya
    //    está a salvo y el 2xx impide un reintento; a lo sumo la fila queda con
    //    estado stale, nunca sin registro.
    if (tokenRecord?.id) {
      const { error: updateError } = await supabase.from('delegated_login_tokens').update({
        status: nextStatus,
        redeemed_at: isSuccess ? (payload?.redeemed_at || new Date().toISOString()) : undefined,
        redeem_ip: redeemIp,
        redeem_user_agent: redeemUa,
        target_wp_login: wpLogin || undefined,
        metadata: { ...priorMeta, processed_outcomes: [...processed, outcome], last_outcome: outcome, wp_user_id: wpUserId },
      }).eq('id', tokenRecord.id);
      if (updateError) {
        console.error('[delegated-login-callback] token row update failed (auditoría persistida):', updateError.message);
      }
    }

    return json({ success: true });
  } catch (error) {
    console.error('[delegated-login-callback] error:', error instanceof Error ? error.message : error);
    return json({ success: false, error: 'Internal error' }, 500);
  }
});
