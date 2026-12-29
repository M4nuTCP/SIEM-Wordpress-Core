import { parseBlockDuration, blockExpiration } from '../../../src/utils/blockDuration.ts';
import { normalizeIPAddress } from '../../../src/utils/ipAddress.ts';
import { effectiveWhitelistForSite } from '../_shared/organization-whitelist.ts';
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import { notifyIPBlockToSIEM, createCanonicalAlert } from '../_shared/siemwp-utils.ts';
import { validateMitigationUpdate, isValidUUID } from '../_shared/validation.ts';
import { invalidInputError, authenticationError, authorizationError, serverError } from '../_shared/error-handler.ts';
import { isCloudflareIP } from '../../../src/utils/cloudflareRanges.ts';
import {
  isMarkedBehindCloudflare, cloudflareEdgeReason, cloudflareEdgeIgnoredBody, shouldRequestEdgeUnblock,
  cloudflareEdgeAlertKey, CLOUDFLARE_EDGE_REASON_TAG, CLOUDFLARE_EDGE_UNBLOCK_DELAY_MS, CLOUDFLARE_EDGE_UNBLOCK_WINDOW_MS,
} from '../_shared/proxy-detection.ts';

declare const EdgeRuntime: { waitUntil?: (promise: Promise<unknown>) => void } | undefined;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-siemwp-token, x-signature, x-site-id',
};

