// Rotación silenciosa de credenciales de los sitios (plugin >= 1.4.6).
//
// Para cada sitio: genera token y signing_secret nuevos, los firma (Ed25519,
// SIEMWP_ROTATION_PRIVATE_KEY) y se los entrega al plugin por
// /siem-wordpress/v1/receive-mitigation (action=rotate_credentials) con el token de
// canal vigente. Si el plugin responde con la prueba HMAC correcta, se confirma
// (commit_site_credential_rotation): api_key nuevo y solo queda el token nuevo.
//
// El cliente no ve nada: el sitio sigue conectado durante todo el proceso. El
// token nuevo SOLO se descarta si el plugin dice que no aplicó la rotación; ante
// un fallo de red la rotación queda pendiente y la confirma el heartbeat (el
// plugin ya late con el token nuevo) o el siguiente intento.
//
// Auth: cron / service role (isCronRequest) o sesión del panel de administración.
// Body: { site_id?: string, limit?: number (1-25, por defecto 10), dry_run?: boolean }

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { postToWordPressRest } from '../_shared/wordpress-push.ts';
import { listChannelTokens, sendWithChannelTokens } from '../_shared/channel-token.ts';
import { isCronRequest } from '../_shared/site-authorization.ts';
import { verifyAdminToken } from '../_shared/admin-session.ts';
import {
  PLUGIN_REJECTION_ERRORS,
  ROTATION_MAX_ATTEMPTS,
  constantTimeEqual,
  expectedRotationProof,
  importRotationPrivateKey,
  pluginSupportsRotation,
  randomCredential,
  signRotation,
} from '../_shared/credential-rotation.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};
const WORDPRESS_PUSH_TIMEOUT_MS = 15000;
const MAX_BATCH_REJECTIONS = 3;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

// deno-lint-ignore no-explicit-any
type AnyClient = any;

interface SiteRow {
  id: string;
  domain: string;
  status: string;
  plugin_version: string | null;
  is_demo: boolean | null;
}

type Outcome =
  | 'rotated'
  | 'pending_retry'
  | 'rejected'
  | 'bad_proof'
  | 'no_channel_token'
  | 'skipped_ineligible'
  | 'skipped_max_attempts';

async function authorized(req: Request): Promise<boolean> {
  if (isCronRequest(req)) return true;
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  // Sesión firmada del panel de administración.
  return await verifyAdminToken(auth.slice(7), Deno.env.get('ADMIN_PANEL_TOKEN'));
}

async function loadOrCreatePending(db: AnyClient, siteId: string) {
  const existing = await db
    .from('site_credential_rotations')
    .select('id, new_token, new_signing_secret, attempts')
    .eq('site_id', siteId)
    .eq('status', 'pending')
    .maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data;

  const newToken = randomCredential();
  const newSigningSecret = randomCredential();
  // El token nuevo se da de alta YA: si el plugin aplica la rotación y Core
  // pierde la respuesta, su siguiente heartbeat con este token sigue entrando.
  const tokenInsert = await db.from('site_tokens').insert({
    site_id: siteId,
    token_hash: newToken,
    expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
  });
  if (tokenInsert.error) throw tokenInsert.error;

  const created = await db
    .from('site_credential_rotations')
    .insert({ site_id: siteId, new_token: newToken, new_signing_secret: newSigningSecret })
    .select('id, new_token, new_signing_secret, attempts')
    .single();
  if (created.error) {
    // Otra ejecución creó la pendiente a la vez: quitamos nuestro token y usamos la suya.
    await db.from('site_tokens').delete().eq('site_id', siteId).eq('token_hash', newToken);
    const again = await db
      .from('site_credential_rotations')
      .select('id, new_token, new_signing_secret, attempts')
      .eq('site_id', siteId)
      .eq('status', 'pending')
      .maybeSingle();
    if (again.error || !again.data) throw created.error;
    return again.data;
  }
  return created.data;
}

