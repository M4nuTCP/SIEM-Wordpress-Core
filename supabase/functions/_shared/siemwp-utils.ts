import { createClient } from 'npm:@supabase/supabase-js@2.106.1';

// Rate limiting store
const rateLimits = new Map<string, { count: number; resetTime: number }>();

export interface RateLimitResult {
  allowed: boolean;
  error?: string;
  retryAfter: number;
  limit: number;
  remaining: number;
  reset: number;
}

// CORS headers
export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-siemwp-token',
};

// Alias de event_type para casar reglas de mitigación con alertas ya ingeridas.
// El tipo que viaja en la regla (rule_triggered.alert_type / MitigationRule.alertType)
// es el canónico ('brute_force', 'suspicious_query'...), pero las alertas se guardan
// con el event_type crudo de la función de ingesta ('brute_force_attack', etc.).
// Sin esta expansión, buscar alertas disparadoras con .eq('event_type', ruleType)
// no casaba y la auto-resolución/conteo se saltaba en silencio.
const EVENT_TYPE_ALIASES: Record<string, string[]> = {
  brute_force: ['brute_force', 'brute_force_attack', 'brute_force_ip', 'auth.bruteforce', 'bruteforce_ip'],
  brute_force_breach: ['brute_force_breach', 'successful_login_after_brute_force'],
  suspicious_query: ['suspicious_query', 'suspicious_query_alert', 'suspicious_queries', 'suspicious_query_detected'],
  scanner_detected: ['scanner_detected', 'scanner_detection', 'scanner_detected_alert'],
  php_file_uploaded: ['php_file_uploaded', 'php_upload', 'file_upload'],
  'manage-user': ['manage-user', 'manage_user', 'user_management', 'new_admin_created', 'privilege_escalation'],
  file_editor_used: ['file_editor_used', 'file_editor'],
};

// Devuelve todos los event_type que deben considerarse equivalentes a un tipo de
// regla dado (incluye siempre el propio tipo). Case-insensitive por robustez.
export function getEventTypeAliases(ruleType: string): string[] {
  const key = (ruleType || '').trim();
  const aliases = EVENT_TYPE_ALIASES[key];
  if (!aliases) return key ? [key] : [];
  return aliases.includes(key) ? aliases : [key, ...aliases];
}

// Create Supabase admin client
export function createSupabaseAdmin() {
  return createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  );
}

// Validate SIEM WordPress token - returns generic errors to prevent enumeration attacks
export async function validateSiemWpToken(request: Request) {
  const token = request.headers.get('x-siemwp-token') || 
                request.headers.get('authorization')?.replace('Bearer ', '');
  
  const siteId = request.headers.get('x-site-id') || new URL(request.url).searchParams.get('site_id');
  
  if (!token || !siteId) {
    // Log internal details, return generic error
    console.error('[Auth] Missing credentials', { hasToken: !!token, hasSiteId: !!siteId });
    return { valid: false, error: 'Authentication failed' };
  }

  const supabase = createSupabaseAdmin();
  
  // First, check site_tokens table for hashed tokens (newer system)
  const { data: siteToken, error: tokenError } = await supabase
    .from('site_tokens')
    .select('site_id, expires_at, token_hash')
    .eq('site_id', siteId)
    .eq('token_hash', token)
    .single();

  if (siteToken && !tokenError) {
    // Check if token is expired
    if (new Date(siteToken.expires_at) < new Date()) {
      console.error('[Auth] Token expired', { siteId });
      return { valid: false, error: 'Authentication failed' };
    }
    
    // Get site status
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, status')
      .eq('id', siteId)
      .single();

    if (siteError || !site) {
      console.error('[Auth] Site lookup failed', { siteId });
      return { valid: false, error: 'Authentication failed' };
    }

    if (site.status !== 'active') {
      console.error('[Auth] Site inactive', { siteId, status: site.status });
      return { valid: false, error: 'Authentication failed' };
    }

    return { valid: true, siteId: site.id };
  }

  // Fallback to sites.api_key (older system)
  const { data: site, error } = await supabase
    .from('sites')
    .select('id, api_key, status')
    .eq('id', siteId)
    .single();

  if (error || !site) {
    console.error('[Auth] Site not found', { siteId });
    return { valid: false, error: 'Authentication failed' };
  }

  if (site.api_key !== token) {
    console.error('[Auth] Token mismatch', { siteId });
    return { valid: false, error: 'Authentication failed' };
  }

  if (site.status !== 'active') {
    console.error('[Auth] Site inactive via api_key', { siteId, status: site.status });
    return { valid: false, error: 'Authentication failed' };
  }

  return { valid: true, siteId: site.id };
}