async function propagateBlockToSelectedSites(
  supabase: any,
  originSiteId: string,
  ip: string,
  duration: string,
  reason: string,
  expiresAt: string | null
) {
  // A Cloudflare edge is never a sensible cross-site target: on any other site
  // behind Cloudflare it would cut every visitor.
  if (isCloudflareIP(ip)) {
    console.log(`[MitigationUpdate] ${ip} is a Cloudflare edge; cross-site propagation skipped`);
    return;
  }
  try {
    // Get user and org from origin site
    const { data: site } = await supabase.from('sites').select('user_id').eq('id', originSiteId).single();
    if (!site?.user_id) return;

    const { data: profile } = await supabase.from('profiles').select('organization_id').eq('user_id', site.user_id).single();
    if (!profile?.organization_id) return;

    // Check cross_site_autoblock setting
    const { data: setting } = await supabase
      .from('organization_settings')
      .select('setting_value')
      .eq('organization_id', profile.organization_id)
      .eq('setting_key', 'cross_site_autoblock')
      .maybeSingle();

    const settingValue = setting?.setting_value;
    if (!settingValue?.enabled) {
      console.log('[MitigationUpdate] Cross-site autoblock not enabled, skipping propagation');
      return;
    }

    // all_sites: propaga a todos los sitios actuales de la org, sin depender de
    // una lista guardada de site_ids.
    let targetSiteIds: string[];
    if (settingValue.all_sites === true) {
      const { data: orgSites } = await supabase
        .from('sites')
        .select('id')
        .eq('organization_id', profile.organization_id);
      targetSiteIds = (orgSites || [])
        .map((s: any) => s.id)
        .filter((id: string) => id !== originSiteId);
    } else {
      const selectedSiteIds: string[] = settingValue.site_ids || [];
      if (!selectedSiteIds.includes(originSiteId)) {
        console.log(`[MitigationUpdate] Origin site ${originSiteId} not in selected sites, skipping`);
        return;
      }
      targetSiteIds = selectedSiteIds.filter((id: string) => id !== originSiteId);
    }
    if (targetSiteIds.length === 0) return;

    console.log(`[MitigationUpdate] Cross-site autoblock: propagating IP ${ip} to ${targetSiteIds.length} sites`);

    const { data: targetSites } = await supabase
      .from('sites')
      .select('id, domain')
      .in('id', targetSiteIds)
      .in('status', ['active', 'pending']);

    if (!targetSites || targetSites.length === 0) return;

    const propagated: any[] = [];

    for (const targetSite of targetSites) {
      if ((await effectiveWhitelistForSite(supabase, targetSite.id)).includes(normalizeIPAddress(ip))) continue;
      // Skip if already blocked
      const { data: existing } = await supabase
        .from('blocked_ips')
        .select('id')
        .eq('site_id', targetSite.id)
        .eq('ip_address', ip)
        .eq('is_active', true)
        .maybeSingle();

      if (existing) {
        console.log(`[MitigationUpdate] IP ${ip} already blocked on ${targetSite.domain}, skipping`);
        continue;
      }

      // Get token for this site
      const { data: tokenData } = await supabase
        .from('site_tokens')
        .select('token_hash')
        .eq('site_id', targetSite.id)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!tokenData) {
        console.log(`[MitigationUpdate] No active token for ${targetSite.domain}, skipping push`);
        continue;
      }

      // Keep the same absolute expiry; retries must not renew the block.
      const { data: pushed, error: pushError } = await supabase.functions.invoke('push-mitigation', {
        body: { site_id: targetSite.id, action: 'push_block', payload: { ip_address: ip, duration, expires_at: expiresAt, reason: `${reason} [Cross-Site Auto-Block]` } },
        headers: {
          Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
          'x-internal-mitigation-secret': Deno.env.get('PUSH_MITIGATION_INTERNAL_SECRET') ?? '',
        },
      });
      if (pushError || pushed?.success !== true) continue;

      // Insert blocked_ips record for this target site
      await supabase.from('blocked_ips').insert({
        site_id: targetSite.id,
        ip_address: ip,
        blocked_by_user_id: site.user_id,
        reason: `${reason} [Cross-Site Auto-Block]`,
        block_duration: duration,
        duration_seconds: (parseBlockDuration(duration).minutes ?? 0) * 60 || null,
        expires_at: expiresAt,
        sync_status: 'applied',
        is_active: !expiresAt || Date.parse(expiresAt) > Date.now(),
      });

      propagated.push({ site_id: targetSite.id, domain: targetSite.domain });
      console.log(`[MitigationUpdate] ✅ Block propagated to ${targetSite.domain}`);
    }

    if (propagated.length > 0) {
      await supabase.from('system_activity_log').insert({
        activity_type: 'cross_site_autoblock',
        description: `IP ${ip} blocked across ${propagated.length} sites (origin: ${originSiteId})`,
        metadata: {
          origin_site_id: originSiteId,
          ip_address: ip,
          duration,
          propagated_to: propagated,
          organization_id: profile.organization_id,
          target_site_ids: targetSiteIds,
        },
      });
    }
  } catch (err: any) {
    console.error('[MitigationUpdate] Cross-site propagation error:', err.message);
  }
}

// Debe cubrir TODAS las duraciones que acepta isValidDuration (validation.ts) y
// las que ofrece la UI de reglas (BlockDuration): sin la entrada, duration_seconds
// sería null y el bloqueo nacería ya caducado.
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

async function shouldAutoResolveOnBlock(supabase: any, siteId: string): Promise<boolean> {
  const { data: site } = await supabase
    .from('sites')
    .select('user_id')
    .eq('id', siteId)
    .single();

  if (!site?.user_id) return false;

  const { data: profile } = await supabase
    .from('profiles')
    .select('organization_id')
    .eq('user_id', site.user_id)
    .single();

  if (!profile?.organization_id) return false;

  const { data: setting } = await supabase
    .from('organization_settings')
    .select('setting_value')
    .eq('organization_id', profile.organization_id)
    .eq('setting_key', 'auto_resolve_on_block')
    .maybeSingle();

  const value = setting?.setting_value;
  if (value?.enabled !== true) return false;
  // all_sites: aplica a todos los sitios de la org de forma dinámica, sin
  // depender de una lista estática de site_ids que puede apuntar a sitios ya
  // borrados.
  if (value?.all_sites === true) return true;
  const selectedSiteIds: string[] = Array.isArray(value?.site_ids) ? value.site_ids : [];
  if (selectedSiteIds.includes(siteId)) return true;

  // Aviso de observabilidad: la lista guardada puede apuntar solo a sitios ya
  // borrados (la UI la sanea al reabrir el panel, pero aquí no).
  if (selectedSiteIds.length > 0) {
    const { data: existingSites } = await supabase
      .from('sites')
      .select('id')
      .in('id', selectedSiteIds)
      .limit(1);
    if (!existingSites || existingSites.length === 0) {
      console.warn(`[MitigationUpdate] auto_resolve_on_block site_ids for org ${profile.organization_id} only reference deleted sites — re-save the setting or enable all_sites`);
    }
  }
  return false;
}

