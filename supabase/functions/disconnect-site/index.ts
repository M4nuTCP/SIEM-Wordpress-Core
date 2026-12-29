// Desconectar / eliminar un dominio, de forma que el plugin se entere SIEMPRE.
//
// ── Por qué existe ──────────────────────────────────────────────────────────
//
//   El push al plugin depende de que un WordPress ajeno sea alcanzable, con el
//   dominio exacto, sin WAF y sin redirects, así que solo es una aceleración. Lo
//   autoritativo es el estado deseado en Core, que se escribe ANTES del push y
//   que el plugin descubre en su siguiente latido:
//
//     disconnect  → sites.status='inactive', inactive_reason='plugin_disconnected'
//                   → /heartbeat responde 401 → el plugin se auto-desconecta
//     delete      → lápida en site_disconnections indexada por token_hash
//                   → /heartbeat responde 401 site_deleted aunque la fila no exista
//
//   Tras tres 401 seguidos el plugin ejecuta su desconexión suave por sí solo.

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { pickChannelToken } from '../_shared/channel-token.ts'
import { postToWordPressRest, resetPairingSyncMarkers } from '../_shared/wordpress-push.ts'
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const WORDPRESS_PUSH_TIMEOUT_MS = 10000

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method not allowed' }, 405)
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const authHeader = req.headers.get('authorization')
    if (!authHeader) {
      return jsonResponse({ success: false, error: 'Missing authorization' }, 401)
    }

    const jwt = authHeader.replace(/^Bearer\s+/i, '')
    const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req, jwt)
    if (authError || !user) {
      return jsonResponse({ success: false, error: 'Unauthorized' }, 401)
    }

    let body: any
    try {
      body = await req.json()
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400)
    }

    const siteId: string = body?.site_id
    // 'disconnect' deja el dominio en el panel; 'delete' lo borra por completo.
    const mode: string = body?.mode === 'delete' ? 'delete' : 'disconnect'
    const reason: string = typeof body?.reason === 'string' && body.reason
      ? body.reason
      : (mode === 'delete' ? 'site_deleted_from_siem' : 'disconnected_from_panel')

    if (!siteId || typeof siteId !== 'string') {
      return jsonResponse({ success: false, error: 'Missing site_id' }, 400)
    }

    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, domain, name, user_id, status')
      .eq('id', siteId)
      .maybeSingle()

    if (siteError || !site) {
      return jsonResponse({ success: false, error: 'Site not found' }, 404)
    }

    // Autorización con el mismo criterio que la policy DELETE de sites: el
    // propietario, o un gestor SIEM de la misma organización. Se resuelve aquí y
    // no con la RPC caller_can_manage_site porque este cliente es service_role:
    // la RPC devolvería true incondicionalmente. La identidad real es la del JWT
    // verificado arriba.
    let authorized = site.user_id === user.id
    if (!authorized) {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('user_id, organization_id')
        .in('user_id', [site.user_id, user.id])

      const ownerOrg = profiles?.find((p: any) => p.user_id === site.user_id)?.organization_id
      const callerOrg = profiles?.find((p: any) => p.user_id === user.id)?.organization_id

      if (ownerOrg && callerOrg && ownerOrg === callerOrg) {
        const { data: roles } = await supabase
          .from('user_roles')
          .select('role')
          .eq('user_id', user.id)
        const roleNames = (roles || []).map((r: any) => r.role)
        authorized = roleNames.includes('admin') || roleNames.includes('siem_manager')
      }
    }

    if (!authorized) {
      return jsonResponse({ success: false, error: 'Forbidden' }, 403)
    }

    const now = new Date().toISOString()

    // Un sitio puede acumular varias filas de token (re-emparejamientos). El
    // plugin sólo guarda UNO y lo compara con hash_equals, así que el push tiene
    // que ir con el que el plugin usa, igual que hace push-mitigation.
    const { data: tokens } = await supabase
      .from('site_tokens')
      .select('token_hash, expires_at')
      .eq('site_id', siteId)
      .order('created_at', { ascending: false })

    // Para la lápida se guardan TODOS: el plugin puede estar presentando
    // cualquiera de ellos, y todos deben resolver en 401 site_deleted.
    const tokenHashes: string[] = (tokens || []).map((t: any) => t.token_hash).filter(Boolean)

    // Para el push, el token que el plugin presenta en su heartbeat
    // (last_seen_at); si no se puede leer, el más reciente no caducado.
    const nowMs = Date.now()
    const pushToken: string | null = (await pickChannelToken(supabase, siteId).catch(() => null)) ??
      (tokens || [])
        .find((t: any) => t.token_hash && (!t.expires_at || new Date(t.expires_at).getTime() > nowMs))
        ?.token_hash ?? null

    // ── 1. Estado deseado ANTES de intentar el push ────────────────────────
    //
    // Es lo que hace que la desconexión sea recuperable: aunque el WordPress no
    // conteste, el plugin descubrirá el 401 en su siguiente latido.
    if (mode === 'delete') {
      // La fila desaparecerá, así que la intención se persiste fuera de `sites`,
      // indexada por el token que el plugin seguirá presentando.
      if (tokenHashes.length > 0) {
        const { error: tombstoneError } = await supabase
          .from('site_disconnections')
          .insert(tokenHashes.map((token_hash) => ({
            site_id: siteId,
            token_hash,
            domain: site.domain,
            reason,
            requested_by: user.id,
          })))
        if (tombstoneError) {
          console.error('[disconnect-site] Failed to write tombstone:', tombstoneError.message)
          return jsonResponse({
            success: false,
            error: 'Could not record the disconnection. Nothing was deleted; try again.',
          }, 500)
        }
      }
    } else {
      const { error: markError } = await supabase
        .from('sites')
        .update({
          status: 'inactive',
          inactive_reason: 'plugin_disconnected',
          unpaired_at: now,
          unpair_reason: reason,
          updated_at: now,
        })
        .eq('id', siteId)

      if (markError) {
        console.error('[disconnect-site] Failed to mark site inactive:', markError.message)
        return jsonResponse({ success: false, error: 'Could not mark the domain as disconnected.' }, 500)
      }
    }

    // Lo que el plugin tenga aplicado deja de estar sincronizado en cuanto
    // ejecute su shutdown_managed_protections().
    await resetPairingSyncMarkers(supabase, siteId, `disconnect_site:${mode}`)

    // ── 2. Push al WordPress: aceleración, no requisito ────────────────────
    let pushConfirmed = false
    let pushError: string | null = null

    if (!pushToken) {
      pushError = 'no_token'
    } else {
      const pushResult = await postToWordPressRest(site.domain, '/siem-wordpress/v1/receive-mitigation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-siemwp-token': pushToken,
          'x-site-id': siteId,
        },
        body: JSON.stringify({
          action: 'remote_disconnect',
          reason,
          // `soft` es lo que decide si el plugin conserva o destruye sus
          // credenciales (SIEMWP_Core::perform_remote_disconnect). Omitirlo
          // significa HARD: borra siemwp_config y el fichero de pairing-lock.
          //
          // En 'disconnect' tiene que ser SOFT, o el botón contradiría su propio
          // diálogo ("puedes volver a conectarlo con Reactivar") y dejaría al
          // cliente obligado a re-emparejar a mano desde wp-admin. Peor aún:
          // el estado final dependería de si el push llega — hard si el
          // WordPress responde, soft si no.
          //
          // En 'delete' sí es hard: el dominio ya no existe, no hay vuelta.
          soft: mode !== 'delete',
          message: mode === 'delete'
            ? 'The domain was deleted from the SIEM WordPress panel. The plugin must disconnect.'
            : 'The domain was disconnected from the SIEM WordPress panel.',
          timestamp: now,
        }),
      }, {
        timeoutMs: WORDPRESS_PUSH_TIMEOUT_MS,
        allowInsecureHttpFallback: Deno.env.get('ALLOW_INSECURE_WP_HTTP_FALLBACK') === 'true',
        logPrefix: '[disconnect-site]',
      })

      if (!pushResult.ok) {
        pushError = pushResult.error.kind === 'redirect' || pushResult.error.kind === 'http'
          ? pushResult.error.message
          : pushResult.error.kind
      } else if (pushResult.data?.success === false) {
        // El plugin puede responder 200 con success:false; eso no es confirmación.
        pushError = 'wordpress_reported_failure'
      } else {
        pushConfirmed = true
      }
    }

    if (pushError) {
      console.warn('[disconnect-site] Push not confirmed', { siteId, mode, pushError })
    }

    // ── 3. Consumar ────────────────────────────────────────────────────────
    //
    // Las credenciales SÓLO se revocan al borrar. En modo 'disconnect' tienen
    // que seguir vivas: la reconexión desde el panel (push-mitigation →
    // remote_reactivate) exige un token no caducado, así que revocarlas
    // convertiría "Desconectar" en una puerta de un solo sentido que sólo se
    // deshace entrando al wp-admin — justo lo que esta acción existe para
    // evitar. Lo que corta el flujo de datos es inactive_reason, escrito arriba:
    // /heartbeat responde 401 y los endpoints de alertas exigen status='active'.
    if (mode === 'delete') {
      // El orden importa y no es libre: la programación del borrado de alertas
      // filtra por site_id, y el FK alerts_site_id_fkey es ON DELETE SET NULL,
      // así que tiene que ejecutarse ANTES de borrar la fila.
      const { error: scheduleError } = await supabase
        .rpc('schedule_alerts_deletion_for_site', { p_site_id: siteId })
      if (scheduleError) {
        console.warn('[disconnect-site] Could not schedule alert deletion:', scheduleError.message)
      }

      const { error: deleteError } = await supabase.from('sites').delete().eq('id', siteId)
      if (deleteError) {
        // Compensar: si el borrado falla, las alertas quedarían marcadas para
        // eliminarse en 2 días con el dominio todavía vivo, y
        // restore_scheduled_alerts_for_domain ya no puede rescatarlas (exige
        // site_id IS NULL). Sin esto sería una pérdida de evidencias silenciosa.
        console.error('[disconnect-site] Failed to delete site:', deleteError.message)
        if (!scheduleError) {
          const { error: undoError } = await supabase
            .from('alerts')
            .update({ scheduled_deletion_at: null })
            .eq('site_id', siteId)
            .not('scheduled_deletion_at', 'is', null)
          if (undoError) {
            console.error('[disconnect-site] Could not undo alert deletion schedule:', undoError.message)
          }
        }
        return jsonResponse({ success: false, error: 'Could not delete the domain. Nothing was deleted.' }, 500)
      }

      // site_tokens tiene ON DELETE CASCADE, así que la fila anterior ya se los
      // llevó. No hay que borrarlos aparte, y menos antes del DELETE: si el
      // borrado fallara, el plugin se quedaría incomunicado.

      // La lápida sólo existe en modo 'delete' (en 'disconnect' la fila del site
      // sigue ahí y el estado deseado vive en ella).
      if (tokenHashes.length > 0) {
        await supabase
          .from('site_disconnections')
          .update(pushConfirmed
            ? { confirmed_at: now }
            : { push_error: pushError, attempts: 1 })
          .in('token_hash', tokenHashes)
          .is('confirmed_at', null)
      }
    }

    await supabase.from('system_activity_log').insert({
      activity_type: mode === 'delete' ? 'site_deleted_from_panel' : 'site_disconnected_from_panel',
      description: `${mode === 'delete' ? 'Deleted' : 'Disconnected'} from the panel: ${site.name || site.domain}`,
      metadata: { site_id: siteId, domain: site.domain, reason, push_confirmed: pushConfirmed, push_error: pushError, requested_by: user.id },
    })

    return jsonResponse({
      success: true,
      mode,
      push_confirmed: pushConfirmed,
      push_error: pushError,
      // El panel usa esto para dar un mensaje honesto en vez de un "hecho" falso.
      message: pushConfirmed
        ? (mode === 'delete'
          ? 'Domain deleted and plugin disconnected.'
          : 'Domain disconnected and plugin notified.')
        : (mode === 'delete'
          ? 'Domain deleted. WordPress could not be reached, so the plugin will disconnect on its next heartbeat (6 h at most). You can also uninstall it from WordPress.'
          : 'Domain disconnected. WordPress could not be reached, so the plugin will stop sending data on its next heartbeat (6 h at most).'),
    })
  } catch (error: any) {
    console.error('[disconnect-site] Error', { message: error?.message })
    return jsonResponse({ success: false, error: 'Internal server error' }, 500)
  }
})
