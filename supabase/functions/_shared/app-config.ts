// Deployment-specific settings read from Edge Function secrets.
// Nothing here is hardcoded: set the variables in supabase/functions/.env
// (local) or with `supabase secrets set` (hosted).

/** Public URL of the web panel (links inside emails). No trailing slash. */
export function appUrl(): string {
  return (Deno.env.get('APP_URL') ?? 'http://localhost:8080').replace(/\/+$/, '');
}

/** Sender used for platform emails sent through Resend. */
export function mailFrom(label = 'SIEM WordPress'): string {
  const configured = Deno.env.get('MAIL_FROM');
  if (configured) return configured;
  return `${label} <onboarding@resend.dev>`;
}

/** Instance administrator mailbox for operational notices. Empty = disabled. */
export function adminNotifyEmail(): string | null {
  const v = (Deno.env.get('ADMIN_NOTIFY_EMAIL') ?? '').trim();
  return v || null;
}