// Ventana de búsqueda de alertas abiertas de la IP bloqueada. La resolución
// aplica a TODAS las alertas abiertas de esa IP (cualquier tipo), como
// describe el ajuste "Auto Resoluciones" en la UI.
const AUTO_RESOLVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

async function findTriggeringAlertsForBlockedIp(
  supabase: any,
  siteId: string,
  ip: string,
): Promise<string[]> {
  if (!ip) return [];

  const windowStart = new Date(Date.now() - AUTO_RESOLVE_WINDOW_MS).toISOString();
  const { data: alerts, error } = await supabase
    .from('alerts')
    .select('event_uuid, source, details')
    .eq('site_id', siteId)
    .in('status', ['open', 'acknowledged'])
    .gte('created_at', windowStart)
    .order('created_at', { ascending: false })
    .limit(500);

  if (error) {
    console.error('[MitigationUpdate] Error loading triggering alerts:', error);
    throw new Error('Failed to load triggering alerts');
  }

  return (alerts || [])
    .filter((alert: any) => getAlertIp(alert) === ip)
    .map((alert: any) => alert.event_uuid)
    .filter(Boolean);
}

async function upsertResolvedAutoBlockGroup(
  supabase: any,
  params: {
    siteId: string;
    userId: string;
    ip: string;
    ruleType: string;
    threshold: unknown;
    ruleDuration: unknown;
    alertUuids: string[];
  },
): Promise<{ group_id: string | null; resolved_count: number } | null> {
  const uniqueAlertUuids = [...new Set(params.alertUuids)].filter(Boolean);
  if (uniqueAlertUuids.length === 0) return null;

  // One database transaction resolves eligible members, groups them and writes
  // the audit record. The database returns the count actually changed; retries
  // preserve prior resolutions and cannot overwrite the aggregate group status.
  const { data, error } = await supabase.rpc('resolve_alerts_after_auto_block', {
    p_site_id: params.siteId,
    p_ip: params.ip,
    p_rule_type: params.ruleType,
    p_threshold: String(params.threshold ?? ''),
    p_duration: String(params.ruleDuration ?? ''),
    p_alert_ids: uniqueAlertUuids,
  });
  if (error) {
    console.error('[MitigationUpdate] Auto-resolution transaction failed:', error);
    return null;
  }
  return data;

}

// --- Cloudflare edge auto-blocked by a plugin that still sees REMOTE_ADDR ---

async function siteIsMarkedBehindCloudflare(supabase: any, siteId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('site_configurations')
    .select('config_value')
    .eq('site_id', siteId)
    .eq('config_key', 'cloudflare_detection')
    .maybeSingle();
  if (error) {
    console.warn('[MitigationUpdate] cloudflare_detection unavailable; treating site as not marked:', error.message);
    return false;
  }
  return isMarkedBehindCloudflare(data?.config_value);
}

/**
 * Transition for sites still on plugin 1.4.6: undo the edge block on the
 * WordPress a few seconds later (push_unblock exists in 1.4.6), at most once per
 * IP, site and hour. The claim is the mitigation_logs row written first.
 */