// Rate limiting check - returns generic error message
export function checkRateLimit(siteId: string, limit: number = 200, endpoint: string = 'unknown'): RateLimitResult {
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const key = `rate_${siteId}`;

  try {
    const existing = rateLimits.get(key);

    if (!existing || now > existing.resetTime) {
      const resetTime = now + windowMs;
      rateLimits.set(key, { count: 1, resetTime });
      return {
        allowed: true,
        retryAfter: 0,
        limit,
        remaining: Math.max(0, limit - 1),
        reset: Math.ceil(resetTime / 1000),
      };
    }

    if (existing.count >= limit) {
      const retryAfter = Math.max(1, Math.ceil((existing.resetTime - now) / 1000));
      console.error('[RateLimit] Exceeded', { siteId, count: existing.count, limit, endpoint });
      return {
        allowed: false,
        error: 'Too many requests',
        retryAfter,
        limit,
        remaining: 0,
        reset: Math.ceil(existing.resetTime / 1000),
      };
    }

    existing.count++;
    return {
      allowed: true,
      retryAfter: 0,
      limit,
      remaining: Math.max(0, limit - existing.count),
      reset: Math.ceil(existing.resetTime / 1000),
    };
  } catch (error) {
    console.error('[RateLimit] Check failed', {
      siteId,
      endpoint,
      error: error instanceof Error ? error.message : String(error),
    });

    return {
      allowed: true,
      error: 'Rate limiter unavailable',
      retryAfter: 0,
      limit,
      remaining: limit,
      reset: Math.ceil((now + windowMs) / 1000),
    };
  }
}

// Deterministic SHA-256 identity, scoped to site and event type. Retain the
// UUID v4-shaped format accepted by existing alert-id validators.
// The existing primary key arbitrates concurrent deliveries atomically.
async function canonicalEventId(siteId: string, alertType: string, key: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
    JSON.stringify(['siemwp-canonical-event-v1', siteId, alertType, key]),
  ))).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

// Create canonical alert in alerts table
export async function createCanonicalAlert(
  supabase: any,
  data: {
    siteId: string;
    alertType: string;
    severity: string;
    title: string;
    message: string;
    details: any;
    idempotencyKey?: string;
  }
) {
  const eventUuid = data.idempotencyKey !== undefined
    ? await canonicalEventId(data.siteId, data.alertType, data.idempotencyKey)
    : crypto.randomUUID();
  const now = new Date().toISOString();
  
  // Get site domain
  const { data: site } = await supabase
    .from('sites')
    .select('domain')
    .eq('id', data.siteId)
    .single();

  // Use country from plugin data if provided (no external lookup)
  const ipAddress = data.details?.ip_address || data.details?.source_ip || null;
  const country: string | null = data.details?.country || null;

  const sourceData: Record<string, unknown> = {};
  if (ipAddress) sourceData.ip = ipAddress;
  if (country) sourceData.country = country;
  if (data.details?.user_agent) sourceData.ua = data.details.user_agent;
  if (data.details?.username) sourceData.username = data.details.username;
  if (data.details?.request_uri) sourceData.path = data.details.request_uri;
  if (data.details?.request_method) sourceData.method = data.details.request_method;

  const canonicalAlert = {
    event_uuid: eventUuid,
    site_id: data.siteId,
    domain: site?.domain || 'unknown',
    event_type: data.alertType,
    severity: data.severity,
    occurred_at: now,
    detected_at: now,
    dedup_key: data.idempotencyKey !== undefined ? `idempotent:${eventUuid}` : `${data.siteId}_${data.alertType}_${Date.now()}`,
    summary: data.title,
    description: data.message,
    details: data.details,
    source: Object.keys(sourceData).length > 0 ? sourceData : null,
    remediation: {
      summary: getRemediationSummary(data.alertType),
      steps: getRemediationSteps(data.alertType),
    },
    ui: {
      group: getUIGroup(data.alertType),
      icon: getUIIcon(data.alertType),
      color: getUIColor(data.severity),
    },
    status: 'open',
  };

  const { data: alert, error } = await supabase
    .from('alerts')
    .insert(canonicalAlert)
    .select()
    .single();

  if (error?.code === '23505' && data.idempotencyKey !== undefined) {
    const { data: existing, error: lookupError } = await supabase.from('alerts')
      .select().eq('event_uuid', eventUuid).eq('site_id', data.siteId).eq('event_type', data.alertType).single();
    // Only this identity is a successful replay; other uniqueness failures remain errors.
    if (existing && !lookupError) return { alert: existing, error: null, created: false };
    return { alert: null, error: lookupError || error, created: false };
  }

  // Fire-and-forget: trigger notification processing via alert-processor
  if (alert && !error) {
    try {
      const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
      const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
      fetch(`${supabaseUrl}/functions/v1/alert-processor`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({ action: 'process_alert', data: alert }),
      }).catch(err => console.error('[SIEM WordPress] Failed to trigger notifications:', err.message));
    } catch (err) {
      console.error('[SIEM WordPress] Error setting up notification trigger:', err);
    }
  }

  return { alert, error, created: !!alert && !error };
}

