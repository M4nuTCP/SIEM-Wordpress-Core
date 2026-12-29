import { canonicalizeIPAddressList } from "../../../src/utils/ipAddress.ts";
import { postToWordPressRest } from "./wordpress-push.ts";
import { pickChannelToken } from "./channel-token.ts";

export async function effectiveWhitelistForSite(
  db: any,
  siteId: string,
): Promise<string[]> {
  const [policy, local] = await Promise.all([
    organizationWhitelistForSite(db, siteId),
    db.from("site_configurations").select("config_value").eq("site_id", siteId)
      .in("config_key", ["ip_whitelist", "plugin_whitelist_ips"]),
  ]);
  if (local.error) throw local.error;
  return canonicalizeIPAddressList([
    ...(policy?.ips || []),
    ...(local.data || []).flatMap((row: any) =>
      Array.isArray(row.config_value) ? row.config_value : []
    ),
  ]);
}

export async function organizationWhitelistForSite(db: any, siteId: string) {
  const site = await db.from("sites").select("organization_id").eq("id", siteId)
    .single();
  if (site.error) throw site.error;
  if (!site.data.organization_id) return null;
  const policy = await db.from("organization_whitelist_policies").select("*")
    .eq("organization_id", site.data.organization_id).maybeSingle();
  if (policy.error) throw policy.error;
  return {
    version: 1,
    site_id: siteId,
    organization_id: site.data.organization_id,
    revision: Number(policy.data?.revision || 0),
    ips: canonicalizeIPAddressList(
      (policy.data?.entries || []).map((entry: any) => entry.ip),
    ),
  };
}

export async function syncOrganizationWhitelist(
  db: any,
  site: { id: string; domain: string; status: string },
) {
  const policy = await organizationWhitelistForSite(db, site.id);
  if (!policy || site.status !== "active") return false;
  // Token que el plugin presenta en su heartbeat (no el último emitido).
  const channelToken = await pickChannelToken(db, site.id).catch(() => null);
  const token = { data: channelToken ? { token_hash: channelToken } : null };
  if (!token.data) return false;
  const result = await postToWordPressRest(
    site.domain,
    "/siem-wordpress/v1/organization-whitelist",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-site-id": site.id,
        "x-siemwp-token": token.data.token_hash,
      },
      body: JSON.stringify(policy),
    },
    {
      timeoutMs: 5000,
      allowInsecureHttpFallback: false,
      logPrefix: "[organization-whitelist]",
    },
  );
  const ack = result.ok ? result.data as any : null;
  if (
    ack?.success !== true || ack.version !== 1 ||
    ack.applied_revision !== policy.revision ||
    ack.organization_id !== policy.organization_id
  ) return false;
  const saved = await db.from("site_configurations").upsert({
    site_id: site.id,
    config_key: "organization_whitelist_ack",
    config_value: {
      organization_id: policy.organization_id,
      revision: policy.revision,
      applied_at: new Date().toISOString(),
    },
    updated_at: new Date().toISOString(),
  }, { onConflict: "site_id,config_key" });
  return !saved.error;
}
