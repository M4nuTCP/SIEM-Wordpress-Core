/**
 * Pure logic for "this site sits behind Cloudflare" and the panel's ip_trust
 * setting. No I/O here: callers read and write site_configurations.
 *
 * Contract with plugin >= 1.4.7 (keep in sync with includes/cloudflare-ranges.php
 * and apply_push_rules):
 *   push_rules.ip_trust  = {version:1, site_id, revision, cloudflare, proxies}
 *   heartbeat.ip_resolution = {version:1, mode, behind_cloudflare, cf_share,
 *                              sample, cf_ranges_version, proxies_count, ip_trust_revision}
 */
import {
  isCloudflareIP,
  supportsIpTrust,
  validateProxyTarget,
  IP_TRUST_MAX_PROXIES,
  IP_TRUST_MODES,
  type IpTrustMode,
} from '../../../src/utils/cloudflareRanges.ts';
import { normalizeIPAddress } from '../../../src/utils/ipAddress.ts';

export const DETECTION_RECHECK_MS = 24 * 60 * 60 * 1000;
export const HEURISTIC_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const HEURISTIC_MIN_SAMPLE = 50;
export const HEURISTIC_MIN_SHARE = 0.9;
/** How long a heuristic mark survives windows too quiet to confirm or refute it. */
export const HEURISTIC_HOLD_MS = 30 * 24 * 60 * 60 * 1000;
/** A quiet window at least this big and >= HEURISTIC_MIN_SHARE renews the hold. */
export const HEURISTIC_HOLD_RENEW_MIN_SAMPLE = 20;
/** A quiet window at least this big and <= this share ends the hold: the plugin no longer sees edges. */
export const HEURISTIC_HOLD_CONTRARY_MIN_SAMPLE = 3;
export const HEURISTIC_HOLD_CONTRARY_MAX_SHARE = 0.2;

export interface CloudflareDetection {
  behind: boolean;
  method: 'plugin' | 'alerts_heuristic';
  share: number | null;
  sample: number;
  checked_at: string;
  /** Only on a held mark (behind kept from confirmed_at); share and sample are still the current window's. */
  held?: true;
  confirmed_at?: string;
}

export interface IpResolution {
  version: 1;
  mode: IpTrustMode;
  behind_cloudflare: boolean;
  cf_share: number | null;
  sample: number;
  cf_ranges_version: string | null;
  proxies_count: number;
  ip_trust_revision: number | null;
}

export interface IpTrustValue {
  cloudflare: IpTrustMode;
  proxies: string[];
}

