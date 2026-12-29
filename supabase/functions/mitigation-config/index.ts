import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { normalizeIPTarget } from '../../../src/utils/ipTarget.ts';
import { utcTimestamp } from '../../../src/utils/blockDuration.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-siemwp-token, x-site-id',
};

/** Error whose message may be shown to the caller. */
class RequestError extends Error {}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // Get plugin token from header
    const pluginToken = req.headers.get('x-siemwp-token');
    if (!pluginToken) {
      throw new RequestError('Missing plugin authentication token');
    }

    // Verify token and get site
    const { data: tokenData, error: tokenError } = await supabase
      .from('site_tokens')
      .select('site_id, expires_at')
      .eq('token_hash', pluginToken)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();

    if (tokenError || !tokenData) {
      throw new RequestError('Invalid or expired token');
    }

    console.log('Fetching mitigation config for site:', tokenData.site_id);

    // Get site information to verify it's active
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, user_id, domain')
      .eq('id', tokenData.site_id)
      .eq('status', 'active')
      .maybeSingle();

    if (siteError || !site) {
      throw new RequestError('Site not found or inactive');
    }

    // === BIDIRECTIONAL SYNC: Accept plugin's local state ===
    let pluginBody: { blocked_ips?: any[]; whitelist_ips?: string[] } = {};
    try {
      const contentType = req.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const body = await req.text();
        if (body.length > 512 * 1024) {
          console.warn('[mitigation-config] plugin body too large, ignoring bidirectional sync:', body.length);
        } else if (body && body.trim().length > 0) {
          pluginBody = JSON.parse(body);
        }
      }
    } catch (e) {
      console.log('[mitigation-config] No valid JSON body from plugin, skipping bidirectional sync');
    }

    // Store plugin's blocked IPs and whitelist if provided
    const upsertPromises: Promise<any>[] = [];

    // Topes defensivos: las listas se guardan tal cual en site_configurations y
    // se reenvían al panel, así que tienen un tamaño máximo. 5.000 entradas
    // cubre con holgura cualquier instalación.
    const MAX_LIST_ENTRIES = 5000;
    if (Array.isArray(pluginBody.blocked_ips) && pluginBody.blocked_ips.length > MAX_LIST_ENTRIES) {
      console.warn('[mitigation-config] blocked_ips truncated:', pluginBody.blocked_ips.length);
      pluginBody.blocked_ips = pluginBody.blocked_ips.slice(0, MAX_LIST_ENTRIES);
    }
    if (Array.isArray(pluginBody.whitelist_ips)) {
      pluginBody.whitelist_ips = pluginBody.whitelist_ips
        .filter((ip): ip is string => typeof ip === 'string' && ip.length <= 64)
        .slice(0, MAX_LIST_ENTRIES);
    }

    if (pluginBody.blocked_ips && Array.isArray(pluginBody.blocked_ips)) {
      // A new plugin explicitly attests persistence. Match the actual expiry:
      // receiving a list or a stronger/different local block is not an ACK of
      // the requested configuration. Older snapshots remain unconfirmed.
      for (const block of pluginBody.blocked_ips) {
        if (block?.applied !== true) continue;
        const ip = normalizeIPTarget(typeof block.ip === 'string' ? block.ip : '');
        if (!ip) continue;
        let expiresAt;
        try { expiresAt = block.expires_at === null ? null : new Date(utcTimestamp(block.expires_at)).toISOString(); }
        catch { continue; }
        let confirmation = supabase.from('blocked_ips').update({ sync_status: 'applied' })
          .eq('site_id', site.id).eq('ip_address', ip).eq('is_active', true);
        confirmation = expiresAt === null ? confirmation.is('expires_at', null) : confirmation.eq('expires_at', expiresAt);
        const { error: confirmError } = await confirmation;
        if (confirmError) throw confirmError;
      }
      console.log('[mitigation-config] Storing plugin blocked IPs:', pluginBody.blocked_ips.length);
      upsertPromises.push(
        supabase
          .from('site_configurations')
          .upsert({
            site_id: site.id,
            config_key: 'plugin_blocked_ips',
            config_value: pluginBody.blocked_ips,
            updated_at: new Date().toISOString()
          }, { onConflict: 'site_id,config_key' })
      );
    }

    if (pluginBody.whitelist_ips && Array.isArray(pluginBody.whitelist_ips)) {
      console.log('[mitigation-config] Storing plugin whitelist IPs:', pluginBody.whitelist_ips.length);
      upsertPromises.push(
        supabase
          .from('site_configurations')
          .upsert({
            site_id: site.id,
            config_key: 'plugin_whitelist_ips',
            config_value: pluginBody.whitelist_ips,
            updated_at: new Date().toISOString()
          }, { onConflict: 'site_id,config_key' })
      );
    }

    // Store last sync timestamp if any plugin data was received
    if (pluginBody.blocked_ips || pluginBody.whitelist_ips) {
      upsertPromises.push(
        supabase
          .from('site_configurations')
          .upsert({
            site_id: site.id,
            config_key: 'plugin_last_sync',
            config_value: { timestamp: new Date().toISOString() },
            updated_at: new Date().toISOString()
          }, { onConflict: 'site_id,config_key' })
      );
    }

    // Execute all upserts in parallel
    if (upsertPromises.length > 0) {
      const results = await Promise.all(upsertPromises);
      results.forEach((result, i) => {
        if (result.error) {
          console.error(`[mitigation-config] Error storing plugin data (op ${i}):`, result.error);
        }
      });
    }

    // === Fetch mitigation configuration (existing logic) ===
    console.log('[mitigation-config] Fetching configuration for site:', site.id);
    const { data: mitigationConfig, error: configError } = await supabase
      .from('site_configurations')
      .select('config_key, config_value')
      .eq('site_id', site.id)
      .in('config_key', ['mitigation_rules', 'ip_whitelist', 'siemwp_blacklist_settings']);

    if (configError) {
      console.error('[mitigation-config] Error fetching config:', configError);
      throw configError;
    }

    console.log('[mitigation-config] Found configurations:', mitigationConfig?.length || 0);

    // Parse configuration with defaults
    const mitigationRules = mitigationConfig?.find(c => c.config_key === 'mitigation_rules')?.config_value || [];
    const whitelist = mitigationConfig?.find(c => c.config_key === 'ip_whitelist')?.config_value || [];
    const blacklistSettings = mitigationConfig?.find(c => c.config_key === 'siemwp_blacklist_settings')?.config_value || { enabled: false };

    console.log('[mitigation-config] Mitigation rules count:', Array.isArray(mitigationRules) ? mitigationRules.length : 0);
    console.log('[mitigation-config] Whitelist IPs count:', Array.isArray(whitelist) ? whitelist.length : 0);
    console.log('[mitigation-config] Blacklist settings:', blacklistSettings);

    // Fetch blocked IPs
    console.log('[mitigation-config] Fetching blocked IPs for site:', site.id);
    const { data: blockedIPs, error: blockedError } = await supabase
      .from('blocked_ips')
      .select('*')
      .eq('site_id', site.id)
      .eq('is_active', true);

    if (blockedError) {
      console.error('[mitigation-config] Error fetching blocked IPs:', blockedError);
      throw blockedError;
    }

    console.log('[mitigation-config] Blocked IPs count:', blockedIPs?.length || 0);

    // Fetch SIEM WordPress blacklist if enabled
    let siemwpBlacklistIPs = [];
    if (blacklistSettings.enabled) {
      console.log('[mitigation-config] Blacklist is enabled, fetching SIEM WordPress blacklist');
      const { data: blacklist, error: blacklistError } = await supabase
        .from('siemwp_blacklist')
        .select('*')
        .eq('is_active', true);

      if (blacklistError) {
        console.error('[mitigation-config] Error fetching SIEM WordPress blacklist:', blacklistError);
      } else {
        siemwpBlacklistIPs = blacklist || [];
        console.log('[mitigation-config] SIEM WordPress blacklist IPs count:', siemwpBlacklistIPs.length);
      }
    }

    // Format response
    const response = {
      success: true,
      data: {
        mitigation_rules: Array.isArray(mitigationRules) ? mitigationRules : [],
        whitelist: Array.isArray(whitelist) ? whitelist : [],
        blocked_ips: (blockedIPs || []).map(ip => ({
          ip_address: ip.ip_address,
          reason: ip.reason,
          expires_at: ip.expires_at,
          duration: ip.block_duration,
          permanent: !ip.expires_at
        })),
        siemwp_blacklist: {
          enabled: blacklistSettings.enabled || false,
          ips: siemwpBlacklistIPs.map(ip => ({
            ip_address: ip.ip_address,
            reason: ip.reason,
            severity: ip.severity,
            category: ip.category
          }))
        },
        last_updated: new Date().toISOString()
      }
    };

    console.log('[mitigation-config] Sending response with:', {
      mitigation_rules: response.data.mitigation_rules.length,
      whitelist: response.data.whitelist.length,
      blocked_ips: response.data.blocked_ips.length,
      blacklist_enabled: response.data.siemwp_blacklist.enabled,
      blacklist_ips: response.data.siemwp_blacklist.ips.length
    });

    return new Response(
      JSON.stringify(response),
      { 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200 
      }
    );

  } catch (error) {
    const badRequest = error instanceof RequestError;
    console.error('Error in mitigation-config:', error.message);
    return new Response(
      JSON.stringify({
        success: false,
        error: badRequest ? error.message : 'Could not load the mitigation configuration'
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: badRequest ? 400 : 500
      }
    );
  }
});
