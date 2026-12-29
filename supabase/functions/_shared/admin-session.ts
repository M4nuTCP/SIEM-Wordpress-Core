// Expiring sessions for the global admin panel. The browser receives a signed,
// time-limited token; ADMIN_PANEL_TOKEN stays on the server as the signing key.
// Rotating ADMIN_PANEL_TOKEN revokes every session at once.
const PREFIX = "sas1";
export const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const encoder = new TextEncoder();

function base64url(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function constantTimeEqual(a: string, b: string) {
  const left = encoder.encode(a), right = encoder.encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    diff |= (left[i] || 0) ^ (right[i] || 0);
  }
  return diff === 0;
}

async function sign(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`siemwp-admin-session:${body}`),
  );
  return base64url(new Uint8Array(digest));
}

export async function issueAdminSession(
  secret: string,
  now = Date.now(),
  ttlMs = ADMIN_SESSION_TTL_MS,
) {
  const expires = now + ttlMs;
  const body = `${PREFIX}.${expires}.${
    base64url(crypto.getRandomValues(new Uint8Array(16)))
  }`;
  return {
    token: `${body}.${await sign(secret, body)}`,
    expires_at: new Date(expires).toISOString(),
  };
}

export async function verifyAdminToken(
  token: string | null | undefined,
  secret: string | null | undefined,
  options: { now?: number } = {},
) {
  // Only signed sessions are valid: the raw ADMIN_PANEL_TOKEN never is.
  if (!token || !secret || !token.startsWith(`${PREFIX}.`)) return false;
  const now = options.now ?? Date.now();
  const parts = token.split(".");
  if (parts.length !== 4 || !/^\d{13}$/.test(parts[1])) return false;
  const expires = Number(parts[1]);
  // Reject expired tokens and tokens claiming a lifetime longer than issued.
  if (expires <= now || expires - now > ADMIN_SESSION_TTL_MS + 60_000) {
    return false;
  }
  const body = parts.slice(0, 3).join(".");
  return constantTimeEqual(parts[3], await sign(secret, body));
}
