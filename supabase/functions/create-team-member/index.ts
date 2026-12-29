import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { appUrl, mailFrom } from '../_shared/app-config.ts';
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import { requireAal2IfEnrolled } from "../_shared/mfa-assurance.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface CreateTeamMemberRequest {
  full_name: string;
  email: string;
  password: string;
  position?: string;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { full_name, email, password, position }: CreateTeamMemberRequest = await req.json();

    // Validate required fields
    if (!full_name || !email || !password) {
      return new Response(
        JSON.stringify({ error: 'Name, email and password are required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return new Response(
        JSON.stringify({ error: 'Invalid email' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (email.endsWith('.local') || email.endsWith('.siem.local')) {
      return new Response(
        JSON.stringify({ error: 'Use a real email address' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (password.length < 8) {
      return new Response(
        JSON.stringify({ error: 'The password must have at least 8 characters' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Verify caller identity
    const jwt = authHeader.replace('Bearer ', '');
    const { data: { user: caller }, error: callerError } = await supabase.auth.getUser(jwt);

    if (callerError || !caller) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Verify caller is admin
    const { data: callerRole } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', caller.id)
      .eq('role', 'admin')
      .maybeSingle();

    if (!callerRole) {
      return new Response(
        JSON.stringify({ error: 'Only administrators can create users' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Con TOTP activado, invitar miembros exige una sesión aal2.
    const mfa = await requireAal2IfEnrolled(supabase, caller.id, jwt, '[create-team-member]');
    if (!mfa.ok) {
      return new Response(
        JSON.stringify({ error: 'mfa_required' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Get caller's organization + name
    const { data: callerProfile } = await supabase
      .from('profiles')
      .select('organization_id, full_name, email, language')
      .eq('user_id', caller.id)
      .single();

    if (!callerProfile?.organization_id) {
      return new Response(
        JSON.stringify({ error: 'Organization not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Límite de invitaciones: esta función envía correo con el remitente de la
    // instalación a cualquier dirección y crea la cuenta Auth. Máximo 20 cuentas
    // nuevas por organización y hora.
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count: recentInvites } = await supabase
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', callerProfile.organization_id)
      .gt('created_at', oneHourAgo);
    if ((recentInvites ?? 0) >= 20) {
      return new Response(
        JSON.stringify({ error: 'You have reached the hourly invitation limit. Try again later.' }),
        { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Get organization name
    const { data: org } = await supabase
      .from('organizations')
      .select('name')
      .eq('id', callerProfile.organization_id)
      .single();

    // Check if email already exists in this organization
    const { data: existingProfile } = await supabase
      .from('profiles')
      .select('user_id')
      .eq('email', email.toLowerCase())
      .eq('organization_id', callerProfile.organization_id)
      .maybeSingle();

    if (existingProfile) {
      return new Response(
        JSON.stringify({ error: 'A user with that email already exists in this organization' }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Create user with email NOT confirmed — requires email verification
    const { data: authData, error: authError } = await supabase.auth.admin.createUser({
      email: email.toLowerCase(),
      password: password,
      email_confirm: false, // User must verify email before logging in
      user_metadata: {
        full_name: full_name,
        position: position || '',
        organization_id: callerProfile.organization_id,
        siem_login: false,
        role: 'siem_manager',
      }
    });

    if (authError) {
      console.error('Error creating auth user:', authError);
      
      if (authError.message?.includes('already been registered') || authError.message?.includes('already exists')) {
        return new Response(
          JSON.stringify({ error: 'This email is already registered' }),
          { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({ error: 'Could not create the user' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!authData.user) {
      return new Response(
        JSON.stringify({ error: 'Could not create the user' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log('Team member created (pending verification):', authData.user.id, email);

    // Propagar organización y rol EXPLÍCITAMENTE. El trigger create_user_profile
    // NO lee user_metadata: crea el perfil con organization_id NULL y rol 'user',
    // así que el miembro quedaría fuera de la org y sin pasar los checks RLS de
    // siem_manager.
    const { error: profileUpdateError } = await supabase
      .from('profiles')
      .update({
        organization_id: callerProfile.organization_id,
        ...(position ? { position } : {}),
      })
      .eq('user_id', authData.user.id);

    const { error: roleError } = profileUpdateError
      ? { error: null }
      : await supabase.rpc('set_user_role', {
          _user_id: authData.user.id,
          _role: 'siem_manager',
        });

    if (profileUpdateError || roleError) {
      // Sin org o sin rol el usuario queda inservible: se limpia el alta para
      // que el admin pueda reintentar sin chocar con "email ya registrado".
      console.error('Error assigning org/role to team member:', profileUpdateError || roleError);
      await supabase.auth.admin.deleteUser(authData.user.id);
      return new Response(
        JSON.stringify({ error: 'Could not assign the organization to the user. Try again.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Send verification email via Resend
    let emailSent = false;
    // Only with Resend: creating the link counts as a sent e-mail for Supabase Auth,
    // which would then reject the resend below.
    const { data: linkData, error: linkError } = resendApiKey
      ? await supabase.auth.admin.generateLink({
          type: 'signup',
          email: email.toLowerCase(),
          password,
          options: { redirectTo: appUrl() },
        })
      : { data: null, error: null };
    if (linkError) console.error('Error generating confirmation link:', linkError);

    if (linkData?.properties?.action_link) {
      const confirmationUrl = linkData.properties.action_link;
      // Los tres textos los controla el usuario que invita (o el nombre de su
      // organización): se escapan antes de incrustarlos en el HTML del correo.
      const escapeHtml = (value: unknown): string =>
        String(value ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      // The new user has not chosen a language yet: use that of who invites.
      const es = callerProfile.language === 'es';
      const orgLabel = org?.name || (es ? 'tu organización' : 'your organization');
      const orgName = escapeHtml(orgLabel);
      const adminName = escapeHtml(callerProfile.full_name || callerProfile.email || (es ? 'El administrador' : 'The administrator'));
      const safeFullName = escapeHtml(full_name);
      const t = es
        ? {
          subject: `Confirma tu cuenta en SIEM WordPress — ${orgLabel}`,
          title: '¡Bienvenido a SIEM WordPress!',
          hello: `Hola <strong>${safeFullName}</strong>,`,
          invited: `${adminName} te ha invitado a unirte al equipo de <strong>${orgName}</strong> en SIEM WordPress como <strong>SIEM Manager</strong>.`,
          confirm: 'Para activar tu cuenta y poder iniciar sesión, confirma tu dirección de email:',
          button: 'Confirmar mi email',
          signIn: `Una vez confirmado, podrás iniciar sesión en <a href="${appUrl()}" style="color:#325FE8;">${appUrl()}</a> con tu email y la contraseña temporal que te proporcionó tu administrador.`,
          ignore: 'Si no esperabas esta invitación, puedes ignorar este email.',
        }
        : {
          subject: `Confirm your SIEM WordPress account — ${orgLabel}`,
          title: 'Welcome to SIEM WordPress!',
          hello: `Hello <strong>${safeFullName}</strong>,`,
          invited: `${adminName} has invited you to join the <strong>${orgName}</strong> team in SIEM WordPress as <strong>SIEM Manager</strong>.`,
          confirm: 'To activate your account and sign in, confirm your email address:',
          button: 'Confirm my email',
          signIn: `Once confirmed, you can sign in at <a href="${appUrl()}" style="color:#325FE8;">${appUrl()}</a> with your email and the temporary password that your administrator gave you.`,
          ignore: 'If you did not expect this invitation, you can ignore this email.',
        };

      try {
        const emailResponse = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${resendApiKey}`,
          },
          body: JSON.stringify({
            from: mailFrom(),
            to: [email.toLowerCase()],
            subject: t.subject,
            html: `
              <!DOCTYPE html>
              <html>
              <head><meta charset="utf-8"></head>
              <body style="margin:0;padding:0;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
                <div style="max-width:560px;margin:40px auto;padding:0 20px;">
                  <div style="text-align:center;margin-bottom:32px;">
                    <img src="${Deno.env.get('SUPABASE_URL')}/functions/v1/serve-assets?file=logo.png" alt="SIEM WordPress" width="48" height="48" style="border-radius:12px;" />
                  </div>
                  
                  <div style="background:#f8f9fa;border-radius:12px;padding:32px;border:1px solid #e9ecef;">
                    <h1 style="color:#1a1a2e;font-size:22px;margin:0 0 16px 0;">${t.title}</h1>
                    
                    <p style="color:#495057;font-size:15px;line-height:1.6;margin:0 0 12px 0;">
                      ${t.hello}
                    </p>
                    
                    <p style="color:#495057;font-size:15px;line-height:1.6;margin:0 0 12px 0;">
                      ${t.invited}
                    </p>
                    
                    <p style="color:#495057;font-size:15px;line-height:1.6;margin:0 0 24px 0;">
                      ${t.confirm}
                    </p>
                    
                    <div style="text-align:center;margin:24px 0;">
                      <a href="${confirmationUrl}" style="display:inline-block;background:#325FE8;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-size:15px;font-weight:600;">
                        ${t.button}
                      </a>
                    </div>
                    
                    <p style="color:#868e96;font-size:13px;line-height:1.5;margin:24px 0 0 0;">
                      ${t.signIn}
                    </p>
                  </div>
                  
                  <div style="text-align:center;margin-top:24px;">
                    <p style="color:#adb5bd;font-size:12px;">
                      ${t.ignore}
                    </p>
                    <p style="color:#adb5bd;font-size:12px;margin-top:8px;">
                      SIEM WordPress
                    </p>
                  </div>
                </div>
              </body>
              </html>
            `,
          }),
        });

        if (emailResponse.ok) {
          emailSent = true;
          console.log('Verification email sent successfully to:', email);
        } else {
          const errBody = await emailResponse.text();
          console.error('Resend error:', errBody);
        }
      } catch (emailErr) {
        console.error('Error sending verification email:', emailErr);
      }
    } else {
      // Without Resend, Supabase Auth sends its own confirmation e-mail.
      const { error: resendError } = await supabase.auth.resend({
        type: 'signup',
        email: email.toLowerCase(),
        options: { emailRedirectTo: appUrl() },
      });
      if (resendError) console.error('Error sending verification email:', resendError);
      else emailSent = true;
    }

    // Log the action
    await supabase.from('security_audit_log').insert({
      action_type: 'team_member_created',
      user_id: caller.id,
      resource_type: 'user',
      resource_id: authData.user.id,
      metadata: {
        new_user_email: email,
        new_user_name: full_name,
        organization_id: callerProfile.organization_id,
        email_verification_sent: emailSent,
      }
    });

    return new Response(
      JSON.stringify({
        success: true,
        email_sent: emailSent,
        user: {
          id: authData.user.id,
          email: email,
          full_name: full_name,
        }
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Create team member error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
