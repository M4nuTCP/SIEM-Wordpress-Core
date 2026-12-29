/// <reference lib="deno.ns" />

import {
  isValidIP,
  validateMitigationUpdate,
} from '../supabase/functions/_shared/validation.ts';

function assertEquals(actual: unknown, expected: unknown, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

Deno.test('shared validator accepts all supported IPv6 forms', () => {
  for (const ip of [
    '::ffff:192.0.2.128',
    '::ffff:c000:280',
    '2001:db8:0:1::1',
    '2001:DB8::1',
    '2001:db8:1:2:0:3:4:5',
  ]) {
    assertEquals(isValidIP(ip), true, ip);
  }
});

Deno.test('mitigation validation returns the canonical IP identity', () => {
  const base = {
    site_id: '123e4567-e89b-42d3-a456-426614174000',
    action: 'ip_blocked',
  };

  for (const ip of ['192.0.2.128', '::ffff:192.0.2.128', '::ffff:c000:280']) {
    const result = validateMitigationUpdate({ ...base, ip_address: ip });
    assertEquals(result.success, true, `${ip} accepted`);
    assertEquals(result.data?.ip_address, '192.0.2.128', `${ip} canonicalized`);
  }

  const translated = validateMitigationUpdate({
    ...base,
    ip_address: '::ffff:0:192.0.2.128',
  });
  assertEquals(translated.success, true, 'translated IPv6 accepted');
  assertEquals(translated.data?.ip_address, '::ffff:0:c000:280', 'translated IPv6 remains distinct');
});

Deno.test('shared validator rejects malformed IP input', () => {
  for (const ip of ['', '2001:db8::1::2', '192.0.2.999', 'fe80::1%eth0']) {
    assertEquals(isValidIP(ip), false, ip);
  }
});
