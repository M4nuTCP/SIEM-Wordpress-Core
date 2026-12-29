/// <reference lib="deno.ns" />

import {
  equivalentIPAddressRecords,
  isValidIPAddress,
  normalizeIPAddress,
} from '../src/utils/ipAddress.ts';
import * as ipAddressModule from '../src/utils/ipAddress.ts';

function assertEquals(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

Deno.test('accepts valid IPv4 addresses', () => {
  for (const ip of ['0.0.0.0', '192.168.1.1', '255.255.255.255']) {
    assertEquals(isValidIPAddress(ip), true, ip);
  }
});

Deno.test('accepts full, compressed and IPv4-mapped IPv6 addresses', () => {
  const addresses = [
    '2001:db8:1:2:0:3:4:5',
    '2001:db8::1',
    '::1',
    '::',
    'fe80::1234:5678:abcd:ef01',
    '::ffff:192.0.2.128',
    '2001:db8:0:1::192.0.2.1',
  ];

  for (const ip of addresses) {
    assertEquals(isValidIPAddress(ip), true, ip);
  }
});

Deno.test('rejects malformed addresses, CIDR ranges, ports and zone IDs', () => {
  const addresses = [
    '',
    '256.1.1.1',
    '01.2.3.4',
    '192.168.1',
    '192.168.1.1:443',
    '2001:db8:::1',
    '2001:db8::1::2',
    '2001:db8:0:0:0:0:0:0:1',
    '2001:db8::gggg',
    '2001:db8::1/64',
    '[2001:db8::1]',
    'fe80::1%eth0',
    '::ffff:999.0.0.1',
    '192.0.2.1::',
    '2001:db8:192.0.2.1::',
  ];

  for (const ip of addresses) {
    assertEquals(isValidIPAddress(ip), false, ip);
    assertEquals(normalizeIPAddress(ip), '', `${ip} normalization`);
  }
});

Deno.test('trims, lowercases and canonically compresses IPv6', () => {
  assertEquals(normalizeIPAddress(' 2001:DB8::A '), '2001:db8::a', 'IPv6 normalization');
  assertEquals(
    normalizeIPAddress('2001:DB8:1:2:0:3:4:5'),
    '2001:db8:1:2:0:3:4:5',
    'zero group inside an IPv6',
  );
  assertEquals(
    normalizeIPAddress('2001:0DB8:0000:0000:0000:0000:0000:0001'),
    '2001:db8::1',
    'expanded IPv6 normalization',
  );
  assertEquals(
    normalizeIPAddress('::FFFF:192.0.2.128'),
    '192.0.2.128',
    'mapped IPv6 uses native IPv4 identity',
  );
  assertEquals(
    normalizeIPAddress('::ffff:c000:0280'),
    '192.0.2.128',
    'hex IPv4-mapped form uses native IPv4 identity',
  );
  assertEquals(
    normalizeIPAddress('::ffff:192.0.2.128'),
    normalizeIPAddress('192.0.2.128'),
    'native and IPv4-mapped forms are the same identity',
  );
  assertEquals(normalizeIPAddress(' 192.168.1.1 '), '192.168.1.1', 'IPv4 normalization');
});

Deno.test('selects and counts canonical IP identities for mitigation thresholds', () => {
  const helpers = ipAddressModule as unknown as {
    firstCanonicalIPAddress?: (values: readonly unknown[]) => string | null;
    countCanonicalIPAddresses?: (values: readonly unknown[]) => Record<string, number>;
  };
  assertEquals(typeof helpers.firstCanonicalIPAddress, 'function', 'first helper exported');
  assertEquals(typeof helpers.countCanonicalIPAddresses, 'function', 'counter helper exported');

  assertEquals(
    helpers.firstCanonicalIPAddress?.([null, 'bad', ' ::ffff:c000:280 ']),
    '192.0.2.128',
    'first valid canonical identity',
  );
  assertEquals(
    JSON.stringify(helpers.countCanonicalIPAddresses?.([
      '192.0.2.128',
      '::ffff:192.0.2.128',
      '::ffff:c000:280',
      'invalid',
    ])),
    JSON.stringify({ '192.0.2.128': 3 }),
    'mapped aliases share one threshold counter',
  );
});

Deno.test('canonicalizes IP lists and keeps the first record per identity', () => {
  const helpers = ipAddressModule as unknown as {
    canonicalizeIPAddressList?: (values: readonly unknown[]) => string[];
    deduplicateIPAddressRecords?: <T extends { ip_address?: unknown }>(values: readonly T[]) => T[];
  };
  assertEquals(typeof helpers.canonicalizeIPAddressList, 'function', 'list helper exported');
  assertEquals(typeof helpers.deduplicateIPAddressRecords, 'function', 'record helper exported');
  assertEquals(
    JSON.stringify(helpers.canonicalizeIPAddressList?.([
      '::ffff:192.0.2.128',
      '192.0.2.128',
      '2001:DB8::1',
      'invalid',
    ])),
    JSON.stringify(['192.0.2.128', '2001:db8::1']),
    'list is canonical and unique',
  );

  const records = helpers.deduplicateIPAddressRecords?.([
    { ip_address: '::ffff:c000:280', reason: 'newest' },
    { ip_address: '192.0.2.128', reason: 'older' },
    { ip_address: 'invalid', reason: 'discarded' },
  ]);
  assertEquals(records?.length, 1, 'one valid identity remains');
  assertEquals(records?.[0].ip_address, '192.0.2.128', 'record IP canonicalized');
  assertEquals(records?.[0].reason, 'newest', 'first record metadata preserved');
});

Deno.test('consolidates equivalent records with an explicit merge policy', () => {
  const helper = (ipAddressModule as unknown as {
    consolidateIPAddressRecords?: <T extends { ip_address: unknown }>(
      rows: readonly T[],
      merge: (current: T, next: T) => T,
    ) => T[];
  }).consolidateIPAddressRecords;
  assertEquals(typeof helper, 'function', 'consolidation helper must exist');
  const consolidated = helper!([
    { ip_address: '192.0.2.128', count: 2 },
    { ip_address: '::ffff:c000:280', count: 3 },
    { ip_address: '2001:DB8::1', count: 4 },
  ], (current, next) => ({ ...current, count: current.count + next.count }));
  assertEquals(JSON.stringify(consolidated), JSON.stringify([
    { ip_address: '192.0.2.128', count: 5 },
    { ip_address: '2001:db8::1', count: 4 },
  ]), 'equivalent rows are merged after canonicalization');
});

Deno.test('finds every historical record with the same canonical IP identity', () => {
  const records = [
    { id: 'native', ip_address: '192.0.2.128' },
    { id: 'mapped-decimal', ip_address: '::ffff:192.0.2.128' },
    { id: 'mapped-hex', ip_address: '::ffff:c000:280' },
    { id: 'other', ip_address: '192.0.2.129' },
    { id: 'invalid', ip_address: 'not-an-ip' },
  ];

  const matches = equivalentIPAddressRecords(records, '::FFFF:192.0.2.128');
  assertEquals(matches.map((record) => record.id).join(','), 'native,mapped-decimal,mapped-hex', 'all equivalent rows');
  assertEquals(equivalentIPAddressRecords(records, 'invalid').length, 0, 'invalid target');
});
