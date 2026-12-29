import { normalizeIPAddress } from '../../../src/utils/ipAddress.ts';
import { effectiveWhitelistForSite } from '../_shared/organization-whitelist.ts';
import { parseBlockDuration, blockExpiration, countWindowMinutes } from '../../../src/utils/blockDuration.ts';
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import { pickChannelToken } from '../_shared/channel-token.ts';
import { getEventTypeAliases } from '../_shared/siemwp-utils.ts';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';
import { isCloudflareIP } from '../../../src/utils/cloudflareRanges.ts';
import { isMarkedBehindCloudflare } from '../_shared/proxy-detection.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface MitigationRule {
  alertType: string;
  enabled: boolean;
  threshold: number;
  duration: string;
  customMinutes?: number;
  countWindowMinutes?: number;
  minSeverity: string;
}

interface AnalysisResult {
  alertType: string;
  count: number;
  shouldTrigger: boolean;
  threshold: number;
  topIP: string | null;
  siteId: string;
}

const SEVERITY_LEVELS = ['info', 'low', 'medium', 'high', 'critical'];

function normalizeIp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function getAlertIp(alert: any): string | null {
  return normalizeIp(
    alert?.source?.ip ||
    alert?.source?.ip_address ||
    alert?.source_ip ||
    alert?.details?.ip_address ||
    alert?.details?.ip ||
    alert?.details?.source_ip ||
    alert?.details?.attacker_ip
  );
}

