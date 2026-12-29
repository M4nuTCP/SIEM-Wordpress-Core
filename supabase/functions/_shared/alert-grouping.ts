type SupabaseClient = any;

export interface AlertGroupingSetting {
  enabled: boolean;
  window_minutes: number;
  email_grouping_enabled: boolean;
  site_ids: string[];
}

const DEFAULT_ALERT_GROUPING: AlertGroupingSetting = {
  enabled: true,
  window_minutes: 60,
  email_grouping_enabled: true,
  site_ids: [],
};

function normalizeWindowMinutes(value: unknown): number {
  const minutes = Number(value);
  if (!Number.isFinite(minutes)) return DEFAULT_ALERT_GROUPING.window_minutes;
  if (![15, 60, 1440].includes(minutes)) return DEFAULT_ALERT_GROUPING.window_minutes;
  return minutes;
}

function normalizeSetting(value: any): AlertGroupingSetting {
  return {
    enabled: value?.enabled ?? DEFAULT_ALERT_GROUPING.enabled,
    window_minutes: normalizeWindowMinutes(value?.window_minutes),
    email_grouping_enabled: value?.email_grouping_enabled ?? DEFAULT_ALERT_GROUPING.email_grouping_enabled,
    site_ids: Array.isArray(value?.site_ids) ? value.site_ids.filter(Boolean) : [],
  };
}

export async function loadAlertGroupingSetting(
  supabase: SupabaseClient,
  organizationId: string | null | undefined,
): Promise<AlertGroupingSetting> {
  if (!organizationId) return DEFAULT_ALERT_GROUPING;

  const { data, error } = await supabase
    .from('organization_settings')
    .select('setting_value')
    .eq('organization_id', organizationId)
    .eq('setting_key', 'alert_grouping')
    .maybeSingle();

  if (error) {
    console.warn('[alert-grouping] Could not load alert_grouping setting:', error.message);
    return DEFAULT_ALERT_GROUPING;
  }

  return normalizeSetting(data?.setting_value);
}

async function getSiteContext(supabase: SupabaseClient, siteId: string): Promise<{ user_id: string; organization_id: string | null } | null> {
  const { data: site, error: siteError } = await supabase
    .from('sites')
    .select('user_id')
    .eq('id', siteId)
    .maybeSingle();

  if (siteError || !site?.user_id) return null;

  const { data: profile } = await supabase
    .from('profiles')
    .select('organization_id')
    .eq('user_id', site.user_id)
    .maybeSingle();

  return {
    user_id: site.user_id,
    organization_id: profile?.organization_id ?? null,
  };
}

function settingIncludesSite(setting: AlertGroupingSetting, siteId: string): boolean {
  return setting.site_ids.length === 0 || setting.site_ids.includes(siteId);
}

// Observabilidad: la lista de site_ids puede quedarse apuntando solo a sitios
// borrados (la UI la sanea al reabrir el panel, aquí solo se avisa). Memoizado
// por org para no añadir queries a la ruta caliente del ingest.
const deadSiteListWarnedOrgs = new Set<string>();

async function warnIfSiteListDead(
  supabase: SupabaseClient,
  organizationId: string | null,
  siteIds: string[],
): Promise<void> {
  if (!organizationId || siteIds.length === 0 || deadSiteListWarnedOrgs.has(organizationId)) return;
  deadSiteListWarnedOrgs.add(organizationId);

  const { data } = await supabase
    .from('sites')
    .select('id')
    .in('id', siteIds)
    .limit(1);

  if (!data || data.length === 0) {
    console.warn(`[alert-grouping] alert_grouping site_ids for org ${organizationId} only reference deleted sites — re-save the setting`);
  }
}

function normalizePart(value: unknown): string {
  return String(value || 'none')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\s+/g, ' ')
    .slice(0, 180);
}

export function extractAlertIp(alert: any): string {
  return normalizePart(
    alert?.source?.ip ||
    alert?.source?.ip_address ||
    alert?.source_ip ||
    alert?.details?.ip_address ||
    alert?.details?.ip ||
    alert?.details?.source_ip ||
    alert?.details?.attacker_ip
  );
}

export function extractAlertPath(alert: any): string {
  return normalizePart(
    alert?.source?.path ||
    alert?.source?.request_uri ||
    alert?.details?.path ||
    alert?.details?.request_uri ||
    alert?.details?.file_path ||
    alert?.details?.file ||
    alert?.details?.url
  );
}

function getAlertTimestamp(alert: any): number {
  const value = alert?.occurred_at || alert?.detected_at || alert?.created_at;
  const time = value ? new Date(value).getTime() : Date.now();
  return Number.isFinite(time) ? time : Date.now();
}

