import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { mailFrom, adminNotifyEmail } from '../_shared/app-config.ts';
import { languageFor, languagesByEmail } from '../_shared/recipient-language.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-notify-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};


function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface NewUserPayload {
  user_id?: string;
  email?: string;
  full_name?: string;
  organization_id?: string | null;
  created_at?: string;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// deno-lint-ignore no-explicit-any
async function notifyAdmin(supabase: any, payload: NewUserPayload) {
  const resendApiKey = Deno.env.get('RESEND_API_KEY');
  if (!resendApiKey) {
    console.warn('[NOTIFY-NEW-USER] RESEND_API_KEY missing — skipping admin notify.');
    return;
  }

  const adminTo = adminNotifyEmail();
  if (!adminTo) {
    console.warn('[NOTIFY-NEW-USER] ADMIN_NOTIFY_EMAIL missing — skipping admin notify.');
    return;
  }

  const es = languageFor(await languagesByEmail(supabase, [adminTo]), adminTo) === 'es';
  const t = es
    ? { noName: '(sin nombre)', noOrg: '(aún sin organización)', title: 'Nuevo registro en SIEM WordPress', intro: 'Se acaba de crear una cuenta de usuario.', name: 'Nombre', organization: 'Organización', date: 'Fecha', footer: 'Aviso automático desde la Edge Function' }
    : { noName: '(no name)', noOrg: '(no organization yet)', title: 'New sign-up in SIEM WordPress', intro: 'A user account has just been created.', name: 'Name', organization: 'Organization', date: 'Date', footer: 'Automatic notice from the Edge Function' };

  const email = payload.email ?? 'n/a';
  const fullName = payload.full_name?.trim() || t.noName;
  const orgId = payload.organization_id ?? t.noOrg;
  const createdAt = payload.created_at ?? new Date().toISOString();

  const subject = `🆕 ${t.title} — ${email}`;
  const row = (label: string, value: string) => `
        <tr>
          <td style="padding: 8px 12px; border: 1px solid #e4e4e7; font-weight: 600; width: 150px; background: #fafafa;">${label}</td>
          <td style="padding: 8px 12px; border: 1px solid #e4e4e7;">${value}</td>
        </tr>`;

  const html = `
    <div style="font-family: -apple-system, system-ui, sans-serif; max-width: 560px; margin: 0 auto; color: #18181b;">
      <h2 style="color: #18181b; margin: 0 0 8px 0;">🆕 ${t.title}</h2>
      <p style="color: #52525b; margin: 0 0 20px 0;">${t.intro}</p>
      <table style="border-collapse: collapse; width: 100%; margin: 0 0 16px 0; font-size: 14px;">
        ${row('Email', `<a href="mailto:${escapeHtml(email)}" style="color: #2563eb; text-decoration: none;">${escapeHtml(email)}</a>`)}
        ${row(t.name, escapeHtml(fullName))}
        ${row(t.organization, escapeHtml(orgId))}
        ${row('User ID', escapeHtml(payload.user_id ?? 'n/a'))}
        ${row(t.date, escapeHtml(createdAt))}
      </table>
      <p style="color: #71717a; font-size: 12px; margin: 16px 0 0 0;">
        ${t.footer} <code>notify-new-user</code>.
      </p>
    </div>
  `;

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${resendApiKey}`,
      },
      body: JSON.stringify({
        from: mailFrom(),
        to: [adminTo],
        reply_to: payload.email,
        subject,
        html,
      }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      console.error('[NOTIFY-NEW-USER] admin notify failed:', response.status, text);
    }
  } catch (err) {
    console.error('[NOTIFY-NEW-USER] admin notify threw:', err);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    // El único llamante legítimo es el trigger de BD notify_admin_new_user(),
    // que envía un secreto compartido guardado en Vault. Lo validamos pidiéndolo
    // por RPC (restringido a service_role) con la service-role key auto-inyectada.
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const { data: expectedSecret, error: secretError } = await supabase.rpc(
      'get_new_user_notify_secret',
    );
    if (secretError) {
      console.error('[NOTIFY-NEW-USER] could not read shared secret:', secretError);
      return jsonResponse({ error: 'internal_error' }, 500);
    }

    const provided = req.headers.get('x-notify-secret');
    if (!expectedSecret || provided !== expectedSecret) {
      console.warn('[NOTIFY-NEW-USER] rejected request with invalid secret.');
      return jsonResponse({ error: 'unauthorized' }, 401);
    }

    const payload = (await req.json().catch(() => ({}))) as NewUserPayload;
    await notifyAdmin(supabase, payload);

    return jsonResponse({ success: true });
  } catch (error) {
    // Nunca propagamos un fallo duro: el alta del usuario no debe verse afectada.
    console.error('[NOTIFY-NEW-USER] unexpected error:', error);
    return jsonResponse({ success: true });
  }
});
