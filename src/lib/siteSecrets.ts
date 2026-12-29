import { supabase } from "@/integrations/supabase/client";

// api_key y pair_code no vienen con el listado de dominios: solo los admins
// de la organización (fundador o rol admin) los obtienen, bajo demanda, por RPC.
// Ver supabase/migrations/20261020120000_site_secrets_admin_only.sql.

// Columnas de sites que el panel puede leer (todas menos api_key y pair_code).
export const SITE_CLIENT_COLUMNS =
  "id,user_id,domain,name,environment,client,tags,status,plugin_version,last_heartbeat,created_at,updated_at," +
  "signing_secret_revoked_at,unpaired_at,unpair_reason,last_sync_error,last_sync_at,consecutive_failures," +
  "inactive_reason,avatar_url,description,contact_email,is_demo,mock_heartbeat_status,organization_id," +
  "health_warnings,health_warnings_updated_at,heartbeat_timeout_hours";

export class SiteSecretsForbiddenError extends Error {
  constructor() {
    super("Only organization admins can see the site credentials");
    this.name = "SITE_SECRETS_FORBIDDEN";
  }
}

function isForbidden(error: { code?: string } | null) {
  return error?.code === "42501";
}

export async function getSitePairCode(siteId: string): Promise<string> {
  const { data, error } = await (supabase.rpc as any)("get_site_secrets", { p_site_id: siteId });
  if (isForbidden(error)) throw new SiteSecretsForbiddenError();
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row?.pair_code ?? "";
}

/** Nuevo pair_code (generado en el servidor), estado 'pending' y sin último latido. */
export async function resetSitePairing(siteId: string): Promise<{ id: string; pair_code: string; status: string }> {
  const { data, error } = await (supabase.rpc as any)("reset_site_pairing", { p_site_id: siteId });
  if (isForbidden(error)) throw new SiteSecretsForbiddenError();
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error("Site not found");
  return row;
}
