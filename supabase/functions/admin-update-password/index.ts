import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import { requireAal2IfEnrolled } from "../_shared/mfa-assurance.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed" }),
      { status: 405, headers: { "Content-Type": "application/json", ...corsHeaders } }
    );
  }

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!SUPABASE_URL || !SERVICE_ROLE) {
      console.error("Missing Supabase environment configuration");
      return new Response(
        JSON.stringify({ error: "Server configuration error" }),
        { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Verify calling user is authenticated
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Authorization required" }),
        { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false },
    });

    // Validate the JWT and get caller
    const token = authHeader.replace("Bearer ", "");
    const { data: { user: callingUser }, error: authError } = await supabaseAdmin.auth.getUser(token);

    if (authError || !callingUser) {
      console.error("Auth validation failed:", authError?.message);
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Con TOTP activado, cambiar contraseñas ajenas exige una sesión aal2.
    const mfa = await requireAal2IfEnrolled(supabaseAdmin, callingUser.id, token, "[admin-update-password]");
    if (!mfa.ok) {
      return new Response(
        JSON.stringify({ error: "mfa_required" }),
        { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Parse request body
    const { target_user_id, new_password } = await req.json().catch(() => ({}));

    if (!target_user_id || !new_password) {
      return new Response(
        JSON.stringify({ error: "Missing required fields: target_user_id, new_password" }),
        { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Validate password strength (basic check - client should validate more thoroughly)
    if (new_password.length < 8) {
      return new Response(
        JSON.stringify({ error: "Password must be at least 8 characters" }),
        { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Check if calling user is admin
    const { data: callingUserRole } = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", callingUser.id)
      .single();

    if (callingUserRole?.role !== "admin") {
      console.warn(`Non-admin user ${callingUser.id} attempted password change for ${target_user_id}`);
      return new Response(
        JSON.stringify({ error: "Admin access required" }),
        { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Get organization of calling user
    const { data: callingProfile } = await supabaseAdmin
      .from("profiles")
      .select("organization_id")
      .eq("user_id", callingUser.id)
      .single();

    // Get organization of target user
    const { data: targetProfile } = await supabaseAdmin
      .from("profiles")
      .select("organization_id")
      .eq("user_id", target_user_id)
      .single();

    // Verify both users are in the same organization
    if (!callingProfile?.organization_id || 
        callingProfile.organization_id !== targetProfile?.organization_id) {
      console.warn(`Cross-org password change attempt: ${callingUser.id} -> ${target_user_id}`);
      return new Response(
        JSON.stringify({ error: "Cannot modify users from another organization" }),
        { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // The founder keeps control of the organization: no other admin can take the account.
    const { data: organization, error: organizationError } = await supabaseAdmin
      .from("organizations")
      .select("founder_user_id")
      .eq("id", callingProfile.organization_id)
      .maybeSingle();
    if (organizationError || organization?.founder_user_id === target_user_id) {
      return new Response(
        JSON.stringify({ error: "You cannot change the password of the founding administrator" }),
        { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Prevent self-password change through this endpoint (use normal password change flow)
    if (target_user_id === callingUser.id) {
      return new Response(
        JSON.stringify({ error: "Use the password change feature to update your own password" }),
        { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Update the password using admin client
    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(
      target_user_id,
      { password: new_password }
    );

    if (updateError) {
      console.error("Error updating password:", updateError.message);
      return new Response(
        JSON.stringify({ error: "Failed to update password" }),
        { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } }
      );
    }

    // Log security audit event
    await supabaseAdmin.from("security_audit_log").insert({
      user_id: callingUser.id,
      action_type: "admin_password_change",
      resource_type: "user_password",
      metadata: {
        target_user_id,
        changed_by: callingUser.id,
        changed_at: new Date().toISOString(),
      },
    });

    console.log(`Admin ${callingUser.id} changed password for user ${target_user_id}`);

    return new Response(
      JSON.stringify({ success: true }),
      { status: 200, headers: { "Content-Type": "application/json", ...corsHeaders } }
    );
  } catch (err) {
    console.error("Unexpected error in admin-update-password:", err);
    return new Response(
      JSON.stringify({ error: "An unexpected error occurred" }),
      { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } }
    );
  }
});