async function unblockCloudflareEdgeLater(supabase: any, siteId: string, ip: string) {
  await new Promise(resolve => setTimeout(resolve, CLOUDFLARE_EDGE_UNBLOCK_DELAY_MS));

  const since = new Date(Date.now() - CLOUDFLARE_EDGE_UNBLOCK_WINDOW_MS).toISOString();
  const { data: recent, error: recentError } = await supabase
    .from('mitigation_logs')
    .select('created_at')
    .eq('site_id', siteId)
    .eq('ip_address', ip)
    .eq('action', 'unblocked')
    .eq('details->>source', 'cloudflare_edge_transition')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (recentError) {
    console.warn('[MitigationUpdate] Cloudflare edge unblock skipped (rate-limit check failed):', recentError.message);
    return;
  }
  if (!shouldRequestEdgeUnblock(recent?.created_at, Date.now())) {
    console.log(`[MitigationUpdate] Cloudflare edge ${ip} already unblocked on ${siteId} within the last hour`);
    return;
  }

  const { data: claim } = await supabase
    .from('mitigation_logs')
    .insert({
      site_id: siteId,
      ip_address: ip,
      action: 'unblocked',
      executed_by: 'cloudflare-edge-guard',
      details: { source: 'cloudflare_edge_transition', reason: 'Cloudflare edge auto-blocked by the plugin', requested: true, success: false },
    })
    .select('id')
    .maybeSingle();

  const { data: pushed, error: pushError } = await supabase.functions.invoke('push-mitigation', {
    body: { site_id: siteId, action: 'push_unblock', payload: { ip } },
    headers: {
      Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
      'x-internal-mitigation-secret': Deno.env.get('PUSH_MITIGATION_INTERNAL_SECRET') ?? '',
    },
  });
  const success = !pushError && pushed?.success === true;

  if (claim?.id) {
    await supabase.from('mitigation_logs')
      .update({ details: { source: 'cloudflare_edge_transition', reason: 'Cloudflare edge auto-blocked by the plugin', requested: true, success } })
      .eq('id', claim.id);
  }
  if (!success) {
    console.warn(`[MitigationUpdate] Cloudflare edge unblock push failed for ${ip} on ${siteId}`);
    return;
  }
  // The plugin no longer enforces it: the panel row stops being active, so a
  // later push_rules does not send the edge back.
  await supabase.from('blocked_ips')
    .update({ is_active: false, updated_at: new Date().toISOString(), unblock_reason: `${CLOUDFLARE_EDGE_REASON_TAG} Unblocked automatically by SIEM WordPress` })
    .eq('site_id', siteId)
    .eq('ip_address', ip)
    .eq('is_active', true);
  console.log(`[MitigationUpdate] Cloudflare edge ${ip} unblocked on ${siteId}`);
}