async function rotateSite(db: AnyClient, privateKey: CryptoKey, site: SiteRow): Promise<{ site_id: string; outcome: Outcome; detail?: string }> {
  if (site.status !== 'active' || site.is_demo || !pluginSupportsRotation(site.plugin_version)) {
    return { site_id: site.id, outcome: 'skipped_ineligible' };
  }

  const pending = await loadOrCreatePending(db, site.id);
  if ((pending.attempts ?? 0) >= ROTATION_MAX_ATTEMPTS) {
    return { site_id: site.id, outcome: 'skipped_max_attempts' };
  }
  await db.from('site_credential_rotations')
    .update({ attempts: (pending.attempts ?? 0) + 1, last_attempt_at: new Date().toISOString() })
    .eq('id', pending.id);

  const order = {
    rotationId: pending.id as string,
    siteId: site.id,
    newToken: pending.new_token as string,
    newSigningSecret: pending.new_signing_secret as string,
    issuedAt: Math.floor(Date.now() / 1000),
  };
  const signature = await signRotation(privateKey, order);
  const body = JSON.stringify({
    action: 'rotate_credentials',
    rotation_id: order.rotationId,
    site_id: order.siteId,
    new_token: order.newToken,
    new_signing_secret: order.newSigningSecret,
    issued_at: order.issuedAt,
    signature,
  });

  // Tokens vigentes (el que usa el plugin primero) y, al final, el nuevo: si
  // un intento anterior se aplicó pero perdimos la respuesta, el plugin ya solo
  // acepta el nuevo y el reintento devuelve el mismo acuse.
  const tokens = (await listChannelTokens(db, site.id)).filter((t) => t !== order.newToken);
  tokens.push(order.newToken);

  const send = (channelToken: string) => postToWordPressRest(site.domain, '/siem-wordpress/v1/receive-mitigation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-siemwp-token': channelToken, 'x-site-id': site.id },
    body,
  }, {
    timeoutMs: WORDPRESS_PUSH_TIMEOUT_MS,
    allowInsecureHttpFallback: Deno.env.get('ALLOW_INSECURE_WP_HTTP_FALLBACK') === 'true',
    logPrefix: '[rotate-site-credentials]',
  });

  const { result } = await sendWithChannelTokens(tokens, send);
  const data = (result.data && typeof result.data === 'object') ? result.data as Record<string, unknown> : {};

  if (result.ok && data.rotated === true && typeof data.proof === 'string') {
    const expected = await expectedRotationProof(order.newSigningSecret, order.rotationId, order.siteId);
    if (!constantTimeEqual(expected, data.proof)) {
      // Respuesta 200 sin la prueba correcta: no confirmamos ni descartamos.
      await db.from('site_credential_rotations').update({ last_error: 'bad_proof' }).eq('id', order.rotationId);
      return { site_id: site.id, outcome: 'bad_proof' };
    }
    const { data: committed, error } = await db.rpc('commit_site_credential_rotation', { p_rotation_id: order.rotationId, p_source: 'push' });
    if (error || committed !== true) {
      // El plugin ya rota; el heartbeat (token nuevo) cerrará la confirmación.
      await db.from('site_credential_rotations').update({ last_error: `commit_failed: ${error?.message || 'false'}` }).eq('id', order.rotationId);
      return { site_id: site.id, outcome: 'pending_retry', detail: 'commit_failed' };
    }
    return { site_id: site.id, outcome: 'rotated' };
  }

  const pluginError = typeof data.error === 'string' ? data.error : '';
  const unknownAction = typeof data.message === 'string' && data.message.startsWith('Unknown action');
  if (!result.ok && (PLUGIN_REJECTION_ERRORS.has(pluginError) || unknownAction)) {
    // El plugin respondió que NO la aplicó: es seguro descartar el token nuevo.
    await db.rpc('fail_site_credential_rotation', { p_rotation_id: order.rotationId, p_error: pluginError || 'unknown_action' });
    return { site_id: site.id, outcome: 'rejected', detail: pluginError || 'unknown_action' };
  }

  const detail = result.status ? `http_${result.status}` : ((result as { error?: { kind?: string } }).error?.kind || 'network');
  await db.from('site_credential_rotations').update({ last_error: detail }).eq('id', order.rotationId);
  return { site_id: site.id, outcome: tokens.length > 1 ? 'pending_retry' : 'no_channel_token', detail };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!(await authorized(req))) return json({ error: 'Unauthorized' }, 401);

  const privateKeyB64 = Deno.env.get('SIEMWP_ROTATION_PRIVATE_KEY');
  if (!privateKeyB64) return json({ error: 'rotation_key_missing' }, 503);

  const body = await req.json().catch(() => ({})) as { site_id?: unknown; limit?: unknown; dry_run?: unknown };
  const siteId = typeof body.site_id === 'string' ? body.site_id : null;
  const limit = Math.min(Math.max(Number(body.limit) || 10, 1), 25);
  const dryRun = body.dry_run === true;

  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');

  let candidates: SiteRow[] = [];
  if (siteId) {
    const { data, error } = await db.from('sites').select('id, domain, status, plugin_version, is_demo').eq('id', siteId).maybeSingle();
    if (error) return json({ error: 'site_lookup_failed' }, 500);
    if (!data) return json({ error: 'site_not_found' }, 404);
    candidates = [data];
  } else {
    const [{ data: sites, error }, { data: history }] = await Promise.all([
      db.from('sites').select('id, domain, status, plugin_version, is_demo').eq('status', 'active').order('last_heartbeat', { ascending: false, nullsFirst: false }),
      db.from('site_credential_rotations').select('site_id, status').in('status', ['committed', 'failed']),
    ]);
    if (error) return json({ error: 'site_lookup_failed' }, 500);
    const rotated = new Set<string>();
    const rejections = new Map<string, number>();
    for (const r of (history || []) as { site_id: string; status: string }[]) {
      if (r.status === 'committed') rotated.add(r.site_id);
      else rejections.set(r.site_id, (rejections.get(r.site_id) || 0) + 1);
    }
    // Un sitio cuyo plugin rechaza la rotación una y otra vez (p. ej. sin
    // verificación Ed25519) no se reintenta indefinidamente desde el cron:
    // queda para revisión manual (llamada con site_id).
    candidates = (sites || [])
      .filter((s: SiteRow) => !s.is_demo && pluginSupportsRotation(s.plugin_version) && !rotated.has(s.id)
        && (rejections.get(s.id) || 0) < MAX_BATCH_REJECTIONS)
      .slice(0, limit);
  }

  if (dryRun) {
    return json({ success: true, dry_run: true, candidates: candidates.map((s) => ({ site_id: s.id, plugin_version: s.plugin_version })) });
  }

  let privateKey: CryptoKey;
  try {
    privateKey = await importRotationPrivateKey(privateKeyB64);
  } catch {
    return json({ error: 'rotation_key_invalid' }, 503);
  }

  const results = [];
  for (const site of candidates) {
    try {
      results.push(await rotateSite(db, privateKey, site));
    } catch (e) {
      console.error(`[rotate-site-credentials] site ${site.id}:`, (e as Error)?.message || e);
      results.push({ site_id: site.id, outcome: 'pending_retry' as Outcome, detail: 'exception' });
    }
  }
  const summary = results.reduce((acc: Record<string, number>, r) => { acc[r.outcome] = (acc[r.outcome] || 0) + 1; return acc; }, {});
  console.log('[rotate-site-credentials] summary', JSON.stringify(summary));
  return json({ success: true, processed: results.length, summary, results });
});
