import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { buildSafeWordPressBase, postToWordPressRest, resetPairingSyncMarkers } from '../_shared/wordpress-push.ts';
import {
  isRestBlockedBySite,
  listChannelTokens,
  markChannelTokenSeen,
  restBlockedMessage,
  sendWithChannelTokens,
} from '../_shared/channel-token.ts';
import { canonicalizeIPAddressList } from '../../../src/utils/ipAddress.ts';
import { normalizeIPTarget, deduplicateIPTargetRecords, acknowledgesBlockTargets } from '../../../src/utils/ipTarget.ts';
import { parseBlockDuration, blockExpiration } from '../../../src/utils/blockDuration.ts';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';
import { targetOverlapsCloudflare } from '../../../src/utils/cloudflareRanges.ts';
import { buildIpTrustPayload, buildLastRulesPush, CLOUDFLARE_CONFIRMED_REASON_TAG, type LastRulesPush } from '../_shared/proxy-detection.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-internal-mitigation-secret, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

const validActions = [
  'push_rules',
  'push_mitigation_rules',
  'push_block',
  'push_unblock',
  'push_whitelist_add',
  'push_whitelist_remove',
  'push_full_config',
  'remote_disconnect',
  'remote_reactivate',
  'push_hardening',
  'push_auto_update',
  'push_trigger_update',
  'quarantine_restore_file',
  'quarantine_delete_file',
];

const WORDPRESS_PUSH_TIMEOUT_MS = 15000;
const quarantineActions = new Set(['quarantine_restore_file', 'quarantine_delete_file']);

type QuarantineAlertContext = {
  eventUuid: string;
  details: Record<string, any>;
  originalPath: string;
  quarantinePath: string;
  fileSha256: string;
  fileMd5: string;
  filename: string;
  mitigationStatus: string;
};

function jsonResponse(data: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// buildSafeWordPressUrl y el fetch endurecido viven en _shared/wordpress-push.ts,
// compartidos con heartbeat.

async function authenticateCaller(supabase: any, req: Request) {
  const authHeader = req.headers.get('authorization');
  if (!authHeader) {
    return { context: null, response: jsonResponse({ success: false, error: 'Missing authorization' }, 401) };
  }

  const jwt = authHeader.replace(/^Bearer\s+/i, '');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const isInternalCall = serviceRoleKey.length > 0 && jwt === serviceRoleKey;

  if (isInternalCall) {
    const expectedSecret = Deno.env.get('PUSH_MITIGATION_INTERNAL_SECRET') ?? '';
    if (!expectedSecret) {
      console.error('[push-mitigation] Internal mitigation secret is not configured');
      return { context: null, response: jsonResponse({ success: false, error: 'Unauthorized' }, 401) };
    }

    const providedSecret = req.headers.get('x-internal-mitigation-secret') ?? '';
    if (providedSecret !== expectedSecret) {
      return { context: null, response: jsonResponse({ success: false, error: 'Unauthorized' }, 401) };
    }

    return { context: { type: 'internal' }, response: null };
  }

  const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req, jwt);
  if (authError || !user) {
    return { context: null, response: jsonResponse({ success: false, error: 'Unauthorized' }, 401) };
  }

  return { context: { type: 'user', userId: user.id }, response: null };
}

