import { normalizeIPAddress, parseIPv4, parseIPv6, formatIPv6 } from './ipAddress.ts';
import type { IPAddressRecord } from './ipAddress.ts';

/** Manual block identity. Unlike an observed client IP, this may denote a network. */
export function normalizeIPTarget(value: unknown): string {
  if (typeof value !== 'string') return '';
  const candidate = value.trim();
  if (!candidate.includes('/')) return normalizeIPAddress(candidate);
  const parts = candidate.split('/');
  if (parts.length !== 2 || !/^(0|[1-9]\d{0,2})$/.test(parts[1])) return '';
  const ipv4 = parseIPv4(parts[0]);
  const ipv6 = ipv4 ? null : parseIPv6(parts[0]);
  if (!ipv4 && !ipv6) return '';
  let bytes = ipv4 ?? ipv6!.flatMap(group => [group >> 8, group & 255]);
  let prefix = Number(parts[1]);
  let bits = bytes.length * 8;
  if (prefix > bits) return '';
  // Mapped endpoints share IPv4 identity. A shorter prefix also contains native
  // IPv6 addresses and cannot be converted to IPv4 without changing its scope.
  if (bytes.length === 16 && bytes.slice(0, 10).every(n => n === 0) && bytes[10] === 255 && bytes[11] === 255) {
    if (prefix < 96) return '';
    bytes = bytes.slice(12); prefix -= 96; bits = 32;
  }
  const network = bytes.map((byte, i) => byte & (255 << Math.max(0, Math.min(8, 8 - prefix + i * 8))));
  const host = bits === 32 ? network.join('.') : formatIPv6(Array.from({ length: 8 }, (_, i) => (network[i * 2] << 8) | network[i * 2 + 1]));
  return prefix === bits ? host : `${host}/${prefix}`;
}

/** Containment is for enforcement; deletion always compares exact target identity. */
export function ipTargetContains(target: unknown, address: string): boolean {
  const canonical = normalizeIPTarget(target);
  const host = normalizeIPAddress(address);
  if (!canonical || !host) return false;
  if (!canonical.includes('/')) return canonical === host;
  const [network, prefix] = canonical.split('/');
  if (network.includes(':') !== host.includes(':')) return false;
  return normalizeIPTarget(`${host}/${prefix}`) === canonical;
}

export function equivalentIPTargetRecords<T extends IPAddressRecord>(records: readonly T[] | null | undefined, target: string): T[] {
  const canonical = normalizeIPTarget(target);
  return canonical ? (records ?? []).filter(row => normalizeIPTarget(row.ip_address) === canonical) : [];
}

export function deduplicateIPTargetRecords<T extends IPAddressRecord>(records: readonly T[]): T[] {
  const unique = new Map<string, T>();
  for (const record of records) {
    const target = normalizeIPTarget(record.ip_address);
    if (target && !unique.has(target)) unique.set(target, { ...record, ip_address: target });
  }
  return [...unique.values()];
}

/** Older plugins silently drop CIDR entries from full-config snapshots. */
export function acknowledgesBlockTargets(targets: readonly unknown[], response: unknown): boolean {
  if (!response || typeof response !== 'object') return false;
  const ack = response as Record<string, unknown>;
  return ack.success === true && (!targets.some(target => normalizeIPTarget(target).includes('/')) ||
    (ack.applied === true && ack.block_target_format === 'cidr-v1'));
}
