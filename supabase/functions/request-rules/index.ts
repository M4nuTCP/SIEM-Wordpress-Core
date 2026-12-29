import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { pickChannelToken } from '../_shared/channel-token.ts';
import { postToWordPressRest } from '../_shared/wordpress-push.ts';
import { validateRequestRules } from '../../../src/utils/requestRules.ts';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version', 'Content-Type': 'application/json' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

// The table is service-only. Every operation, including reading, checks the site
// owner or an admin/manager in that owner's organization. No implicit global role.
serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  try {
    const raw = await request.text();
    if (raw.length > 65536) return reply({ error: 'Request too large' }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return reply({ error: 'Invalid JSON' }, 400); }
    if (!body || typeof body.site_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.site_id) || !['read', 'save', 'sync'].includes(body.action)) return reply({ error: 'Invalid request' }, 400);
    const authorization = request.headers.get('authorization') || '';
    if (!/^Bearer\s+\S+$/i.test(authorization)) return reply({ error: 'Unauthorized' }, 401);
    const db = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '');
    const { data: { user }, error: authError } = await getUserEnforcingMfa(db, request, authorization.replace(/^Bearer\s+/i, ''));
    if (authError || !user) return reply({ error: 'Unauthorized' }, 401);
    const { data: site, error: siteError } = await db.from('sites').select('id, domain, user_id, status').eq('id', body.site_id).maybeSingle();
    if (siteError) return reply({ error: 'Could not read site' }, 500);
    if (!site) return reply({ error: 'Site not found' }, 404);
    if (site.user_id !== user.id) {
      const [profileResult, roleResult] = await Promise.all([
        db.from('profiles').select('user_id, organization_id').in('user_id', [user.id, site.user_id]),
        db.from('user_roles').select('role').eq('user_id', user.id),
      ]);
      if (profileResult.error || roleResult.error) return reply({ error: 'Could not authorize site' }, 500);
      const owner = profileResult.data?.find(p => p.user_id === site.user_id);
      const caller = profileResult.data?.find(p => p.user_id === user.id);
      if (!owner?.organization_id || owner.organization_id !== caller?.organization_id || !roleResult.data?.some(r => ['admin', 'siem_manager'].includes(r.role))) return reply({ error: 'Site not found' }, 404);
    }
    let config;
    if (body.action === 'save') {
      if (site.status !== 'active') return reply({ error: 'Site is inactive' }, 409);
      if (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0) return reply({ error: 'Invalid revision' }, 400);
      let rules;
      try { rules = validateRequestRules(body.rules); } catch { return reply({ error: 'Invalid request rules' }, 400); }
      const result = await db.rpc('save_site_request_rules', { p_site_id: site.id, p_rules: rules, p_expected_revision: body.expected_revision });
      if (result.error) return reply({ error: result.error.code === 'PT409' ? 'Configuration changed. Reload before saving.' : 'Could not save request rules' }, result.error.code === 'PT409' ? 409 : 500);
      config = result.data;
    } else {
      const result = await db.from('site_request_rules').select('*').eq('site_id', site.id).maybeSingle();
      if (result.error) return reply({ error: 'Could not load request rules' }, 500);
      config = result.data || { site_id: site.id, rules: [], revision: 0, applied_revision: null };
    }
    if (body.action === 'read') return reply({ success: true, config });
    if (!config.revision) return reply({ error: 'Save a configuration first' }, 409);
    if (site.status !== 'active') return reply({ success: false, pending: true, config, error: 'Site is inactive' }, 409);
    // Token que el plugin presenta en su heartbeat (no el último emitido).
    const channelToken = await pickChannelToken(db, site.id).catch(() => null);
    const token = { data: channelToken ? { token_hash: channelToken } : null };
    if (!token.data) return reply({ success: false, pending: true, config, error: 'Plugin is not paired' });
    const result = await postToWordPressRest(site.domain, '/siem-wordpress/v1/request-rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-siemwp-token': token.data.token_hash, 'x-site-id': site.id },
      body: JSON.stringify({ version: 1, revision: config.revision, rules: config.rules }),
    }, { timeoutMs: 15000, allowInsecureHttpFallback: Deno.env.get('ALLOW_INSECURE_WP_HTTP_FALLBACK') === 'true', logPrefix: '[request-rules]' });
    const ack = result.ok ? result.data as Record<string, unknown> : null;
    if (!ack || ack.success !== true || ack.version !== 1 || ack.applied_revision !== config.revision) return reply({ success: false, pending: true, config, error: 'Saved in SIEM WordPress; WordPress has not confirmed this revision. Check the connection and plugin version, then retry.' });
    const appliedAt = new Date().toISOString();
    const applied = await db.from('site_request_rules').update({ applied_revision: config.revision, applied_at: appliedAt }).eq('site_id', site.id).eq('revision', config.revision).select('*').maybeSingle();
    if (applied.error || !applied.data) return reply({ success: false, pending: true, config, error: 'The current revision changed or confirmation could not be saved. Reload and synchronize.' });
    return reply({ success: true, config: applied.data, coverage: 'wordpress_requests' });
  } catch {
    return reply({ error: 'Could not process request rules' }, 500);
  }
});
