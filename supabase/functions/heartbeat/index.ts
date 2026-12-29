import { organizationWhitelistForSite, syncOrganizationWhitelist } from '../_shared/organization-whitelist.ts'
import { serve } from 'https://deno.land/std@0.208.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { buildSafeWordPressBase, postToWordPressRest, resetPairingSyncMarkers } from '../_shared/wordpress-push.ts'
import { markChannelTokenSeen } from '../_shared/channel-token.ts'
import { commitRotationIfPluginSwitched } from '../_shared/credential-rotation.ts'
import { supportsIpTrust } from '../../../src/utils/cloudflareRanges.ts'
import {
  validateIpResolution, decideBehindCloudflare, detectionIsDue, alertSourceIp, buildIpTrustPayload,
  HEURISTIC_WINDOW_MS, type IpResolution,
} from '../_shared/proxy-detection.ts'

declare const EdgeRuntime: { waitUntil?: (promise: Promise<unknown>) => void } | undefined

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-siemwp-token',
}

function normalizeUrl(url: string): string {
  return url
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '')
    .toLowerCase()
}

// Timeout corto para evitar que el heartbeat quede colgado esperando al WordPress del cliente.
// Si el sitio no responde en 5s, el sync se reintenta en el siguiente heartbeat (idempotente).
const PUSH_TIMEOUT_MS = 5000

// Whitelist exacta de códigos de warning de salud que el plugin puede reportar
// (espejo de SIEMWP_Health_Warnings::ALLOWED_CODES en el plugin 1.4.0+).
const HEALTH_WARNING_CODES = new Set([
  'wp_cron_external_cron_required',
  'wp_cron_missing_schedule',
  'wp_cron_fallback_active',
  'wp_cron_no_recent_success',
  'wp_cron_stale_success',
  'storage_db_fallback',
  'firewall_storage_cannot_create',
  'firewall_storage_not_writable',
  'log_storage_not_writable',
])

const HEALTH_WARNINGS_MAX = 10

// null = campo ausente o malformado → NO tocar la columna (plugins <1.4.0).
// [] = el plugin reporta explícitamente "sano" → vaciar la columna (recuperación).
function sanitizeHealthWarnings(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null
  const codes = new Set<string>()
  for (const item of raw) {
    const code = typeof item === 'string'
      ? item
      : (item && typeof (item as Record<string, unknown>).code === 'string'
        ? (item as Record<string, string>).code
        : '')
    if (code && code.length <= 64 && HEALTH_WARNING_CODES.has(code)) {
      codes.add(code)
    }
    if (codes.size >= HEALTH_WARNINGS_MAX) break
  }
  return [...codes].sort()
}

// Push a un endpoint REST del plugin probando /wp-json/ y, si esa ruta no
// existe (permalinks simples), ?rest_route=. Devuelve sólo si la acción se
// entregó de verdad.
async function pushToPlugin(domain: string, options: RequestInit): Promise<{ ok: boolean; detail: string }> {
  const result = await postToWordPressRest(domain, '/siem-wordpress/v1/receive-mitigation', options, {
    timeoutMs: PUSH_TIMEOUT_MS,
    // Mismo flag que push-mitigation: bajar a http:// enviaría el token del canal
    // en claro.
    allowInsecureHttpFallback: Deno.env.get('ALLOW_INSECURE_WP_HTTP_FALLBACK') === 'true',
    logPrefix: '[heartbeat]',
  })
  if (!result.ok) return { ok: false, detail: result.error.message }
  if (result.data?.success === false) return { ok: false, detail: 'WordPress reported failure' }
  return { ok: true, detail: 'ok' }
}