export interface IpTrustPayload extends IpTrustValue {
  version: 1;
  site_id: string;
  revision: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const isNonNegativeInt = (v: unknown, max = Number.MAX_SAFE_INTEGER) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

/** Heartbeat field from the plugin; anything malformed is dropped (never breaks the heartbeat). */
export function validateIpResolution(raw: unknown): IpResolution | null {
  if (!isRecord(raw) || raw.version !== 1) return null;
  if (!IP_TRUST_MODES.includes(raw.mode as IpTrustMode)) return null;
  if (typeof raw.behind_cloudflare !== 'boolean') return null;
  const share = raw.cf_share;
  if (share !== null && share !== undefined && !(typeof share === 'number' && Number.isFinite(share) && share >= 0 && share <= 1)) return null;
  if (!isNonNegativeInt(raw.sample)) return null;
  if (!isNonNegativeInt(raw.proxies_count, IP_TRUST_MAX_PROXIES)) return null;
  const revision = raw.ip_trust_revision;
  if (revision !== null && revision !== undefined && !isNonNegativeInt(revision)) return null;
  const rangesVersion = raw.cf_ranges_version;
  if (rangesVersion !== null && rangesVersion !== undefined && !(typeof rangesVersion === 'string' && rangesVersion.length <= 32)) return null;
  return {
    version: 1,
    mode: raw.mode as IpTrustMode,
    behind_cloudflare: raw.behind_cloudflare,
    cf_share: typeof share === 'number' ? share : null,
    sample: raw.sample as number,
    cf_ranges_version: typeof rangesVersion === 'string' ? rangesVersion : null,
    proxies_count: raw.proxies_count as number,
    ip_trust_revision: typeof revision === 'number' ? revision : null,
  };
}

export type IpTrustError = 'not_object' | 'invalid_mode' | 'proxies_not_array' | 'too_many_proxies' | 'invalid_proxy' | 'proxy_too_broad';

/** Panel setting: explicit mode plus canonical, de-duplicated proxy targets. */
export function validateIpTrust(raw: unknown): { value: IpTrustValue } | { error: IpTrustError; entry?: string } {
  if (!isRecord(raw)) return { error: 'not_object' };
  if (!IP_TRUST_MODES.includes(raw.cloudflare as IpTrustMode)) return { error: 'invalid_mode' };
  const proxiesRaw = raw.proxies ?? [];
  if (!Array.isArray(proxiesRaw)) return { error: 'proxies_not_array' };
  const proxies: string[] = [];
  for (const entry of proxiesRaw) {
    const result = validateProxyTarget(entry);
    if ('error' in result) return { error: result.error === 'too_broad' ? 'proxy_too_broad' : 'invalid_proxy', entry: String(entry) };
    if (!proxies.includes(result.target)) proxies.push(result.target);
  }
  if (proxies.length > IP_TRUST_MAX_PROXIES) return { error: 'too_many_proxies' };
  return { value: { cloudflare: raw.cloudflare as IpTrustMode, proxies } };
}

/**
 * The payload sent to the plugin. revision is assigned by the server from the
 * row's updated_at (ms): the browser cannot pick it. An invalid stored row
 * yields null, so the key is omitted and the plugin keeps what it has.
 */
export function buildIpTrustPayload(siteId: string, stored: unknown, updatedAt: unknown): IpTrustPayload | null {
  const validated = validateIpTrust(stored);
  const revision = typeof updatedAt === 'string' ? Date.parse(updatedAt) : NaN;
  if ('error' in validated || !Number.isFinite(revision) || !siteId) return null;
  return { version: 1, site_id: siteId, revision, ...validated.value };
}

/** Recompute at most once a day, or immediately when the plugin's latch flips. */
export function detectionIsDue(previous: unknown, now: number, resolution: IpResolution | null): boolean {
  if (!isRecord(previous) || typeof previous.checked_at !== 'string') return true;
  const checkedAt = Date.parse(previous.checked_at);
  if (!Number.isFinite(checkedAt) || now - checkedAt >= DETECTION_RECHECK_MS) return true;
  return Boolean(resolution) && (previous.method !== 'plugin' || previous.behind !== resolution!.behind_cloudflare);
}

/**
 * Plugin >= 1.4.7 with a valid ip_resolution: trust its latch.
 * Otherwise (1.4.6): strict heuristic over the observed IPs of the last 7 days,
 * >= 90 % of >= 50 alerts coming from Cloudflare edges. Never reads ip_trust.
 *
 * Hysteresis for the heuristic: a site once marked behind Cloudflare stays
 * marked while later windows are too small to decide (< 50 alerts), for up to
 * HEURISTIC_HOLD_MS after the last confirmation. A small window that is still
 * >= 90 % Cloudflare with >= 20 alerts renews the confirmation; one with >= 3
 * alerts and <= 20 % Cloudflare ends the hold (the plugin no longer sees edges,
 * so there is nothing to guard); a full sample under 90 % clears it as before.
 * Without it a quiet week would silently drop the edge guards of a 1.4.6 site
 * that is still behind Cloudflare. A plugin >= 1.4.7 latch is never extended.
 */
export function decideBehindCloudflare(input: {
  pluginVersion: unknown;
  ipResolution: IpResolution | null;
  alertIps: readonly unknown[];
  now?: number;
  previous?: unknown;
}): CloudflareDetection {
  const now = input.now ?? Date.now();
  const checked_at = new Date(now).toISOString();
  if (input.ipResolution && supportsIpTrust(input.pluginVersion)) {
    return {
      behind: input.ipResolution.behind_cloudflare,
      method: 'plugin',
      share: input.ipResolution.cf_share,
      sample: input.ipResolution.sample,
      checked_at,
    };
  }
  // Only real addresses count: system alerts carry placeholders such as 'WordPress'.
  const ips = input.alertIps.map(ip => typeof ip === 'string' ? normalizeIPAddress(ip) : '').filter(Boolean);
  const cf = ips.filter(ip => isCloudflareIP(ip)).length;
  const share = ips.length ? cf / ips.length : null;
  const fresh: CloudflareDetection = {
    behind: ips.length >= HEURISTIC_MIN_SAMPLE && share !== null && share >= HEURISTIC_MIN_SHARE,
    method: 'alerts_heuristic',
    share: share === null ? null : Math.round(share * 1000) / 1000,
    sample: ips.length,
    checked_at,
  };
  if (fresh.behind || fresh.sample >= HEURISTIC_MIN_SAMPLE) return fresh;
  if (fresh.sample >= HEURISTIC_HOLD_CONTRARY_MIN_SAMPLE && share !== null && share <= HEURISTIC_HOLD_CONTRARY_MAX_SHARE) return fresh;
  const confirmedAt = heldConfirmation(input.previous, now);
  if (confirmedAt === null) return fresh;
  const renewed = fresh.sample >= HEURISTIC_HOLD_RENEW_MIN_SAMPLE && share !== null && share >= HEURISTIC_MIN_SHARE;
  return { ...fresh, behind: true, held: true, confirmed_at: renewed ? checked_at : new Date(confirmedAt).toISOString() };
}

/** When the previous heuristic mark was last confirmed, if it may still be held; otherwise null. */
function heldConfirmation(previous: unknown, now: number): number | null {
  if (!isRecord(previous) || previous.behind !== true) return null;
  // A mark the plugin latched is not extended by the heuristic.
  if (previous.method !== 'alerts_heuristic') return null;
  // A fresh mark was confirmed when it was checked; a held one only carries confirmed_at.
  const confirmedRaw = previous.held === true ? previous.confirmed_at : (previous.confirmed_at ?? previous.checked_at);
  const confirmedAt = typeof confirmedRaw === 'string' ? Date.parse(confirmedRaw) : NaN;
  if (!Number.isFinite(confirmedAt) || confirmedAt > now || now - confirmedAt >= HEURISTIC_HOLD_MS) return null;
  return confirmedAt;
}

export function isMarkedBehindCloudflare(detection: unknown): boolean {
  return isRecord(detection) && detection.behind === true;
}

/** Same IP extraction order as mitigation-update and auto-mitigation-trigger. */
export function alertSourceIp(alert: unknown): string | null {
  if (!isRecord(alert)) return null;
  const source = isRecord(alert.source) ? alert.source : {};
  const details = isRecord(alert.details) ? alert.details : {};
  const value = source.ip || source.ip_address || alert.source_ip || details.ip_address || details.ip || details.source_ip || details.attacker_ip;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

// ── mitigation-update: automatic block of a Cloudflare edge on a marked site ──

export const CLOUDFLARE_EDGE_REASON_TAG = '[cloudflare-edge]';
export const CLOUDFLARE_CONFIRMED_REASON_TAG = '[cloudflare-confirmed]';
export const CLOUDFLARE_EDGE_UNBLOCK_DELAY_MS = 5000;
export const CLOUDFLARE_EDGE_UNBLOCK_WINDOW_MS = 60 * 60 * 1000;

export function cloudflareEdgeReason(blockType: string | undefined, reason: string | undefined): string {
  return `${CLOUDFLARE_EDGE_REASON_TAG}[plugin:${blockType || 'automatic'}] ${reason || 'Brute force mitigation'}`;
}

/**
 * Response for a plugin-reported automatic block that Core recognises as a
 * Cloudflare edge. Same shape as the normal receipt and success:true, so a
 * 1.4.6 plugin treats it as delivered and does not retry.
 */
export function cloudflareEdgeIgnoredBody(ip: string) {
  return {
    success: true as const,
    ignored: 'cloudflare_edge' as const,
    message: `IP ip_blocked processed successfully (Cloudflare edge ${ip} not enforced by Core)`,
  };
}

/**
 * Idempotency key of the cloudflare_edge_blocked alert: one alert per site and
 * UTC day (the site is already scoped by createCanonicalAlert). A burst of edge
 * blocks (hundreds a day on 1.4.6) must not open one alert, and one email, each.
 */
export function cloudflareEdgeAlertKey(blockedAt: unknown, now: number): string {
  const at = typeof blockedAt === 'string' ? Date.parse(blockedAt) : NaN;
  const day = new Date(Number.isFinite(at) && at <= now ? at : now).toISOString().slice(0, 10);
  return JSON.stringify(['cloudflare_edge_blocked', day]);
}

/** At most one transition unblock per IP, site and hour. */
export function shouldRequestEdgeUnblock(lastRequestedAt: unknown, now: number): boolean {
  if (typeof lastRequestedAt !== 'string') return true;
  const at = Date.parse(lastRequestedAt);
  return !Number.isFinite(at) || now - at >= CLOUDFLARE_EDGE_UNBLOCK_WINDOW_MS;
}

// ── push-mitigation: receipt of the last rules push ──

// Every status siemwp_apply_ip_trust() can answer (plugin includes/ip-utils.php).
const IP_TRUST_STATUSES = new Set(['applied', 'unchanged', 'stale_revision', 'invalid', 'site_mismatch', 'lock_busy', 'sync_failed']);

export interface LastRulesPush {
  pushed_at: string;
  success: boolean;
  applied: boolean;
  plugin_version: string | null;
  ip_trust_status: string | null;
  ip_trust_applied_revision: number | null;
  rules_count: number;
}

export function buildLastRulesPush(input: {
  wpData: unknown;
  success: boolean;
  pluginVersion: unknown;
  rulesCount: number;
  now?: number;
}): LastRulesPush {
  const ack = isRecord(input.wpData) ? input.wpData : {};
  const hasAck = ack.ip_trust_format === 'v1';
  const status = hasAck && typeof ack.ip_trust_status === 'string' && IP_TRUST_STATUSES.has(ack.ip_trust_status) ? ack.ip_trust_status : null;
  const revision = hasAck && isNonNegativeInt(ack.ip_trust_applied_revision) ? ack.ip_trust_applied_revision as number : null;
  return {
    pushed_at: new Date(input.now ?? Date.now()).toISOString(),
    success: input.success,
    applied: input.success && ack.applied === true,
    plugin_version: typeof input.pluginVersion === 'string' ? input.pluginVersion : null,
    ip_trust_status: status,
    ip_trust_applied_revision: revision,
    rules_count: input.rulesCount,
  };
}
