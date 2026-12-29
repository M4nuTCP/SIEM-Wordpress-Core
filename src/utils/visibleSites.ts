import { supabase } from "@/integrations/supabase/client";
import { SITE_CLIENT_COLUMNS } from "@/lib/siteSecrets";

export interface VisibleSite {
  id: string;
  user_id?: string;
  domain: string | null;
  name: string | null;
  avatar_url?: string | null;
  plugin_version?: string | null;
  status?: string | null;
  api_key?: string | null;
  pair_code?: string | null;
  [key: string]: unknown;
}

export async function fetchVisibleSites(): Promise<VisibleSite[]> {
  const { data, error } = await (supabase.rpc as any)("get_visible_sites");
  if (!error) {
    return normalizeVisibleSites(data as VisibleSite[] | null);
  }

  // The database may not have the visibility RPC yet (pending migration). Keep
  // domain management usable with a direct query limited by RLS.
  if (error.code !== "PGRST202" && error.message && !error.message.includes("get_visible_sites")) {
    throw error;
  }

  const fallback = await supabase
    .from("sites")
    .select(SITE_CLIENT_COLUMNS)
    .order("created_at", { ascending: false });

  if (fallback.error) throw fallback.error;
  return normalizeVisibleSites(fallback.data as unknown as VisibleSite[] | null);
}

function normalizeVisibleSites(data: VisibleSite[] | null): VisibleSite[] {
  return ((data as VisibleSite[] | null) || []).map((site) => ({
    ...site,
    api_key: site.api_key || "",
    pair_code: site.pair_code || "",
  }));
}

export async function fetchVisibleSiteIds(): Promise<string[]> {
  const sites = await fetchVisibleSites();
  return sites.map((site) => site.id);
}