async function recordCloudflareEdgeBlock(supabase: any, site: any, update: any, expiresAt: string | null, durationSeconds: number | null) {
  const reason = cloudflareEdgeReason(update.block_type, update.reason);
  const blockIsActive = !expiresAt || Date.parse(expiresAt) > Date.now();

  // The row stays active: it reflects what the plugin enforces right now.
  const { data: existingBlock } = await supabase
    .from('blocked_ips')
    .select('id, blocked_at')
    .eq('site_id', update.site_id)
    .eq('ip_address', update.ip_address)
    .eq('is_active', true)
    .maybeSingle();
  // A retried delivery of the same block, not a new one.
  const replayedBlock = !!existingBlock?.blocked_at && !!update.blocked_at
    && Date.parse(existingBlock.blocked_at) === Date.parse(update.blocked_at);
  const row = {
    alert_id: update.alert_id || undefined,
    blocked_at: update.blocked_at,
    reason,
    block_duration: update.duration || 'permanent',
    duration_seconds: durationSeconds,
    sync_status: update.applied === true ? 'applied' : 'unknown',
    expires_at: expiresAt,
    is_active: blockIsActive,
  };
  const { error: blockError } = existingBlock?.id
    ? await supabase.from('blocked_ips').update({ ...row, updated_at: new Date().toISOString() }).eq('id', existingBlock.id)
    : await supabase.from('blocked_ips').insert({
      ...row,
      site_id: update.site_id,
      ip_address: update.ip_address,
      blocked_by_user_id: isValidUUID(update.blocked_by) ? update.blocked_by : site.user_id,
    });
  if (blockError) return serverError('Failed to record IP block');

  // Visible, never auto-resolved: the site may be unreachable for everyone.
  // One alert per site and day; later edges that day only reach mitigation_logs.
  const { error: alertError } = await createCanonicalAlert(supabase, {
    idempotencyKey: cloudflareEdgeAlertKey(update.blocked_at, Date.now()),
    siteId: update.site_id,
    alertType: 'cloudflare_edge_blocked',
    severity: 'high',
    title: 'Cloudflare edge addresses blocked automatically',
    message: `The plugin automatically blocked ${update.ip_address}, a Cloudflare edge address, and may block more today. This site is behind Cloudflare, so visitors routed through those edges may get "Access Denied". SIEM WordPress is undoing these blocks; update the plugin to 1.4.7 or later so it resolves the real visitor IP.`,
    details: {
      ip_address: update.ip_address,
      cloudflare_edge: true,
      block_duration: update.duration || 'permanent',
      expires_at: expiresAt,
      applied: update.applied === true,
      auto_resolution_requested: false,
      rule_triggered: update.rule_triggered,
      reason: update.reason,
      source: update.source || 'plugin_auto_block',
      blocked_at: update.blocked_at,
    },
  });
  if (alertError) console.error('[MitigationUpdate] Error creating cloudflare_edge_blocked alert:', alertError);

  if (!replayedBlock) {
    await supabase.from('mitigation_logs').insert({
      site_id: update.site_id,
      alert_id: update.alert_id,
      ip_address: update.ip_address,
      action: 'blocked',
      duration: update.duration,
      duration_seconds: durationSeconds,
      executed_by: update.blocked_by,
      details: {
        reason: update.reason || 'Brute force mitigation',
        timestamp: update.blocked_at,
        auto_resolved: false,
        applied: update.applied === true,
        active: blockIsActive,
        success: update.applied === true,
        cloudflare_edge: true,
      },
    });
  }

  if (blockIsActive) {
    const task = unblockCloudflareEdgeLater(supabase, update.site_id, update.ip_address)
      .catch(err => console.error('[MitigationUpdate] Cloudflare edge unblock task failed:', err instanceof Error ? err.message : err));
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(task);
  }

  console.log(`[MitigationUpdate] Cloudflare edge ${update.ip_address} auto-blocked on ${site.domain}; recorded, not propagated`);
  return new Response(JSON.stringify(cloudflareEdgeIgnoredBody(update.ip_address)), { status: 200, headers: corsHeaders });
}

// --- HMAC helpers (same pattern as real-time-alerts) ---
const te = new TextEncoder();

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

async function hmacSha256Base64(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, te.encode(data));
  return toBase64(sig);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

/**
 * Authenticate the request. Supports two methods:
 * 1. HMAC signature: x-signature + x-site-id headers (plugin delivery-engine style)
 * 2. Token: x-siemwp-token or Authorization Bearer (existing method)
 *
 * Returns { siteId, site } on success or a Response on failure.
 */
