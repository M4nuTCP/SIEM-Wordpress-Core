import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function randomToken(bytes = 24): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function sanitizeDomains(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return [
    ...new Set(
      input
        .filter((item): item is string => typeof item === "string")
        .map((item) =>
          item
            .trim()
            .toLowerCase()
            .replace(/^https?:\/\//, "")
            .replace(/^www\./, "")
            .replace(/\/+$/, ""),
        )
        .filter(Boolean)
        .slice(0, 5000),
    ),
  ];
}

serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response(null, { headers: corsHeaders });

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const authHeader = req.headers.get("Authorization");
    if (!authHeader)
      return json({ success: false, error: "missing_auth" }, 401);

    const {
      data: { user },
      error: authError,
    } = await getUserEnforcingMfa(supabase, req, authHeader.replace("Bearer ", ""));
    if (authError || !user)
      return json({ success: false, error: "invalid_auth" }, 401);

    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === "string" ? body.action : "list";

    const { data: profile } = await supabase
      .from("profiles")
      .select("organization_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (action === "create") {
      const name =
        typeof body.name === "string" && body.name.trim()
          ? body.name.trim().slice(0, 120)
          : "Bulk deployment";
      const requestedMaxSites = Math.max(
        1,
        Math.min(Number(body.max_sites) || 100, 5000),
      );
      const expiresInHours = Math.max(
        1,
        Math.min(Number(body.expires_in_hours) || 72, 24 * 30),
      );
      const allowedDomains = sanitizeDomains(body.allowed_domains);
      const templateId =
        typeof body.template_id === "string" && body.template_id.trim()
          ? body.template_id.trim()
          : null;

      // Cuota por ORGANIZACIÓN: límite del admin y conteo de sites de todos los
      // miembros de la org.
      const { data: quota, error: subError } = await supabase
        .rpc("get_domain_quota", { _user_id: user.id });

      if (subError || !quota) {
        return json(
          {
            success: false,
            error: "subscription_check_failed",
            message: "Could not check the domain limit.",
          },
          403,
        );
      }

      const usedDomains = Number(quota.total_domains) || 0;
      const maxDomains = Number(quota.max_domains) || 1;
      const remainingDomains = Math.max(0, maxDomains - usedDomains);

      if (remainingDomains <= 0) {
        return json(
          {
            success: false,
            error: "subscription_limit_reached",
            message:
              "You have reached the domain limit configured for this installation. Deactivate some domains before creating a bulk pairing.",
            details: {
              currentDomains: usedDomains,
              maxDomains,
            },
          },
          403,
        );
      }

      const maxSites = Math.min(requestedMaxSites, remainingDomains);
      let validTemplateId: string | null = null;
      if (templateId) {
        const { data: template, error: templateError } = await supabase
          .from("domain_templates")
          .select("id,user_id,organization_id")
          .eq("id", templateId)
          .maybeSingle();

        if (templateError) throw templateError;
        if (
          !template ||
          (template.user_id !== user.id &&
            template.organization_id !== profile?.organization_id)
        ) {
          return json(
            {
              success: false,
              error: "template_not_found",
              message: "The selected template was not found.",
            },
            404,
          );
        }
        validTemplateId = template.id;
      }

      const token = "siemwp_pair_" + randomToken(24);
      const keyHash = await sha256Hex(token);

      const { data, error } = await supabase
        .from("bulk_pairing_batches")
        .insert({
          user_id: user.id,
          organization_id: profile?.organization_id ?? null,
          name,
          key_hash: keyHash,
          key_preview: token.slice(0, 12) + "..." + token.slice(-6),
          max_sites: maxSites,
          expires_at: new Date(
            Date.now() + expiresInHours * 60 * 60 * 1000,
          ).toISOString(),
          allowed_domains: allowedDomains,
          allowed_ip_cidrs: [],
          template_id: validTemplateId,
          status: "active",
        })
        .select()
        .single();

      if (error) throw error;
      return json({
        success: true,
        batch: data,
        pairing_key: token,
        capacity: {
          requested_max_sites: requestedMaxSites,
          max_sites: maxSites,
          current_domains: usedDomains || 0,
          remaining_domains: remainingDomains,
          max_domains: maxDomains,
        },
      });
    }

    if (action === "revoke") {
      const batchId = typeof body.batch_id === "string" ? body.batch_id : "";
      if (!batchId)
        return json({ success: false, error: "missing_batch_id" }, 400);
      const { error } = await supabase
        .from("bulk_pairing_batches")
        .update({ status: "revoked", updated_at: new Date().toISOString() })
        .eq("id", batchId)
        .eq("user_id", user.id);
      if (error) throw error;
      return json({ success: true });
    }

    const { data: batches, error: batchError } = await supabase
      .from("bulk_pairing_batches")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(10);
    if (batchError) throw batchError;

    const batchIds = (batches || []).map((batch: any) => batch.id);
    const { data: attempts, error: attemptError } =
      batchIds.length > 0
        ? await supabase
            .from("bulk_pairing_attempts")
            .select("*")
            .in("batch_id", batchIds)
            .order("created_at", { ascending: false })
            .limit(300)
        : { data: [], error: null };
    if (attemptError) throw attemptError;

    return json({
      success: true,
      batches: batches || [],
      attempts: attempts || [],
    });
  } catch (error) {
    console.error(
      "bulk-pairing error:",
      error instanceof Error ? error.message : error,
    );
    return json(
      {
        success: false,
        error: "internal_error",
        request_id: crypto.randomUUID(),
      },
      500,
    );
  }
});
