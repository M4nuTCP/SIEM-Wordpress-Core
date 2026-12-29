// Token del canal Core -> plugin (cabecera x-siemwp-token).
//
// Un sitio puede tener varios site_tokens vigentes, pero el plugin guarda uno
// solo y es el único que acepta cuando Core le llama (con otro responde 401
// rest_forbidden), y no tiene por qué ser el más nuevo por created_at. Aquí se
// elige el token que el plugin ha presentado más recientemente
// (site_tokens.last_seen_at, que rellena el heartbeat) y, si una llamada aún así
// se rechaza por token, se puede probar el siguiente: un rechazo de
// autenticación no ejecuta nada en el WordPress.

// deno-lint-ignore no-explicit-any
type AnyClient = any;

/** Máximo de tokens a probar contra un mismo WordPress en una operación. */
export const MAX_CHANNEL_TOKEN_ATTEMPTS = 3;

/**
 * Tokens vigentes del sitio, del más probable al menos probable:
 * last_seen_at más reciente primero; los nunca vistos detrás, por created_at.
 * Si la columna last_seen_at aún no existe (función desplegada antes que la
 * migración) ordena por created_at.
 */
export async function listChannelTokens(
  db: AnyClient,
  siteId: string,
  limit = MAX_CHANNEL_TOKEN_ATTEMPTS,
): Promise<string[]> {
  const nowIso = new Date().toISOString();
  const ordered = await db
    .from('site_tokens')
    .select('token_hash')
    .eq('site_id', siteId)
    .gt('expires_at', nowIso)
    .order('last_seen_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(limit);

  let rows = ordered.data;
  if (ordered.error) {
    const fallback = await db
      .from('site_tokens')
      .select('token_hash')
      .eq('site_id', siteId)
      .gt('expires_at', nowIso)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (fallback.error) throw fallback.error;
    rows = fallback.data;
  }

  const tokens: string[] = [];
  for (const row of rows || []) {
    const token = typeof row?.token_hash === 'string' ? row.token_hash : '';
    if (token && !tokens.includes(token)) tokens.push(token);
  }
  return tokens;
}

/** El mejor token del sitio, o null si no hay ninguno vigente. */
export async function pickChannelToken(db: AnyClient, siteId: string): Promise<string | null> {
  const tokens = await listChannelTokens(db, siteId, 1);
  return tokens[0] ?? null;
}

/**
 * Anota que el plugin usa este token. Nunca lanza: un fallo aquí no puede
 * romper el heartbeat ni un push. `minIntervalMs` evita una escritura por
 * petición cuando ya se anotó hace poco.
 */
export async function markChannelTokenSeen(
  db: AnyClient,
  tokenHash: string,
  minIntervalMs = 15 * 60 * 1000,
): Promise<void> {
  if (!tokenHash) return;
  try {
    const now = new Date();
    const cutoff = new Date(now.getTime() - minIntervalMs).toISOString();
    const { error } = await db
      .from('site_tokens')
      .update({ last_seen_at: now.toISOString() })
      .eq('token_hash', tokenHash)
      .or(`last_seen_at.is.null,last_seen_at.lt."${cutoff}"`);
    if (error) console.warn('[channel-token] last_seen_at not updated:', error.message ?? error);
  } catch (err) {
    console.warn('[channel-token] last_seen_at not updated:', err instanceof Error ? err.message : String(err));
  }
}

function restErrorCode(data: unknown): string {
  if (data && typeof data === 'object' && 'code' in data) {
    const code = (data as { code?: unknown }).code;
    return typeof code === 'string' ? code : '';
  }
  return '';
}

/**
 * El plugin de SIEM WordPress rechazó el token: su permission_callback devolvió false y
 * WordPress responde 401 rest_forbidden. No se ejecutó nada: se puede probar
 * otro token del mismo sitio.
 */
export function isChannelTokenRejection(status: number | null | undefined, data: unknown): boolean {
  return status === 401 && restErrorCode(data) === 'rest_forbidden';
}

// Códigos con los que otros plugins/reglas de seguridad cortan la REST API a
// peticiones sin sesión ANTES de llegar a la ruta de SIEM WordPress. Reintentar no lo
// arregla: hay que permitir /wp-json/siem-wordpress/v1/ en esa web.
const REST_BLOCK_CODES = new Set([
  'rest_not_logged_in',
  'rest_login_required',
  'rest_cannot_access',
  'rest_disabled',
  'rest_api_disabled',
  'rest_authentication_required',
]);

/** Otro plugin o regla del WordPress bloquea la REST API a SIEM WordPress. */
export function isRestBlockedBySite(status: number | null | undefined, data: unknown): boolean {
  if (status !== 401 && status !== 403) return false;
  return REST_BLOCK_CODES.has(restErrorCode(data));
}

/**
 * Envía con el primer token y, SOLO si el plugin rechaza el token
 * (isChannelTokenRejection: no ejecutó nada), reintenta con el siguiente, hasta
 * agotar la lista (que ya viene limitada a MAX_CHANNEL_TOKEN_ATTEMPTS).
 * Cualquier otra respuesta corta: nunca se repite algo que el WordPress pudo
 * haber aplicado.
 */
export async function sendWithChannelTokens<R extends { ok: boolean; status: number | null; data: unknown }>(
  tokens: string[],
  send: (token: string) => Promise<R>,
  onRetry?: (attempt: number, total: number) => void,
): Promise<{ result: R; acceptedToken: string | null }> {
  if (tokens.length === 0) throw new Error('sendWithChannelTokens: no tokens');
  let result = await send(tokens[0]);
  let acceptedToken = result.ok ? tokens[0] : null;
  for (let i = 1; i < tokens.length && !result.ok && isChannelTokenRejection(result.status, result.data); i++) {
    onRetry?.(i + 1, tokens.length);
    result = await send(tokens[i]);
    if (result.ok) acceptedToken = tokens[i];
  }
  return { result, acceptedToken };
}

export function restBlockedMessage(data: unknown): string {
  const code = restErrorCode(data) || 'unknown';
  return `Another plugin or security rule of this WordPress blocks the REST API for SIEM WordPress (code ${code}). ` +
    'Allow the path /wp-json/siem-wordpress/v1/ in that plugin (or turn off its REST API blocking) and try again.';
}
