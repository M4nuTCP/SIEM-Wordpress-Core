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

// El inventario completo puede tardar en sitios grandes.
const WP_TIMEOUT_MS = 45000;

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

    // Verify site belongs to user (or same org)
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, domain, user_id, status')
      .eq('id', site_id)
      .maybeSingle();

    if (siteError || !site) {
      return new Response(JSON.stringify({ success: false, error: 'Site not found' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    // Owner, or admin / SIEM manager of the owner's organization.
    const access = await authorizeUserForSite(supabase, user.id, site);
    if (!access.authorized) {
      return new Response(JSON.stringify({ success: false, error: access.error }), {
        status: access.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Get the active token for this site.
    // Token que el plugin presenta en su heartbeat (no el último emitido).
    const channelToken = await pickChannelToken(supabase, site_id).catch(() => null);
    const tokenData = channelToken ? { token_hash: channelToken } : null;

    if (!tokenData) {
      return new Response(JSON.stringify({ success: false, error: 'No active token found for this site. Re-pair the plugin.' }), {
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

    const fetchHeaders = {
      'Content-Type': 'application/json',
      'x-siemwp-token': tokenData.token_hash,
      'x-site-id': site_id,
    };
    const fetchBody = JSON.stringify({});

    // Try HTTPS first, fallback to HTTP on TLS errors
    const syncUrl = `${wpDomain}/wp-json/siem-wordpress/v1/on-demand-sync`;
    console.log(`[on-demand-sync] Calling ${syncUrl} for site ${site_id}`);

    // Timeout, sin seguir redirecciones (un 30x reenviaría x-siemwp-token a
    // otro host) y sin bajar a http:// en claro salvo que se active
    // ALLOW_INSECURE_WP_HTTP_FALLBACK, igual que push-mitigation.
    const pushed = await postToWordPress(syncUrl, {
      method: 'POST',
      headers: fetchHeaders,
      body: fetchBody,
    }, {
      timeoutMs: WP_TIMEOUT_MS,
      allowInsecureHttpFallback: Deno.env.get('ALLOW_INSECURE_WP_HTTP_FALLBACK') === 'true',
      logPrefix: '[on-demand-sync]',
    });
    if (pushed.error) {
      return new Response(JSON.stringify({ success: false, error: pushed.error.message, error_kind: pushed.error.kind }), {
        status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    const wpResponse: Response = pushed.response;

    if (!wpResponse.ok) {
      const errorText = await wpResponse.text().catch(() => 'Unknown error');
      console.error(`[on-demand-sync] WordPress returned ${wpResponse.status}:`, errorText);
      return new Response(JSON.stringify({
        success: false,
        error: wpResponse.status === 401
          ? 'Invalid token or site_id in WordPress. Check the plugin connection.'
          : `WordPress responded with error ${wpResponse.status}`,
        status_code: wpResponse.status,
      }), {
        status: wpResponse.status >= 500 ? 502 : wpResponse.status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const wpData = await wpResponse.json();
    console.log('[on-demand-sync] WordPress response received successfully');

    // Process inventory data
    if (wpData.data?.inventory) {
      const inv = wpData.data.inventory;

      // Update site_info
      const siteInfoPayload: Record<string, any> = {
        site_id,
        wordpress_version: inv.wordpress_core?.version || 'unknown',
        plugins: inv.plugins || [],
        themes: inv.themes || [],
        last_scan: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      if (inv.server_info?.php_version) siteInfoPayload.php_version = inv.server_info.php_version;
      if (inv.server_info?.mysql_version) siteInfoPayload.mysql_version = inv.server_info.mysql_version;

      // Upsert site_info (check if exists first)
      const { data: existingInfo } = await supabase
        .from('site_info')
        .select('id')
        .eq('site_id', site_id)
        .maybeSingle();

      if (existingInfo) {
        await supabase.from('site_info').update(siteInfoPayload).eq('site_id', site_id);
      } else {
        await supabase.from('site_info').insert(siteInfoPayload);
      }

      console.log('[on-demand-sync] site_info updated');
    }

    // Process mitigation data
    if (wpData.data?.mitigation) {
      const mit = wpData.data.mitigation;
      const upsertPromises: Promise<any>[] = [];

      if (mit.blocked_ips && Array.isArray(mit.blocked_ips)) {
        upsertPromises.push(
          supabase.from('site_configurations').upsert({
            site_id,
            config_key: 'plugin_blocked_ips',
            config_value: mit.blocked_ips,
            updated_at: new Date().toISOString(),
          }, { onConflict: 'site_id,config_key' })
        );
      }

      if (mit.whitelist_ips && Array.isArray(mit.whitelist_ips)) {
        upsertPromises.push(
          supabase.from('site_configurations').upsert({
            site_id,
            config_key: 'plugin_whitelist_ips',
            config_value: mit.whitelist_ips,
            updated_at: new Date().toISOString(),
          }, { onConflict: 'site_id,config_key' })
        );
      }

      if (upsertPromises.length > 0) {
        upsertPromises.push(
          supabase.from('site_configurations').upsert({
            site_id,
            config_key: 'plugin_last_sync',
            config_value: { timestamp: new Date().toISOString() },
            updated_at: new Date().toISOString(),
          }, { onConflict: 'site_id,config_key' })
        );
        await Promise.all(upsertPromises);
        console.log('[on-demand-sync] mitigation data stored');
      }
    }

    // Process hardening data — cache locally for offline access
    if (wpData.data?.hardening) {
      await supabase.from('site_configurations').upsert({
        site_id,
        config_key: 'hardening_state',
        config_value: wpData.data.hardening,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'site_id,config_key' });
      console.log('[on-demand-sync] hardening state cached');
    }

    // Update site's last_sync_at
    await supabase.from('sites').update({
      last_sync_at: new Date().toISOString(),
      last_sync_error: null,
      updated_at: new Date().toISOString(),
    }).eq('id', site_id);

    return new Response(JSON.stringify({
      success: true,
      data: wpData.data,
      synced_at: new Date().toISOString(),
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error('[on-demand-sync] Error:', error.message);
    return new Response(JSON.stringify({
      success: false,
      error: 'Internal server error',
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
