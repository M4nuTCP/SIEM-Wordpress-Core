// Opening links in a new tab. Many targets are client sites (wp-admin, URLs
// that arrive in alert data from the plugin), so:
// - only http(s) URLs are opened: a `javascript:` URL in window.open would run
//   with the panel's origin;
// - the new tab gets no window.opener, so the site cannot redirect the panel
//   tab (reverse tabnabbing).

export function safeExternalUrl(value: unknown, base = window.location.origin): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim(), base);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Opens the URL in a new tab without opener. Returns false when the URL is not allowed. */
export function openExternal(value: unknown): boolean {
  const url = safeExternalUrl(value);
  if (!url) return false;
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}
