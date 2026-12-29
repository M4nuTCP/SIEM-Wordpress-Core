import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { listChannelTokens, sendWithChannelTokens } from '../_shared/channel-token.ts';
import { postToWordPressRest } from '../_shared/wordpress-push.ts';
import { normalizeIPTarget, equivalentIPTargetRecords } from '../../../src/utils/ipTarget.ts';
import { readAllIdentityRows, mutateIdentityIds } from '../../../src/utils/release-identity-pagination.ts';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const WORDPRESS_PUSH_TIMEOUT_MS = 15000;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

interface UnblockIPRequest {
  blocked_ip_id?: string;
  site_id?: string;
  ip_address?: string;
  source?: 'plugin' | 'siem';
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Authorization header required' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const jwt = authHeader.replace('Bearer ', '');
    const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req, jwt);
    
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body: UnblockIPRequest = await req.json();
    const isPluginMode = body.source === 'plugin' && body.site_id && body.ip_address;
    const isSiemMode = !!body.blocked_ip_id;

    if (!isPluginMode && !isSiemMode) {
      return new Response(
        JSON.stringify({ error: 'Must provide either blocked_ip_id (SIEM) or site_id + ip_address + source:"plugin" (Plugin)' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ── Resolve site + verify ownership ──
    let siteId: string;
    let ipAddress: string;


    if (isPluginMode) {
      siteId = body.site_id!;
      ipAddress = typeof body.ip_address === 'string' ? normalizeIPTarget(body.ip_address) : '';
      console.log('[unblock-ip] Plugin mode:', { siteId, ipAddress });
    } else {
      const { data: rec, error: fetchErr } = await supabase
        .from('blocked_ips')
        .select('id, ip_address, site_id, is_active')
        .eq('id', body.blocked_ip_id!)
        .single();

      if (fetchErr || !rec) {
        console.error('[unblock-ip] Blocked IP not found:', { blocked_ip_id: body.blocked_ip_id, fetchErr });
        return new Response(
          JSON.stringify({ error: 'Blocked IP record not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      siteId = rec.site_id;
      ipAddress = normalizeIPTarget(String(rec.ip_address));
      console.log('[unblock-ip] SIEM mode:', { blockedIpId: body.blocked_ip_id, siteId, ipAddress });
    }

    if (!siteId || !ipAddress) {
      return new Response(
        JSON.stringify({ error: 'Blocked IP has no associated site' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Verify user owns the site
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, user_id, domain')
      .eq('id', siteId)
      .single();

    if (siteError || !site) {
      console.error('[unblock-ip] Site not found:', { siteId, siteError });
      return new Response(
        JSON.stringify({ error: 'Site not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (site.user_id !== user.id) {
      console.error('[unblock-ip] Unauthorized:', { userId: user.id, siteUserId: site.user_id });
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Collect the complete identity class before mutating, including historical aliases.
    const allActive = await readAllIdentityRows(() => supabase.from('blocked_ips')
      .select('id, ip_address').eq('site_id', siteId).eq('is_active', true));
    await mutateIdentityIds(equivalentIPTargetRecords(allActive, ipAddress).map(r => r.id),
      (ids) => supabase.from('blocked_ips')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('site_id', siteId).in('id', ids));
    const remaining = await readAllIdentityRows(() => supabase.from('blocked_ips')
      .select('id, ip_address').eq('site_id', siteId).eq('is_active', true));
    if (equivalentIPTargetRecords(remaining, ipAddress).length) {
      throw new Error('Unblock postcondition failed');
    }

    // ── Remove from plugin_blocked_ips in site_configurations ──
    const { data: configData } = await supabase
      .from('site_configurations')
      .select('id, config_value')
      .eq('site_id', siteId)
      .eq('config_key', 'plugin_blocked_ips')
      .maybeSingle();

    if (configData && Array.isArray(configData.config_value)) {
      const updatedList = (configData.config_value as any[]).filter(
        (entry: any) => normalizeIPTarget(String(entry.ip ?? '')) !== ipAddress
      );
      await supabase
        .from('site_configurations')
        .update({ config_value: updatedList, updated_at: new Date().toISOString() })
        .eq('id', configData.id);
      console.log('[unblock-ip] Removed IP from plugin_blocked_ips config');
    }

    // ── Log security event + mitigation log ──
    await Promise.all([
      supabase.from('security_events').insert({
        event_type: 'ip_unblocked',
        severity: 'low',
        description: `IP ${ipAddress} unblocked by user (${isPluginMode ? 'plugin' : 'siem'} origin)`,
        user_id: user.id,
        source_ip: ipAddress,
        metadata: { site_id: siteId, source: isPluginMode ? 'plugin' : 'siem', unblocked_by: user.id }
      }),
      supabase.from('mitigation_logs').insert({
        site_id: siteId,
        ip_address: ipAddress,
        action: 'unblocked',
        executed_by: user.id,
        details: {
          reason: 'Manual unblock from SIEM',
          source: isPluginMode ? 'plugin_origin' : 'siem_origin'
        }
      })
    ]);

    // ── Push unblock to WordPress plugin via receive-mitigation endpoint ──
    let pluginResponse: any = null;
    try {
      // Get active token for this site.
      // Tokens del sitio, primero el que el plugin presenta en su heartbeat.
      const channelTokens = await listChannelTokens(supabase, siteId).catch(() => [] as string[]);

      if (channelTokens.length > 0) {
        console.log(`[unblock-ip] Pushing unblock to plugin for site ${siteId}, IP: ${ipAddress}`);

        // Mismo canal endurecido que push-mitigation: sin seguir redirects,
        // con timeout, sin destinos privados y SIN caer a http:// en claro
        // (salvo ALLOW_INSECURE_WP_HTTP_FALLBACK).
        const { result: wpResult } = await sendWithChannelTokens(channelTokens, (channelToken) =>
          postToWordPressRest(site.domain, '/siem-wordpress/v1/receive-mitigation', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-siemwp-token': channelToken,
              'x-site-id': siteId,
            },
            body: JSON.stringify({
              action: 'push_unblock',
              ip: ipAddress,
              timestamp: new Date().toISOString(),
            }),
          }, {
            timeoutMs: WORDPRESS_PUSH_TIMEOUT_MS,
            allowInsecureHttpFallback: Deno.env.get('ALLOW_INSECURE_WP_HTTP_FALLBACK') === 'true',
            logPrefix: '[unblock-ip]',
          }));

        console.log(`[unblock-ip] Plugin response (${wpResult.status ?? wpResult.error?.kind}):`, JSON.stringify(wpResult.data));
        pluginResponse = wpResult.data ?? { status: wpResult.status, error: wpResult.error?.message };

        if (!wpResult.ok) {
          console.error(`[unblock-ip] Plugin push failed: ${wpResult.error?.kind} ${wpResult.status ?? ''}`);
        }
      } else {
        console.log('[unblock-ip] No active token found, skipping plugin push');
        pluginResponse = { skipped: true, reason: 'no_active_token' };
      }
    } catch (pushErr: any) {
      console.error('[unblock-ip] Plugin push failed (non-blocking):', pushErr.message);
      pluginResponse = { error: 'Plugin push failed' };
    }

    console.log('[unblock-ip] Success:', { ipAddress, siteId, mode: isPluginMode ? 'plugin' : 'siem' });

    return new Response(
      JSON.stringify({ 
        success: true, 
        message: 'IP unblocked successfully',
        ip_address: ipAddress,
        site_id: siteId,
        mode: isPluginMode ? 'plugin' : 'siem',
        plugin_notified: pluginResponse,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('[unblock-ip] Error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});