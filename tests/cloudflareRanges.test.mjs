import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CF_RANGES_VERSION, CLOUDFLARE_IPV4_RANGES, CLOUDFLARE_IPV6_RANGES,
  isCloudflareIP, targetOverlapsCloudflare, validateProxyTarget, supportsIpTrust,
} from '../src/utils/cloudflareRanges.ts';
import { normalizeIPTarget } from '../src/utils/ipTarget.ts';

test('official list is canonical and versioned', () => {
  assert.match(CF_RANGES_VERSION, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(CLOUDFLARE_IPV4_RANGES.length, 15);
  assert.equal(CLOUDFLARE_IPV6_RANGES.length, 7);
  for (const range of [...CLOUDFLARE_IPV4_RANGES, ...CLOUDFLARE_IPV6_RANGES]) assert.equal(normalizeIPTarget(range), range);
});

test('edges in IPv4, IPv6 and mapped form; neighbours and garbage are not', () => {
  for (const ip of ['173.245.48.1', '104.16.0.0', '104.23.255.255', '162.159.1.1', '172.71.255.254', '2606:4700::6810:1', '2a06:98c7:ffff::1', '::ffff:104.16.1.1', '2400:CB00::1'])
    assert.equal(isCloudflareIP(ip), true, ip);
  for (const ip of ['104.15.255.255', '104.28.0.1', '172.72.0.1', '8.8.8.8', '192.0.2.1', '2606:4701::1', '2a06:98c8::1', '104.16.0.0/13', '', null, 42, 'cloudflare'])
    assert.equal(isCloudflareIP(ip), false, String(ip));
});

test('block targets overlapping an edge range in either direction', () => {
  for (const target of ['104.16.5.5', '104.16.0.0/16', '104.0.0.0/8', '0.0.0.0/0', '2606:4700::/48', '2606::/16', '::ffff:162.158.0.0/112'])
    assert.equal(targetOverlapsCloudflare(target), true, target);
  for (const target of ['104.32.0.0/16', '192.0.2.0/24', '2001:db8::/32', '::/0x', 'nope'])
    assert.equal(targetOverlapsCloudflare(target), false, target);
});

test('proxy limits match the plugin: IPv4 >= /16, IPv6 >= /32, no catch-all', () => {
  assert.deepEqual(validateProxyTarget(' 10.0.0.9/16 '), { target: '10.0.0.0/16' });
  assert.deepEqual(validateProxyTarget('2001:db8::1'), { target: '2001:db8::1' });
  assert.deepEqual(validateProxyTarget('2001:db8::/32'), { target: '2001:db8::/32' });
  for (const value of ['10.0.0.0/15', '0.0.0.0/0', '::/0', '2001:db8::/31']) assert.deepEqual(validateProxyTarget(value), { error: 'too_broad' }, value);
  for (const value of ['', 'x', '10.0.0.0/33', null]) assert.deepEqual(validateProxyTarget(value), { error: 'invalid' }, String(value));
});

test('ip_trust is offered from plugin 1.4.7 on', () => {
  for (const v of ['1.4.7', '1.4.10', '1.5.0', '2.0', '1.4.7-beta']) assert.equal(supportsIpTrust(v), true, v);
  for (const v of ['1.4.6', '1.3.99', '0.9', '', null, undefined, 'dev']) assert.equal(supportsIpTrust(v), false, String(v));
});

test('panel proxy list: one per line, canonical, de-duplicated, bounded', async () => {
  const { parseProxyList } = await import('../src/utils/cloudflareRanges.ts');
  assert.deepEqual(parseProxyList(' 10.1.2.3/16\r\n\n10.1.0.0/16\n2001:DB8::1 '), { proxies: ['10.1.0.0/16', '2001:db8::1'] });
  assert.deepEqual(parseProxyList(''), { proxies: [] });
  assert.deepEqual(parseProxyList('10.0.0.1\n0.0.0.0/0'), { error: 'too_broad', entry: '0.0.0.0/0' });
  assert.deepEqual(parseProxyList('bogus'), { error: 'invalid', entry: 'bogus' });
  assert.deepEqual(parseProxyList(Array.from({ length: 33 }, (_, i) => `192.0.2.${i}`).join('\n')), { error: 'too_many' });
});
