// Canal Core → WordPress: construcción de URL y fetch endurecido.
//
// Lo usan push-mitigation y heartbeat. Dos garantías:
//
//   - Se conserva el subdirectorio: `new URL(pathname, url.origin)` DESCARTA el
//     path, y un WordPress en example.com/blog recibiría el push en
//     example.com/wp-json/...
//   - Los redirects son un error accionable. Un site guardado como `example.com`
//     cuyo home_url es `https://www.example.com` responde 301; `fetch` lo sigue
//     y, por spec, convierte el POST en GET y PIERDE el body → 404 rest_no_route,
//     indistinguible de "el plugin no está instalado".

export type WordPressPushError =
  | { kind: 'invalid_domain'; message: string }
  | { kind: 'redirect'; message: string; location: string | null; status: number }
  | { kind: 'network'; message: string }
  | { kind: 'timeout'; message: string }

function isPrivateIPv4(hostname: string): boolean {
  const parts = hostname.split('.')
  if (parts.length !== 4) return false
  const octets = parts.map((part) => Number(part))
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false
  const [first, second] = octets
  return first === 0 || first === 10 || first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
}

/**
 * Construye la URL de un endpoint REST del plugin a partir de `sites.domain`.
 *
 * Conserva el subdirectorio de la instalación: para `example.com/blog` y
 * `/wp-json/siem-wordpress/v1/receive-mitigation` devuelve
 * `https://example.com/blog/wp-json/siem-wordpress/v1/receive-mitigation`.
 *
 * Devuelve null para destinos que no deben alcanzarse desde el edge (SSRF).
 */
/** Origen + subdirectorio de la instalación, sin barra final. null si no es alcanzable. */
export function buildSafeWordPressBase(domain: string): string | null {
  const probe = buildSafeWordPressUrl(domain, '/')
  return probe ? probe.replace(/\/+$/, '') : null
}

/**
 * Las DOS formas en que puede vivir un endpoint REST, en orden de preferencia.
 *
 * WordPress sólo registra la reescritura `/wp-json/` cuando los permalinks son
 * "bonitos". Con permalinks simples —el ajuste por defecto de una instalación
 * recién hecha— `/wp-json/siem-wordpress/v1/...` NO existe: WordPress sirve la PORTADA
 * con HTTP 200 y cuerpo HTML, que no debe confundirse con un envío aceptado.
 */
export function buildWordPressRestUrls(domain: string, restRoute: string): string[] | null {
  const base = buildSafeWordPressBase(domain)
  if (!base) return null
  const route = restRoute.startsWith('/') ? restRoute : `/${restRoute}`
  return [
    `${base}/wp-json${route}`,
    `${base}/?rest_route=${encodeURIComponent(route)}`,
  ]
}

export function buildSafeWordPressUrl(domain: string, pathname: string): string | null {
  try {
    const raw = String(domain || '').trim()
    if (!raw) return null

    const url = new URL(raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`)
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')

    if (!['http:', 'https:'].includes(url.protocol)) return null
    if (url.username || url.password || !hostname) return null
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return null
    if (isPrivateIPv4(hostname)) return null

    // Rangos privados IPv6, SÓLO sobre literales IPv6: un dominio legítimo
    // también puede empezar por fc, fd o fe80 (p. ej. fc-club.example).
    const isIPv6Literal = hostname.includes(':')
    if (isIPv6Literal && (hostname === '::1' || hostname.startsWith('fc') || hostname.startsWith('fd') || hostname.startsWith('fe80'))) return null

    // Base = origin + path de la instalación, sin barra final duplicada.
    const basePath = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${basePath}${pathname.startsWith('/') ? pathname : `/${pathname}`}`
  } catch {
    return null
  }
}

/**
 * POST al WordPress del cliente con timeout y sin seguir redirects.
 *
 * `redirect: 'manual'` es deliberado: seguirlo degradaría el POST a GET. Un 3xx
 * significa casi siempre que `sites.domain` no es la URL canónica (www/no-www,
 * http/https), y eso hay que decirlo, no enmascararlo con un 404.
 *
 * `allowInsecureHttpFallback` reintenta por http:// ante errores de TLS (el
 * token viaja en claro). Desactivado salvo que quien llama lo pida.
 */
export async function postToWordPress(
  url: string,
  options: RequestInit,
  opts: { timeoutMs: number; allowInsecureHttpFallback?: boolean; logPrefix?: string },
): Promise<{ response: Response; error: null } | { response: null; error: WordPressPushError }> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), opts.timeoutMs)
  const requestInit: RequestInit = { ...options, signal: controller.signal, redirect: 'manual' }
  const prefix = opts.logPrefix ?? '[wordpress-push]'

  try {
    let response: Response
    try {
      response = await fetch(url, requestInit)
    } catch (err: any) {
      const message = err?.message ?? String(err)
      const isTlsError = message.includes('UnrecognisedName') ||
        message.includes('certificate') ||
        message.includes('SSL') ||
        message.includes('TLS') ||
        message.includes('fatal alert')

      if (isTlsError && opts.allowInsecureHttpFallback && url.startsWith('https://')) {
        console.log(`${prefix} HTTPS TLS error, retrying with HTTP fallback`)
        response = await fetch(url.replace('https://', 'http://'), requestInit)
      } else if (err?.name === 'AbortError') {
        return { response: null, error: { kind: 'timeout', message: 'WordPress did not respond in time.' } }
      } else {
        console.error(`${prefix} network error:`, message)
        return { response: null, error: { kind: 'network', message: 'Could not connect to WordPress.' } }
      }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => {})
      console.warn(`${prefix} redirect ${response.status} -> ${location}`)
      return {
        response: null,
        error: {
          kind: 'redirect',
          status: response.status,
          location,
          message: `The site answered with a redirect (${response.status}${location ? ` to ${location}` : ''}). The URL registered in SIEM WordPress is not the canonical WordPress URL: correct it in the domain settings.`,
        },
      }
    }

    return { response, error: null }
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { response: null, error: { kind: 'timeout', message: 'WordPress did not respond in time.' } }
    }
    console.error(`${prefix} network error:`, err?.message ?? String(err))
    return { response: null, error: { kind: 'network', message: 'Could not connect to WordPress.' } }
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * POST a un endpoint REST del plugin, probando las dos formas de ruta.
 *
 * Sólo reintenta con la segunda forma cuando hay certeza de que la primera NO
 * llegó al endpoint: un 404 (la ruta no existe) o un 200 cuyo cuerpo no es JSON
 * (la portada de WordPress). En ambos casos la acción no se ejecutó, así que el
 * reintento no puede duplicar nada.
 *
 * Devuelve el cuerpo ya parseado para que el llamante no tenga que leerlo dos veces.
 */