// Plugin >= 1.4.7 reports its own view (ip_resolution); it is stored as-is on
// every heartbeat. cloudflare_detection is recomputed at most once a day (or
// when the plugin's latch flips) and is what the mitigation guards read.
// Best-effort: never fails the heartbeat.
async function refreshCloudflareDetection(supabase: any, siteId: string, pluginVersion: unknown, ipResolution: IpResolution | null, receivedAt: string) {
  if (ipResolution) {
    await supabase.from('site_configurations').upsert({
      site_id: siteId,
      config_key: 'plugin_ip_resolution',
      config_value: { ...ipResolution, plugin_version: typeof pluginVersion === 'string' ? pluginVersion : null, received_at: receivedAt },
      updated_at: receivedAt,
    }, { onConflict: 'site_id,config_key' })
  }

  const { data: previous, error: previousError } = await supabase
    .from('site_configurations')
    .select('config_value')
    .eq('site_id', siteId)
    .eq('config_key', 'cloudflare_detection')
    .maybeSingle()
  if (previousError) return
  const now = Date.now()
  const trustedResolution = ipResolution && supportsIpTrust(pluginVersion) ? ipResolution : null
  if (!detectionIsDue(previous?.config_value, now, trustedResolution)) return

  let alertIps: unknown[] = []
  if (!trustedResolution) {
    const { data: alerts, error: alertsError } = await supabase
      .from('alerts')
      .select('source, details')
      .eq('site_id', siteId)
      .gte('created_at', new Date(now - HEURISTIC_WINDOW_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(1000)
    if (alertsError) return
    alertIps = (alerts || []).map(alertSourceIp)
  }

  const detection = decideBehindCloudflare({ pluginVersion, ipResolution: trustedResolution, alertIps, now, previous: previous?.config_value })
  await supabase.from('site_configurations').upsert({
    site_id: siteId,
    config_key: 'cloudflare_detection',
    config_value: detection,
    updated_at: detection.checked_at,
  }, { onConflict: 'site_id,config_key' })
  if (detection.behind && !(previous?.config_value as Record<string, unknown> | null)?.behind) {
    console.log(`[HEARTBEAT] Site ${siteId} marked behind Cloudflare (${detection.method}, share=${detection.share}, sample=${detection.sample})`)
  } else if (!detection.behind && (previous?.config_value as Record<string, unknown> | null)?.behind) {
    console.log(`[HEARTBEAT] Site ${siteId} no longer marked behind Cloudflare (${detection.method}, share=${detection.share}, sample=${detection.sample})`)
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Get plugin token from header
    const pluginToken = req.headers.get('x-siemwp-token')
    if (!pluginToken) {
      return new Response(
        JSON.stringify({ success: false, error: 'missing_token', message: 'The x-siemwp-token header is required.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      )
    }

    // Verify token and get site
    const { data: tokenData, error: tokenError } = await supabase
      .from('site_tokens')
      .select('site_id, expires_at')
      .eq('token_hash', pluginToken)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle()

    // Token desconocido o caducado = fallo de AUTENTICACIÓN (401), no error
    // interno: un 5xx lo trata el plugin como transitorio y reintentaría para
    // siempre contra un dominio ya borrado del panel. Con un 401 acumula
    // auth_failures y, al tercero, ejecuta su soft-disconnect. Los 3 intentos son
    // la protección contra un blip puntual.
    //
    // `tokenError` NO significa "token desconocido": supabase-js lo rellena
    // también con fallos de red y de PostgREST (5xx, pool saturado, statement
    // timeout, reinicio del proyecto). Ahí hay que responder 5xx: con un 401, una
    // caída larga del backend haría que TODOS los sitios ejecutaran el
    // soft-disconnect, que apaga hardening y blocklist en cada web.
    if (tokenError) {
      console.error('[HEARTBEAT] Token lookup failed:', tokenError.message)
      return new Response(
        JSON.stringify({ success: false, error: 'token_lookup_failed' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 503 }
      )
    }

    if (!tokenData) {
      // Si hay lápida de desconexión, decimos por qué; si no, respuesta genérica.
      const { data: tombstone } = await supabase
        .from('site_disconnections')
        .select('reason, domain')
        .eq('token_hash', pluginToken)
        .order('requested_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (tombstone) {
        await supabase
          .from('site_disconnections')
          .update({ confirmed_at: new Date().toISOString() })
          .eq('token_hash', pluginToken)
          .is('confirmed_at', null)
        console.log(`[HEARTBEAT] Token de un sitio desconectado (${tombstone.domain}); confirmada la lápida`)
      }

      return new Response(
        JSON.stringify({
          success: false,
          error: tombstone ? 'site_deleted' : 'invalid_token',
          message: tombstone
            ? 'This domain no longer exists in the SIEM WordPress panel. The plugin must disconnect.'
            : 'Invalid credentials. Pair the plugin again from the SIEM WordPress panel.',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      )
    }

    // An empty or malformed body is a client error: a 5xx would make the plugin retry.
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return new Response(
        JSON.stringify({ success: false, error: 'invalid_json', message: 'The request body must be a JSON object.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    const {
      status,
      plugin_version,
      wordpress_version,
      php_version,
      latency_ms,
      system_info,
      health_warnings,
      ip_resolution
    } = body

    const disconnectReason = typeof system_info?.disconnect_reason === 'string'
      ? system_info.disconnect_reason
      : null
    const disconnectSource = typeof system_info?.disconnect_source === 'string'
      ? system_info.disconnect_source
      : null

    // Record heartbeat and capture DB timestamp
    const { data: hbRow, error: heartbeatError } = await supabase
      .from('heartbeats')
      .insert({
        site_id: tokenData.site_id,
        status: status || 'online',
        plugin_version,
        wordpress_version,
        php_version,
        latency_ms
      })
      .select('created_at')
      .single()

    if (heartbeatError) {
      console.error('Heartbeat insert error:', heartbeatError)
      throw new Error('Failed to record heartbeat')
    }

    const hbCreatedAt = hbRow?.created_at || new Date().toISOString()

    // Renovación deslizante del token.
    //
    // redeem_pairing emite con expires_at = now() + 365 días y solo se renueva
    // aquí: un token caducado da 401 y, al tercero, el plugin ejecuta su
    // soft-disconnect en una web perfectamente sana. Se escribe sólo cuando quedan
    // menos de 90 días, así que el heartbeat normal no paga ninguna escritura
    // extra.
    const RENEW_THRESHOLD_MS = 90 * 24 * 60 * 60 * 1000
    const expiresAtMs = tokenData.expires_at ? Date.parse(tokenData.expires_at) : NaN
    if (Number.isFinite(expiresAtMs) && expiresAtMs - Date.now() < RENEW_THRESHOLD_MS) {
      const { error: renewError } = await supabase
        .from('site_tokens')
        .update({ expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString() })
        .eq('token_hash', pluginToken)
      if (renewError) {
        console.warn(`[HEARTBEAT] ⚠️ Could not renew token for site ${tokenData.site_id}:`, renewError.message)
      } else {
        console.log(`[HEARTBEAT] 🔁 Token renewed for site ${tokenData.site_id}`)
      }
    }

    // Este es el token que el plugin guarda: las llamadas de Core al WordPress
    // deben usar este y no el último emitido (un sitio puede tener varios
    // vigentes). Como mucho una escritura cada 15 min; nunca lanza.
    await markChannelTokenSeen(supabase, pluginToken)

    // Rotación de credenciales cuya respuesta Core perdió: el plugin ya late con
    // el token nuevo, así que se confirma aquí. Una consulta indexada; nunca lanza.
    await commitRotationIfPluginSwitched(supabase, tokenData.site_id, pluginToken)

    // Check current domain status
    const { data: currentSite } = await supabase
      .from('sites')
      .select('status, inactive_reason, domain')
      .eq('id', tokenData.site_id)
      .single()

    // Validate home_url matches registered domain on connection
    if (status === 'online' && system_info?.home_url && currentSite?.domain) {
      const normalizedRegistered = normalizeUrl(currentSite.domain)
      const normalizedPlugin = normalizeUrl(system_info.home_url)
      
      if (normalizedRegistered !== normalizedPlugin) {
        console.warn(`[HEARTBEAT] ❌ Domain mismatch for site ${tokenData.site_id}: registered="${currentSite.domain}" plugin="${system_info.home_url}"`)
        return new Response(
          JSON.stringify({
            success: false,
            error: 'domain_mismatch',
            message: `The plugin URL (${system_info.home_url}) does not match the registered domain (${currentSite.domain}). Disconnect the site in the panel and add it again with its current URL.`,
            registered_domain: currentSite.domain,
            plugin_home_url: system_info.home_url
          }),
          {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 409
          }
        )
      }
    }

    // If the site was explicitly disconnected (remote_disconnect or manual unpair),
    // reject the heartbeat with 401 so the plugin auto-disconnects
    if (currentSite?.status === 'inactive' && currentSite?.inactive_reason === 'plugin_disconnected') {
      console.log(`[HEARTBEAT] ❌ Rejecting heartbeat for disconnected site ${tokenData.site_id}`)
      return new Response(
        JSON.stringify({
          success: false,
          error: 'site_disconnected',
          message: 'This site was disconnected from the SIEM panel. Pair the plugin again to reconnect it.'
        }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 401
        }
      )
    }

    // Map plugin status to valid DB status values
    // Plugin sends 'online'/'offline', DB expects 'active'/'inactive'/'pending'
    let newStatus = currentSite?.status || 'active'
    let newInactiveReason = currentSite?.inactive_reason

    if (status === 'online') {
      // Plugin connected/reconnected → activate
      console.log(`✅ Plugin online for domain ${tokenData.site_id} - setting active`)
      newStatus = 'active'
      newInactiveReason = null
    } else if (status === 'offline') {
      // Plugin explicitly reported an offline state. Keep this separate from
      // heartbeat timeout so operators know whether the client disabled it.
      console.log(`⏸️ Plugin offline for domain ${tokenData.site_id} - setting inactive`)
      newStatus = 'inactive'
      newInactiveReason = disconnectReason === 'plugin_deactivated_by_user'
        ? 'plugin_deactivated_by_user'
        : 'plugin_disconnected'
    } else if (currentSite?.status === 'inactive' && currentSite?.inactive_reason === 'heartbeat_timeout') {
      // Regular heartbeat received while inactive due to timeout → reactivate
      console.log(`♻️ Reactivating domain ${tokenData.site_id} after receiving heartbeat`)
      newStatus = 'active'
      newInactiveReason = null
    } else if (currentSite?.status === 'pending') {
      // First heartbeat for pending domain → activate
      console.log(`✅ Activating pending domain ${tokenData.site_id} after first heartbeat`)
      newStatus = 'active'
      newInactiveReason = null
    }

    // Update site's last heartbeat using the exact DB timestamp from heartbeats
    const updateTimestamp = hbCreatedAt
    console.log(`[HEARTBEAT] Updating site ${tokenData.site_id} with last_heartbeat (DB): ${updateTimestamp}`)
    
    const siteUpdate: Record<string, unknown> = {
      last_heartbeat: updateTimestamp,
      plugin_version,
      status: newStatus,
      inactive_reason: newInactiveReason
    }

    // Solo en heartbeats online y con campo bien formado: [] sano vacía la
    // columna (recuperación), null (ausente/malformado) la deja intacta para
    // no machacar el último estado conocido con plugins <1.4.0 u offline.
    const sanitizedHealthWarnings = sanitizeHealthWarnings(health_warnings)
    if (status === 'online' && sanitizedHealthWarnings !== null) {
      siteUpdate.health_warnings = sanitizedHealthWarnings
      siteUpdate.health_warnings_updated_at = updateTimestamp
    }

    let { data: updateData, error: updateError } = await supabase
      .from('sites')
      .update(siteUpdate)
      .eq('id', tokenData.site_id)
      .select()

    // La frontera autoritativa de cuota (trigger de la base de datos) aborta con
    // SQ001 cualquier transición a 'active' que supere el límite de dominios. En
    // ese caso se reintenta el update sin tocar el estado, para no perder
    // last_heartbeat ni la versión del plugin, y se informa del motivo real en
    // vez de devolver un 500 que el plugin reintentaría sin fin.
    let quotaBlocked = false
    if (updateError && (updateError as { code?: string }).code === 'SQ001') {
      quotaBlocked = true
      console.warn(`[HEARTBEAT] ⚠️ Activación bloqueada por cuota para ${tokenData.site_id}; se guarda el latido sin cambiar el estado`)
      const heartbeatOnlyUpdate: Record<string, unknown> = { ...siteUpdate }
      delete heartbeatOnlyUpdate.status
      delete heartbeatOnlyUpdate.inactive_reason
      const retry = await supabase
        .from('sites')
        .update(heartbeatOnlyUpdate)
        .eq('id', tokenData.site_id)
        .select()
      updateData = retry.data
      updateError = retry.error
    }

    if (updateError) {
      console.error(`[HEARTBEAT] ❌ Error updating site ${tokenData.site_id}:`, updateError)
      throw new Error(`Failed to update site: ${updateError.message}`)
    }

    if (quotaBlocked) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'quota_exceeded',
          message: 'The domain limit configured for this installation has been reached, so this domain cannot be activated again. Deactivate another domain in the SIEM WordPress panel.',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 409 }
      )
    }

    if (!updateData || updateData.length === 0) {
      console.warn(`[HEARTBEAT] ⚠️ No rows updated for site ${tokenData.site_id}. Site may not exist.`)
    } else {
      console.log(`[HEARTBEAT] ✅ Successfully updated site ${tokenData.site_id}. New last_heartbeat: ${updateData[0].last_heartbeat}`)
    }

    // Auto-resolver avisos de desconexión al recibir señal del plugin. El bloque de
    // recovery de check-heartbeat-timeouts exige sites.status='inactive', pero esta
    // función ya ha puesto el site en 'active' en la misma request, así que hay que
    // cerrar aquí heartbeat_lost / plugin_disconnected / plugin_deactivated_by_user.
    if (status === 'online') {
      await supabase.from('site_connection_checks').update({consecutive_failures:0,first_failure_at:null,notified_kind:null,lease:null,lease_expires_at:null}).eq('site_id',tokenData.site_id)
      const { data: resolvedAlerts, error: resolveError } = await supabase
        .from('alerts')
        .update({
          status: 'resolved',
          resolved_at: hbCreatedAt,
          resolution_type: 'heartbeat_recovery',
          resolution_note: 'Auto-resolved: heartbeat received, the plugin has reconnected.',
        })
        .eq('site_id', tokenData.site_id)
        .in('event_type', ['heartbeat_lost', 'plugin_disconnected', 'plugin_deactivated_by_user'])
        .in('status', ['open', 'acknowledged'])
        .select('event_uuid')

      if (resolveError) {
        console.warn(`[HEARTBEAT] ⚠️ Failed to auto-resolve disconnect alerts for site ${tokenData.site_id}:`, resolveError.message)
      } else if (resolvedAlerts && resolvedAlerts.length > 0) {
        console.log(`[HEARTBEAT] ✅ Auto-resolved ${resolvedAlerts.length} disconnect alert(s) for site ${tokenData.site_id}`)
      }
    }

    if (status === 'offline') {
      // Al desconectarse (desemparejado manual desde wp-admin o desactivación del
      // plugin) el agente ejecuta shutdown_managed_protections() y borra hardening,
      // IPs bloqueadas, whitelist y reglas. Sin resetear estos marcadores, Core
      // seguiría creyendo que el plugin ya tiene esa configuración y no la
      // re-empujaría nunca al reconectar.
      await resetPairingSyncMarkers(supabase, tokenData.site_id, 'plugin_offline')

      const eventType = newInactiveReason === 'plugin_deactivated_by_user' ? 'plugin_deactivated_by_user' : 'plugin_disconnected'
      const summary = newInactiveReason === 'plugin_deactivated_by_user'
        ? `Plugin deactivated from WordPress: ${currentSite?.domain || tokenData.site_id}`
        : `Plugin reported as offline: ${currentSite?.domain || tokenData.site_id}`
      const description = newInactiveReason === 'plugin_deactivated_by_user'
        ? 'The SIEM WordPress plugin was deactivated by hand in WordPress. This does not mean that the website is down.'
        : 'The SIEM WordPress plugin explicitly reported an offline state. This is not a heartbeat timeout.'

      const details = {
        reason: newInactiveReason,
        disconnect_reason: disconnectReason,
        disconnect_source: disconnectSource,
        user_id: system_info?.user_id ?? null,
        user_login: system_info?.user_login ?? null,
        user_email: system_info?.user_email ?? null,
        user_ip: system_info?.user_ip ?? null,
        reported_at: hbCreatedAt,
        site_url: system_info?.site_url ?? null,
        home_url: system_info?.home_url ?? null,
      }

      const { data: existingDisconnectAlert } = await supabase
        .from('alerts')
        .select('event_uuid, details')
        .eq('site_id', tokenData.site_id)
        .eq('event_type', eventType)
        .in('status', ['open', 'acknowledged'])
        .maybeSingle()

      if (existingDisconnectAlert?.event_uuid) {
        await supabase
          .from('alerts')
          .update({
            severity: 'high',
            last_seen_at: hbCreatedAt,
            details: { ...(existingDisconnectAlert.details || {}), ...details },
          })
          .eq('event_uuid', existingDisconnectAlert.event_uuid)
      } else {
        await supabase.from('alerts').insert({
          event_uuid: crypto.randomUUID(),
          site_id: tokenData.site_id,
          domain: currentSite?.domain || system_info?.home_url || 'unknown',
          event_type: eventType,
          severity: 'high',
          occurred_at: hbCreatedAt,
          detected_at: hbCreatedAt,
          last_seen_at: hbCreatedAt,
          dedup_key: `${tokenData.site_id}_${eventType}`,
          summary,
          description,
          status: 'open',
          details,
          source: { ip: system_info?.user_ip || 'WordPress' },
          remediation: {
            summary: newInactiveReason === 'plugin_deactivated_by_user' ? 'Confirm whether the plugin was deactivated on purpose' : 'Check the connection of the plugin',
            steps: newInactiveReason === 'plugin_deactivated_by_user'
              ? ['Ask the administrator of the WordPress site before treating it as an outage', 'Activate SIEM WordPress again in WordPress if it was an accident', 'Confirm that the next heartbeat arrives']
              : ['Check the state of the plugin in WordPress', 'Review recent updates or credential changes', 'Reconnect it from the domains page of SIEM WordPress if needed'],
          },
        })
      }

      await supabase.from('system_activity_log').insert({
        activity_type: eventType,
        description: summary,
        metadata: { site_id: tokenData.site_id, inactive_reason: newInactiveReason, ...details },
      })
    }

    // Pairing syncs en background — NO bloquean la respuesta al plugin: dependen
    // de un WordPress ajeno que puede tardar. Los syncs son idempotentes: si
    // fallan, se reintentan en el siguiente heartbeat.
    const pairingSyncTask = (async () => {
      if (status !== 'online') return
      try { await syncOrganizationWhitelist(supabase, {id:tokenData.site_id,domain:currentSite.domain,status:'active'}) } catch { console.warn('[HEARTBEAT] Organization whitelist sync pending') }

      // One-time whitelist sync to plugin after pairing (retry each heartbeat until success)
      try {
        const { data: syncMarker } = await supabase
          .from('site_configurations')
          .select('config_value')
          .eq('site_id', tokenData.site_id)
          .eq('config_key', 'pairing_whitelist_sync_done')
          .maybeSingle()

        const alreadySynced = syncMarker?.config_value === true

        if (!alreadySynced) {
          const { data: whitelistConfig } = await supabase
            .from('site_configurations')
            .select('config_value')
            .eq('site_id', tokenData.site_id)
            .eq('config_key', 'ip_whitelist')
            .maybeSingle()

          const whitelistIPs = Array.isArray(whitelistConfig?.config_value)
            ? [...new Set(whitelistConfig.config_value.map((ip: unknown) => String(ip).trim()).filter(Boolean))]
            : []

          const canPush = currentSite?.domain ? Boolean(buildSafeWordPressBase(currentSite.domain)) : false

          if (whitelistIPs.length > 0 && canPush) {
            let allSucceeded = true
            for (const ip of whitelistIPs) {
              const pushed = await pushToPlugin(currentSite!.domain, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-siemwp-token': pluginToken,
                  'x-site-id': tokenData.site_id,
                },
                body: JSON.stringify({
                  action: 'push_whitelist_add',
                  ip,
                  timestamp: new Date().toISOString(),
                }),
              })

              if (!pushed.ok) {
                allSucceeded = false
                console.warn(`[HEARTBEAT] ⚠️ Whitelist push failed for ${ip}: ${pushed.detail}`)
              } else {
                console.log(`[HEARTBEAT] ✅ Whitelist IP pushed to plugin: ${ip}`)
              }
            }

            if (allSucceeded) {
              await supabase
                .from('site_configurations')
                .upsert({
                  site_id: tokenData.site_id,
                  config_key: 'pairing_whitelist_sync_done',
                  config_value: true,
                  updated_at: new Date().toISOString()
                }, { onConflict: 'site_id,config_key' })

              console.log(`[HEARTBEAT] ✅ Pairing whitelist sync completed for site ${tokenData.site_id}`)
            }
          } else {
            // Nothing to sync; mark as done to avoid unnecessary work
            await supabase
              .from('site_configurations')
              .upsert({
                site_id: tokenData.site_id,
                config_key: 'pairing_whitelist_sync_done',
                config_value: true,
                updated_at: new Date().toISOString()
              }, { onConflict: 'site_id,config_key' })
          }
        }
      } catch (syncErr) {
        console.warn('[HEARTBEAT] ⚠️ Pairing whitelist sync failed (will retry on next heartbeat):', syncErr instanceof Error ? syncErr.message : syncErr)
      }

      // One-time hardening sync to plugin after pairing (retry each heartbeat until success)
      try {
        const { data: hardeningSyncMarker } = await supabase
          .from('site_configurations')
          .select('config_value')
          .eq('site_id', tokenData.site_id)
          .eq('config_key', 'pairing_hardening_sync_done')
          .maybeSingle()

        const hardeningAlreadySynced = hardeningSyncMarker?.config_value === true

        if (!hardeningAlreadySynced) {
          const { data: hardeningConfig } = await supabase
            .from('site_configurations')
            .select('config_value')
            .eq('site_id', tokenData.site_id)
            .eq('config_key', 'hardening_state')
            .maybeSingle()

          const settings = hardeningConfig?.config_value as Record<string, unknown> | null
          const hasActiveToggles = settings && Object.values(settings).some(v => v === true)

          const canPushHardening = currentSite?.domain ? Boolean(buildSafeWordPressBase(currentSite.domain)) : false

          if (hasActiveToggles && canPushHardening) {
            try {
              const pushResponse = await pushToPlugin(currentSite!.domain, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-siemwp-token': pluginToken,
                  'x-site-id': tokenData.site_id,
                },
                body: JSON.stringify({
                  action: 'push_hardening',
                  settings,
                  timestamp: new Date().toISOString(),
                }),
              })

              if (pushResponse.ok) {
                await supabase
                  .from('site_configurations')
                  .upsert({
                    site_id: tokenData.site_id,
                    config_key: 'pairing_hardening_sync_done',
                    config_value: true,
                    updated_at: new Date().toISOString()
                  }, { onConflict: 'site_id,config_key' })
                console.log(`[HEARTBEAT] ✅ Pairing hardening sync completed for site ${tokenData.site_id}`)
              } else {
                console.warn(`[HEARTBEAT] ⚠️ Hardening push failed: ${pushResponse.detail} - will retry`)
              }
            } catch (pushErr) {
              console.warn('[HEARTBEAT] ⚠️ Hardening push aborted/failed:', pushErr instanceof Error ? pushErr.message : pushErr)
            }
          } else {
            // No active hardening or no domain; mark as done
            await supabase
              .from('site_configurations')
              .upsert({
                site_id: tokenData.site_id,
                config_key: 'pairing_hardening_sync_done',
                config_value: true,
                updated_at: new Date().toISOString()
              }, { onConflict: 'site_id,config_key' })
          }
        }
      } catch (hardeningSyncErr) {
        console.warn('[HEARTBEAT] ⚠️ Pairing hardening sync failed (will retry):', hardeningSyncErr instanceof Error ? hardeningSyncErr.message : hardeningSyncErr)
      }

      // One-time mitigation-rules sync to plugin after pairing (retry each heartbeat until success).
      // Así las reglas de mitigación / IPs bloqueadas de la plantilla de dominio no esperan al
      // cron diario del plugin (que puede no correr si WP-Cron está roto).
      // 'push_rules' ensambla mitigation_rules + whitelist + blocked_ips desde la BD.
      try {
        const { data: rulesSyncMarker } = await supabase
          .from('site_configurations')
          .select('config_value')
          .eq('site_id', tokenData.site_id)
          .eq('config_key', 'pairing_rules_sync_done')
          .maybeSingle()

        const rulesAlreadySynced = rulesSyncMarker?.config_value === true

        // Si la web bloquea la REST API a SIEM WordPress (otro plugin de seguridad),
        // reintentar en cada latido solo repite la misma petición rechazada
        // contra el WordPress del cliente: se pausa hasta la fecha guardada.
        let rulesRetryPaused = false
        if (!rulesAlreadySynced) {
          const { data: retryAfterRow } = await supabase
            .from('site_configurations')
            .select('config_value')
            .eq('site_id', tokenData.site_id)
            .eq('config_key', 'pairing_rules_sync_retry_after')
            .maybeSingle()
          const retryAfterMs = typeof retryAfterRow?.config_value === 'string' ? Date.parse(retryAfterRow.config_value) : NaN
          rulesRetryPaused = Number.isFinite(retryAfterMs) && retryAfterMs > Date.now()
        }

        if (!rulesAlreadySynced && !rulesRetryPaused) {
          const { data: rulesConfig } = await supabase
            .from('site_configurations')
            .select('config_value')
            .eq('site_id', tokenData.site_id)
            .eq('config_key', 'mitigation_rules')
            .maybeSingle()

          const hasRules = Array.isArray(rulesConfig?.config_value) && rulesConfig.config_value.length > 0

          // 'push_rules' transporta también blocked_ips y whitelist
          // (push-mitigation ensambla las tres cosas), no sólo mitigation_rules.
          // Por eso no se condiciona solo a hasRules: un sitio puede tener IPs
          // bloqueadas y ninguna regla.
          const { count: activeBlockedIps } = await supabase
            .from('blocked_ips')
            .select('id', { count: 'exact', head: true })
            .eq('site_id', tokenData.site_id)
            .eq('is_active', true)

          if (hasRules || (activeBlockedIps ?? 0) > 0) {
            try {
              // Esta llamada es a la PROPIA Supabase, no al WordPress del
              // cliente: no aplica ni el fallback de TLS ni las dos formas de
              // ruta REST. Timeout holgado porque push-mitigation puede tardar
              // hasta 15 s esperando al sitio, y esto corre en background.
              const internalController = new AbortController()
              const internalTimeout = setTimeout(() => internalController.abort(), 20000)
              let pushResponse: Response
              try {
                pushResponse = await fetch(
                  `${Deno.env.get('SUPABASE_URL')}/functions/v1/push-mitigation`,
                  {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
                      'x-internal-mitigation-secret': Deno.env.get('PUSH_MITIGATION_INTERNAL_SECRET') ?? '',
                    },
                    body: JSON.stringify({ site_id: tokenData.site_id, action: 'push_rules' }),
                    signal: internalController.signal,
                  }
                )
              } finally {
                clearTimeout(internalTimeout)
              }

              if (pushResponse.ok) {
                await supabase
                  .from('site_configurations')
                  .upsert({
                    site_id: tokenData.site_id,
                    config_key: 'pairing_rules_sync_done',
                    config_value: true,
                    updated_at: new Date().toISOString()
                  }, { onConflict: 'site_id,config_key' })
                console.log(`[HEARTBEAT] ✅ Pairing mitigation-rules sync completed for site ${tokenData.site_id}`)
              } else {
                const respText = await pushResponse.text().catch(() => '')
                let errorKind = ''
                try { errorKind = String(JSON.parse(respText)?.error_kind ?? '') } catch { errorKind = '' }
                if (errorKind === 'rest_blocked_by_site') {
                  const retryAfter = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
                  await supabase
                    .from('site_configurations')
                    .upsert({
                      site_id: tokenData.site_id,
                      config_key: 'pairing_rules_sync_retry_after',
                      config_value: retryAfter,
                      updated_at: new Date().toISOString()
                    }, { onConflict: 'site_id,config_key' })
                  console.warn(`[HEARTBEAT] ⚠️ Mitigation-rules push blocked by the site's REST API policy (${pushResponse.status}) - paused until ${retryAfter}`)
                } else {
                  console.warn(`[HEARTBEAT] ⚠️ Mitigation-rules push failed: ${pushResponse.status} ${respText} - will retry`)
                }
              }
            } catch (pushErr) {
              console.warn('[HEARTBEAT] ⚠️ Mitigation-rules push aborted/failed:', pushErr instanceof Error ? pushErr.message : pushErr)
            }
          } else {
            // No mitigation rules to sync; mark as done to avoid unnecessary work
            await supabase
              .from('site_configurations')
              .upsert({
                site_id: tokenData.site_id,
                config_key: 'pairing_rules_sync_done',
                config_value: true,
                updated_at: new Date().toISOString()
              }, { onConflict: 'site_id,config_key' })
          }
        }
      } catch (rulesSyncErr) {
        console.warn('[HEARTBEAT] ⚠️ Pairing mitigation-rules sync failed (will retry):', rulesSyncErr instanceof Error ? rulesSyncErr.message : rulesSyncErr)
      }
    })()

    if (status === 'online') {
      const detectionTask = refreshCloudflareDetection(supabase, tokenData.site_id, plugin_version, validateIpResolution(ip_resolution), hbCreatedAt)
        .catch(err => console.warn('[HEARTBEAT] Cloudflare detection pending:', err instanceof Error ? err.message : err))
      if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) {
        EdgeRuntime.waitUntil(detectionTask)
      }
    }

    // Mantener el worker vivo hasta que terminen los syncs sin bloquear la respuesta al plugin.
    // EdgeRuntime es global en Supabase Edge Functions; en entorno local hace fallback a fire-and-forget.
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) {
      EdgeRuntime.waitUntil(pairingSyncTask)
    }

    // Get site configuration updates
    const { data: configs } = await supabase
      .from('site_configurations')
      .select('config_key, config_value, updated_at')
      .eq('site_id', tokenData.site_id)

    // Get system-wide API endpoint configuration
    const { data: systemConfigs } = await supabase
      .from('system_configurations')
      .select('config_key, config_value')
      .in('config_key', ['api_endpoint'])

    const configMap = configs?.reduce((acc, config) => {
      acc[config.config_key] = config.config_value
      return acc
    }, {} as Record<string, any>) || {}

    // ip_trust travels in the same v1 shape as in push_rules (site_id and a
    // server-assigned revision), never as the raw panel row. Plugin 1.4.7
    // applies it only if the revision is newer; 1.4.6 ignores `config`.
    delete configMap.ip_trust
    const ipTrustRow = configs?.find(config => config.config_key === 'ip_trust')
    const ipTrustPayload = ipTrustRow ? buildIpTrustPayload(tokenData.site_id, ipTrustRow.config_value, ipTrustRow.updated_at) : null
    if (ipTrustPayload) configMap.ip_trust = ipTrustPayload

    // Add system configurations to response
    systemConfigs?.forEach(config => {
      configMap[config.config_key] = config.config_value
    })

    let organizationWhitelist = null
    try { organizationWhitelist = await organizationWhitelistForSite(supabase, tokenData.site_id) } catch { console.warn('[HEARTBEAT] Organization whitelist unavailable') }
    console.log('Heartbeat recorded for site:', tokenData.site_id)

    return new Response(
      JSON.stringify({
        success: true,
        timestamp: new Date().toISOString(),
        organization_whitelist: organizationWhitelist,
        config: configMap
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200
      }
    )
  } catch (error) {
    console.error('Error in heartbeat:', error instanceof Error ? error.message : error)
    return new Response(
      JSON.stringify({
        success: false,
        error: 'An error occurred',
        request_id: crypto.randomUUID()
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500
      }
    )
  }
})