/**
 * @deprecated Use createCanonicalAlert instead. This function writes to the legacy wordpress_alerts table
 * which is no longer the primary alerts table. Kept for backward compatibility only.
 */
export async function createWordPressAlert(
  supabase: any,
  data: {
    siteId: string;
    alertType: string;
    severity: string;
    title: string;
    description?: string;
    metadata: any;
    originalPayload?: any;
  }
) {
  // Redirect to canonical alert creation instead of writing to deprecated table
  return createCanonicalAlert(supabase, {
    siteId: data.siteId,
    alertType: data.alertType,
    severity: data.severity,
    title: data.title,
    message: data.description || data.title,
    details: {
      ...data.metadata,
      ...(data.originalPayload && { original_payload: data.originalPayload })
    },
  });
}

// Get site information
export async function getSiteInfo(supabase: any, siteId: string) {
  const { data, error } = await supabase
    .from('sites')
    .select('id, domain, name, status')
    .eq('id', siteId)
    .single();

  return { data, error };
}

// Helper functions for alert metadata
function getRemediationSummary(alertType: string): string {
  const summaries: Record<string, string> = {
    php_file_uploaded: 'Review and remove malicious PHP files',
    admin_created: 'Verify legitimacy of new admin account',
    permission_elevated: 'Review user permission changes',
    file_editor_used: 'Review file modifications and disable editor',
    plugin_change: 'Review plugin changes and verify legitimacy',
    theme_change: 'Review theme changes and verify source',
    core_updated: 'Verify WordPress update completed successfully',
    suspicious_query: 'Review and block suspicious database queries',
    sql_injection_attempt: 'Block malicious queries and review security',
    scanner_detected: 'Block scanner IP and implement rate limiting',
    system_notification: 'Monitor system status and adjust configuration if needed',
    panic_mode_activated: 'Monitor system status and adjust configuration if needed',
    rate_limit_exceeded: 'Review alert generation rate and optimize monitoring rules',
    system_overload: 'Monitor system status and adjust configuration if needed',
    aggregation_enabled: 'Review alert aggregation settings',
    plugin_error: 'Review plugin logs and fix configuration',
    sync_error: 'Review synchronization logs and fix connectivity issues',
    cloudflare_edge_blocked: 'Check the site is reachable and update the plugin to 1.4.7 or later',
  };
  return summaries[alertType] || 'Review alert details and take appropriate action';
}