async function authenticateRequest(
  req: Request,
  bodyText: string,
  supabase: any
): Promise<{ siteId: string; site: any } | Response> {
  const signature = req.headers.get('x-signature');
  const headerSiteId = req.headers.get('x-site-id');

  // --- Method 1: HMAC signature ---
  if (signature && headerSiteId) {
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, domain, user_id, api_key, status, signing_secret_revoked_at')
      .eq('id', headerSiteId)
      .single();

    if (siteError || !site) {
      console.error('[MitigationUpdate] HMAC: site not found', { siteId: headerSiteId });
      return authorizationError('Authentication failed');
    }

    if (site.status !== 'active') {
      console.error('[MitigationUpdate] HMAC: site inactive', { siteId: headerSiteId });
      return authorizationError('Authentication failed');
    }

    if (site.signing_secret_revoked_at) {
      console.error('[MitigationUpdate] HMAC: signing secret revoked', { siteId: headerSiteId });
      return authorizationError('Authentication failed');
    }

    const expected = await hmacSha256Base64(site.api_key, bodyText);
    if (!timingSafeEqual(signature, expected)) {
      console.error('[MitigationUpdate] HMAC: signature mismatch', { siteId: headerSiteId });
      return authorizationError('Authentication failed');
    }

    return { siteId: site.id, site };
  }

  // --- Method 2: Token-based auth (existing) ---
  const token = req.headers.get('x-siemwp-token') ||
                req.headers.get('Authorization')?.replace('Bearer ', '');

  if (!token) {
    return authenticationError('Missing authentication token');
  }

  const { data: siteToken } = await supabase
    .from('site_tokens')
    .select('site_id, sites!inner(id, domain, user_id, status)')
    .eq('token_hash', token)
    .gt('expires_at', new Date().toISOString())
    .single();

  if (!siteToken) {
    console.error('[MitigationUpdate] Token validation failed');
    return authorizationError('Token validation failed');
  }

  // Misma regla que la rama HMAC: un token de un sitio desconectado o inactivo
  // no puede seguir escribiendo bloqueos que se propagan a toda la organización.
  if (siteToken.sites?.status !== 'active') {
    console.error('[MitigationUpdate] Token: site inactive', { siteId: siteToken.site_id });
    return authorizationError('Authentication failed');
  }

  return { siteId: siteToken.site_id, site: siteToken.sites };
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
    // Read body as text first (needed for HMAC verification)
    const bodyText = await req.text();

    let rawData;
    try {
      rawData = JSON.parse(bodyText);
    } catch {
      return invalidInputError('Invalid JSON body');
    }

    const validation = validateMitigationUpdate(rawData);
    if (!validation.success) {
      return invalidInputError(validation.error || 'Validation failed');
    }

    const update = validation.data!;

    // Authenticate (HMAC or token)
    const authResult = await authenticateRequest(req, bodyText, supabase);
    if (authResult instanceof Response) {
      return authResult;
    }

    const { siteId, site } = authResult;

    // Verify site_id in body matches authenticated site
    if (update.site_id !== siteId) {
      console.error('[MitigationUpdate] site_id mismatch', { bodySiteId: update.site_id, authSiteId: siteId });
      return authorizationError('Site ID mismatch');
    }
    
    if (update.action === 'ip_blocked') {
      // Validation has normalized custom durations and absolute UTC expiry.
      const expiresAt = update.duration
        ? blockExpiration(update.duration, undefined, update.expires_at, update.blocked_at)
        : (update.expires_at || null);
      const durationSeconds = update.duration_seconds || null;
      const blockIsActive = !expiresAt || Date.parse(expiresAt) > Date.now();
      const confirmedActiveBlock = update.applied === true && blockIsActive;
      if (update.applied === true && update.block_type === 'automatic' && !update.blocked_at) {
        return invalidInputError('Confirmed automatic blocks require a stable blocked_at timestamp');
      }

      // Cheap range check first; the database is only read for edge addresses.
      if (update.block_type === 'automatic' && isCloudflareIP(update.ip_address)
        && await siteIsMarkedBehindCloudflare(supabase, update.site_id)) {
        return await recordCloudflareEdgeBlock(supabase, site, update, expiresAt, durationSeconds);
      }

      // Insert blocked IP record idempotently. The plugin may retry the same update.
      const { data: existingBlock } = await supabase
        .from('blocked_ips')
        .select('id')
        .eq('site_id', update.site_id)
        .eq('ip_address', update.ip_address)
        .eq('is_active', true)
        .maybeSingle();

      if (existingBlock?.id) {
        const { error: blockError } = await supabase
          .from('blocked_ips')
          .update({
            alert_id: update.alert_id || undefined,
            blocked_at: update.blocked_at,
            reason: `[plugin:${update.block_type || 'manual'}] ${update.reason || 'Brute force mitigation'}`,
            block_duration: update.duration || 'permanent',
            duration_seconds: durationSeconds,
            sync_status: update.applied === true ? 'applied' : 'unknown',
            expires_at: expiresAt,
            is_active: !expiresAt || Date.parse(expiresAt) > Date.now(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingBlock.id);
        if (blockError) return serverError('Failed to record IP block');
      } else {
        const { error: blockError } = await supabase
          .from('blocked_ips')
          .insert({
            site_id: update.site_id,
            alert_id: update.alert_id,
            blocked_at: update.blocked_at,
            ip_address: update.ip_address,
            // blocked_by puede ser un identificador simbólico ('auto-mitigation-system');
            // la columna es uuid, así que solo se usa si realmente es un UUID.
            blocked_by_user_id: isValidUUID(update.blocked_by) ? update.blocked_by : site.user_id,
            reason: `[plugin:${update.block_type || 'manual'}] ${update.reason || 'Brute force mitigation'}`,
            block_duration: update.duration || 'permanent',
            duration_seconds: durationSeconds,
            sync_status: update.applied === true ? 'applied' : 'unknown',
            expires_at: expiresAt,
            is_active: !expiresAt || Date.parse(expiresAt) > Date.now()
          });

        if (blockError) {
          console.error('Error inserting blocked IP:', blockError);
          return new Response(
            JSON.stringify({ error: 'Failed to record IP block' }),
            { status: 500, headers: corsHeaders }
          );
        }
      }

      // Audit receipt/application; resolution is recorded by the atomic lifecycle RPC.
      const recordBlockLog = async () => {
        await supabase
        .from('mitigation_logs')
        .insert({
          site_id: update.site_id,
          alert_id: update.alert_id,
          ip_address: update.ip_address,
          action: 'blocked',
          duration: update.duration,
          duration_seconds: durationSeconds,
          executed_by: update.blocked_by,
          details: {
            reason: update.reason || 'Brute force mitigation',
            timestamp: update.blocked_at,
            auto_resolved: false,
            applied: update.applied === true,
            active: blockIsActive,
            success: update.applied === true
          }
        });
      };

      // Legacy/unconfirmed and expired receipts never trigger automatic effects.
      if (update.block_type === 'automatic' && confirmedActiveBlock) {
        const ruleType = update.rule_triggered?.alert_type as string || 'unknown';
        const threshold = update.rule_triggered?.threshold || 'N/A';
        const ruleDuration = update.rule_triggered?.countWindowMinutes ? `${update.rule_triggered.countWindowMinutes} min` : 'configured window';

        // Persist the candidate set before resolution. A replay after a failed RPC
        // or completion-marker write must never add newly arriving alerts.
        const autoResolveEnabled = await shouldAutoResolveOnBlock(supabase, update.site_id);
        const triggeringAlertUuids = autoResolveEnabled
          ? await findTriggeringAlertsForBlockedIp(supabase, update.site_id, update.ip_address) : [];
        const { alert: autoBlockAlert, error: alertError, created } = await createCanonicalAlert(supabase, {
          idempotencyKey: JSON.stringify(['ip_blocked', update.ip_address, update.blocked_at, expiresAt]),
          siteId: update.site_id,
          alertType: 'auto_ip_block',
          severity: 'info',
          title: update.alert_title || `IP Address Auto-Blocked: ${update.ip_address}`,
          message: update.alert_message || `IP ${update.ip_address} has been automatically blocked due to ${ruleType} activity (threshold: ${threshold} incidents in ${ruleDuration})`,
          details: {
            ip_address: update.ip_address,
            block_duration: update.duration || 'permanent',
            expires_at: expiresAt,
            applied: true,
            auto_resolution_requested: autoResolveEnabled,
            auto_resolution_completed: false,
            triggering_alert_ids: triggeringAlertUuids,
            rule_triggered: update.rule_triggered,
            reason: update.reason,
            source: update.source || 'plugin_auto_block',
            blocked_at: update.blocked_at,
          },
        });

        if (alertError || !autoBlockAlert) {
          console.error('[MitigationUpdate] Error creating auto_ip_block alert:', alertError);
          return serverError('Failed to record automatic block event');
        } else {
          if (created) {
            await recordBlockLog();
            // Perform this once even if the subsequent lifecycle RPC needs retrying.
            await propagateBlockToSelectedSites(supabase, update.site_id, update.ip_address, update.duration || 'permanent', update.reason || `Auto-block: ${ruleType}`, expiresAt);
          }
          const recorded = autoBlockAlert.details || {};
          if (recorded.auto_resolution_requested === true && recorded.auto_resolution_completed !== true) {
            const alertUuids = [...(Array.isArray(recorded.triggering_alert_ids) ? recorded.triggering_alert_ids : []), autoBlockAlert.event_uuid];
            const recordedRule = recorded.rule_triggered || {};

            const resolveResult = await upsertResolvedAutoBlockGroup(supabase, {
              siteId: update.site_id,
              userId: site.user_id,
              ip: update.ip_address,
              ruleType: recordedRule.alert_type || 'unknown',
              threshold: recordedRule.threshold || 'N/A',
              ruleDuration: recordedRule.countWindowMinutes ? `${recordedRule.countWindowMinutes} min` : 'configured window',
              alertUuids,
            });

            if (!resolveResult) return serverError('Automatic block recorded; alert resolution must be retried');
            const { error: completionError } = await supabase.from('alerts')
              .update({ details: { ...recorded, auto_resolution_completed: true } })
              .eq('event_uuid', autoBlockAlert.event_uuid).eq('site_id', update.site_id);
            if (completionError) return serverError('Alert resolution recorded; completion must be retried');
            console.log(`[MitigationUpdate] Auto-resolved ${resolveResult.resolved_count} alerts in group ${resolveResult.group_id}`);
          } else {
            console.log('[MitigationUpdate] Auto-resolution not requested or already completed');
          }
        }

      } else {
        await recordBlockLog();
      }

      console.log(`IP block receipt recorded for ${site.domain} (${update.duration}; confirmed=${update.applied === true}; active=${blockIsActive})`);

    } else if (update.action === 'ip_unblocked') {
      // Deactivate all active blocks for this IP on this site
      const { data: unblocked, error: unblockError } = await supabase
        .from('blocked_ips')
        .update({
          is_active: false,
          updated_at: new Date().toISOString(),
          unblock_reason: update.reason || 'Manual unblock'
        })
        .eq('site_id', update.site_id)
        .eq('ip_address', update.ip_address)
        .eq('is_active', true)
        .select('id');

      if (unblockError) {
        console.error('Error updating blocked IP:', unblockError);
      }

      console.log(`IP ${update.ip_address} unblocked for site ${site.domain}`, {
        records_updated: unblocked?.length || 0,
        reason: update.reason,
        unblocked_by: update.unblocked_by
      });

      // Log mitigation action
      await supabase
        .from('mitigation_logs')
        .insert({
          site_id: update.site_id,
          ip_address: update.ip_address,
          action: 'unblocked',
          executed_by: update.unblocked_by,
          details: {
            reason: update.reason || 'Manual unblock',
            timestamp: update.unblocked_at,
            source: 'plugin'
          }
        });

      // NOTE: IP block/unblock SIEM alerts removed - only Auto-Block alerts are shown
    }

    return new Response(
      JSON.stringify({ 
        success: true, 
        message: `IP ${update.action} processed successfully` 
      }),
      { status: 200, headers: corsHeaders }
    );

  } catch (error) {
    console.error('[MitigationUpdate] Error:', error instanceof Error ? error.message : error);
    return serverError(error);
  }
});
