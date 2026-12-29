// Rotación silenciosa de credenciales (plugin >= 1.4.6).
//
// Core entrega al plugin un token y un signing_secret nuevos por el canal de
// control, firmados con Ed25519 (SIEMWP_ROTATION_PRIVATE_KEY, PKCS#8 en
// base64). El plugin solo los acepta con esa firma, de modo que una copia de
// las credenciales actuales no sirve para rotarlas a valores ajenos. El plugin
// responde con un HMAC hecho con el secreto nuevo: prueba de que lo tiene.
// Tabla y funciones SQL: supabase/migrations/20261021120000_site_credential_rotations.sql.

// deno-lint-ignore no-explicit-any
type AnyClient = any;

export const ROTATION_MIN_PLUGIN_VERSION = '1.4.6';
export const ROTATION_MAX_ATTEMPTS = 6;

/** Errores con los que el plugin dice que NO aplicó la rotación. */
export const PLUGIN_REJECTION_ERRORS = new Set([
  'bad_signature', 'site_mismatch', 'invalid_request', 'stale_request',
  'credentials_not_new', 'rotation_already_used', 'no_pairing', 'persist_failed',
  'verification_unavailable',
]);

export function compareVersions(a: string, b: string): number {
  const pa = String(a || '').split('.').map((p) => parseInt(p, 10) || 0);
  const pb = String(b || '').split('.').map((p) => parseInt(p, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function pluginSupportsRotation(version: string | null | undefined): boolean {
  return typeof version === 'string' && /^\d+(\.\d+)*$/.test(version)
    && compareVersions(version, ROTATION_MIN_PLUGIN_VERSION) >= 0;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Mismo formato que api_key: base64 de 32 bytes aleatorios. */
export function randomCredential(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(32)));
}

export interface RotationOrder {
  rotationId: string;
  siteId: string;
  newToken: string;
  newSigningSecret: string;
  issuedAt: number;
}

/** Mensaje firmado; debe coincidir byte a byte con SIEMWP_Core::perform_credential_rotation(). */
export function rotationMessage(o: RotationOrder): string {
  return ['siem-wordpress-rotate-v1', o.rotationId, o.siteId, o.newToken, o.newSigningSecret, String(o.issuedAt)].join('\n');
}

export function importRotationPrivateKey(pkcs8Base64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('pkcs8', fromBase64(pkcs8Base64.trim()), { name: 'Ed25519' }, false, ['sign']);
}

export async function signRotation(key: CryptoKey, o: RotationOrder): Promise<string> {
  const signature = await crypto.subtle.sign('Ed25519', key, new TextEncoder().encode(rotationMessage(o)));
  return toBase64(new Uint8Array(signature));
}

/** HMAC-SHA256 que el plugin devuelve hecho con el secreto nuevo. */
export async function expectedRotationProof(newSigningSecret: string, rotationId: string, siteId: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(newSigningSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`siem-wordpress-rotate-ack-v1|${rotationId}|${siteId}`));
  return toBase64(new Uint8Array(mac));
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/**
 * Llamado desde el heartbeat: si el plugin ya late con el token nuevo de una
 * rotación pendiente (Core perdió su respuesta), la confirma. Nunca lanza.
 */
export async function commitRotationIfPluginSwitched(db: AnyClient, siteId: string, presentedToken: string): Promise<boolean> {
  try {
    const { data, error } = await db
      .from('site_credential_rotations')
      .select('id, new_token')
      .eq('site_id', siteId)
      .eq('status', 'pending')
      .maybeSingle();
    if (error || !data || typeof data.new_token !== 'string' || !constantTimeEqual(data.new_token, presentedToken)) {
      return false;
    }
    const { data: committed, error: rpcError } = await db.rpc('commit_site_credential_rotation', {
      p_rotation_id: data.id,
      p_source: 'heartbeat',
    });
    if (rpcError) {
      console.warn(`[credential-rotation] heartbeat commit failed for site ${siteId}:`, rpcError.message);
      return false;
    }
    if (committed === true) console.log(`[credential-rotation] rotation ${data.id} confirmed by heartbeat (site ${siteId})`);
    return committed === true;
  } catch (e) {
    console.warn('[credential-rotation] heartbeat check skipped:', (e as Error)?.message || e);
    return false;
  }
}