function getRemediationSteps(alertType: string): string[] {
  const steps: Record<string, string[]> = {
    php_file_uploaded: [
      'Scan uploaded file for malicious code',
      'Remove file if confirmed malicious',
      'Check for other suspicious uploads',
      'Review user upload permissions',
    ],
    admin_created: [
      'Verify if admin creation was authorized',
      'Check creator IP and user details',
      'Review account activity',
      'Remove account if unauthorized',
    ],
    permission_elevated: [
      'Review permission change details',
      'Verify if change was authorized',
      'Check performer credentials',
      'Revert if unauthorized',
    ],
    file_editor_used: [
      'Review modified files',
      'Check for malicious code injection',
      'Disable file editor if not needed',
      'Monitor future editor access',
    ],
    plugin_change: [
      'Verify plugin source and integrity',
      'Check plugin permissions',
      'Review plugin code if suspicious',
      'Remove if malicious',
    ],
    theme_change: [
      'Verify theme source',
      'Check theme files for malicious code',
      'Review theme permissions',
      'Revert if suspicious',
    ],
    core_updated: [
      'Verify update completed successfully',
      'Check for any errors',
      'Test site functionality',
      'Monitor for issues',
    ],
    cloudflare_edge_blocked: [
      'Open the site from several networks to confirm it loads',
      'Update the SIEM WordPress plugin to 1.4.7 or later so it resolves the real visitor IP behind Cloudflare',
      'Review the automatic block rules that fired for this address',
    ],
    scanner_detected: [
      'Block the scanner IP address',
      'Review server access logs',
      'Implement rate limiting',
      'Monitor for additional scanning attempts',
    ],
    system_notification: [
      'Review system logs for root cause',
      'Monitor alert generation rate',
      'Check system resources',
      'Consider adjusting notification thresholds',
    ],
    panic_mode_activated: [
      'Review system logs for root cause',
      'Monitor alert generation rate',
      'Adjust panic mode thresholds if needed',
      'Consider increasing system resources',
    ],
    rate_limit_exceeded: [
      'Review recent alert patterns',
      'Check for alert loops or duplicates',
      'Optimize alert deduplication settings',
      'Consider adjusting rate limits',
    ],
    system_overload: [
      'Review system resource usage',
      'Optimize alert processing',
      'Consider scaling resources',
      'Check for unusual activity patterns',
    ],
    aggregation_enabled: [
      'Monitor aggregation effectiveness',
      'Review alert patterns',
      'Adjust aggregation rules if needed',
      'Check system performance',
    ],
    plugin_error: [
      'Review plugin error logs',
      'Check plugin configuration',
      'Verify WordPress compatibility',
      'Look at the troubleshooting guide if it continues',
    ],
    sync_error: [
      'Check network connectivity',
      'Verify API credentials',
      'Review synchronization logs',
      'Retry synchronization manually',
    ],
  };
  return steps[alertType] || ['Review alert details', 'Take appropriate security measures'];
}

function getUIGroup(alertType: string): string {
  const groups: Record<string, string> = {
    php_file_uploaded: 'File Security',
    admin_created: 'User Management',
    permission_elevated: 'Permissions',
    file_editor_used: 'File Editor',
    plugin_change: 'Plugins',
    theme_change: 'Themes',
    core_updated: 'WordPress Core',
    suspicious_query: 'Database',
    sql_injection_attempt: 'Database',
    scanner_detected: 'Security Scanner',
    system_notification: 'System',
    panic_mode_activated: 'System',
    rate_limit_exceeded: 'System',
    system_overload: 'System',
    aggregation_enabled: 'System',
    plugin_error: 'System',
    sync_error: 'System',
  };
  return groups[alertType] || 'Security';
}

function getUIIcon(alertType: string): string {
  const icons: Record<string, string> = {
    php_file_uploaded: '📁',
    admin_created: '👤',
    permission_elevated: '🔐',
    file_editor_used: '✏️',
    plugin_change: '🔌',
    theme_change: '🎨',
    core_updated: '🔄',
    suspicious_query: '🗃️',
    sql_injection_attempt: '💉',
    scanner_detected: '🔍',
    system_notification: '⚙️',
    panic_mode_activated: '🚨',
    rate_limit_exceeded: '⏱️',
    system_overload: '⚙️',
    aggregation_enabled: '📊',
    plugin_error: '⚠️',
    sync_error: '⚠️',
  };
  return icons[alertType] || '⚠️';
}