function getWindowStartIso(alert: any, windowMinutes: number): string {
  const windowMs = windowMinutes * 60 * 1000;
  const bucket = Math.floor(getAlertTimestamp(alert) / windowMs) * windowMs;
  return new Date(bucket).toISOString();
}

export function buildSmartAlertGroupKey(alert: any, windowMinutes: number): string {
  const windowStart = getWindowStartIso(alert, windowMinutes);
  return [
    alert?.site_id,
    alert?.event_type,
    extractAlertIp(alert),
    extractAlertPath(alert),
    windowStart,
  ].map(normalizePart).join('|').slice(0, 512);
}

function isSimilarAlert(candidate: any, target: any): boolean {
  return candidate?.site_id === target?.site_id &&
    candidate?.event_type === target?.event_type &&
    extractAlertIp(candidate) === extractAlertIp(target) &&
    extractAlertPath(candidate) === extractAlertPath(target);
}

async function getGroupedAlertIds(supabase: SupabaseClient, alertIds: string[]): Promise<Set<string>> {
  if (alertIds.length === 0) return new Set();
  const { data, error } = await supabase
    .from('manual_alert_group_members')
    .select('alert_id')
    .in('alert_id', alertIds);

  if (error) {
    console.warn('[alert-grouping] Could not load existing group members:', error.message);
    return new Set();
  }

  return new Set((data || []).map((row: any) => row.alert_id));
}

async function insertGroupMembers(supabase: SupabaseClient, groupId: string, alertIds: string[]): Promise<boolean> {
  const uniqueIds = [...new Set(alertIds)];
  if (uniqueIds.length === 0) return true;

  const { error } = await supabase
    .from('manual_alert_group_members')
    .upsert(
      uniqueIds.map(alertId => ({ group_id: groupId, alert_id: alertId })),
      { onConflict: 'group_id,alert_id', ignoreDuplicates: true },
    );

  if (error) {
    console.warn('[alert-grouping] Could not insert group members:', error.message);
    return false;
  }
  return true;
}

async function addMembersAndRecount(
  supabase: SupabaseClient,
  groupId: string,
  alertIds: string[],
  nowIso: string,
): Promise<boolean> {
  if (!await insertGroupMembers(supabase, groupId, alertIds)) return false;
  // Member triggers own count and aggregate status. A client-side recount can
  // race a concurrent insert/delete and must never overwrite that result.
  const { error } = await supabase
    .from('manual_alert_groups')
    .update({ last_seen_at: nowIso })
    .eq('id', groupId);
  if (error) console.warn('[alert-grouping] Could not update group activity:', error.message);
  return true;
}