async function authorizeUserForSite(supabase: any, userId: string, site: any) {
  const userIds = Array.from(new Set([site.user_id, userId].filter(Boolean)));
  const { data: profiles, error: profilesError } = await supabase
    .from('profiles')
    .select('user_id, organization_id')
    .in('user_id', userIds);

  if (profilesError) {
    console.error('[push-mitigation] Profile lookup failed:', profilesError.message);
    return { authorized: false, response: jsonResponse({ success: false, error: 'Internal server error' }, 500) };
  }

  const ownerProfile = profiles?.find((profile: any) => profile.user_id === site.user_id);
  const callerProfile = profiles?.find((profile: any) => profile.user_id === userId);

  if (!ownerProfile?.organization_id) {
    return { authorized: false, response: jsonResponse({ success: false, error: 'Site not found' }, 404) };
  }

  if (site.user_id === userId) {
    return { authorized: true, response: null };
  }

  if (!callerProfile?.organization_id || callerProfile.organization_id !== ownerProfile.organization_id) {
    return { authorized: false, response: jsonResponse({ success: false, error: 'Site not found' }, 404) };
  }

  const { data: roles, error: rolesError } = await supabase
    .from('user_roles')
    .select('role')
    .eq('user_id', userId);

  if (rolesError) {
    console.error('[push-mitigation] Role lookup failed:', rolesError.message);
    return { authorized: false, response: jsonResponse({ success: false, error: 'Internal server error' }, 500) };
  }

  const roleNames = (roles || []).map((role: any) => role.role);
  if (!roleNames.includes('admin') && !roleNames.includes('siem_manager')) {
    return { authorized: false, response: jsonResponse({ success: false, error: 'Forbidden' }, 403) };
  }

  return { authorized: true, response: null };
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function buildQuarantineAlertContext(alertRecord: any): QuarantineAlertContext {
  const details = asRecord(alertRecord?.details);
  const mitigation = asRecord(details.mitigation);
  const hashes = asRecord(details.hashes);
  const originalPath = firstString(
    mitigation.original_path,
    details.original_path,
    details.file_path,
    details.absolute_path,
    details.full_path,
  );
  const quarantinePath = firstString(
    mitigation.quarantine_path,
    details.quarantine_path,
  );

  return {
    eventUuid: firstString(alertRecord?.event_uuid),
    details,
    originalPath,
    quarantinePath,
    fileSha256: firstString(details.file_sha256, details.sha256, details.hash, hashes.sha256),
    fileMd5: firstString(details.file_md5, details.md5, hashes.md5),
    filename: firstString(details.filename, details.file_name),
    mitigationStatus: firstString(details.mitigation_status, mitigation.status),
  };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
  }

  // Declarado fuera del try para que el catch general también pueda revertir la
  // pre-activación de remote_reactivate: ningún camino de salida puede dejar el
  // estado a medias.
  let rollbackReactivation: (() => Promise<void>) | null = null;

  try {
    let body: any = null;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400);
    }

    const { site_id, action, payload } = body;

    if (!site_id || typeof site_id !== 'string' || !action || typeof action !== 'string') {
      return jsonResponse({ success: false, error: 'Missing site_id or action' }, 400);
    }

    if (!validActions.includes(action)) {
      return jsonResponse({ success: false, error: `Invalid action: ${action}` }, 400);
    }

    const canonicalAction = action === 'push_mitigation_rules' ? 'push_rules' : action;
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const { context, response: authResponse } = await authenticateCaller(supabase, req);
    if (authResponse || !context) {
      return authResponse || jsonResponse({ success: false, error: 'Unauthorized' }, 401);
    }

    // status/inactive_reason/unpaired_at/unpair_reason se leen para poder revertir
    // la pre-activación de remote_reactivate si el WordPress no responde.
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, domain, user_id, status, inactive_reason, unpaired_at, unpair_reason, last_heartbeat, plugin_version')
      .eq('id', site_id)
      .maybeSingle();

    if (siteError || !site) {
      return jsonResponse({ success: false, error: 'Site not found' }, 404);
    }

    if (context.type === 'user') {
      const { authorized, response: authzResponse } = await authorizeUserForSite(supabase, context.userId, site);
      if (!authorized) {
        return authzResponse || jsonResponse({ success: false, error: 'Forbidden' }, 403);
      }
    } else {
      console.log('[push-mitigation] Internal service-role call accepted', { siteId: site_id, action: canonicalAction });
    }

    // Tokens vigentes del sitio, primero el que el plugin presenta en su
    // heartbeat (last_seen_at). Con varios vigentes, "el más nuevo" no tiene por
    // qué ser el que guarda el plugin.
    let channelTokens: string[] = [];
    let tokenLookupFailed = false;
    try {
      channelTokens = await listChannelTokens(supabase, site_id);
    } catch (tokenLookupError) {
      tokenLookupFailed = true;
      console.error('[push-mitigation] Token lookup failed:', tokenLookupError instanceof Error ? tokenLookupError.message : tokenLookupError);
    }

    if (tokenLookupFailed || channelTokens.length === 0) {
      return jsonResponse({ success: false, error: 'Plugin is not paired or token is unavailable. Re-pair the plugin.' }, 409);
    }

    if (!buildSafeWordPressBase(site.domain)) {
      return jsonResponse({ success: false, error: 'Invalid site domain for WordPress push' }, 400);
    }

    console.log('[push-mitigation] Authorized WordPress push', { siteId: site_id, action: canonicalAction });

    let quarantineAlertContext: QuarantineAlertContext | null = null;
    if (quarantineActions.has(canonicalAction)) {
      const eventUuid = typeof payload?.event_uuid === 'string' ? payload.event_uuid.trim() : '';
      if (!eventUuid) {
        return jsonResponse({ success: false, error: 'Missing quarantine alert id' }, 400);
      }

      const { data: quarantineAlert, error: quarantineAlertError } = await supabase
        .from('alerts')
        .select('event_uuid, event_type, details')
        .eq('site_id', site_id)
        .eq('event_uuid', eventUuid)
        .maybeSingle();

      if (quarantineAlertError) {
        console.error('[push-mitigation] Failed to load quarantine alert:', quarantineAlertError.message);
        return jsonResponse({ success: false, error: 'Could not load alert evidence' }, 500);
      }

      if (!quarantineAlert) {
        return jsonResponse({ success: false, error: 'Alert not found' }, 404);
      }

      if (quarantineAlert.event_type !== 'php_file_uploaded') {
        return jsonResponse({ success: false, error: 'Quarantine actions are only available for PHP upload alerts' }, 400);
      }

      quarantineAlertContext = buildQuarantineAlertContext(quarantineAlert);
      const status = quarantineAlertContext.mitigationStatus;
      if (canonicalAction === 'quarantine_restore_file') {
        if (!quarantineAlertContext.originalPath || !quarantineAlertContext.quarantinePath) {
          return jsonResponse({ success: false, error: 'Stored alert evidence is missing quarantine restore paths' }, 400);
        }
        if (status && status !== 'quarantined') {
          return jsonResponse({ success: false, error: 'This file is not currently marked as quarantined' }, 409);
        }
      }

      if (canonicalAction === 'quarantine_delete_file' && !quarantineAlertContext.quarantinePath && !quarantineAlertContext.originalPath) {
        return jsonResponse({ success: false, error: 'Stored alert evidence is missing file paths' }, 400);
      }
    }

    // Build the push payload
    const pushPayload: Record<string, any> = {
      action: canonicalAction,
      timestamp: new Date().toISOString(),
    };

    // For push_hardening, pass settings directly
    if (canonicalAction === 'push_hardening') {
      pushPayload.settings = payload?.settings || {};
    } else if (canonicalAction === 'push_auto_update') {
      pushPayload.auto_update_plugins = payload?.auto_update_plugins ?? false;
      pushPayload.auto_update_themes = payload?.auto_update_themes ?? false;
      // Include exclusions from DB so plugin skips excluded components
      const { data: exclusions } = await supabase
        .from('site_update_exclusions')
        .select('component_slug, component_type')
        .eq('site_id', site_id);
      pushPayload.exclusions = exclusions || [];
    } else if (canonicalAction === 'push_trigger_update') {
      pushPayload.components = payload?.components || [];
      pushPayload.update_all = payload?.update_all ?? false;
      pushPayload.initial_scan = payload?.initial_scan ?? false;
      // Pass component_type filter if provided (e.g. 'plugin' or 'theme')
      if (payload?.component_type) {
        pushPayload.component_type = payload.component_type;
      }
      // Include exclusions from DB
      const { data: exclusions } = await supabase
        .from('site_update_exclusions')
        .select('component_slug, component_type')
        .eq('site_id', site_id);
      pushPayload.exclusions = exclusions || [];
    } else {
      Object.assign(pushPayload, payload);
    }

    if (quarantineActions.has(canonicalAction) && quarantineAlertContext) {
      pushPayload.event_uuid = quarantineAlertContext.eventUuid;
      pushPayload.original_path = quarantineAlertContext.originalPath;
      pushPayload.quarantine_path = quarantineAlertContext.quarantinePath;
      pushPayload.file_sha256 = quarantineAlertContext.fileSha256;
      pushPayload.file_md5 = quarantineAlertContext.fileMd5;
      pushPayload.filename = quarantineAlertContext.filename;
    }

    if (canonicalAction === 'push_block') {
      try {
        const ip = normalizeIPTarget(payload?.ip_address || payload?.ip || '');
        if (!ip) return jsonResponse({ success: false, error: 'Invalid IP address' }, 400);
        const duration = parseBlockDuration(payload?.duration, payload?.customMinutes);
        pushPayload.ip = ip;
        pushPayload.duration = duration.duration;
        pushPayload.expires_at = blockExpiration(duration.duration, undefined, payload?.expires_at, payload?.blocked_at);
      } catch { return jsonResponse({ success: false, error: 'Invalid block duration' }, 400); }

      // A person blocking a Cloudflare edge would cut every visitor of a site
      // behind Cloudflare: require an explicit confirmation. Internal calls
      // (auto-mitigation) are guarded upstream.
      delete pushPayload.confirm_cloudflare;
      if (context.type === 'user' && targetOverlapsCloudflare(pushPayload.ip)) {
        if (payload?.confirm_cloudflare !== true) {
          return jsonResponse({
            success: false,
            error: 'cloudflare_edge_ip',
            error_code: 'cloudflare_edge_ip',
            message: 'This address belongs to Cloudflare. On a site behind Cloudflare, blocking it can block every visitor. Confirm to block it anyway.',
          }, 409);
        }
        const reason = typeof pushPayload.reason === 'string' ? pushPayload.reason : 'SIEM block';
        if (!reason.includes(CLOUDFLARE_CONFIRMED_REASON_TAG)) pushPayload.reason = `${CLOUDFLARE_CONFIRMED_REASON_TAG} ${reason}`;
      }
    }

    // For push_rules and push_full_config, load current config from DB
    if (canonicalAction === 'push_rules' || canonicalAction === 'push_full_config') {
      const { data: configs } = await supabase
        .from('site_configurations')
        .select('config_key, config_value, updated_at')
        .eq('site_id', site_id)
        .in('config_key', ['mitigation_rules', 'ip_whitelist', 'siemwp_blacklist_settings', 'ip_trust']);

      const configMap = configs?.reduce((acc: Record<string, any>, c: any) => {
        acc[c.config_key] = c.config_value;
        return acc;
      }, {}) || {};

      pushPayload.mitigation_rules = configMap['mitigation_rules'] || [];
      pushPayload.whitelist = canonicalizeIPAddressList(configMap['ip_whitelist'] || []);

      // Real-visitor-IP setting for plugin >= 1.4.7 (1.4.6 ignores the key).
      // Revision and site_id come from the server, never from the caller's
      // payload; without a valid stored row the key is omitted (= keep).
      delete pushPayload.ip_trust;
      const ipTrustRow = configs?.find((c: any) => c.config_key === 'ip_trust');
      const ipTrust = ipTrustRow ? buildIpTrustPayload(site_id, ipTrustRow.config_value, ipTrustRow.updated_at) : null;
      if (ipTrust) pushPayload.ip_trust = ipTrust;

      // Also include SIEM blocked IPs
      const { data: blockedIPs } = await supabase
        .from('blocked_ips')
        .select('ip_address, reason, expires_at, block_duration')
        .eq('site_id', site_id)
        .eq('is_active', true);

      pushPayload.blocked_ips = deduplicateIPTargetRecords(blockedIPs || []).map((ip: any) => ({
        ip_address: String(ip.ip_address),
        reason: ip.reason,
        expires_at: ip.expires_at,
        duration: ip.block_duration,
        permanent: !ip.expires_at,
      }));
    }

    // ── Reactivación remota: limpiar el estado ANTES de llamar al WordPress ──
    //
    // Al reactivarse, el plugin envía un heartbeat SÍNCRONO, y /heartbeat rechaza
    // con 401 a un sitio que siga en inactive/plugin_disconnected. Por eso la
    // fila se activa primero: así ese latido ya encuentra el sitio activo. Y el
    // trigger de cuota SQ001 dispara aquí, ANTES de tocar la web, en vez de dejar
    // el plugin reactivado y el panel en 409.
    if (canonicalAction === 'remote_reactivate') {
      const reactivationStartedAt = new Date().toISOString();

      const { error: preActivateError } = await supabase
        .from('sites')
        .update({
          status: 'active',
          inactive_reason: null,
          // unpaired_at alimenta el guard anti-resurrección de redeem_pairing: si
          // no se limpia, un re-emparejamiento posterior con un linking token
          // legítimo sería rechazado.
          unpaired_at: null,
          unpair_reason: null,
          updated_at: reactivationStartedAt,
        })
        .eq('id', site_id);

      if (preActivateError) {
        console.error('[push-mitigation] Pre-activation rejected:', preActivateError.message);
        const isQuota = (preActivateError as { code?: string }).code === 'SQ001';
        return jsonResponse({
          success: false,
          action,
          reactivation_pending: true,
          quota_exceeded: isQuota,
          error: isQuota
            ? 'The domain limit configured for this installation has been reached. Deactivate a domain and try again. WordPress was not changed.'
            : 'The domain could not be marked as active. Try again in a few seconds.',
        }, 409);
      }

      // El plugin borró hardening y blocklist al desconectarse. Reseteando los
      // marcadores ANTES del push, el heartbeat síncrono que llega durante esta
      // misma llamada ya re-empuja la configuración; si se hiciera después,
      // habría que esperar al siguiente ciclo de 6 h.
      await resetPairingSyncMarkers(supabase, site_id, 'remote_reactivate');

      rollbackReactivation = async () => {
        const { data: fresh } = await supabase
          .from('sites')
          .select('status, last_heartbeat')
          .eq('id', site_id)
          .maybeSingle();

        // Otro operador ya cambió el estado, o el plugin confirmó con un
        // heartbeat posterior a nuestra activación: no deshacer nada.
        if (!fresh || fresh.status !== 'active') return;
        // Comparar como instantes, no como cadenas: PostgREST devuelve
        // '…+00:00' y toISOString() produce '…Z', que ordenan distinto.
        if (fresh.last_heartbeat && Date.parse(fresh.last_heartbeat) > Date.parse(reactivationStartedAt)) return;

        await supabase
          .from('sites')
          .update({
            status: site.status,
            inactive_reason: site.inactive_reason,
            unpaired_at: site.unpaired_at,
            unpair_reason: site.unpair_reason,
            updated_at: new Date().toISOString(),
          })
          .eq('id', site_id)
          .eq('status', 'active');
      };
    }

    // Call WordPress. Prueba /wp-json/ y, si esa ruta no existe (permalinks
    // simples: WordPress sirve la portada con 200), reintenta con ?rest_route=.
    //
    // Solo si el plugin de SIEM WordPress rechaza el TOKEN (401 rest_forbidden: su
    // permission_callback dijo no y no ejecutó nada) se prueba el siguiente
    // token vigente del sitio, como mucho MAX_CHANNEL_TOKEN_ATTEMPTS en total.
    // Cualquier otra respuesta (éxito, 5xx, red, otro plugin bloqueando la REST)
    // corta: nunca se repite una acción que el WordPress pudo haber aplicado.
    const sendPush = (channelToken: string) => postToWordPressRest(site.domain, '/siem-wordpress/v1/receive-mitigation', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-siemwp-token': channelToken,
        'x-site-id': site_id,
      },
      body: JSON.stringify(pushPayload),
    }, {
      timeoutMs: WORDPRESS_PUSH_TIMEOUT_MS,
      allowInsecureHttpFallback: Deno.env.get('ALLOW_INSECURE_WP_HTTP_FALLBACK') === 'true',
      logPrefix: '[push-mitigation]',
    });

    // Receipt of the last rules push, only for display ("Último envío aplicado").
    // Best-effort: a failed write never changes the push result.
    const isRulesPush = canonicalAction === 'push_rules' || canonicalAction === 'push_full_config';
    const recordRulesPush = async (success: boolean, wpData: unknown): Promise<LastRulesPush | null> => {
      if (!isRulesPush) return null;
      const receipt = buildLastRulesPush({
        wpData,
        success,
        pluginVersion: site.plugin_version,
        rulesCount: Array.isArray(pushPayload.mitigation_rules) ? pushPayload.mitigation_rules.length : 0,
      });
      try {
        const { error } = await supabase.from('site_configurations').upsert({
          site_id, config_key: 'last_rules_push', config_value: receipt, updated_at: receipt.pushed_at,
        }, { onConflict: 'site_id,config_key' });
        if (error) console.warn('[push-mitigation] last_rules_push not saved:', error.message);
      } catch (error) {
        console.warn('[push-mitigation] last_rules_push not saved:', error instanceof Error ? error.message : error);
      }
      return receipt;
    };

    const { result: pushResult, acceptedToken } = await sendWithChannelTokens(channelTokens, sendPush, (attempt, total) => {
      console.warn('[push-mitigation] WordPress rejected the channel token; trying another valid token of the site', {
        siteId: site_id, action: canonicalAction, attempt, of: total,
      });
    });
    // El plugin aceptó este token: que las siguientes llamadas lo usen primero.
    if (acceptedToken) await markChannelTokenSeen(supabase, acceptedToken, 0);

    // After sending remote_disconnect, revoke all tokens for this site
    if (canonicalAction === 'remote_disconnect') {
      console.log(`[push-mitigation] Revoking all tokens for site ${site_id} after remote_disconnect`);
      const { error: revokeError } = await supabase
        .from('site_tokens')
        .update({ expires_at: new Date().toISOString() })
        .eq('site_id', site_id);
      
      if (revokeError) {
        console.error(`[push-mitigation] Failed to revoke tokens:`, revokeError);
      } else {
        console.log(`[push-mitigation] ✅ All tokens revoked for site ${site_id}`);
      }

      // El plugin acaba de ejecutar shutdown_managed_protections(): lo que Core
      // creía sincronizado ya no está en la web. Si vuelve a emparejarse, hay
      // que re-empujarlo.
      await resetPairingSyncMarkers(supabase, site_id, 'remote_disconnect');
    }

    if (!pushResult.ok) {
      // Cubre también el 409 'no_pairing' del plugin (perdió siemwp_config):
      // sin este rollback la fila quedaría 'active' con el plugin desemparejado.
      await rollbackReactivation?.();
      console.error('[push-mitigation] WordPress push failed', {
        siteId: site_id, action: canonicalAction, kind: pushResult.error.kind, status: pushResult.status,
      });

      const status = pushResult.error.kind === 'timeout'
        ? 504
        : (pushResult.status && pushResult.status < 500 ? pushResult.status : 502);

      // Otro plugin/regla de seguridad del WordPress corta la REST API antes de
      // llegar a SIEM WordPress: no es un problema de token y reintentar no lo arregla.
      const restBlocked = isRestBlockedBySite(pushResult.status, pushResult.data);
      await recordRulesPush(false, pushResult.data);

      return jsonResponse({
        success: false,
        action,
        error: restBlocked
          ? restBlockedMessage(pushResult.data)
          : pushResult.status === 401
            ? 'Invalid token or site_id in WordPress'
            : pushResult.error.message,
        error_kind: restBlocked ? 'rest_blocked_by_site' : pushResult.error.kind,
        status_code: pushResult.status,
        wordpress_response: pushResult.data,
      }, status);
    }

    const wpData: any = pushResult.data;
    console.log('[push-mitigation] WordPress response:', JSON.stringify(wpData));

    if (quarantineActions.has(canonicalAction) && wpData?.success && quarantineAlertContext) {
      const previousDetails = quarantineAlertContext.details;
      const previousManagement = asRecord(previousDetails.quarantine_management);
      const previousHistory = Array.isArray(previousManagement.history) ? previousManagement.history : [];
      const now = new Date().toISOString();
      const nextStatus = canonicalAction === 'quarantine_restore_file' ? 'restored' : 'deleted';
      const nextAction = canonicalAction === 'quarantine_restore_file' ? 'restore_file' : 'delete_file';
      const nextDetails = {
        ...previousDetails,
        mitigation_status: nextStatus,
        mitigation_action: nextAction,
        quarantine_management: {
          ...previousManagement,
          action: nextAction,
          status: nextStatus,
          updated_at: now,
          wordpress_result: wpData,
          history: [
            ...previousHistory,
            {
              action: nextAction,
              status: nextStatus,
              updated_at: now,
              wordpress_result: wpData,
            },
          ].slice(-10),
        },
      };

      const { error: updateAlertError } = await supabase
        .from('alerts')
        .update({
          details: nextDetails,
          last_seen_at: now,
        })
        .eq('site_id', site_id)
        .eq('event_uuid', quarantineAlertContext.eventUuid);

      if (updateAlertError) {
        console.error('[push-mitigation] Failed to update quarantine alert details:', updateAlertError.message);
      }
    }

    if (canonicalAction === 'remote_reactivate') {
      // El sitio ya quedó activo en la pre-activación. `heartbeat_sent` pasa a
      // ser informativo: que el latido inmediato del plugin no saliera (red
      // saliente lenta, un 401 de una versión antigua) no invalida la
      // reactivación — el cron del plugin confirmará en el siguiente ciclo, y si
      // no lo hace, check-heartbeat-timeouts lo devolverá a inactivo.
      const now = new Date().toISOString();

      await supabase
        .from('alerts')
        .update({
          status: 'resolved',
          resolved_at: now,
          last_seen_at: now,
          resolution_type: 'heartbeat_recovery',
          resolution_note: 'Auto-resolved: remote reactivation from the panel.',
        })
        .eq('site_id', site_id)
        .in('event_type', ['heartbeat_lost', 'plugin_disconnected', 'plugin_deactivated_by_user'])
        .in('status', ['open', 'acknowledged']);

      return jsonResponse({
        success: true,
        action,
        wordpress_response: wpData,
        heartbeat_pending: wpData?.heartbeat_sent === false,
        pushed_at: now,
      }, 200);
    }

    // HTTP 200 no es éxito: el plugin puede responder 200 con success:false
    // (p. ej. push_trigger_update cuando todas las actualizaciones fallan).
    if (wpData && typeof wpData === 'object' && wpData.success === false) {
      console.warn('[push-mitigation] WordPress reported failure with HTTP 200', { siteId: site_id, action: canonicalAction });
      await recordRulesPush(false, wpData);
      return jsonResponse({
        success: false,
        action,
        error: typeof wpData.message === 'string' && wpData.message
          ? wpData.message
          : 'WordPress accepted the request but could not complete the action.',
        wordpress_response: wpData,
        pushed_at: new Date().toISOString(),
      }, 422);
    }

    if (canonicalAction === 'push_block' || canonicalAction === 'push_full_config' || canonicalAction === 'push_rules') {
      const addresses = canonicalAction === 'push_block' ? [pushPayload.ip] : (pushPayload.blocked_ips || []).map((block: any) => block.ip_address);
      if (!acknowledgesBlockTargets(addresses, wpData)) {
        await recordRulesPush(false, wpData);
        return jsonResponse({ success: false, error: 'WordPress did not confirm persistence of these targets. CIDR ranges require a compatible plugin.' }, 502);
      }
      if (addresses.length) {
        const { error: confirmedError } = await supabase.from('blocked_ips').update({ sync_status: 'applied' })
          .eq('site_id', site_id).eq('is_active', true).in('ip_address', addresses);
        if (confirmedError) return jsonResponse({ success: false, error: 'WordPress applied the block; confirmation could not be saved' }, 500);
      }
    }

    const lastRulesPush = await recordRulesPush(true, wpData);

    return new Response(JSON.stringify({
      success: true,
      action,
      wordpress_response: wpData,
      pushed_at: new Date().toISOString(),
      ...(lastRulesPush ? { last_rules_push: lastRulesPush } : {}),
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch (error: any) {
    const isTimeout = error?.name === 'AbortError';
    console.error('[push-mitigation] Error', { name: error?.name || 'Error', timeout: isTimeout });
    return jsonResponse({
      success: false,
      error: isTimeout ? 'WordPress did not respond in time. Check that the site is reachable or pair the plugin again.' : 'Internal server error',
    }, isTimeout ? 504 : 500);
  }
});