function getUIColor(severity: string): string {
  const colors: Record<string, string> = {
    critical: '#dc2626',
    high: '#ea580c',
    medium: '#d97706',
    low: '#65a30d',
    info: '#3b82f6',
  };
  return colors[severity] || '#6b7280';
}

// JSON response helper
export function jsonResponse(data: any, status: number = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, ...extraHeaders, 'Content-Type': 'application/json' },
  });
}

export function rateLimitResponse(rateLimitResult: RateLimitResult) {
  const retryAfter = Math.max(1, Math.ceil(rateLimitResult.retryAfter || 60));

  return jsonResponse({
    success: false,
    error: 'Rate limit exceeded',
    code: 'rate_limited',
    message: 'Rate limit exceeded. Please retry later.',
    retry_after: retryAfter,
  }, 429, {
    'Retry-After': String(retryAfter),
  });
}

const DISK_IO_SKIPPED_ACTIVITY_TYPES = new Set([
  'alert_received',
]);

// Log activity
export async function logActivity(
  supabase: any,
  activityType: string,
  description: string,
  metadata: any = {}
) {
  if (DISK_IO_SKIPPED_ACTIVITY_TYPES.has(activityType)) {
    console.log(`[SIEM WordPress] Skipping high-volume activity log: ${activityType}`);
    return { skipped: true };
  }

  await supabase.from('system_activity_log').insert({
    activity_type: activityType,
    description,
    metadata,
  });

  return { skipped: false };
}

// Check if alert is deduplicated (prevents spam)
export async function checkDeduplicated(
  supabase: any,
  siteId: string,
  alertType: string,
  identifier: string = '',
  customDuration?: number
): Promise<boolean> {
  // Dynamic deduplication times based on alert type
  const dedupDurations: Record<string, number> = {
    'brute_force_attack': 10 * 60 * 1000, // 10 minutes
    'file_security_alert': 30 * 60 * 1000, // 30 minutes
    'plugin_change': 5 * 60 * 1000, // 5 minutes
    'theme_change': 5 * 60 * 1000, // 5 minutes
    'core_update': 60 * 60 * 1000, // 60 minutes
    'user_management': 15 * 60 * 1000, // 15 minutes
    'permission_change': 15 * 60 * 1000, // 15 minutes
    'file_editor_alert': 20 * 60 * 1000, // 20 minutes
    'suspicious_query': 30 * 60 * 1000, // 30 minutes
  };

  const duration = customDuration || dedupDurations[alertType] || 30 * 60 * 1000; // Default 30 minutes
  const cacheKey = `${siteId}_${alertType}_${identifier}`;
  const expiresAt = new Date(Date.now() + duration);

  // Expired cache entries are cleaned by the scheduled cleanup job. Deleting on
  // every alert creates unnecessary write IO and bloat during alert bursts.

  // Check if this alert is already cached (only non-expired entries)
  const { data: existingCache } = await supabase
    .from('alert_dedup_cache')
    .select('id, expires_at')
    .eq('cache_key', cacheKey)
    .gt('expires_at', new Date().toISOString())
    .single();

  if (existingCache) {
    console.log(`[SIEM WordPress] Alert deduplicated: ${cacheKey} (expires: ${existingCache.expires_at})`);
    return true; // Already deduplicated (and not expired)
  }

  // Add to cache
  await supabase
    .from('alert_dedup_cache')
    .insert({
      cache_key: cacheKey,
      site_id: siteId,
      alert_type: alertType,
      expires_at: expiresAt.toISOString()
    });

  console.log(`[SIEM WordPress] New deduplication cache entry: ${cacheKey} (expires: ${expiresAt.toISOString()})`);
  return false; // Not deduplicated
}

