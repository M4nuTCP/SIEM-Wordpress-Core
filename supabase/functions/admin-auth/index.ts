import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { issueAdminSession } from '../_shared/admin-session.ts';
import {
  beginEnrollment,
  completeEnrollment,
  issueMfaTicket,
  loadAdminMfa,
  verifyEnrolledCode,
  verifyMfaTicket,
} from '../_shared/admin-mfa.ts';
import { trustedClientIp } from '../_shared/client-ip.ts';

// Two-step login for the global admin panel:
//   1. { username, password }      -> { step: "verify", ticket }  (authenticator already set up)
//                                  -> { step: "enroll", ticket, otpauth_uri, secret }  (first time: show the QR)
//   2. { ticket, code }            -> { token, expires_at }  (panel session, only after a valid code)
// The second factor is mandatory: no session is issued without it.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutes

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

function constantTimeEqual(a: string, b: string) {
  const encoder = new TextEncoder();
  const left = encoder.encode(a), right = encoder.encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { username, password, ticket, code } = body ?? {};

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // IP fiable (cf-connecting-ip / x-real-ip) para el límite de 5 fallos por
    // IP. Sin IP fiable todas las peticiones comparten el mismo contador.
    const clientIP = trustedClientIp(req) ?? '0.0.0.0';
    const userAgent = req.headers.get('user-agent');

    const expectedUsername = Deno.env.get('SIEMWP_ADMIN_USERNAME');
    const expectedPassword = Deno.env.get('SIEMWP_ADMIN_PASSWORD');
    const adminToken = Deno.env.get('ADMIN_PANEL_TOKEN');
    if (!expectedUsername || !expectedPassword || !adminToken) {
      console.error('[ADMIN-AUTH] Missing environment variables');
      return json({ error: 'Server configuration error' }, 500);
    }

    // Shared limiter: 5 failures (password or code) per IP in 15 minutes.
    const windowStart = new Date(Date.now() - WINDOW_MS).toISOString();
    const { data: recentAttempts } = await supabase
      .from('login_attempts')
      .select('id')
      .eq('identifier', `admin:${clientIP}`)
      .in('attempt_type', ['admin_login', 'admin_mfa'])
      .eq('success', false)
      .gte('created_at', windowStart);
    if (recentAttempts && recentAttempts.length >= MAX_ATTEMPTS) {
      console.log('[ADMIN-AUTH] Rate limited IP:', clientIP);
      return json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
    }

    const logAttempt = (attemptType: 'admin_login' | 'admin_mfa', success: boolean) =>
      supabase.from('login_attempts').insert({
        identifier: `admin:${clientIP}`,
        attempt_type: attemptType,
        ip_address: clientIP,
        success,
        user_agent: userAgent,
      });

    // ---- Step 2: authenticator code -------------------------------------
    if (typeof ticket === 'string') {
      const purpose = await verifyMfaTicket(adminToken, ticket);
      if (!purpose) {
        return json({ error: 'The verification session has expired. Enter your credentials again.', code: 'ticket_expired' }, 401);
      }
      if (typeof code !== 'string' || !/^\d{6}$/.test(code.replace(/\s+/g, ''))) {
        return json({ error: 'A 6-digit code is required' }, 400);
      }
      const row = await loadAdminMfa(supabase);
      const ok = purpose === 'enroll'
        ? await completeEnrollment(supabase, adminToken, row, code)
        : await verifyEnrolledCode(supabase, adminToken, row, code);
      await logAttempt('admin_mfa', ok);
      if (!ok) {
        console.log('[ADMIN-AUTH] Wrong authenticator code from IP:', clientIP);
        return json({ error: 'Incorrect code' }, 401);
      }
      const session = await issueAdminSession(adminToken);
      console.log('[ADMIN-AUTH] Successful login (2FA)');
      return json(session);
    }

    // ---- Step 1: username + password --------------------------------------
    if (!username || !password) {
      return json({ error: 'Credentials are required' }, 400);
    }
    const usernameMatch = constantTimeEqual(String(username), expectedUsername);
    const passwordMatch = constantTimeEqual(String(password), expectedPassword);
    if (!usernameMatch || !passwordMatch) {
      await logAttempt('admin_login', false);
      console.log('[ADMIN-AUTH] Failed login attempt from IP:', clientIP);
      return json({ error: 'Invalid credentials' }, 401);
    }
    await logAttempt('admin_login', true);

    const row = await loadAdminMfa(supabase);
    if (row?.secret_enc) {
      return json({ step: 'verify', ticket: await issueMfaTicket(adminToken, 'verify') });
    }
    // First login after enabling 2FA (or after a reset): set up the authenticator now.
    const enrollment = await beginEnrollment(supabase, adminToken, expectedUsername);
    console.log('[ADMIN-AUTH] Password OK, authenticator enrollment started');
    return json({
      step: 'enroll',
      ticket: await issueMfaTicket(adminToken, 'enroll'),
      otpauth_uri: enrollment.uri,
      secret: enrollment.secret,
    });
  } catch (error) {
    console.error('[ADMIN-AUTH] Error:', error);
    return json({ error: 'Internal server error' }, 500);
  }
});