// Empuja un bloqueo de IP al plugin de un sitio concreto (best-effort).
async function pushBlockToSite(
  supabase: any,
  siteId: string,
  ip: string,
  duration: string,
  reason: string,
  expiresAt: string | null,
) {
  try {
    const { data, error } = await supabase.functions.invoke('push-mitigation', {
      body: {
        site_id: siteId,
        action: 'push_block',
        payload: { ip_address: ip, duration, reason, expires_at: expiresAt },
      },
      headers: {
        'Authorization': `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
        'x-internal-mitigation-secret': Deno.env.get('PUSH_MITIGATION_INTERNAL_SECRET') ?? '',
      },
    });
    return !error && data?.success === true;
  } catch (err: any) {
    console.error(`[AUTO-MITIGATION] ❌ Failed to push block to origin site ${siteId}:`, err?.message);
    return false;
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  );

  try {
    const authorization = req.headers.get('Authorization') || '';
    if (!authorization.startsWith('Bearer ')) return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401, headers: corsHeaders });
    const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req, authorization.slice(7));
    if (authError || !user) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: corsHeaders });
    const { site_id } = await req.json();

    if (!site_id) {
      return new Response(
        JSON.stringify({ error: 'Site ID required' }),
        { status: 400, headers: corsHeaders }
      );
    }

    const caller = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', { global: { headers: { Authorization: authorization } } });
    const { data: authorizedSite, error: siteError } = await caller.from('sites').select('id').eq('id', site_id).maybeSingle();
    if (siteError || !authorizedSite) return new Response(JSON.stringify({ error: 'Site not found or unauthorized' }), { status: 403, headers: corsHeaders });

    console.log(`[AUTO-MITIGATION] Starting analysis for site: ${site_id}`);

    const { data: configData } = await supabase
      .from('site_configurations')
      .select('config_value')
      .eq('site_id', site_id)
      .eq('config_key', 'mitigation_rules')
      .single();

    const rules: MitigationRule[] = configData?.config_value || [];
    const enabledRules = rules.filter(r => r.enabled);

    if (enabledRules.length === 0) {
      return new Response(
        JSON.stringify({ message: 'No enabled mitigation rules', triggered: [] }),
        { status: 200, headers: corsHeaders }
      );
    }

    const analysis: AnalysisResult[] = [];
    const trustedIPs = new Set(await effectiveWhitelistForSite(supabase, site_id));
    // On a site behind Cloudflare an edge address stands for many visitors:
    // never count it towards a block.
    const { data: detectionRow } = await supabase
      .from('site_configurations')
      .select('config_value')
      .eq('site_id', site_id)
      .eq('config_key', 'cloudflare_detection')
      .maybeSingle();
    const behindCloudflare = isMarkedBehindCloudflare(detectionRow?.config_value);
    const triggeredMitigations: any[] = [];

    for (const rule of enabledRules) {
      const windowMinutes = countWindowMinutes(rule);
      const duration = parseBlockDuration(rule.duration, rule.customMinutes).duration;
      const since = new Date(Date.now() - windowMinutes * 60000).toISOString();
      // Local detection counts matching events regardless of their investigation status.
      const { data: recentAlerts, error: alertsError } = await supabase.from('alerts')
        .select('event_uuid, event_type, severity, source, details, occurred_at')
        .eq('site_id', site_id).gte('occurred_at', since);
      if (alertsError) throw alertsError;

      // El tipo de la regla es canónico; las alertas se guardan con el event_type
      // crudo de la ingesta (p. ej. rule 'brute_force' vs alert 'brute_force_attack').
      // Sin expandir a los alias, el conteo daba 0 y no se disparaba nunca.
      const ruleEventTypes = getEventTypeAliases(rule.alertType);
      const alertsOfType = recentAlerts?.filter(alert => {
        const typeMatch = ruleEventTypes.includes(alert.event_type);
        const severityMatch = SEVERITY_LEVELS.indexOf(alert.severity) >=
                             SEVERITY_LEVELS.indexOf(rule.minSeverity);
        return typeMatch && severityMatch;
      }) || [];

      const ipCounts: Record<string, number> = {};
      alertsOfType.forEach(alert => {
        const rawIP = getAlertIp(alert);
        const ip = typeof rawIP === 'string' ? normalizeIPAddress(rawIP) : '';
        if (ip && !trustedIPs.has(ip) && !(behindCloudflare && isCloudflareIP(ip))) {
          ipCounts[ip] = (ipCounts[ip] || 0) + 1;
        }
      });

      const [topIP, topIPCount = 0] = Object.entries(ipCounts).sort((a, b) => b[1] - a[1])[0] || [];
      const count = topIPCount || 0;
      const shouldTrigger = count >= rule.threshold;

      analysis.push({
        alertType: rule.alertType,
        count,
        shouldTrigger,
        threshold: rule.threshold,
        topIP,
        siteId: site_id
      });

      if (shouldTrigger && topIP) {
        const { data: existing } = await supabase.from('blocked_ips').select('id, expires_at')
          .eq('site_id', site_id).eq('ip_address', topIP).eq('is_active', true);
        if (existing?.some((b: any) => !b.expires_at || Date.parse(b.expires_at) > Date.now())) continue;
        console.log(`[AUTO-MITIGATION] Triggering mitigation for ${rule.alertType} - IP: ${topIP}`);

        // Solo comprueba que el sitio está emparejado; un sitio puede tener más
        // de un token vigente y es push-mitigation quien elige cuál usar.
        const channelToken = await pickChannelToken(supabase, site_id).catch(() => null);
        const tokenData = channelToken ? { token_hash: channelToken } : null;

        if (tokenData) {
          const mitigationReason = `Automatic mitigation: ${rule.alertType} threshold exceeded (${count}/${rule.threshold})`;

          const blockedAt = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
          const expiresAt = blockExpiration(duration, undefined, undefined, blockedAt);
          const applied = await pushBlockToSite(supabase, site_id, topIP, duration, mitigationReason, expiresAt);
          if (!applied) continue;

          // Fuente única de verdad: mitigation-update con block_type 'automatic' se
          // encarga de registrar el bloqueo, crear la alerta canónica auto_ip_block,
          // resolver las alertas disparadoras (si la org tiene Auto Resoluciones
          // activo) y propagar a otros sitios (cross_site_autoblock). Sin
          // block_type, el bloqueo quedaría etiquetado como '[plugin:manual]'.
          const { data: confirmation, error: mitigationError } = await supabase.functions.invoke('mitigation-update', {
            body: {
              site_id,
              action: 'ip_blocked',
              ip_address: topIP,
              duration,
              reason: mitigationReason,
              blocked_at: blockedAt,
              expires_at: expiresAt,
              applied: true,
              blocked_by: 'auto-mitigation-system',
              block_type: 'automatic',
              source: 'panel_auto_mitigation',
              rule_triggered: {
                alert_type: rule.alertType,
                threshold: rule.threshold,
                countWindowMinutes: windowMinutes,
                duration,
              },
            },
            headers: {
              'x-siemwp-token': tokenData.token_hash
            }
          });

          if (!mitigationError && confirmation?.success === true) {
            triggeredMitigations.push({
              alertType: rule.alertType,
              ip: topIP,
              duration,
              reason: `Threshold exceeded: ${count}/${rule.threshold}`,
              timestamp: new Date().toISOString()
            });

          } else {
            console.error('[AUTO-MITIGATION] Error triggering mitigation:', mitigationError);
          }
        }
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        analysis,
        triggered: triggeredMitigations,
        // La propagación cross-site y la auto-resolución las realiza
        // mitigation-update (block_type 'automatic'); aquí no se contabilizan.
        message: `Analyzed ${enabledRules.length} rules, triggered ${triggeredMitigations.length} mitigations (blocking, auto-resolve and cross-site propagation handled by mitigation-update)`
      }),
      { status: 200, headers: corsHeaders }
    );

  } catch (error) {
    console.error('[AUTO-MITIGATION] Error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: corsHeaders }
    );
  }
});
