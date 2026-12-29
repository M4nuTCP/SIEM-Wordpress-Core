// Firma reforzada v2 para el canal de login delegado, idéntica al lado del
// plugin (PHP). Firma sobre método + ruta + timestamp + nonce + SHA256(body),
// con ventana de timestamp y comparación en tiempo constante. Necesaria porque
// el esquema HMAC-solo-body existente no cubre replay ni método/ruta.

const encoder = new TextEncoder();

export const V2_WINDOW_SECONDS = 300;

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  let binary = '';
  const bytes = new Uint8Array(sig);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// Cadena canónica: METHOD\nroute\ntimestamp\nnonce\nsha256hex(body)
// route es la ruta sin prefijo /wp-json (p.ej. /siem-wordpress/v1/delegated-login).
export async function computeV2Signature(
  method: string,
  route: string,
  timestamp: string,
  nonce: string,
  body: string,
  secret: string,
): Promise<string> {
  const bodyHash = await sha256Hex(body ?? '');
  const signing = `${method.toUpperCase()}\n${route}\n${timestamp}\n${nonce}\n${bodyHash}`;
  return hmacSha256Base64(secret, signing);
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

// Guard SSRF: rechaza localhost, IPs privadas y hosts no http(s). Espejo del
// helper usado en push-mitigation.
function isPrivateIPv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  const [first, second] = octets;
  return first === 0 || first === 10 || first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

export function buildSafeWordPressUrl(domain: string, pathname: string): string | null {
  try {
    const url = new URL(domain.startsWith('http://') || domain.startsWith('https://') ? domain : `https://${domain}`);
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (url.username || url.password || !hostname) return null;
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return null;
    if (isPrivateIPv4(hostname)) return null;
    // IPv6: loopback, ULA (fc/fd), link-local (fe80), y — clave — IPv4 embebida
    // (`::ffff:127.0.0.1` se normaliza a `::ffff:7f00:1`), que las comprobaciones
    // IPv4 por punto no capturan.
    if (hostname.includes(':')) {
      if (hostname === '::1' || hostname.startsWith('fc') || hostname.startsWith('fd') ||
          hostname.startsWith('fe80') || hostname.startsWith('::ffff:') || hostname.startsWith('::') ||
          hostname.includes('.')) {
        return null;
      }
    }
    // El login delegado NO admite degradación a HTTP: exigimos HTTPS.
    return new URL(pathname, `https://${url.host}`).toString();
  } catch {
    return null;
  }
}
