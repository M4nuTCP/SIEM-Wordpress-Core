import { ipTargetContains, normalizeIPTarget } from './ipTarget.ts';

/**
 * Official Cloudflare edge ranges (cloudflare.com/ips-v4 and /ips-v6).
 * Keep identical to SIEMWP_CF_RANGES_VERSION / siemwp_cloudflare_ip_ranges()
 * in the plugin (includes/cloudflare-ranges.php); the version travels in the
 * heartbeat so a mismatch is visible.
 */
export const CF_RANGES_VERSION = '2026-11-03';

export const CLOUDFLARE_IPV4_RANGES: readonly string[] = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
  '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
  '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];

export const CLOUDFLARE_IPV6_RANGES: readonly string[] = [
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32',
  '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

export const CLOUDFLARE_RANGES: readonly string[] = [...CLOUDFLARE_IPV4_RANGES, ...CLOUDFLARE_IPV6_RANGES];

/** A single observed address (IPv4, IPv6 or IPv4-mapped IPv6) inside a Cloudflare edge range. */
export function isCloudflareIP(ip: unknown): boolean {
  if (typeof ip !== 'string' || !ip.trim() || ip.includes('/')) return false;
  return CLOUDFLARE_RANGES.some(range => ipTargetContains(range, ip));
}

/**
 * A block target (host or CIDR) that would catch at least one Cloudflare edge:
 * either it lies inside a Cloudflare range or it covers (part of) one.
 */
export function targetOverlapsCloudflare(target: unknown): boolean {
  const canonical = normalizeIPTarget(target);
  if (!canonical) return false;
  if (!canonical.includes('/')) return isCloudflareIP(canonical);
  const [network] = canonical.split('/');
  return CLOUDFLARE_RANGES.some(range => {
    const [rangeNetwork] = range.split('/');
    return ipTargetContains(range, network) || ipTargetContains(canonical, rangeNetwork);
  });
}

/** Same limits as the plugin: the panel may declare at most 32 own proxies. */
export const IP_TRUST_MAX_PROXIES = 32;
export const IP_TRUST_MIN_IPV4_PREFIX = 16;
export const IP_TRUST_MIN_IPV6_PREFIX = 32;
export const IP_TRUST_MIN_PLUGIN_VERSION = '1.4.7';
export type IpTrustMode = 'auto' | 'on' | 'off';
export const IP_TRUST_MODES: readonly IpTrustMode[] = ['auto', 'on', 'off'];

export type ProxyTargetError = 'invalid' | 'too_broad';

/** Canonical proxy entry, or the reason it is rejected (0.0.0.0/0 and ::/0 are too broad). */
export function validateProxyTarget(value: unknown): { target: string } | { error: ProxyTargetError } {
  const target = normalizeIPTarget(value);
  if (!target) return { error: 'invalid' };
  if (!target.includes('/')) return { target };
  const prefix = Number(target.split('/')[1]);
  const min = target.includes(':') ? IP_TRUST_MIN_IPV6_PREFIX : IP_TRUST_MIN_IPV4_PREFIX;
  return prefix < min ? { error: 'too_broad' } : { target };
}

/** Panel textarea: one entry per line, canonical and de-duplicated, or the first problem found. */
export function parseProxyList(text: string): { proxies: string[] } | { error: ProxyTargetError | 'too_many'; entry?: string } {
  const proxies: string[] = [];
  for (const line of text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const result = validateProxyTarget(line);
    if ('error' in result) return { error: result.error, entry: line };
    if (!proxies.includes(result.target)) proxies.push(result.target);
  }
  return proxies.length > IP_TRUST_MAX_PROXIES ? { error: 'too_many' } : { proxies };
}

/** Plain numeric x.y.z comparison; unknown or malformed versions never qualify. */
export function supportsIpTrust(pluginVersion: unknown): boolean {
  if (typeof pluginVersion !== 'string') return false;
  const match = pluginVersion.trim().match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return false;
  const have = [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
  const need = IP_TRUST_MIN_PLUGIN_VERSION.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (have[i] !== need[i]) return have[i] > need[i];
  return true;
}
