import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { pickChannelToken } from '../_shared/channel-token.ts';
import { computeV2Signature, buildSafeWordPressUrl } from '../_shared/delegated-login-v2.ts';
import { requireAal2IfEnrolled } from '../_shared/mfa-assurance.ts';
import { trustedClientIp } from '../_shared/client-ip.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// TTL corto del token de canje: el navegador navega en el mismo segundo.
const TOKEN_TTL_SECONDS = 60;
const WP_TIMEOUT_MS = 10000;
// Step-up: exige que la sesión del operador sea reciente (re-autenticación).
const STEP_UP_MAX_AGE_SECONDS = 600;
// Roles del panel autorizados a emitir un login delegado. Solo admin: abre una
// sesión de administrador en el WordPress.
const ALLOWED_ROLES = new Set(['admin']);
// Rate-limit de emisión (defensa contra abuso del panel como pivote hacia
// todos los wp-admin de clientes). Basado en BD → fiable entre isolates.
const RATE_WINDOW_SECONDS = 300;
const MAX_ISSUE_PER_USER = 10;
const MAX_ISSUE_PER_SITE = 20;

function json(data: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function base64UrlFromBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function decodeJwtPayload(jwt: string): any | null {
  try {
    let p = jwt.split('.')[1];
    if (!p) return null;
    p = p.replace(/-/g, '+').replace(/_/g, '/');
    // Restaura el padding base64 (los JWT usan base64url sin padding).
    while (p.length % 4 !== 0) p += '=';
    return JSON.parse(atob(p));
  } catch {
    return null;
  }
}

// Step-up: exige re-autenticación reciente del operador. Prioriza el timestamp de
// la última autenticación por contraseña/OTP del claim `amr` (que solo se refresca
// al re-autenticar de verdad). El `iat` por sí solo NO sirve: el refresh silencioso
// de Supabase lo renueva sin contraseña. Solo se cae a `iat` si no hay `amr`.
function stepUpFresh(payload: any): boolean {
  const now = Math.floor(Date.now() / 1000);
  const amr = Array.isArray(payload?.amr) ? payload.amr : null;
  if (amr && amr.length > 0) {
    const reauthMethods = new Set(['password', 'pwd', 'otp', 'mfa', 'totp']);
    let latest = 0;
    for (const entry of amr) {
      const method = typeof entry === 'string' ? entry : entry?.method;
      const ts = typeof entry?.timestamp === 'number' ? entry.timestamp : null;
      if (method && reauthMethods.has(String(method)) && ts && ts > latest) latest = ts;
    }
    if (latest > 0) return (now - latest) <= STEP_UP_MAX_AGE_SECONDS;
    return false; // amr presente pero sin método de re-auth reconocido → step-up
  }
  const iat = typeof payload?.iat === 'number' ? payload.iat : null;
  return !!iat && (now - iat) <= STEP_UP_MAX_AGE_SECONDS;
}

// IP fiable para la auditoría y el límite de emisión: nunca x-forwarded-for.
function clientIp(req: Request): string | null {
  return trustedClientIp(req);
}

// Solo admins de la MISMA organización que el dueño del sitio, o el fundador de
// la organización. Más estricto que push-mitigation a propósito: el
// login delegado abre una sesión de admin en la web del cliente.
async function authorizeDelegatedLogin(supabase: any, userId: string, site: any) {
  const { data: profiles } = await supabase
    .from('profiles')
    .select('user_id, organization_id')
    .in('user_id', Array.from(new Set([site.user_id, userId])));

  const ownerOrg = profiles?.find((p: any) => p.user_id === site.user_id)?.organization_id;
  const callerOrg = profiles?.find((p: any) => p.user_id === userId)?.organization_id;

  if (!ownerOrg || !callerOrg || ownerOrg !== callerOrg) {
    return { authorized: false, organizationId: null };
  }

  const { data: org } = await supabase
    .from('organizations')
    .select('founder_user_id')
    .eq('id', callerOrg)
    .maybeSingle();

  if (org?.founder_user_id === userId) {
    return { authorized: true, organizationId: callerOrg };
  }

  const { data: roles } = await supabase
    .from('user_roles')
    .select('role')
    .eq('user_id', userId);

  const hasRole = (roles || []).some((r: any) => ALLOWED_ROLES.has(r.role));
  return { authorized: hasRole, organizationId: callerOrg };
}

// Llama a una ruta del plugin firmando con el esquema v2 + bearer (dos factores).
async function callPluginV2(opts: {
  method: 'GET' | 'POST';
  domain: string;
  route: string; // p.ej. /siem-wordpress/v1/delegated-login
  body: string;
  siteId: string;
  token: string;
  signingSecret: string;
}): Promise<Response> {
  const url = buildSafeWordPressUrl(opts.domain, `/wp-json${opts.route}`);
  if (!url) throw new Error('unsafe_domain');

  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomUUID();
  const signature = await computeV2Signature(opts.method, opts.route, timestamp, nonce, opts.body, opts.signingSecret);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WP_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: opts.method,
      headers: {
        'Content-Type': 'application/json',
        'x-site-id': opts.siteId,
        'x-siemwp-token': opts.token,
        'x-siemwp-timestamp': timestamp,
        'x-siemwp-nonce': nonce,
        'x-signature-v2': signature,
      },
      body: opts.method === 'POST' ? opts.body : undefined,
      signal: controller.signal,
      // Un 30x reenviaría el bearer del canal y la firma v2 a otro host,
      // saltándose buildSafeWordPressUrl.
      redirect: 'manual',
    });
  } finally {
    clearTimeout(timer);
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  try {
    const authHeader = req.headers.get('authorization') || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '');
    if (!jwt) return json({ success: false, error: 'Unauthorized' }, 401);

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const { data: { user }, error: authError } = await supabase.auth.getUser(jwt);
    if (authError || !user) return json({ success: false, error: 'Unauthorized' }, 401);

    // Si el operador tiene TOTP, la sesión debe haber pasado el segundo factor
    // (aal2): la contraseña sola no basta para abrir un wp-admin.
    const mfa = await requireAal2IfEnrolled(supabase, user.id, jwt, '[delegated-login]');
    if (!mfa.ok) return json({ success: false, error: 'mfa_required' }, 401);

    let body: any = null;
    try { body = await req.json(); } catch { return json({ success: false, error: 'Invalid JSON' }, 400); }

    const action = String(body?.action || '');
    const siteId = String(body?.site_id || '');
    if (!siteId) return json({ success: false, error: 'Missing site_id' }, 400);
    if (action !== 'list_admins' && action !== 'issue') {
      return json({ success: false, error: 'Invalid action' }, 400);
    }

    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, domain, user_id, status, api_key')
      .eq('id', siteId)
      .maybeSingle();
    if (siteError || !site) return json({ success: false, error: 'Site not found' }, 404);
    if (site.status !== 'active') return json({ success: false, error: 'Site is not active' }, 409);

    const { authorized, organizationId } = await authorizeDelegatedLogin(supabase, user.id, site);
    if (!authorized) return json({ success: false, error: 'Forbidden' }, 403);

    // Kill switch por sitio (operadores del panel): un flag explícito a false en
    // site_configurations desactiva el acceso delegado. Ausente = habilitado.
    const { data: killCfg } = await supabase
      .from('site_configurations')
      .select('config_value')
      .eq('site_id', siteId)
      .eq('config_key', 'delegated_login_enabled')
      .maybeSingle();
    if (killCfg && killCfg.config_value === false) {
      return json({ success: false, error: 'delegated_login_disabled' }, 403);
    }

    // Bearer del canal (factor 2 hacia el plugin): el token que el plugin
    // presenta en su heartbeat, no el último emitido.
    const channelToken = await pickChannelToken(supabase, siteId).catch(() => null);
    const tokenRow = channelToken ? { token_hash: channelToken } : null;
    if (!tokenRow) return json({ success: false, error: 'Plugin not paired' }, 409);

    if (action === 'list_admins') {
      const resp = await callPluginV2({
        method: 'GET', domain: site.domain, route: '/siem-wordpress/v1/delegated-admins',
        body: '', siteId, token: tokenRow.token_hash, signingSecret: site.api_key,
      });
      if (!resp.ok) {
        return json({ success: false, error: 'plugin_error', status_code: resp.status }, resp.status === 404 ? 426 : 502);
      }
      const data = await resp.json().catch(() => ({}));
      return json({ success: true, admins: data?.admins || [] });
    }

    // action === 'issue' — requiere step-up (re-autenticación reciente).
    const jwtPayload = decodeJwtPayload(jwt);
    if (!jwtPayload || !stepUpFresh(jwtPayload)) {
      return json({ success: false, error: 'step_up_required' }, 401);
    }

    const targetWpUserId = Number(body?.target_wp_user_id);
    const targetWpLogin = typeof body?.target_wp_login === 'string' ? body.target_wp_login : null;
    if (!Number.isInteger(targetWpUserId) || targetWpUserId <= 0) {
      return json({ success: false, error: 'Missing target_wp_user_id' }, 400);
    }

    // Rate-limit por operador y por sitio en una ventana móvil.
    const windowStart = new Date(Date.now() - RATE_WINDOW_SECONDS * 1000).toISOString();
    const [userCountRes, siteCountRes] = await Promise.all([
      supabase.from('delegated_login_tokens')
        .select('id', { count: 'exact', head: true })
        .eq('issued_by', user.id)
        .gt('issued_at', windowStart),
      supabase.from('delegated_login_tokens')
        .select('id', { count: 'exact', head: true })
        .eq('site_id', siteId)
        .gt('issued_at', windowStart),
    ]);
    if ((userCountRes.count ?? 0) >= MAX_ISSUE_PER_USER || (siteCountRes.count ?? 0) >= MAX_ISSUE_PER_SITE) {
      console.warn('[delegated-login] rate limit hit', { user: user.id, siteId, userCount: userCountRes.count, siteCount: siteCountRes.count });
      return json({ success: false, error: 'rate_limited' }, 429);
    }

    // Genera el token opaco; solo su hash sale de esta función.
    const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
    const token = base64UrlFromBytes(tokenBytes);
    const tokenHash = await sha256Hex(token);
    const correlationId = crypto.randomUUID();
    const now = Date.now();
    const expiresAt = new Date(now + TOKEN_TTL_SECONDS * 1000).toISOString();
    const ip = clientIp(req);
    const userAgent = req.headers.get('user-agent');

    const { error: insertError } = await supabase.from('delegated_login_tokens').insert({
      site_id: siteId,
      organization_id: organizationId,
      issued_by: user.id,
      token_hash: tokenHash,
      status: 'issued',
      target_wp_user_id: targetWpUserId,
      target_wp_login: targetWpLogin,
      expires_at: expiresAt,
      issue_ip: ip,
      issue_user_agent: userAgent,
      correlation_id: correlationId,
    });
    if (insertError) {
      console.error('[delegated-login] insert failed:', insertError.message);
      return json({ success: false, error: 'Internal error' }, 500);
    }

    // Push del hash al plugin (v2). El secreto en claro nunca viaja aquí.
    const pushBody = JSON.stringify({
      token_hash: tokenHash,
      ttl: TOKEN_TTL_SECONDS,
      target_wp_user_id: targetWpUserId,
      correlation_id: correlationId,
      panel_user_email: user.email || '',
    });

    let pushOk = false;
    try {
      const resp = await callPluginV2({
        method: 'POST', domain: site.domain, route: '/siem-wordpress/v1/delegated-login',
        body: pushBody, siteId, token: tokenRow.token_hash, signingSecret: site.api_key,
      });
      pushOk = resp.ok;
      if (!pushOk) console.error('[delegated-login] plugin push status', resp.status);
    } catch (err) {
      console.error('[delegated-login] plugin push failed:', err instanceof Error ? err.message : err);
    }

    if (!pushOk) {
      await supabase.from('delegated_login_tokens').update({ status: 'failed_push' }).eq('token_hash', tokenHash);
      return json({ success: false, error: 'plugin_push_failed' }, 502);
    }

    // Auditoría de emisión (append-only).
    await supabase.from('security_audit_log').insert({
      user_id: user.id,
      action_type: 'delegated_login_issue',
      resource_type: 'site',
      resource_id: siteId,
      ip_address: ip,
      user_agent: userAgent,
      correlation_id: correlationId,
      metadata: { target_wp_user_id: targetWpUserId, target_wp_login: targetWpLogin, domain: site.domain },
    });

    const loginUrl = buildSafeWordPressUrl(site.domain, `/wp-json/siem-wordpress/v1/sso?token=${token}`);
    if (!loginUrl) return json({ success: false, error: 'unsafe_domain' }, 400);

    return json({ success: true, login_url: loginUrl, expires_at: expiresAt });
  } catch (error) {
    console.error('[delegated-login] error:', error instanceof Error ? error.message : error);
    return json({ success: false, error: 'Internal error' }, 500);
  }
});
