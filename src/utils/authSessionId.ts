/**
 * Stable identifier of a Supabase Auth session, safe to store in `user_sessions`.
 *
 * Returns the `session_id` claim of the access token, which survives token
 * refreshes. Without that claim it returns the SHA-256 of the token, so the
 * token itself is never written to the database.
 */
export async function getAuthSessionId(accessToken: string | undefined): Promise<string | null> {
  if (!accessToken) return null;

  try {
    const payload = accessToken.split('.')[1] || '';
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='));
    const claim = JSON.parse(json)?.session_id;
    if (typeof claim === 'string' && claim) return claim;
  } catch {
    // Not a readable JWT: use the hash.
  }

  // crypto.subtle only exists in secure contexts (HTTPS or localhost).
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(accessToken));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
