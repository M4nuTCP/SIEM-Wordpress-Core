// Emite un token de conexión asistida ("Conectar automáticamente") para un
// site PENDIENTE de emparejar. El token opaco (base64url, 256 bits) viaja una
// única vez en esta respuesta y en la URL de wp-admin del cliente; en BD solo
// vive su hash (linking_tokens). El canje lo hace pair-plugin (rama
// linking_token): single-use atómico + TTL corto + match de dominio.
//
// Authorization: whoever may read the pair_code of the site, because the link is
// worth the same: the person who added the site, the founder of the organization
// or one of its admins (see can_read_site_secrets in the migrations).

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';
import { trustedClientIp } from '../_shared/client-ip.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// TTL: da margen a "instalar el plugin + activar + volver" sin dejar enlaces
// eternos en el historial del navegador.
const TOKEN_TTL_SECONDS = 15 * 60;
// Rate-limit de emisión basado en BD (fiable entre isolates).
const RATE_WINDOW_SECONDS = 15 * 60;
const MAX_ISSUE_PER_USER = 20;
const MAX_ISSUE_PER_SITE = 10;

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

// IP fiable: nunca x-forwarded-for (la controla el cliente).
function clientIp(req: Request): string | null {
  return trustedClientIp(req);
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

    const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req, jwt);
    if (authError || !user) return json({ success: false, error: 'Unauthorized' }, 401);

    let body: any = null;
    try { body = await req.json(); } catch { return json({ success: false, error: 'Invalid JSON' }, 400); }

    const siteId = String(body?.site_id || '');
    if (!siteId) return json({ success: false, error: 'Missing site_id' }, 400);

    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, domain, user_id')
      .eq('id', siteId)
      .maybeSingle();
    if (siteError || !site) return json({ success: false, error: 'Site not found' }, 404);
    // A link for a site that is already active is allowed: pairing it again is a
    // legitimate case.

    const { data: profiles } = await supabase
      .from('profiles')
      .select('user_id, organization_id')
      .in('user_id', Array.from(new Set([site.user_id, user.id])));
    const ownerOrg = profiles?.find((p: any) => p.user_id === site.user_id)?.organization_id;
    const callerOrg = profiles?.find((p: any) => p.user_id === user.id)?.organization_id;
    if (!ownerOrg || !callerOrg || ownerOrg !== callerOrg) {
      return json({ success: false, error: 'Forbidden' }, 403);
    }
    if (site.user_id !== user.id) {
      const [{ data: org }, { data: adminRole }] = await Promise.all([
        supabase.from('organizations').select('founder_user_id').eq('id', callerOrg).maybeSingle(),
        supabase.from('user_roles').select('role').eq('user_id', user.id).eq('role', 'admin').limit(1),
      ]);
      if (org?.founder_user_id !== user.id && !adminRole?.length) {
        return json({ success: false, error: 'Forbidden' }, 403);
      }
    }

    // Rate-limit por emisor y por site en ventana móvil.
    const windowStart = new Date(Date.now() - RATE_WINDOW_SECONDS * 1000).toISOString();
    const [userCountRes, siteCountRes] = await Promise.all([
      supabase.from('linking_tokens')
        .select('id', { count: 'exact', head: true })
        .eq('issued_by', user.id)
        .gt('issued_at', windowStart),
      supabase.from('linking_tokens')
        .select('id', { count: 'exact', head: true })
        .eq('site_id', siteId)
        .gt('issued_at', windowStart),
    ]);
    if ((userCountRes.count ?? 0) >= MAX_ISSUE_PER_USER || (siteCountRes.count ?? 0) >= MAX_ISSUE_PER_SITE) {
      console.warn('[issue-linking-token] rate limit hit', { user: user.id, siteId });
      return json({ success: false, error: 'rate_limited' }, 429);
    }

    // Genera el token opaco; solo su hash sale de esta función hacia la BD.
    const token = base64UrlFromBytes(crypto.getRandomValues(new Uint8Array(32)));
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString();

    const { error: insertError } = await supabase.from('linking_tokens').insert({
      site_id: site.id,
      organization_id: callerOrg,
      issued_by: user.id,
      token_hash: tokenHash,
      status: 'issued',
      expires_at: expiresAt,
      issue_ip: clientIp(req),
      issue_user_agent: req.headers.get('user-agent'),
    });
    if (insertError) {
      console.error('[issue-linking-token] insert failed:', insertError.message);
      return json({ success: false, error: 'Internal error' }, 500);
    }

    // El panel construye el enlace en cliente con wpAdminUrl(), que respeta el
    // PROTOCOLO y el SUBDIRECTORIO del dominio registrado (p. ej.
    // http://localhost/wordpress). No lo montamos aquí: forzar host+HTTPS
    // rompería subdirectorios y sites http. El enlace se abre en el navegador
    // del propio operador, así que no aplica el filtro anti-SSRF del server.
    return json({
      success: true,
      linking_token: token,
      expires_at: expiresAt,
    });
  } catch (err) {
    console.error('[issue-linking-token] unexpected error:', err instanceof Error ? err.message : err);
    return json({ success: false, error: 'Internal error' }, 500);
  }
});
