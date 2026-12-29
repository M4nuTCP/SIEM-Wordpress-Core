import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { authorizeUserForSite } from '../_shared/site-authorization.ts';
import { pickChannelToken } from '../_shared/channel-token.ts';
import { buildSafeWordPressBase, postToWordPress } from '../_shared/wordpress-push.ts';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const WP_TIMEOUT_MS = 20000;

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // Verify JWT user
    const authHeader = req.headers.get('authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ success: false, error: 'Missing authorization' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req,
      authHeader.replace('Bearer ', '')
    );
    if (authError || !user) {
      return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const { site_id } = await req.json();
    if (!site_id) {
      return new Response(JSON.stringify({ success: false, error: 'Missing site_id' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Verify the site exists and belongs to the caller (or their organization)
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, domain, user_id')
      .eq('id', site_id)
      .maybeSingle();

    if (siteError || !site) {
      return new Response(JSON.stringify({ success: false, error: 'Site not found' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    const access = await authorizeUserForSite(supabase, user.id, site);
    if (!access.authorized) {
      return new Response(JSON.stringify({ success: false, error: access.error }), {
        status: access.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Get active token.
    // Token que el plugin presenta en su heartbeat (no el último emitido).
    const channelToken = await pickChannelToken(supabase, site_id).catch(() => null);
    const tokenData = channelToken ? { token_hash: channelToken } : null;

    if (!tokenData) {
      return new Response(JSON.stringify({ success: false, error: 'No active token found. Re-pair the plugin.' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Build WordPress URL (public hosts only: no private or loopback targets)
    const wpDomain = buildSafeWordPressBase(site.domain);
    if (!wpDomain) {
      return new Response(JSON.stringify({ success: false, error: 'The site domain is not reachable from SIEM WordPress.' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const fetchHeaders: Record<string, string> = {
      'x-siemwp-token': tokenData.token_hash,
      'x-site-id': site_id,
    };

    // Call GET /wp-json/siem-wordpress/v1/hardening-state
    const syncUrl = `${wpDomain}/wp-json/siem-wordpress/v1/hardening-state`;
    console.log(`[sync-hardening] Calling GET ${syncUrl} for site ${site_id}`);

    // Timeout, sin seguir redirecciones (un 30x reenviaría x-siemwp-token a
    // otro host) y sin bajar a http:// en claro salvo que se active
    // ALLOW_INSECURE_WP_HTTP_FALLBACK, igual que push-mitigation.
    const pushed = await postToWordPress(syncUrl, {
      method: 'GET',
      headers: fetchHeaders,
    }, {
      timeoutMs: WP_TIMEOUT_MS,
      allowInsecureHttpFallback: Deno.env.get('ALLOW_INSECURE_WP_HTTP_FALLBACK') === 'true',
      logPrefix: '[sync-hardening]',
    });
    if (pushed.error) {
      return new Response(JSON.stringify({ success: false, error: pushed.error.message, error_kind: pushed.error.kind }), {
        status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    const wpResponse: Response = pushed.response;

    if (!wpResponse.ok) {
      const errorText = await wpResponse.text().catch(() => 'Unknown error');
      console.error(`[sync-hardening] WordPress returned ${wpResponse.status}:`, errorText);
      return new Response(JSON.stringify({
        success: false,
        error: wpResponse.status === 401
          ? 'Invalid token or site_id in WordPress. Check the plugin connection.'
          : wpResponse.status === 403
            ? 'The site is not paired or its configuration is damaged.'
            : `WordPress responded with error ${wpResponse.status}`,
        status_code: wpResponse.status,
      }), {
        status: wpResponse.status >= 500 ? 502 : wpResponse.status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const wpData = await wpResponse.json();
    console.log('[sync-hardening] WordPress response received successfully');

    // Cache hardening state locally
    if (wpData.hardening) {
      await supabase.from('site_configurations').upsert({
        site_id,
        config_key: 'hardening_state',
        config_value: wpData.hardening,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'site_id,config_key' });
      console.log('[sync-hardening] hardening state cached');
    }

    return new Response(JSON.stringify({
      success: true,
      hardening: wpData.hardening,
      synced_at: new Date().toISOString(),
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error('[sync-hardening] Error:', error.message);
    return new Response(JSON.stringify({
      success: false,
      error: 'Internal server error',
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