export async function groupSimilarAlertIfNeeded(supabase: SupabaseClient, alert: any): Promise<{ grouped: boolean; group_id?: string; count?: number }> {
  if (!alert?.site_id || !alert?.event_type || !alert?.event_uuid) return { grouped: false };

  const context = await getSiteContext(supabase, alert.site_id);
  if (!context) return { grouped: false };

  const setting = await loadAlertGroupingSetting(supabase, context.organization_id);
  if (!setting.enabled) return { grouped: false };
  if (!settingIncludesSite(setting, alert.site_id)) {
    await warnIfSiteListDead(supabase, context.organization_id, setting.site_ids);
    return { grouped: false };
  }

  const groupKey = buildSmartAlertGroupKey(alert, setting.window_minutes);
  const nowIso = new Date().toISOString();
  const sinceIso = new Date(getAlertTimestamp(alert) - setting.window_minutes * 60 * 1000).toISOString();

  const { data: existingGroup } = await supabase
    .from('manual_alert_groups')
    .select('id')
    .eq('auto_group_key', groupKey)
    .maybeSingle();

  const { data: candidates, error: candidateError } = await supabase
    .from('alerts')
    .select('event_uuid, site_id, event_type, source, details, created_at, occurred_at, detected_at, status')
    .eq('site_id', alert.site_id)
    .eq('event_type', alert.event_type)
    .in('status', ['open', 'acknowledged'])
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(200);

  if (candidateError) {
    console.warn('[alert-grouping] Could not load similar alerts:', candidateError.message);
    return { grouped: false };
  }

  const similarAlerts = (candidates || []).filter((candidate: any) =>
    isSimilarAlert(candidate, alert) &&
    buildSmartAlertGroupKey(candidate, setting.window_minutes) === groupKey
  );
  const similarIds = [...new Set(similarAlerts.map((candidate: any) => candidate.event_uuid).filter(Boolean))];

  if (existingGroup?.id) {
    if (!await addMembersAndRecount(supabase, existingGroup.id, similarIds, nowIso)) return { grouped: false };
    return { grouped: true, group_id: existingGroup.id, count: similarIds.length };
  }

  const alreadyGrouped = await getGroupedAlertIds(supabase, similarIds);
  const ungroupedSimilarIds = similarIds.filter((id: string) => !alreadyGrouped.has(id));

  if (ungroupedSimilarIds.length < 2) return { grouped: false };

  const ip = extractAlertIp(alert);
  const path = extractAlertPath(alert);
  const summaryParts = [
    alert.event_type,
    ip !== 'none' ? ip : null,
    path !== 'none' ? path : null,
  ].filter(Boolean);

  const { data: group, error: groupError } = await supabase
    .from('manual_alert_groups')
    .insert({
      user_id: context.user_id,
      name: `Automatic group: ${summaryParts.join(' · ')}`,
      description: `${ungroupedSimilarIds.length} similar alerts grouped automatically within ${setting.window_minutes} minutes.`,
      color: '#325FE8',
      site_id: alert.site_id,
      status: 'open',
      // manual_alert_group_members has triggers that maintain alert_count.
      // Start at zero so inserting members does not double-count the group.
      alert_count: 0,
      auto_group_key: groupKey,
      auto_group_kind: 'similar_alerts',
      first_seen_at: similarAlerts[similarAlerts.length - 1]?.created_at || nowIso,
      last_seen_at: nowIso,
    })
    .select('id')
    .single();

  if (groupError || !group?.id) {
    // A concurrent invocation may have created the group with the same
    // auto_group_key (unique index) — recover by attaching to the winner.
    const isDuplicateKey = groupError?.code === '23505' ||
      String(groupError?.message || '').includes('duplicate key');
    if (isDuplicateKey) {
      const { data: winner } = await supabase
        .from('manual_alert_groups')
        .select('id')
        .eq('auto_group_key', groupKey)
        .maybeSingle();
      if (winner?.id) {
        if (!await addMembersAndRecount(supabase, winner.id, ungroupedSimilarIds, nowIso)) return { grouped: false };
        return { grouped: true, group_id: winner.id, count: ungroupedSimilarIds.length };
      }
    }
    console.warn('[alert-grouping] Could not create automatic group:', groupError?.message);
    return { grouped: false };
  }

  if (!await insertGroupMembers(supabase, group.id, ungroupedSimilarIds)) return { grouped: false };

  await supabase.from('system_activity_log').insert({
    activity_type: 'alert_auto_grouped',
    description: `${ungroupedSimilarIds.length} similar alerts grouped automatically`,
    metadata: {
      site_id: alert.site_id,
      group_id: group.id,
      group_key: groupKey,
      event_type: alert.event_type,
      ip_address: ip !== 'none' ? ip : null,
      path: path !== 'none' ? path : null,
      window_minutes: setting.window_minutes,
      alert_uuids: ungroupedSimilarIds,
    },
  });

  return { grouped: true, group_id: group.id, count: ungroupedSimilarIds.length };
}

export async function shouldSendGroupedNotification(
  supabase: SupabaseClient,
  alert: any,
  ruleId: string,
): Promise<boolean> {
  if (!alert?.site_id || !ruleId) return true;

  const context = await getSiteContext(supabase, alert.site_id);
  if (!context) return true;

  const setting = await loadAlertGroupingSetting(supabase, context.organization_id);
  if (!setting.enabled || !setting.email_grouping_enabled || !settingIncludesSite(setting, alert.site_id)) return true;

  const groupKey = buildSmartAlertGroupKey(alert, setting.window_minutes);
  const cacheKey = `notif_group_${ruleId}_${groupKey}`.slice(0, 900);
  const now = new Date();

  const { data: existing } = await supabase
    .from('alert_dedup_cache')
    .select('id')
    .eq('cache_key', cacheKey)
    .gt('expires_at', now.toISOString())
    .limit(1);

  if (existing && existing.length > 0) return false;

  const { error: cacheError } = await supabase.from('alert_dedup_cache').insert({
    cache_key: cacheKey,
    alert_type: alert.event_type || 'notification',
    site_id: alert.site_id,
    expires_at: new Date(now.getTime() + setting.window_minutes * 60 * 1000).toISOString(),
  });

  if (cacheError) {
    const message = String(cacheError.message || '');
    if (cacheError.code === '23505' || message.includes('duplicate key')) return false;
    console.warn('[alert-grouping] Could not write grouped notification cache:', cacheError.message);
  }

  return true;
}
