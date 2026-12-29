// Escaping for the HTML reports. Their content mixes the user's own template
// text with data that originates on the WordPress sites (alert summaries,
// usernames, IPs, plugin names...), and the HTML goes to the PDF renderer, to
// downloads and to emails, so every value is escaped before it lands in markup.

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Copy of a JSON-like value with every string escaped (keys untouched). */
export function escapeHtmlDeep<T>(value: T): T {
  if (typeof value === 'string') return escapeHtml(value) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => escapeHtmlDeep(item)) as unknown as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = escapeHtmlDeep(item);
    return out as T;
  }
  return value;
}

const CSS_COLOR = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla)\(\s*[0-9.,%\s]+\)|[a-z]{3,20})$/i;

/** A colour that is safe to drop into a style attribute or <style> block. */
export function safeCssColor(value: unknown, fallback: string): string {
  const text = String(value ?? '').trim();
  return CSS_COLOR.test(text) ? text : fallback;
}

const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|avif|bmp|x-icon|svg\+xml);base64,[a-z0-9+/=\s]+$/i;

/**
 * An image source for <img src> or CSS url(): inline base64 images or https
 * URLs only (no javascript:, file:, http: or internal hosts), already escaped
 * for an attribute and free of quotes and parentheses. Empty string if not.
 */
export function safeImageSrc(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (DATA_IMAGE.test(text)) return text.replace(/\s+/g, '');
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    // Percent-encode what could close a CSS url('...') or an attribute.
    return escapeHtml(url.href.replace(/['"()\\\s<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')));
  } catch {
    return '';
  }
}
