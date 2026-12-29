import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { listChannelTokens, sendWithChannelTokens } from '../_shared/channel-token.ts';
import { postToWordPressRest } from '../_shared/wordpress-push.ts';
import { isCronRequest } from '../_shared/site-authorization.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const WORDPRESS_PLUGIN_API = 'https://api.wordpress.org/plugins/info/1.2/';
const WORDPRESS_THEME_API = 'https://api.wordpress.org/themes/info/1.2/';
// This plugin is distributed from GitHub releases, not from the WordPress.org directory.
const OWN_PLUGIN_SLUG = 'siem-wordpress';
const MAX_SITES_PER_RUN = 50;
const WORDPRESS_PUSH_TIMEOUT_MS = 15000;

function compareVersions(v1: string, v2: string): number {
  const parts1 = v1.replace(/^v/, '').split('.').map(Number);
  const parts2 = v2.replace(/^v/, '').split('.').map(Number);
  const len = Math.max(parts1.length, parts2.length);
  for (let i = 0; i < len; i++) {
    const a = parts1[i] || 0;
    const b = parts2[i] || 0;
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

async function checkLatestVersion(slug: string, type: 'plugin' | 'theme'): Promise<string | null> {
  try {
    const apiUrl = type === 'plugin'
      ? `${WORDPRESS_PLUGIN_API}?action=plugin_information&slug=${slug}`
      : `${WORDPRESS_THEME_API}?action=theme_information&slug=${slug}`;
    const resp = await fetch(apiUrl);
    if (!resp.ok) { await resp.text(); return null; }
    const data = await resp.json();
    return data.version || null;
  } catch {
    return null;
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (!isCronRequest(req)) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const supabase = createClient(supabaseUrl, serviceKey);

  try {
    console.log('[auto-update-check] Starting check...');

    // 1. Get sites with auto-update enabled
    const { data: configs, error: configError } = await supabase
      .from('site_auto_update_config')
      .select('site_id, auto_update_plugins, auto_update_themes')
      .or('auto_update_plugins.eq.true,auto_update_themes.eq.true')
      .limit(MAX_SITES_PER_RUN);

    if (configError) throw configError;
    if (!configs || configs.length === 0) {
      console.log('[auto-update-check] No sites with auto-updates enabled');
      return new Response(JSON.stringify({ success: true, sites_checked: 0 }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const siteIds = configs.map(c => c.site_id);

    // 2. Filter only active sites
    const { data: activeSites } = await supabase
      .from('sites')
      .select('id, domain, user_id')
      .in('id', siteIds)
      .eq('status', 'active');

    if (!activeSites || activeSites.length === 0) {
      console.log('[auto-update-check] No active sites found');
      return new Response(JSON.stringify({ success: true, sites_checked: 0 }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const activeSiteMap = new Map(activeSites.map(s => [s.id, s]));
    let totalUpdatesTriggered = 0;
    const results: any[] = [];

    for (const config of configs) {
      const site = activeSiteMap.get(config.site_id);
      if (!site) continue;


      try {
        // 3. Get current inventory
        const { data: siteInfo } = await supabase
          .from('site_info')
          .select('plugins, themes')
          .eq('site_id', config.site_id)
          .single();

        if (!siteInfo) {
          console.log(`[auto-update-check] No site_info for ${site.domain}, skipping`);
          continue;
        }

        // 4. Get exclusions
        const { data: exclusions } = await supabase
          .from('site_update_exclusions')
          .select('component_slug, component_type')
          .eq('site_id', config.site_id);

        const excludedSlugs = new Set(
          (exclusions || []).map(e => `${e.component_type}:${e.component_slug}`)
        );

        const outdatedComponents: any[] = [];

        // 5. Check plugins
        if (config.auto_update_plugins && siteInfo.plugins) {
          const plugins = Array.isArray(siteInfo.plugins) ? siteInfo.plugins : [];
          for (const plugin of plugins) {
            const slug = plugin.slug || plugin.TextDomain;
            const currentVersion = plugin.Version || plugin.version;
            if (!slug || !currentVersion) continue;
            if (slug === OWN_PLUGIN_SLUG || excludedSlugs.has(`plugin:${slug}`)) continue;

            const latest = await checkLatestVersion(slug, 'plugin');
            if (latest && compareVersions(currentVersion, latest) < 0) {
              outdatedComponents.push({
                slug,
                name: plugin.Name || plugin.name || slug,
                type: 'plugin',
                current_version: currentVersion,
                latest_version: latest,
              });
            }
          }
        }

        // 6. Check themes
        if (config.auto_update_themes && siteInfo.themes) {
          const themes = Array.isArray(siteInfo.themes) ? siteInfo.themes : [];
          for (const theme of themes) {
            const slug = theme.slug || theme.Stylesheet || theme.stylesheet;
            const currentVersion = theme.Version || theme.version;
            if (!slug || !currentVersion) continue;
            if (excludedSlugs.has(`theme:${slug}`)) continue;

            const latest = await checkLatestVersion(slug, 'theme');
            if (latest && compareVersions(currentVersion, latest) < 0) {
              outdatedComponents.push({
                slug,
                name: theme.Name || theme.name || slug,
                type: 'theme',
                current_version: currentVersion,
                latest_version: latest,
              });
            }
          }
        }

        // 7. If outdated components found, push update to plugin
        if (outdatedComponents.length > 0) {
          console.log(`[auto-update-check] ${site.domain}: ${outdatedComponents.length} outdated components found, triggering update`);

          // Tokens del sitio, primero el que el plugin presenta en su heartbeat.
          const channelTokens = await listChannelTokens(supabase, config.site_id).catch(() => [] as string[]);

          if (channelTokens.length === 0) {
            console.log(`[auto-update-check] No active token for ${site.domain}, skipping push`);
            results.push({ domain: site.domain, status: 'no_token', outdated: outdatedComponents.length });
            continue;
          }

          // Get exclusions for the payload
          const pushPayload = {
            action: 'push_trigger_update',
            timestamp: new Date().toISOString(),
            components: outdatedComponents.map(c => ({
              slug: c.slug,
              type: c.type,
              name: c.name,
              current_version: c.current_version,
              latest_version: c.latest_version,
            })),
            update_all: false,
            initial_scan: false,
            exclusions: exclusions || [],
          };

          try {
            // Canal endurecido (sin redirects, con timeout, sin destinos
            // privados y sin caer a http:// en claro salvo el flag explícito).
            // Solo se prueba otro token si el plugin rechaza el token: en ese
            // caso no ha lanzado ninguna actualización.
            const { result: wpResult } = await sendWithChannelTokens(channelTokens, (channelToken) =>
              postToWordPressRest(site.domain, '/siem-wordpress/v1/receive-mitigation', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-siemwp-token': channelToken,
                  'x-site-id': config.site_id,
                },
                body: JSON.stringify(pushPayload),
              }, {
                timeoutMs: WORDPRESS_PUSH_TIMEOUT_MS,
                allowInsecureHttpFallback: Deno.env.get('ALLOW_INSECURE_WP_HTTP_FALLBACK') === 'true',
                logPrefix: '[auto-update-check]',
              }));

            const responseOk = wpResult.ok;

            results.push({
              domain: site.domain,
              status: responseOk ? 'triggered' : 'wp_error',
              outdated: outdatedComponents.length,
              wp_status: wpResult.status,
            });

            if (responseOk) {
              totalUpdatesTriggered += outdatedComponents.length;
              console.log(`[auto-update-check] ✅ ${site.domain}: update triggered for ${outdatedComponents.length} components`);
            } else {
              console.error(`[auto-update-check] ❌ ${site.domain}: WordPress push failed (${wpResult.error?.kind} ${wpResult.status ?? ''}): ${wpResult.error?.message ?? ''}`);
            }
          } catch (pushErr: any) {
            console.error(`[auto-update-check] ❌ ${site.domain}: push failed: ${pushErr.message}`);
            results.push({ domain: site.domain, status: 'push_failed' });
          }
        } else {
          results.push({ domain: site.domain, status: 'up_to_date' });
        }
      } catch (siteErr: any) {
        console.error(`[auto-update-check] Error processing ${site.domain}: ${siteErr.message}`);
        results.push({ domain: site.domain, status: 'error' });
      }
    }

    // 8. Log activity
    await supabase.from('system_activity_log').insert({
      activity_type: 'auto_update_check',
      description: `Automatic check: ${activeSites.length} sites, ${totalUpdatesTriggered} updates sent`,
      metadata: {
        sites_checked: activeSites.length,
        updates_triggered: totalUpdatesTriggered,
        results,
        executed_at: new Date().toISOString(),
      },
    });

    console.log(`[auto-update-check] Done. ${activeSites.length} sites checked, ${totalUpdatesTriggered} updates triggered`);

    return new Response(JSON.stringify({
      success: true,
      sites_checked: activeSites.length,
      updates_triggered: totalUpdatesTriggered,
      results,
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch (error: any) {
    console.error('[auto-update-check] Fatal error:', error.message);
    return new Response(JSON.stringify({ success: false, error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
