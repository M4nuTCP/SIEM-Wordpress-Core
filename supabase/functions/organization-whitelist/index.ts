import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import { syncOrganizationWhitelist } from "../_shared/organization-whitelist.ts";
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const db = createClient(
      Deno.env.get("SUPABASE_URL") || "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
    );
    const { data: { user }, error } = await getUserEnforcingMfa(db, req,
      (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""),
    );
    if (error || !user) return reply({ error: "Unauthorized" }, 401);
    const [{ data: profile }, { data: roles }] = await Promise.all([
      db.from("profiles").select("organization_id").eq("user_id", user.id)
        .single(),
      db.from("user_roles").select("role").eq("user_id", user.id),
    ]);
    if (!profile?.organization_id || !roles?.some((r) => r.role === "admin")) {
      return reply({ error: "Forbidden" }, 403);
    }
    const { offset = 0 } = await req.json();
    if (!Number.isSafeInteger(offset) || offset < 0) {
      return reply({ error: "Invalid offset" }, 400);
    }
    const sites = await db.from("sites").select("id,domain,status").eq(
      "organization_id",
      profile.organization_id,
    ).order("id").range(offset, offset + 49);
    if (sites.error) throw sites.error;
    const results: Array<{ site_id: string; confirmed: boolean }> = [];
    for (let i = 0; i < sites.data.length; i += 5) {
      const batch = await Promise.allSettled(
        sites.data.slice(i, i + 5).map(async (site) => ({
          site_id: site.id,
          confirmed: await syncOrganizationWhitelist(db, site),
        })),
      );
      batch.forEach((r, j) =>
        results.push(
          r.status === "fulfilled"
            ? r.value
            : { site_id: sites.data[i + j].id, confirmed: false },
        )
      );
    }
    return reply({
      success: true,
      results,
      next_offset: sites.data.length === 50 ? offset + 50 : null,
    });
  } catch {
    return reply(
      { error: "Could not synchronize the organization whitelist" },
      500,
    );
  }
});
