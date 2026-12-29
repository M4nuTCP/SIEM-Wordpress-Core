import { ENV_CONFIG } from '@/config/environment';

/**
 * Captura de portada de un sitio (tarjetas de dominios). Es opcional y está
 * apagada por defecto: solo se pide con VITE_SITE_PREVIEWS=true.
 *
 * Usa mShots, el servicio de capturas de WordPress.com, así que al activarla el
 * navegador envía a ese tercero el dominio de cada sitio. Para usar otro
 * servicio basta con cambiar la URL que devuelve este archivo.
 */

export interface SitePreviewOptions {
  /** Ancho de la captura en px (por defecto 1200). */
  w?: number;
  /** Alto de la captura en px (por defecto 750, ratio ~16:10). */
  h?: number;
  /** Sufijo para forzar un re-render de mShots (cache-buster del reintento). */
  retry?: number;
}

/** Normaliza un dominio a `host` sin esquema, sin barras finales, sin www duplicado. */
function normalizeHost(domain: string): string {
  return String(domain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .replace(/\s+/g, '');
}

/**
 * Devuelve la URL de la imagen de preview para un dominio. Vacío si las capturas
 * están apagadas o el dominio no es utilizable (el componente muestra el favicon).
 */
export function getSitePreviewUrl(domain: string, options: SitePreviewOptions = {}): string {
  if (!ENV_CONFIG.SITE_PREVIEWS) return '';
  const host = normalizeHost(domain);
  if (!host) return '';

  const w = options.w ?? 1200;
  const h = options.h ?? 750;

  // mShots indexa por la URL COMPLETA (con esquema), así que se fuerza https.
  const target = encodeURIComponent(`https://${host}`);
  const params = new URLSearchParams({ w: String(w), h: String(h) });
  // El cache-buster solo se añade en el reintento: mShots sirve un placeholder
  // "generando" en la primera petición de un dominio nuevo; variar la URL fuerza
  // una segunda generación una vez la captura ya está lista.
  if (options.retry) params.set('siemwp_retry', String(options.retry));

  return `https://s0.wp.com/mshots/v1/${target}?${params.toString()}`;
}
