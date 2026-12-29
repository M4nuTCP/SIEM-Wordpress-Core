import { languageFor, languagesByEmail, type MailLanguage } from '../_shared/recipient-language.ts';
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import nodemailer from "npm:nodemailer@6.9.10";
import { Buffer } from "node:buffer";
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function classifyError(err: any): { error: string; error_code: string; suggestion: string } {
  const msg = (err?.message || err?.toString() || "").toLowerCase();

  if (msg.includes("getaddrinfo") || msg.includes("enotfound") || msg.includes("dns")) {
    return {
      error: "Could not resolve the SMTP server",
      error_code: "DNS_ERROR",
      suggestion: "Check that the SMTP server name is correct (for example smtp.example.com) and has no typos.",
    };
  }
  if (msg.includes("econnrefused") || msg.includes("connection refused")) {
    return {
      error: "Connection refused by the server",
      error_code: "CONNECTION_REFUSED",
      suggestion: "The server refused the connection. Check that the port is correct (587 for TLS, 465 for SSL, 25 without encryption).",
    };
  }
  if (msg.includes("etimedout") || msg.includes("timeout") || msg.includes("timed out")) {
    return {
      error: "Connection timed out",
      error_code: "TIMEOUT",
      suggestion: "The server did not respond in time. Check that the host and the port are correct and that the server is running.",
    };
  }
  if (msg.includes("wrong version number") || msg.includes("ssl") || msg.includes("tls") || msg.includes("certificate") || msg.includes("handshake")) {
    return {
      error: "SSL/TLS encryption error",
      error_code: "TLS_ERROR",
      suggestion: "The encryption type does not match the port. Try: port 465 → SSL, port 587 → TLS, port 25 → None.",
    };
  }
  if (msg.includes("auth") || msg.includes("535") || msg.includes("invalid credentials") || msg.includes("authentication") || msg.includes("login") || msg.includes("username and password not accepted")) {
    return {
      error: "Invalid credentials",
      error_code: "AUTH_ERROR",
      suggestion: "The SMTP username or password is not valid. Gmail requires an 'app password'. Check the credentials with your email provider.",
    };
  }
  if (msg.includes("relay") || msg.includes("550") || msg.includes("sender") || msg.includes("not allowed")) {
    return {
      error: "The server does not allow sending from this address",
      error_code: "RELAY_ERROR",
      suggestion: "The sender address is not authorized on this SMTP server. Use an address that belongs to the configured domain.",
    };
  }
  if (msg.includes("econnreset") || msg.includes("socket") || msg.includes("closed")) {
    return {
      error: "The connection was closed unexpectedly",
      error_code: "CONNECTION_RESET",
      suggestion: "The server closed the connection. This usually happens when the encryption (TLS/SSL) does not match the configured port.",
    };
  }

  return {
    error: err?.responseCode
      ? `The SMTP server rejected the message (code ${err.responseCode})`
      : "Unknown error while connecting to the SMTP server",
    error_code: "UNKNOWN",
    suggestion: "Check all the configuration fields. If the problem persists, confirm the SMTP settings with your email provider.",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ success: false, error: "No authorization header", error_code: "AUTH", suggestion: "" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Detect if the caller is using the service role key (internal/cron call)
    const token = authHeader.replace("Bearer ", "");
    const isServiceRole = token === serviceRoleKey;

    const body = await req.json();
    const { smtp_account_id, host, port, encryption, username, password, from_email, from_name, test_recipient, organization_id, test_subject, test_body, language, attachment } = body;

    if (!test_recipient || (!smtp_account_id && (!host || !from_email))) {
      return new Response(
        JSON.stringify({ success: false, error: "Missing required fields: server, sender email", error_code: "VALIDATION", suggestion: "Fill in the SMTP server and the sender email." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!isServiceRole) {
      // Standard user auth flow
      const supabase = createClient(supabaseUrl, supabaseKey, {
        global: { headers: { Authorization: authHeader } },
      });

      const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req);
      if (authError || !user) {
        return new Response(
          JSON.stringify({ success: false, error: "Unauthorized", error_code: "AUTH", suggestion: "" }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Verify user belongs to the organization
      const { data: profile } = await supabase
        .from("profiles")
        .select("organization_id")
        .eq("user_id", user.id)
        .single();

      if (!profile || profile.organization_id !== organization_id) {
        return new Response(
          JSON.stringify({ success: false, error: "Organization mismatch", error_code: "FORBIDDEN", suggestion: "" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

    } else {
      // Service role: trust organization_id from body
      console.log("[test-smtp] Service role auth — skipping getUser(), using org_id from body");
      if (!organization_id) {
        return new Response(
          JSON.stringify({ success: false, error: "organization_id required for service role calls", error_code: "VALIDATION", suggestion: "" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey);

    // Si viene smtp_account_id, la credencial se resuelve aquí en servidor: el
    // cliente no puede leer smtp_accounts.password. Los campos de
    // conexión del body tienen prioridad (caso "editar y probar sin guardar").
    let storedAccount: any = null;
    if (smtp_account_id) {
      const { data: account } = await serviceClient
        .from("smtp_accounts")
        .select("*")
        .eq("id", smtp_account_id)
        .maybeSingle();
      if (!account || account.organization_id !== organization_id) {
        return new Response(
          JSON.stringify({ success: false, error: "SMTP account not found", error_code: "NOT_FOUND", suggestion: "" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      storedAccount = account;
    }

    // Con smtp_account_id, la contraseña guardada (que el cliente no puede leer)
    // solo se usa contra el MISMO servidor guardado: si el body pudiera cambiar
    // el host, la contraseña almacenada se enviaría al servidor que eligiera el
    // llamante. Para probar un servidor distinto antes de guardar, el formulario
    // debe incluir la contraseña de nuevo; en ese caso se usan los campos del
    // body tal cual.
    const bodyPassword = typeof password === "string" && password.length > 0 ? password : null;
    const requestedHost = typeof host === "string" ? host.trim() : "";
    if (storedAccount && !bodyPassword && requestedHost && requestedHost.toLowerCase() !== String(storedAccount.host || "").trim().toLowerCase()) {
      return new Response(
        JSON.stringify({ success: false, error: "To test an SMTP server other than the saved one, enter the password again.", error_code: "VALIDATION", suggestion: "Enter the password of the new server and try again." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const useStoredSecret = Boolean(storedAccount) && !bodyPassword;
    const effectiveHost = useStoredSecret ? storedAccount.host : (host || storedAccount?.host);
    const effectiveEncryption = encryption || storedAccount?.encryption || "starttls";
    const effectiveUsername = (username ?? storedAccount?.username) || null;
    const effectivePassword = bodyPassword || storedAccount?.password || null;
    const effectiveFromEmail = from_email || storedAccount?.from_email;
    const effectiveFromName = (from_name ?? storedAccount?.from_name) || null;

    if (!effectiveHost || !effectiveFromEmail) {
      return new Response(
        JSON.stringify({ success: false, error: "Missing required fields: server, sender email", error_code: "VALIDATION", suggestion: "Fill in the SMTP server and the sender email." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Configure nodemailer transporter
    const smtpPort = port || storedAccount?.port || 587;
    const isSecure = effectiveEncryption === "ssl" || smtpPort === 465;
    const transportConfig: any = {
      host: effectiveHost,
      port: smtpPort,
      secure: isSecure,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 10000,
    };

    if ((effectiveEncryption === "starttls" || effectiveEncryption === "tls") && !isSecure) {
      transportConfig.requireTLS = true;
    }

    if (effectiveUsername && effectivePassword) {
      transportConfig.auth = {
        user: effectiveUsername,
        pass: effectivePassword,
      };
    }

    try {
      const transporter = nodemailer.createTransport(transportConfig);

      // Verify connection first
      await transporter.verify();

      // Send test email with custom or default subject/body
      const lang: MailLanguage = language === "es" || language === "en"
        ? language
        : languageFor(await languagesByEmail(serviceClient, [test_recipient]), test_recipient);
      const t = lang === "es"
        ? {
          subject: "Prueba de conexión SMTP - SIEM WordPress",
          body: `Este es un correo de prueba desde SIEM WordPress.\n\nSi recibes este mensaje, la configuración SMTP está funcionando correctamente.\n\nServidor: ${effectiveHost}:${smtpPort}\nRemitente: ${effectiveFromEmail}`,
          heading: "Prueba de conexión",
          subheading: "Configuración de correo verificada",
          footer: "Notificación automática de SIEM WordPress",
        }
        : {
          subject: "SMTP connection test - SIEM WordPress",
          body: `This is a test email from SIEM WordPress.\n\nIf you receive this message, the SMTP configuration works correctly.\n\nServer: ${effectiveHost}:${smtpPort}\nSender: ${effectiveFromEmail}`,
          heading: "Connection test",
          subheading: "Email configuration verified",
          footer: "Automatic notification from SIEM WordPress",
        };
      const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const emailSubject = test_subject || t.subject;
      const emailBody = test_body || t.body;
      // Scheduled reports and rule previews bring their own subject: it is the heading.
      const heading = test_subject ? escapeHtml(String(test_subject)) : t.heading;
      const subheading = test_subject ? "" : `<p style="margin:8px 0 0;font-size:13px;line-height:1.5;color:#eef3ff;">${t.subheading}</p>`;
      const emailHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;background:#f4f4f5;color:#18181b;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f5;margin:0;padding:24px 12px;"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#fff;border-radius:0;overflow:hidden;"><tr><td style="background:#325FE8;padding:22px 26px;color:#fff;"><p style="margin:0 0 8px;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#dbe5ff;font-weight:700;">SIEM WordPress</p><h1 style="margin:0;font-size:21px;line-height:1.25;font-weight:800;color:#fff;">${heading}</h1>${subheading}</td></tr><tr><td style="padding:26px;color:#18181b;font-size:14px;line-height:1.6;"><div style="border-left:3px solid #325FE8;padding:12px 14px;background:#fafafa;border-radius:0;margin-bottom:18px;">${escapeHtml(emailBody).replace(/\n/g, '<br>')}</div></td></tr><tr><td style="padding:16px 26px;background:#fafafa;border-top:1px solid #e4e4e7;"><p style="margin:0;font-size:12px;line-height:1.55;color:#71717a;">${t.footer}</p></td></tr></table></td></tr></table></body></html>`;

      const mailOptions: any = {
        from: effectiveFromName ? `${effectiveFromName} <${effectiveFromEmail}>` : effectiveFromEmail,
        to: test_recipient,
        subject: emailSubject,
        text: emailBody,
        html: emailHtml,
      };

      // Add attachment if provided
      if (attachment && attachment.content && attachment.filename) {
        mailOptions.attachments = [{
          filename: attachment.filename,
          content: Buffer.from(attachment.content, 'base64'),
          contentType: attachment.contentType || 'application/pdf',
        }];
      }

      await transporter.sendMail(mailOptions);

      // Save test result (use service role client for reliability)
      if (storedAccount) {
        await serviceClient
          .from("smtp_accounts")
          .update({ last_test_at: new Date().toISOString(), last_test_success: true, updated_at: new Date().toISOString() })
          .eq("id", storedAccount.id);
      }

      await serviceClient
        .from("organization_settings")
        .upsert({
          organization_id,
          setting_key: "smtp_last_test",
          setting_value: { success: true, tested_at: new Date().toISOString(), tested_by: isServiceRole ? 'system' : 'user' },
          updated_at: new Date().toISOString(),
        }, { onConflict: "organization_id,setting_key" });

      return new Response(
        JSON.stringify({ success: true }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    } catch (smtpError: any) {
      console.error("[test-smtp] SMTP error:", smtpError.message);
      const classified = classifyError(smtpError);

      if (storedAccount) {
        await serviceClient
          .from("smtp_accounts")
          .update({ last_test_at: new Date().toISOString(), last_test_success: false, updated_at: new Date().toISOString() })
          .eq("id", storedAccount.id);
      }

      return new Response(
        JSON.stringify({ success: false, ...classified }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
  } catch (error: any) {
    console.error("[test-smtp] General error:", error.message);
    return new Response(
      JSON.stringify({ success: false, error: "Internal server error", error_code: "INTERNAL", suggestion: "Try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