// Notify SIEM about IP block/unblock
export async function notifyIPBlockToSIEM(params: {
  action: 'ip_blocked' | 'ip_unblocked';
  ipAddress: string;
  siteId: string;
  siteDomain: string;
  duration?: string;
  reason: string;
  blockedBy: string;
  alertId?: string;
  token: string;
}): Promise<void> {
  try {
    const supabase = createSupabaseAdmin();
    
    const severity = params.action === 'ip_blocked' ? 'medium' : 'info';
    const title = params.action === 'ip_blocked' 
      ? `IP blocked: ${params.ipAddress}` 
      : `IP unblocked: ${params.ipAddress}`;
    
    const message = params.action === 'ip_blocked'
      ? `IP ${params.ipAddress} blocked (${params.duration || 'permanent'}) - ${params.reason}`
      : `IP ${params.ipAddress} unblocked - ${params.reason}`;

    const details = {
      action: params.action,
      ip_address: params.ipAddress,
      duration: params.duration,
      reason: params.reason,
      blocked_by: params.blockedBy,
      alert_id: params.alertId,
      timestamp: new Date().toISOString()
    };

    // Create canonical alert
    await createCanonicalAlert(supabase, {
      siteId: params.siteId,
      alertType: 'system_notification',
      severity,
      title,
      message,
      details
    });

    console.log(`[SIEM Notification] ${params.action} for IP ${params.ipAddress} sent to SIEM`);
  } catch (error) {
    console.error(`[SIEM Notification] Failed to notify SIEM:`, error);
    // Don't throw - we don't want to fail the block/unblock operation if SIEM notification fails
  }
}

// ---------------------------------------------------------------------------
// Límites de payload para las funciones de ingesta de alertas del plugin:
// title/message/details acaban en la BD, en los emails y en los informes.
// ---------------------------------------------------------------------------
export const ALERT_BODY_MAX_BYTES = 64 * 1024;
export const ALERT_DETAILS_MAX_BYTES = 32 * 1024;
export const ALERT_TITLE_MAX = 255;
export const ALERT_MESSAGE_MAX = 4000;

/**
 * Lee el cuerpo como texto sin pasar de `maxBytes`. Devuelve null (y cancela el
 * flujo) si se supera el tope; así una petición enorme no se acumula en memoria
 * ni deja la conexión abierta.
 */
const DRAIN_MAX_BYTES = 16 * 1024 * 1024;

async function drainReader(reader: ReadableStreamDefaultReader<Uint8Array>, alreadyRead: number): Promise<void> {
  let total = alreadyRead;
  try {
    while (total < DRAIN_MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) return;
      total += value.byteLength;
    }
    await reader.cancel();
  } catch { /* conexión cerrada por el cliente */ }
}

export async function readBodyCapped(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return '';
  const declared = Number(request.headers.get('content-length') || '0');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes || declared > maxBytes) {
        // Responder sin consumir el cuerpo deja la conexión colgada hasta el
        // timeout de la plataforma (504). Se drena hasta DRAIN_MAX_BYTES
        // descartando y luego se corta.
        await drainReader(reader, total);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return '';
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(merged);
}

export type AlertBodyRead =
  | { ok: true; body: any }
  | { ok: false; status: number; error: string };

/**
 * Lee y acota el JSON de una alerta: tamaño total, longitud de title/message/
 * description y tamaño serializado de details/metadata. No altera el contenido
 * (los campos se siguen saneando donde ya se hacía); solo rechaza lo que se
 * sale de los límites, con 413/400.
 */
export async function readAlertBody(request: Request): Promise<AlertBodyRead> {
  // Se lee el cuerpo por flujo con tope. Responder 413 sin consumir el cuerpo
  // deja la conexión colgada hasta el timeout de la plataforma, así que al
  // superar el tope se cancela el flujo y se responde.
  const capped = await readBodyCapped(request, ALERT_BODY_MAX_BYTES);
  if (capped === null) {
    return { ok: false, status: 413, error: 'Payload too large' };
  }
  const raw = capped;
  let body: any;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON' };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: 'Invalid JSON' };
  }
  for (const [field, max] of [['title', ALERT_TITLE_MAX], ['message', ALERT_MESSAGE_MAX], ['description', ALERT_MESSAGE_MAX]] as const) {
    const value = body[field];
    if (value !== undefined && value !== null && (typeof value !== 'string' || value.length > max)) {
      return { ok: false, status: 400, error: `Invalid ${field}` };
    }
  }
  for (const field of ['details', 'metadata']) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'object') return { ok: false, status: 400, error: `Invalid ${field}` };
    if (JSON.stringify(value).length > ALERT_DETAILS_MAX_BYTES) {
      return { ok: false, status: 413, error: `${field} too large` };
    }
  }
  return { ok: true, body };
}
