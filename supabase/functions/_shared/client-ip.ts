// IP real del cliente en las Edge Functions de Supabase.
//
// Supabase/Cloudflare SOBRESCRIBEN `cf-connecting-ip` y `x-real-ip` con la IP
// real (una `CF-Connecting-IP` enviada por el cliente se rechaza con 403),
// mientras que `x-forwarded-for` llega tal cual la escribe el cliente. Cualquier
// límite por IP basado en x-forwarded-for se salta cambiando esa cabecera.
//
// Nunca se usa x-forwarded-for. Devuelve null si no hay IP fiable.
export function trustedClientIp(req: Request): string | null {
  for (const name of ['cf-connecting-ip', 'x-real-ip']) {
    const value = (req.headers.get(name) ?? '').trim();
    if (value && value.length <= 64 && /^[0-9a-fA-F:.]+$/.test(value)) return value;
  }
  return null;
}