export async function postToWordPressRest(
  domain: string,
  restRoute: string,
  options: RequestInit,
  opts: { timeoutMs: number; allowInsecureHttpFallback?: boolean; logPrefix?: string },
): Promise<
  | { ok: true; status: number; data: any; url: string; error: null }
  | { ok: false; status: number | null; data: any; url: string | null; error: WordPressPushError | { kind: 'http'; message: string } }
> {
  const urls = buildWordPressRestUrls(domain, restRoute)
  const prefix = opts.logPrefix ?? '[wordpress-push]'

  if (!urls) {
    return { ok: false, status: null, data: null, url: null, error: { kind: 'invalid_domain', message: 'The registered domain is not valid or not reachable.' } }
  }

  let last: { status: number | null; data: any; url: string | null; error: any } = {
    status: null, data: null, url: null,
    error: { kind: 'network', message: 'Could not connect to WordPress.' },
  }

  for (let i = 0; i < urls.length; i++) {
    const url = urls[i]
    const isLast = i === urls.length - 1
    const { response, error } = await postToWordPress(url, options, opts)

    if (error) {
      last = { status: null, data: null, url, error }
      // Un fallo de red/redirect no mejora cambiando la forma de la ruta.
      break
    }

    const text = await response.text().catch(() => '')
    let data: any = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }

    const routeMissing = response.status === 404 || (response.ok && data === null)
    if (routeMissing && !isLast) {
      console.log(`${prefix} route not reachable at ${url} (status ${response.status}); retrying with rest_route form`)
      continue
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        data,
        url,
        error: { kind: 'http', message: `WordPress responded with error ${response.status}` },
      }
    }

    if (data === null) {
      return {
        ok: false,
        status: response.status,
        data: null,
        url,
        error: {
          kind: 'http',
          message: 'WordPress answered something that is not JSON. The REST API is probably not reachable: check the permalinks of the site and any WAF in front of it.',
        },
      }
    }

    return { ok: true, status: response.status, data, url, error: null }
  }

  return { ok: false, status: last.status, data: last.data, url: last.url, error: last.error }
}

/**
 * Marcadores one-shot de sincronización post-emparejamiento.
 *
 * `heartbeat` sólo empuja whitelist / hardening / reglas mientras el marcador
 * correspondiente no esté a `true`. El plugin BORRA hardening y blocklist en cada
 * desconexión (shutdown_managed_protections), así que hay que borrar el marcador
 * en cada transición que invalida la premisa "el plugin ya tiene esto": así la
 * configuración vuelve a la web en el primer latido.
 */
export const PAIRING_SYNC_MARKERS = [
  'pairing_whitelist_sync_done',
  'pairing_hardening_sync_done',
  'pairing_rules_sync_done',
  // Pausa de reintentos cuando otro plugin de la web bloquea la REST API: tras
  // re-emparejar o reactivar se vuelve a intentar enseguida.
  'pairing_rules_sync_retry_after',
] as const

export async function resetPairingSyncMarkers(
  supabase: { from: (table: string) => any },
  siteId: string,
  reason: string,
): Promise<void> {
  const { error: requestRulesError } = await supabase.from('site_request_rules')
    .update({ applied_revision: null, applied_at: null }).eq('site_id', siteId)
  if (requestRulesError) {
    console.warn(`[pairing-sync] Request rule confirmation could not be reset (${reason}):`, requestRulesError.message)
  }
  const { error } = await supabase
    .from('site_configurations')
    .delete()
    .eq('site_id', siteId)
    .in('config_key', PAIRING_SYNC_MARKERS as unknown as string[])

  if (error) {
    console.warn(`[pairing-sync] No se pudieron resetear los marcadores de ${siteId} (${reason}):`, error.message)
    return
  }
  console.log(`[pairing-sync] Marcadores reseteados para ${siteId} (${reason}) — se re-empujará la config en el próximo heartbeat`)
}
