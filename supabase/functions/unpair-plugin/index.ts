import { serve } from 'https://deno.land/std@0.208.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-signature',
}

// Helper function to generate request ID
const generateRequestId = () => {
  const timestamp = Date.now()
  const rand = Math.random().toString(36).substring(2, 8)
  return `req_${timestamp}_${rand}`
}

// Helper function for HMAC verification
const toBase64 = (buffer: ArrayBuffer): string => {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
}

const hmacSha256Base64 = async (secret: string, data: string): Promise<string> => {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(data))
  return toBase64(signature)
}

const timingSafeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return result === 0
}

const json = (resBody: any, status = 200) => {
  return new Response(JSON.stringify(resBody), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    status
  })
}

const log = (step: string, details?: any, level: 'info' | 'warn' | 'error' = 'info') => {
  const timestamp = new Date().toISOString()
  const logData = details ? { step, details, timestamp } : { step, timestamp }
  console[level](JSON.stringify(logData))
}

serve(async (req) => {
  const requestId = generateRequestId()
  
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    log('unpair_plugin_started', { request_id: requestId, method: req.method })

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Validate request method
    if (req.method !== 'POST') {
      log('invalid_method', { method: req.method, request_id: requestId }, 'warn')
      return json({
        success: false,
        error: 'Method not allowed',
        request_id: requestId
      }, 405)
    }

    // Parse request body
    const rawBody = await req.text()
    let body: any

    try {
      body = JSON.parse(rawBody)
    } catch (error: any) {
      log('invalid_json', { error: error.message, request_id: requestId }, 'error')
      return json({
        success: false,
        error: 'Invalid JSON in request body',
        request_id: requestId
      }, 400)
    }

    // Validate required fields
    const { site_id, reason, plugin_version, wordpress_version, php_version, occurred_at } = body

    if (!site_id || !reason) {
      log('missing_required_fields', { 
        site_id: !!site_id, 
        reason: !!reason, 
        request_id: requestId 
      }, 'error')
      return json({
        success: false,
        error: 'Missing required fields: site_id, reason',
        request_id: requestId
      }, 400)
    }

    // IGNORE heartbeat_failure unpair requests - only backend timeout (26h) should mark domains as inactive
    if (reason === 'heartbeat_failure') {
      log('heartbeat_failure_ignored', {
        site_id,
        reason,
        message: 'Unpair request with heartbeat_failure reason is ignored. Only backend timeout marks domains inactive.',
        request_id: requestId
      }, 'info')
      return json({
        success: false,
        error: 'Unpair requests with reason "heartbeat_failure" are not allowed. Domain inactivity is managed automatically by backend.',
        request_id: requestId
      }, 400)
    }

    log('unpair_request_received', {
      site_id,
      reason,
      plugin_version,
      wordpress_version,
      php_version,
      occurred_at,
      request_id: requestId
    })

    // Fetch site to validate existence and get API key
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('*')
      .eq('id', site_id)
      .maybeSingle()

    if (siteError || !site) {
      log('site_not_found', { 
        site_id, 
        error: siteError?.message, 
        request_id: requestId 
      }, 'error')
      return json({
        success: false,
        error: 'Site not found',
        request_id: requestId
      }, 404)
    }

    // Firma HMAC OBLIGATORIA.
    //
    // Esta función es públicamente invocable (config.toml: verify_jwt = false) y
    // el UUID del site no es un secreto: solo la firma con signing_secret
    // demuestra que la petición viene del plugin. SIEMWP_Core::unpair_plugin()
    // firma siempre y aborta si no tiene el secreto.
    const signature = req.headers.get('x-signature')
    let signatureValid = false

    if (!signature) {
      log('unauthenticated_unpair_rejected', {
        site_id,
        reason: 'no_signature_provided',
        request_id: requestId
      }, 'error')
      return json({
        success: false,
        error: 'Signature required',
        request_id: requestId
      }, 401)
    }

    try {
      const expectedSignature = await hmacSha256Base64(site.api_key, rawBody)
      signatureValid = timingSafeEqual(signature, expectedSignature)

      if (!signatureValid) {
        log('invalid_signature', {
          site_id,
          signature_provided: true,
          request_id: requestId
        }, 'error')
        return json({
          success: false,
          error: 'Invalid signature',
          request_id: requestId
        }, 403)
      }

      log('signature_verified', { site_id, request_id: requestId })
    } catch (error: any) {
      log('signature_verification_error', {
        site_id,
        error: error.message,
        request_id: requestId
      }, 'error')
      return json({
        success: false,
        error: 'Signature verification failed',
        request_id: requestId
      }, 403)
    }

    // Update site status to inactive with new tracking fields
    //
    // `inactive_reason` es imprescindible: el rechazo 401 de /heartbeat exige
    // status='inactive' AND inactive_reason='plugin_disconnected'. Sin él, el
    // siguiente latido 'online' (el token sigue vigente) devolvería el dominio a
    // 'active' y el unpair se revertiría solo. No se depende del heartbeat
    // 'offline' del plugin, que se envía sin esperar respuesta.
    const updateData: any = {
      status: 'inactive',
      inactive_reason: 'plugin_disconnected',
      unpaired_at: new Date().toISOString(),
      unpair_reason: reason || 'manual',
      updated_at: new Date().toISOString()
    }

    // Only revoke signing secret if it's a security breach
    if (reason === 'security_breach' || reason === 'compromised' || reason === 'suspicious_activity') {
      updateData.signing_secret_revoked_at = new Date().toISOString()
      log('security_unpair_detected', { site_id, reason, request_id: requestId }, 'warn')
    } else {
      log('manual_unpair_detected', { site_id, reason, request_id: requestId })
    }

    const { error: updateError } = await supabase
      .from('sites')
      .update(updateData)
      .eq('id', site_id)

    if (updateError) {
      log('site_update_error', { 
        site_id, 
        error: updateError.message, 
        request_id: requestId 
      }, 'error')
      return json({
        success: false,
        error: 'Failed to update site status',
        request_id: requestId
      }, 500)
    }

    // Los site_tokens NO se caducan aquí, y es deliberado.
    //
    // Este desemparejado es SOFT y reversible: el plugin conserva credenciales
    // para que el operador pueda reconectar desde el panel sin volver al
    // wp-admin. Esa reconexión (push-mitigation → remote_reactivate) exige un
    // token vivo, así que caducarlos convertiría "Desconectar" en una puerta de
    // un solo sentido y dejaría el botón "Reactivar" inservible.
    //
    // Que el token siga vivo no reabre el sitio: `inactive_reason` (escrito
    // arriba) hace que /heartbeat rechace con 401, validateSiemWpToken exige
    // status='active' para los endpoints de alertas, y real-time-alerts y
    // scan-site-info rechazan los sitios inactivos. El único canal que
    // deliberadamente lo acepta es push-mitigation, que es justamente el que
    // necesita funcionar para reactivar. La revocación real ocurre en el borrado
    // del dominio (disconnect-site en modo delete), donde no hay vuelta atrás.

    // Lo que el plugin tuviera aplicado (hardening, IPs bloqueadas, reglas) lo
    // borra él mismo al desemparejarse, así que Core no puede seguir asumiendo
    // que está sincronizado: si no se resetean estos marcadores, no se volvería a
    // empujar nunca tras una reconexión.
    const { error: markersError } = await supabase
      .from('site_configurations')
      .delete()
      .eq('site_id', site_id)
      .in('config_key', ['pairing_whitelist_sync_done', 'pairing_hardening_sync_done', 'pairing_rules_sync_done'])

    if (markersError) {
      log('pairing_marker_reset_error', {
        site_id,
        error: markersError.message,
        request_id: requestId
      }, 'warn')
    }

    // Insert system event for auditing
    const systemEvent = {
      site_id,
      event_uuid: crypto.randomUUID(),
      occurred_at: occurred_at || new Date().toISOString(),
      detected_at: new Date().toISOString(),
      event_type: 'system.site_unpaired',
      severity: 'info',
      domain: site.domain,
      summary: `Site ${site.name} was unpaired`,
      description: `Site was unpaired with reason: ${reason}`,
      dedup_key: `system.site_unpaired.${site_id}.${Date.now()}`,
      details: {
        reason,
        plugin_version,
        wordpress_version,
        php_version,
        signature_verified: signatureValid,
        request_id: requestId
      },
      remediation: {
        steps: [
          'Site has been successfully unpaired',
          'Plugin credentials have been revoked',
          'No further action required unless re-pairing is desired'
        ]
      }
    }

    const { error: eventError } = await supabase
      .from('alerts')
      .insert(systemEvent)

    if (eventError) {
      log('system_event_error', { 
        site_id, 
        error: eventError.message, 
        request_id: requestId 
      }, 'warn')
      // Don't fail the request if event logging fails
    }

    // Log successful unpair
    await supabase
      .from('system_activity_log')
      .insert({
        activity_type: 'site_unpaired',
        description: `Site ${site.name} (${site_id}) was unpaired`,
        metadata: {
          site_id,
          reason,
          plugin_version,
          wordpress_version,
          php_version,
          signature_verified: signatureValid,
          request_id: requestId
        }
      })

    log('site_unpaired_successfully', { 
      site_id, 
      domain: site.domain, 
      reason, 
      request_id: requestId 
    })

    return json({
      success: true,
      status: 'inactive',
      request_id: requestId
    })

  } catch (error: any) {
    log('unpair_plugin_error', { 
      error: error.message, 
      stack: error.stack, 
      request_id: requestId 
    }, 'error')
    
    return json({
      success: false,
      error: 'Internal server error',
      request_id: requestId
    }, 500)
  }
})