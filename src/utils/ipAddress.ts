const IPV4_OCTET = /^(0|[1-9]\d{0,2})$/;
const IPV6_HEXTET = /^[0-9a-f]{1,4}$/i;

export function parseIPv4(value: string): number[] | null {
  const octets = value.split('.');
  if (octets.length !== 4 || !octets.every((octet) => (
    IPV4_OCTET.test(octet) && Number(octet) <= 255
  ))) {
    return null;
  }
  return octets.map(Number);
}

function parseIPv6Side(parts: string[]): number[] | null {
  const groups: number[] = [];

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (!part) return null;

    if (part.includes('.')) {
      if (index !== parts.length - 1) return null;
      const octets = parseIPv4(part);
      if (!octets) return null;
      groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      continue;
    }

    if (!IPV6_HEXTET.test(part)) return null;
    groups.push(Number.parseInt(part, 16));
  }

  return groups;
}

export function parseIPv6(value: string): number[] | null {
  if (!value.includes(':') || value.includes('%') || /[^0-9a-f:.]/i.test(value)) {
    return null;
  }

  const compressionIndex = value.indexOf('::');
  if (compressionIndex !== -1 && compressionIndex !== value.lastIndexOf('::')) {
    return null;
  }

  if (compressionIndex === -1) {
    const groups = parseIPv6Side(value.split(':'));
    return groups?.length === 8 ? groups : null;
  }

  const [leftRaw, rightRaw] = value.split('::');
  // An embedded IPv4 literal represents the final 32 bits, so it cannot appear
  // on the left side of a compression marker.
  if (leftRaw.includes('.')) return null;

  const leftGroups = leftRaw ? parseIPv6Side(leftRaw.split(':')) : [];
  const rightGroups = rightRaw ? parseIPv6Side(rightRaw.split(':')) : [];
  if (!leftGroups || !rightGroups || leftGroups.length + rightGroups.length >= 8) {
    return null;
  }

  return [
    ...leftGroups,
    ...Array<number>(8 - leftGroups.length - rightGroups.length).fill(0),
    ...rightGroups,
  ];
}

export const formatIPv6 = (groups: number[]): string => {
  if (
    groups.length === 8 &&
    groups.slice(0, 5).every((group) => group === 0) &&
    groups[5] === 0xffff
  ) {
    // IPv4-mapped IPv6 is an alternate transport representation of the same
    // IPv4 endpoint. Store both forms under one identity so proxies cannot
    // bypass a whitelist or create duplicate blocks by switching notation.
    return `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${
      groups[7] & 0xff
    }`;
  }

  let bestStart = -1;
  let bestLength = 0;
  let currentStart = -1;

  for (let index = 0; index <= groups.length; index += 1) {
    if (index < groups.length && groups[index] === 0) {
      if (currentStart === -1) currentStart = index;
      continue;
    }

    if (currentStart !== -1) {
      const length = index - currentStart;
      if (length >= 2 && length > bestLength) {
        bestStart = currentStart;
        bestLength = length;
      }
      currentStart = -1;
    }
  }

  const hex = groups.map((group) => group.toString(16));
  if (bestStart === -1) return hex.join(':');

  const left = hex.slice(0, bestStart).join(':');
  const right = hex.slice(bestStart + bestLength).join(':');
  return `${left}::${right}`;
}

/** Validates one IPv4 or IPv6 address. CIDR ranges, ports and zone IDs are rejected. */
export function isValidIPAddress(value: string): boolean {
  const candidate = value.trim();
  return parseIPv4(candidate) !== null || parseIPv6(candidate) !== null;
}

/** Returns a stable representation suitable for storage and semantic comparison. */
export function normalizeIPAddress(value: string): string {
  const candidate = value.trim();
  const ipv4 = parseIPv4(candidate);
  if (ipv4) return ipv4.join('.');

  const ipv6 = parseIPv6(candidate);
  return ipv6 ? formatIPv6(ipv6) : '';
}

/** Returns the first valid IP in canonical form, ignoring absent/invalid values. */
export function firstCanonicalIPAddress(values: readonly unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const canonical = normalizeIPAddress(value);
    if (canonical) return canonical;
  }
  return null;
}

/** Counts raw IP values by semantic identity. Invalid values are ignored. */
export function countCanonicalIPAddresses(values: readonly unknown[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) {
    const canonical = firstCanonicalIPAddress([value]);
    if (canonical) counts[canonical] = (counts[canonical] || 0) + 1;
  }
  return counts;
}

/** Canonicalizes and de-duplicates an IP list while preserving first-seen order. */
export function canonicalizeIPAddressList(values: readonly unknown[]): string[] {
  return Object.keys(countCanonicalIPAddresses(values));
}

/** Canonicalizes record IPs and keeps the first record for each valid identity. */
export function deduplicateIPAddressRecords<T extends IPAddressRecord>(records: readonly T[]): T[] {
  return consolidateIPAddressRecords(records, (current) => current);
}

/** Canonicalizes and groups records; the caller owns the domain-specific merge policy. */
export function consolidateIPAddressRecords<T extends IPAddressRecord>(
  records: readonly T[],
  merge: (current: T, next: T) => T,
): T[] {
  const unique = new Map<string, T>();
  for (const record of records) {
    if (typeof record.ip_address !== 'string') continue;
    const canonical = normalizeIPAddress(record.ip_address);
    if (!canonical) continue;
    const normalized = { ...record, ip_address: canonical };
    const current = unique.get(canonical);
    unique.set(canonical, current ? merge(current, normalized) : normalized);
  }
  return [...unique.values()];
}

export interface IPAddressRecord {
  ip_address?: unknown;
}

/** Returns every row whose IP is semantically equivalent to the target. */
export function equivalentIPAddressRecords<T extends IPAddressRecord>(
  records: readonly T[] | null | undefined,
  target: string,
): T[] {
  const canonicalTarget = normalizeIPAddress(target);
  if (!canonicalTarget) return [];

  return (records ?? []).filter((record) =>
    typeof record.ip_address === 'string' &&
    normalizeIPAddress(record.ip_address) === canonicalTarget
  );
}
