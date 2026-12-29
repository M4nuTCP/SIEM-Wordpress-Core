// Mandatory TOTP for the global admin panel. The secret lives in
// admin_panel_mfa (service role only) encrypted with a key derived from
// ADMIN_PANEL_TOKEN, so a database read alone does not yield it. Between the
// password step and the code step the browser holds a short-lived signed
// ticket; the panel session is only issued after a valid code.
import { generateTotpSecret, otpauthUri, verifyTotp } from "./totp.ts";

const TICKET_PREFIX = "sam1";
export const ADMIN_MFA_TICKET_TTL_MS = 5 * 60 * 1000;
export const ADMIN_MFA_ROW_ID = "global";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64url(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64url(text: string) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - text.length % 4) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
function constantTimeEqual(a: string, b: string) {
  const left = encoder.encode(a), right = encoder.encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}

async function hmac(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`siemwp-admin-mfa-ticket:${body}`))));
}

async function aesKey(secret: string) {
  const raw = await crypto.subtle.digest("SHA-256", encoder.encode(`siemwp-admin-mfa-secret:${secret}`));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(panelToken: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(panelToken), encoder.encode(plain)));
  return `${base64url(iv)}.${base64url(cipher)}`;
}

export async function decryptSecret(panelToken: string, stored: string): Promise<string | null> {
  try {
    const [iv, cipher] = stored.split(".");
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64url(iv) }, await aesKey(panelToken), fromBase64url(cipher));
    return decoder.decode(plain);
  } catch {
    return null;
  }
}

export type TicketPurpose = "verify" | "enroll";

/** Signed, expiring ticket proving the password step passed. */
export async function issueMfaTicket(panelToken: string, purpose: TicketPurpose, now = Date.now()) {
  const body = `${TICKET_PREFIX}.${purpose}.${now + ADMIN_MFA_TICKET_TTL_MS}.${base64url(crypto.getRandomValues(new Uint8Array(12)))}`;
  return `${body}.${await hmac(panelToken, body)}`;
}

export async function verifyMfaTicket(panelToken: string, ticket: unknown, now = Date.now()): Promise<TicketPurpose | null> {
  if (typeof ticket !== "string" || !ticket.startsWith(`${TICKET_PREFIX}.`)) return null;
  const parts = ticket.split(".");
  if (parts.length !== 5 || !/^\d{13}$/.test(parts[2])) return null;
  const purpose = parts[1];
  if (purpose !== "verify" && purpose !== "enroll") return null;
  const expires = Number(parts[2]);
  if (expires <= now || expires - now > ADMIN_MFA_TICKET_TTL_MS + 60_000) return null;
  const body = parts.slice(0, 4).join(".");
  return constantTimeEqual(parts[4], await hmac(panelToken, body)) ? purpose : null;
}

export interface AdminMfaRow {
  id: string;
  secret_enc: string | null;
  pending_secret_enc: string | null;
  pending_created_at: string | null;
  last_counter: number | null;
  enrolled_at: string | null;
}

// deno-lint-ignore no-explicit-any
export async function loadAdminMfa(supabase: any): Promise<AdminMfaRow | null> {
  const { data, error } = await supabase.from("admin_panel_mfa").select("*").eq("id", ADMIN_MFA_ROW_ID).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

/** Starts (or restarts) enrollment: a fresh secret, pending until a code confirms it. */
// deno-lint-ignore no-explicit-any
export async function beginEnrollment(supabase: any, panelToken: string, account: string) {
  const secret = generateTotpSecret();
  const { error } = await supabase.from("admin_panel_mfa").upsert({
    id: ADMIN_MFA_ROW_ID,
    pending_secret_enc: await encryptSecret(panelToken, secret),
    pending_created_at: new Date().toISOString(),
  }, { onConflict: "id" });
  if (error) throw error;
  return { secret, uri: otpauthUri("SIEM WordPress Admin", account, secret) };
}

/** Confirms the pending secret with a code from the app; it becomes the active one. */
// deno-lint-ignore no-explicit-any
export async function completeEnrollment(supabase: any, panelToken: string, row: AdminMfaRow | null, code: string): Promise<boolean> {
  if (!row?.pending_secret_enc) return false;
  const secret = await decryptSecret(panelToken, row.pending_secret_enc);
  if (!secret) return false;
  const counter = await verifyTotp(secret, code);
  if (counter === null) return false;
  const { error } = await supabase.from("admin_panel_mfa").update({
    secret_enc: row.pending_secret_enc,
    pending_secret_enc: null,
    pending_created_at: null,
    last_counter: counter,
    enrolled_at: new Date().toISOString(),
  }).eq("id", ADMIN_MFA_ROW_ID);
  if (error) throw error;
  return true;
}

/** Checks a code against the active secret, refusing codes already used. */
// deno-lint-ignore no-explicit-any
export async function verifyEnrolledCode(supabase: any, panelToken: string, row: AdminMfaRow | null, code: string): Promise<boolean> {
  if (!row?.secret_enc) return false;
  const secret = await decryptSecret(panelToken, row.secret_enc);
  if (!secret) return false;
  const counter = await verifyTotp(secret, code, { lastCounter: row.last_counter });
  if (counter === null) return false;
  const { error } = await supabase.from("admin_panel_mfa").update({ last_counter: counter }).eq("id", ADMIN_MFA_ROW_ID);
  if (error) throw error;
  return true;
}
