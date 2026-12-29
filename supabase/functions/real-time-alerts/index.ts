import { serve } from 'https://deno.land/std@0.208.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { groupSimilarAlertIfNeeded } from '../_shared/alert-grouping.ts'

// CORS for web and server-to-server (WP plugin)
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-site-id, x-plugin-version, x-signature',
}

// Helpers
const te = new TextEncoder()

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i])
  // btoa expects binary string
  return btoa(binary)
}

async function hmacSha256Base64(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, te.encode(data))
  return toBase64(sig)
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return result === 0
}

function json(resBody: any, status = 200): Response {
  return new Response(JSON.stringify(resBody), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

function nowIso() { return new Date().toISOString() }

function log(step: string, details?: any, level: 'info'|'warn'|'error' = 'info') {
  const ts = new Date().toISOString()
  const msg = details ? `${step} ${JSON.stringify(details)}` : step
  console[level](`[REAL-TIME-ALERTS] ${ts} ${msg}`)
}

// Intelligent rate limiting by severity with burst capacity
const RATE_WINDOW_MS = 60_000
const rateLimits = {
  'critical': { limit: 5, burst: 10 },
  'high': { limit: 10, burst: 20 },
  'medium': { limit: 20, burst: 40 },
  'low': { limit: 50, burst: 100 },
  'info': { limit: 100, burst: 200 }
}

type SeverityTracker = { [key: string]: number[] }
const rateTrackers = new Map<string, SeverityTracker>()

function getTracker(siteId: string): SeverityTracker {
  if (!rateTrackers.has(siteId)) {
    rateTrackers.set(siteId, {
      critical: [], high: [], medium: [], low: [], info: []
    })
  }
  return rateTrackers.get(siteId)!
}

function prune(arr: number[], now: number) { return arr.filter(t => now - t < RATE_WINDOW_MS) }

function secondsUntilWindowReset(arr: number[], now: number): number {
  if (arr.length === 0) return 0
  const oldest = Math.min(...arr)
  const ms = Math.max(0, RATE_WINDOW_MS - (now - oldest))
  return Math.ceil(ms / 1000)
}

// Schema validation with size limits
const MAX_STRING_LENGTH = 2000;
const MAX_SUMMARY_LENGTH = 500;
const MAX_JSON_DEPTH = 10;

function validateJSONDepth(obj: any, maxDepth = MAX_JSON_DEPTH, currentDepth = 0): boolean {
  if (currentDepth > maxDepth) return false;
  if (typeof obj !== 'object' || obj === null) return true;
  for (const key in obj) {
    if (!validateJSONDepth(obj[key], maxDepth, currentDepth + 1)) return false;
  }
  return true;
}

function stripHtmlTags(str: string): string {
  return str.replace(/<[^>]*>/g, '');
}

function validateAlertSchema(a: any, siteIdHeader: string): { ok: boolean; error?: string } {
  // remediation is now optional — defaults are injected in mapToAlertsDB
  const requiredTop = ['schema_version','event_version','event_uuid','site_id','domain','event_type','severity','occurred_at','detected_at','dedup_key','summary','description']
  for (const k of requiredTop) {
    if (!(k in a)) return { ok: false, error: `Missing field: ${k}` }
  }
  if (a.site_id !== siteIdHeader) return { ok: false, error: 'site_id mismatch with header x-site-id' }
  if (!['critical','high','medium','low','info'].includes(a.severity)) return { ok: false, error: 'invalid severity' }
  // Validate remediation only if present
  if (a.remediation) {
    if (!Array.isArray(a.remediation?.steps)) return { ok: false, error: 'remediation.steps must be array' }
    if (typeof a.remediation?.summary !== 'string') return { ok: false, error: 'remediation.summary missing' }
  }
  if (typeof a.summary !== 'string' || a.summary.trim().length === 0) return { ok: false, error: 'invalid summary' }
  // Size limits on text fields
  if (a.summary.length > MAX_SUMMARY_LENGTH) return { ok: false, error: 'summary too long (max 500)' }
  if (typeof a.description === 'string' && a.description.length > MAX_STRING_LENGTH) return { ok: false, error: 'description too long (max 2000)' }
  if (typeof a.dedup_key === 'string' && a.dedup_key.length > 255) return { ok: false, error: 'dedup_key too long (max 255)' }
  if (typeof a.domain === 'string' && a.domain.length > 255) return { ok: false, error: 'domain too long (max 255)' }
  if (typeof a.event_type === 'string' && a.event_type.length > 100) return { ok: false, error: 'event_type too long (max 100)' }
  // Validate JSON depth on optional objects
  for (const field of ['metrics', 'source', 'details', 'ui', 'trace']) {
    if (a[field] && !validateJSONDepth(a[field])) return { ok: false, error: `${field} exceeds max nesting depth` }
  }
  // Validate ISO-8601 timestamps
  try {
    new Date(a.occurred_at).toISOString()
    new Date(a.detected_at).toISOString()
  } catch {
    return { ok: false, error: 'invalid timestamp format' }
  }
  return { ok: true }
}

// DB utilities
function supabaseAdmin() {
  return createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  )
}

function mapToAlertsDB(alert: any) {
  return {
    event_uuid: alert.event_uuid,
    dedup_key: String(alert.dedup_key).slice(0, 255),
    site_id: alert.site_id,
    domain: String(alert.domain).slice(0, 255),
    event_type: String(alert.event_type).slice(0, 100),
    severity: alert.severity,
    summary: stripHtmlTags(String(alert.summary)).slice(0, MAX_SUMMARY_LENGTH),
    description: stripHtmlTags(String(alert.description)).slice(0, MAX_STRING_LENGTH),
    occurred_at: alert.occurred_at,
    detected_at: alert.detected_at,
    metrics: alert.metrics || {},
    source: alert.source || {},
    details: alert.details || {},
    remediation: alert.remediation || { summary: 'Informational event, no action needed.', steps: [] },
    ui: alert.ui || {},
    trace: alert.trace || {}
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2,9)}`
  try {
    // Content-Type validation
    const ct = req.headers.get('content-type') || ''
    if (!ct.toLowerCase().includes('application/json')) {
      return json({ error: 'Unsupported Content-Type. Use application/json', request_id: requestId }, 400)
    }

    // Required headers
    const apiKeyHeader = req.headers.get('apikey') || ''
    const siteId = req.headers.get('x-site-id') || ''
    const pluginVersion = req.headers.get('x-plugin-version') || ''
    const signature = req.headers.get('x-signature') || ''
    const siemwpToken = req.headers.get('x-siemwp-token') || ''

    if (!siteId) {
      return json({ error: 'Missing header: x-site-id', request_id: requestId }, 400)
    }

    // Determine auth mode: HMAC (apikey + signature) or Token (x-siemwp-token)
    const useTokenAuth = !!siemwpToken && !signature
    const useHmacAuth = !!apiKeyHeader && !!signature

    if (!useTokenAuth && !useHmacAuth) {
      return json({ error: 'Missing auth: provide either (apikey + x-signature + x-plugin-version) or x-siemwp-token', request_id: requestId }, 400)
    }

    // Parse raw body and JSON with size limit
    const bodyText = await req.text()
    if (bodyText.length > 1_000_000) {
      return json({ error: 'Payload too large', max_size: '1MB', request_id: requestId }, 413)
    }
    let body: any
    try { body = JSON.parse(bodyText) } catch {
      return json({ error: 'Invalid JSON body', request_id: requestId }, 400)
    }

    const supabase = supabaseAdmin()

    // Fetch site to get plugin secret (api_key) and check status
    const { data: site, error: siteErr } = await supabase
      .from('sites')
      .select('id, api_key, domain, status, signing_secret_revoked_at')
      .eq('id', siteId)
      .maybeSingle()

    if (siteErr || !site) {
      return json({ error: 'Invalid x-site-id', request_id: requestId }, 401)
    }

    // Check if site is inactive or signing secret is revoked
    if (site.status === 'inactive' || site.signing_secret_revoked_at) {
      log('Site inactive or secret revoked', { 
        siteId: siteId, 
        status: site.status, 
        secret_revoked: !!site.signing_secret_revoked_at 
      }, 'warn')
      return json({ 
        success: false, 
        error: 'site_secret_revoked',
        recovery: 're-pair-required',
        revoked_at: site.signing_secret_revoked_at,
        request_id: requestId
      }, 403)
    }

    // Auth verification
    if (useHmacAuth) {
      // HMAC mode: verify apikey + signature
      if (!pluginVersion) {
        return json({ error: 'Missing header: x-plugin-version (required for HMAC auth)', request_id: requestId }, 400)
      }
      const allowedKeys = [Deno.env.get('SUPABASE_ANON_KEY') || '', Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || ''].filter(Boolean)
      if (!allowedKeys.includes(apiKeyHeader)) {
        return json({ error: 'Invalid apikey', request_id: requestId }, 401)
      }
      const expected = await hmacSha256Base64(site.api_key, bodyText)
      if (!timingSafeEqual(signature, expected)) {
        return json({ error: 'Invalid signature', request_id: requestId }, 403)
      }
    } else {
      // Token mode: verify x-siemwp-token against site_tokens table
      log('Token auth mode', { siteId }, 'info')
      const { data: tokenData, error: tokenErr } = await supabase
        .from('site_tokens')
        .select('token_hash')
        .eq('site_id', siteId)
        .gt('expires_at', new Date().toISOString())
        .eq('token_hash', siemwpToken)
        .limit(1)
        .maybeSingle()

      if (tokenErr || !tokenData) {
        return json({ error: 'Invalid or expired x-siemwp-token', request_id: requestId }, 403)
      }
    }

    // Normalize alerts array
    const alerts = Array.isArray(body) ? body : [body]

    // Blocked event types (not part of the SIEM catalog)
    const BLOCKED_EVENT_TYPES = ['xmlrpc_attack', 'xmlrpc.enabled'];

    // Señales de estado sin semántica de alerta: el plugin las emite al
    // actualizarse un componente desactualizado, pero el estado "outdated"
    // vive solo en la pestaña Sistema (no se persisten alertas outdated que
    // resolver). Se aceptan como no-op documentado — nunca rechazarlas.
    const STATUS_ONLY_EVENT_TYPES = ['plugin_outdated_resolved', 'theme_outdated_resolved'];

    // Validate schema of each alert
    const invalid = [] as { index: number, error: string }[]
    const validAlerts = [] as any[]
    let skippedCount = 0
    for (let i = 0; i < alerts.length; i++) {
      // Skip blocked event types silently
      if (BLOCKED_EVENT_TYPES.includes(alerts[i].event_type)) {
        log('Blocked event type skipped', { event_type: alerts[i].event_type, index: i }, 'info')
        skippedCount++
        continue
      }
      if (STATUS_ONLY_EVENT_TYPES.includes(alerts[i].event_type)) {
        log('Status-only event acknowledged (no-op)', { event_type: alerts[i].event_type, index: i }, 'info')
        skippedCount++
        continue
      }
      const v = validateAlertSchema(alerts[i], siteId)
      if (!v.ok) invalid.push({ index: i, error: v.error! })
      else validAlerts.push(alerts[i])
    }

    if (validAlerts.length === 0) {
      // Lote compuesto solo por eventos saltados (no-op): éxito, no error, para
      // que el plugin no lo registre como fallo de envío.
      if (skippedCount > 0 && invalid.length === 0) {
        return json({ status: 'accepted', accepted: 0, skipped: skippedCount, request_id: requestId }, 202)
      }
      return json({ error: 'Validation failed', details: invalid, request_id: requestId }, 400)
    }

    // Intelligent rate limiting by severity
    const now = Date.now()
    const tracker = getTracker(siteId)
    
    // Prune old entries for all severities
    for (const severity in tracker) {
      tracker[severity] = prune(tracker[severity], now)
    }

    // Group alerts by severity and check limits
    const severityCount: { [key: string]: number } = {}
    for (const alert of validAlerts) {
      severityCount[alert.severity] = (severityCount[alert.severity] || 0) + 1
    }

    // Check rate limits for each severity
    for (const [severity, count] of Object.entries(severityCount)) {
      if (!rateLimits[severity as keyof typeof rateLimits]) continue
      
      const limits = rateLimits[severity as keyof typeof rateLimits]
      const currentCount = tracker[severity]?.length || 0
      const totalCount = currentCount + count
      
      // Check burst limit first, then normal limit
      const effectiveLimit = currentCount === 0 ? limits.burst : limits.limit
      
      if (totalCount > effectiveLimit) {
        const retry_after_seconds = secondsUntilWindowReset(tracker[severity], now) || 60
        log('Rate limited', { 
          severity, 
          currentCount, 
          incomingCount: count, 
          limit: effectiveLimit,
          siteId,
          request_id: requestId 
        }, 'warn')
        return json({ 
          error: `rate_limited_${severity}`, 
          retry_after_seconds, 
          current_count: currentCount,
          limit: effectiveLimit,
          request_id: requestId 
        }, 429)
      }
    }

    // OPTIMIZATION: Batch deduplication query
    const eventUuids = validAlerts.map(a => a.event_uuid);
    
    log('Batch dedup check', { count: eventUuids.length }, 'info');
    
    const { data: existingAlerts, error: dedupErr } = await supabase
      .from('alerts')
      .select('event_uuid')
      .in('event_uuid', eventUuids);
    
    if (dedupErr) {
      log('Batch dedup error', { err: dedupErr.message }, 'warn');
    }
    
    const existingUuidsSet = new Set(
      existingAlerts?.map(a => a.event_uuid) || []
    );
    
    log('Dedup results', { 
      total: eventUuids.length, 
      existing: existingUuidsSet.size 
    }, 'info');

    // Prepare inserts
    const toInsert = [] as any[]
    const acceptedUuids: string[] = []
    const dedupedCount = []
    
    for (const alert of validAlerts) {
      const duplicate = existingUuidsSet.has(alert.event_uuid);

      if (duplicate) {
        dedupedCount.push(alert.event_uuid)
        continue
      }
      
      toInsert.push(mapToAlertsDB(alert))
      acceptedUuids.push(alert.event_uuid)
    }

    // Insert new alerts
    if (toInsert.length > 0) {
      const { error: insErr } = await supabase.from('alerts').insert(toInsert)
      if (insErr) {
        log('insert error', { err: insErr.message }, 'error')
        return json({ error: 'insert_failed', request_id: requestId }, 500)
      }

      for (const alertRow of toInsert) {
        try {
          await groupSimilarAlertIfNeeded(supabase, alertRow)
        } catch (groupErr: any) {
          log('smart grouping failed', { err: groupErr?.message, event_uuid: alertRow.event_uuid }, 'warn')
        }
      }

      // Track rate usage by severity
      for (const [severity, count] of Object.entries(severityCount)) {
        if (tracker[severity]) {
          for (let i = 0; i < count; i++) {
            tracker[severity].push(now)
          }
        }
      }
    }

    // Count critical alerts
    const incomingCritical = validAlerts.filter(a => a.severity === 'critical').length;
    
    // Activity log (non-blocking)
    await supabase.from('system_activity_log').insert({
      activity_type: 'real_time_alerts.accepted',
      description: `Accepted ${toInsert.length} of ${validAlerts.length} alerts for site ${siteId} (${incomingCritical} critical)`,
      metadata: { request_id: requestId, site_id: siteId, accepted_event_uuids: acceptedUuids }
    })

    if (!Array.isArray(body) && validAlerts.length === 1) {
      // Single event response with dedup info
      const wasDuped = dedupedCount.length > 0
      return json({ 
        status: 'accepted', 
        event_uuid: validAlerts[0].event_uuid,
        deduped: wasDuped
      }, 202)
    }

    return json({ 
      status: 'accepted', 
      accepted_count: toInsert.length, 
      deduped_count: dedupedCount.length,
      event_uuids: acceptedUuids 
    }, 202)
  } catch (e: any) {
    log('Unhandled error', { message: e?.message }, 'error')
    return json({ error: 'internal_error', request_id: requestId, timestamp: nowIso() }, 500)
  }
})
