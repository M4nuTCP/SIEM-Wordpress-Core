import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateIpResolution, validateIpTrust, buildIpTrustPayload, decideBehindCloudflare, detectionIsDue,
  isMarkedBehindCloudflare, alertSourceIp, cloudflareEdgeIgnoredBody, cloudflareEdgeReason,
  shouldRequestEdgeUnblock, buildLastRulesPush, DETECTION_RECHECK_MS, cloudflareEdgeAlertKey,
} from '../supabase/functions/_shared/proxy-detection.ts';

const site = '11111111-1111-4111-8111-111111111111';
const resolution = { version: 1, mode: 'auto', behind_cloudflare: true, cf_share: 0.97, sample: 400, cf_ranges_version: '2026-11-03', proxies_count: 0, ip_trust_revision: null };

test('ip_resolution from the heartbeat is validated field by field', () => {
  assert.deepEqual(validateIpResolution(resolution), resolution);
  assert.deepEqual(validateIpResolution({ ...resolution, cf_share: undefined, ip_trust_revision: 1762160000000, cf_ranges_version: undefined }),
    { ...resolution, cf_share: null, ip_trust_revision: 1762160000000, cf_ranges_version: null });
  for (const bad of [null, [], 'x', { ...resolution, version: 2 }, { ...resolution, mode: 'always' }, { ...resolution, behind_cloudflare: 'yes' },
    { ...resolution, cf_share: 1.2 }, { ...resolution, cf_share: NaN }, { ...resolution, sample: -1 }, { ...resolution, sample: 1.5 },
    { ...resolution, proxies_count: 33 }, { ...resolution, ip_trust_revision: -4 }, { ...resolution, cf_ranges_version: 'x'.repeat(33) }])
    assert.equal(validateIpResolution(bad), null, JSON.stringify(bad));
});

test('ip_trust: explicit mode, canonical and bounded proxies', () => {
  assert.deepEqual(validateIpTrust({ cloudflare: 'auto', proxies: [] }), { value: { cloudflare: 'auto', proxies: [] } });
  assert.deepEqual(validateIpTrust({ cloudflare: 'on' }), { value: { cloudflare: 'on', proxies: [] } });
  assert.deepEqual(validateIpTrust({ cloudflare: 'off', proxies: [' 10.1.2.3/16', '10.1.0.0/16', '2001:DB8::1'] }),
    { value: { cloudflare: 'off', proxies: ['10.1.0.0/16', '2001:db8::1'] } });
  assert.deepEqual(validateIpTrust({ cloudflare: 'auto', proxies: ['0.0.0.0/0'] }), { error: 'proxy_too_broad', entry: '0.0.0.0/0' });
  assert.deepEqual(validateIpTrust({ cloudflare: 'auto', proxies: ['::/0'] }), { error: 'proxy_too_broad', entry: '::/0' });
  assert.deepEqual(validateIpTrust({ cloudflare: 'auto', proxies: ['10.0.0.0/8'] }), { error: 'proxy_too_broad', entry: '10.0.0.0/8' });
  assert.deepEqual(validateIpTrust({ cloudflare: 'auto', proxies: ['nope'] }), { error: 'invalid_proxy', entry: 'nope' });
  assert.equal(validateIpTrust({ cloudflare: 'auto', proxies: Array.from({ length: 33 }, (_, i) => `192.0.2.${i}`) }).error, 'too_many_proxies');
  assert.equal(validateIpTrust({ cloudflare: 'yes' }).error, 'invalid_mode');
  assert.equal(validateIpTrust({ cloudflare: 'auto', proxies: '10.0.0.1' }).error, 'proxies_not_array');
  assert.equal(validateIpTrust(null).error, 'not_object');
});

test('push payload carries site_id and a server-assigned revision; invalid rows are omitted', () => {
  assert.deepEqual(buildIpTrustPayload(site, { cloudflare: 'on', proxies: ['192.0.2.7'] }, '2026-11-03T10:00:00.123+00:00'),
    { version: 1, site_id: site, revision: Date.parse('2026-11-03T10:00:00.123Z'), cloudflare: 'on', proxies: ['192.0.2.7'] });
  assert.equal(buildIpTrustPayload(site, { cloudflare: 'on', proxies: ['0.0.0.0/0'] }, '2026-11-03T10:00:00Z'), null);
  assert.equal(buildIpTrustPayload(site, { cloudflare: 'on' }, null), null);
  assert.equal(buildIpTrustPayload('', { cloudflare: 'on' }, '2026-11-03T10:00:00Z'), null);
});

test('plugin >= 1.4.7 decides with its latch; 1.4.6 needs >= 90 % of >= 50 alerts', () => {
  const now = Date.parse('2026-11-03T10:00:00Z');
  assert.deepEqual(decideBehindCloudflare({ pluginVersion: '1.4.7', ipResolution: { ...resolution, behind_cloudflare: false }, alertIps: Array(80).fill('104.16.0.1'), now }),
    { behind: false, method: 'plugin', share: 0.97, sample: 400, checked_at: '2026-11-03T10:00:00.000Z' });
  // An old plugin cannot send a trusted ip_resolution: the heuristic applies.
  assert.equal(decideBehindCloudflare({ pluginVersion: '1.4.6', ipResolution: resolution, alertIps: [], now }).method, 'alerts_heuristic');
  const cf = n => Array(n).fill('162.158.1.1'), real = n => Array(n).fill('203.0.113.9');
  assert.equal(decideBehindCloudflare({ pluginVersion: '1.4.6', ipResolution: null, alertIps: [...cf(45), ...real(5)], now }).behind, true);
  assert.equal(decideBehindCloudflare({ pluginVersion: '1.4.6', ipResolution: null, alertIps: [...cf(44), ...real(6)], now }).behind, false);
  assert.equal(decideBehindCloudflare({ pluginVersion: '1.4.6', ipResolution: null, alertIps: cf(49), now }).behind, false);
  assert.deepEqual(decideBehindCloudflare({ pluginVersion: '1.4.6', ipResolution: null, alertIps: [null, '', 'WordPress', '104.16.0.0/13', ...cf(60)], now }),
    { behind: true, method: 'alerts_heuristic', share: 1, sample: 60, checked_at: '2026-11-03T10:00:00.000Z' });
  assert.equal(decideBehindCloudflare({ pluginVersion: undefined, ipResolution: null, alertIps: [], now }).share, null);
});

test('a heuristic mark is held through quiet windows, for at most 30 days', () => {
  const day = 24 * 60 * 60 * 1000;
  const confirmed = Date.parse('2026-01-01T00:00:00.000Z');
  const cf = n => Array(n).fill('162.158.1.1'), real = n => Array(n).fill('203.0.113.9');
  const mixed = [...cf(5), ...real(5)];
  const mark = { behind: true, method: 'alerts_heuristic', share: 0.98, sample: 600, checked_at: '2026-01-01T00:00:00.000Z' };
  const decide = (alertIps, now, previous, extra = {}) => decideBehindCloudflare({ pluginVersion: '1.4.6', ipResolution: null, alertIps, now, previous, ...extra });
  const next = confirmed + day + 60000;
  const iso = t => new Date(t).toISOString();

  // A quiet, undecided window keeps the mark; share and sample stay those of the window.
  const held = decide(mixed, next, mark);
  assert.deepEqual(held, { behind: true, method: 'alerts_heuristic', share: 0.5, sample: 10,
    checked_at: iso(next), held: true, confirmed_at: '2026-01-01T00:00:00.000Z' });
  assert.equal(isMarkedBehindCloudflare(held), true);
  assert.deepEqual(decide([], next, mark), { behind: true, method: 'alerts_heuristic', share: null, sample: 0,
    checked_at: iso(next), held: true, confirmed_at: '2026-01-01T00:00:00.000Z' });
  assert.equal(decide([...cf(1), ...real(1)], next, mark).behind, true);
  assert.equal(decide(cf(19), next, mark).confirmed_at, '2026-01-01T00:00:00.000Z');
  assert.equal(decide(cf(49), next, mark).confirmed_at, iso(next));

  // A small window that is clearly not Cloudflare ends the hold (3 alerts, 0 %).
  assert.deepEqual(decide(real(3), next, mark), { behind: false, method: 'alerts_heuristic', share: 0, sample: 3, checked_at: iso(next) });
  assert.equal(decide([...cf(1), ...real(4)], next, mark).behind, false);
  assert.equal(decide([...cf(1), ...real(3)], next, mark).behind, true);
  assert.equal(decide(real(2), next, mark).behind, true);

  // A small window still >= 90 % Cloudflare with >= 20 alerts renews the confirmation; smaller ones do not.
  const renewed = decide([...cf(18), ...real(2)], next, mark);
  assert.deepEqual(renewed, { behind: true, method: 'alerts_heuristic', share: 0.9, sample: 20, checked_at: iso(next), held: true, confirmed_at: iso(next) });
  assert.equal(decide([...cf(17), ...real(2)], next, mark).confirmed_at, '2026-01-01T00:00:00.000Z');

  // Holding again does not move the confirmation: the 30 days count from the last confirmation.
  const later = confirmed + 29 * day;
  assert.equal(decide(mixed, later, held).confirmed_at, '2026-01-01T00:00:00.000Z');
  assert.equal(decide(mixed, confirmed + 30 * day - 1, held).behind, true);
  const expired = decide(mixed, confirmed + 30 * day, held);
  assert.deepEqual(expired, { behind: false, method: 'alerts_heuristic', share: 0.5, sample: 10, checked_at: iso(confirmed + 30 * day) });
  assert.equal(decide(mixed, later + 29 * day, renewed).behind, false);
  assert.equal(decide(mixed, next + 29 * day, renewed).behind, true);

  // A full sample decides either way, and a fresh mark restarts the hold.
  assert.deepEqual(decide([...cf(44), ...real(6)], next, mark),
    { behind: false, method: 'alerts_heuristic', share: 0.88, sample: 50, checked_at: iso(next) });
  const reconfirmed = decide(cf(50), later, held);
  assert.deepEqual(reconfirmed, { behind: true, method: 'alerts_heuristic', share: 1, sample: 50, checked_at: iso(later) });
  assert.equal(decide(mixed, later + 29 * day, reconfirmed).behind, true);

  // Nothing to hold: no mark, a mark the plugin latched, a bad, future or stale confirmation,
  // or a held row whose confirmed_at is missing (checked_at of a held row is not a confirmation).
  for (const previous of [undefined, null, 'x', [], { ...mark, behind: false }, { ...mark, behind: 'true' },
    { ...mark, method: 'plugin' }, { ...mark, method: undefined }, { ...mark, checked_at: 'nope' }, { ...mark, checked_at: undefined },
    { ...mark, checked_at: iso(next + 1000) }, { ...mark, confirmed_at: iso(next + 1000) }, { ...mark, confirmed_at: 1767225600000 },
    { ...mark, confirmed_at: '2025-11-01T00:00:00Z' }, { ...held, confirmed_at: undefined }, { ...held, confirmed_at: {} }])
    assert.equal(decide(mixed, next, previous).behind, false, JSON.stringify(previous));

  // Plugin >= 1.4.7 with a valid latch always wins over a held mark.
  assert.deepEqual(decide(mixed, next, held, { pluginVersion: '1.4.7', ipResolution: { ...resolution, behind_cloudflare: false } }),
    { behind: false, method: 'plugin', share: 0.97, sample: 400, checked_at: iso(next) });
});

test('detection is recomputed at most daily, or when the plugin latch flips', () => {
  const now = Date.parse('2026-11-03T10:00:00Z');
  const fresh = { behind: true, method: 'plugin', checked_at: new Date(now - 1000).toISOString() };
  assert.equal(detectionIsDue(null, now, null), true);
  assert.equal(detectionIsDue({ ...fresh, checked_at: 'x' }, now, null), true);
  assert.equal(detectionIsDue(fresh, now, null), false);
  assert.equal(detectionIsDue(fresh, now, resolution), false);
  assert.equal(detectionIsDue(fresh, now, { ...resolution, behind_cloudflare: false }), true);
  assert.equal(detectionIsDue({ ...fresh, method: 'alerts_heuristic' }, now, resolution), true);
  assert.equal(detectionIsDue({ ...fresh, checked_at: new Date(now - DETECTION_RECHECK_MS).toISOString() }, now, null), true);
});

test('guards and receipts', () => {
  assert.equal(isMarkedBehindCloudflare({ behind: true }), true);
  for (const v of [null, {}, { behind: 'true' }, { behind: false }]) assert.equal(isMarkedBehindCloudflare(v), false);
  assert.equal(alertSourceIp({ source: { ip: ' 104.16.0.1 ' } }), '104.16.0.1');
  assert.equal(alertSourceIp({ details: { attacker_ip: '1.2.3.4' } }), '1.2.3.4');
  assert.equal(alertSourceIp({ source: null }), null);
  const body = cloudflareEdgeIgnoredBody('104.16.0.1');
  assert.equal(body.success, true); assert.equal(body.ignored, 'cloudflare_edge'); assert.equal(typeof body.message, 'string');
  assert.equal(cloudflareEdgeReason('automatic', 'Scanner'), '[cloudflare-edge][plugin:automatic] Scanner');
  const now = Date.now();
  assert.equal(shouldRequestEdgeUnblock(undefined, now), true);
  assert.equal(shouldRequestEdgeUnblock(new Date(now - 59 * 60000).toISOString(), now), false);
  assert.equal(shouldRequestEdgeUnblock(new Date(now - 60 * 60000).toISOString(), now), true);
});

test('cloudflare_edge_blocked alerts collapse to one per site and UTC day', () => {
  const now = Date.parse('2026-11-04T12:00:00Z');
  const key = cloudflareEdgeAlertKey('2026-11-04T00:00:01Z', now);
  assert.equal(key, JSON.stringify(['cloudflare_edge_blocked', '2026-11-04']));
  assert.equal(cloudflareEdgeAlertKey('2026-11-04T23:59:59Z', now + 12 * 3600000), key);
  assert.equal(cloudflareEdgeAlertKey('2026-11-03T23:59:59Z', now), JSON.stringify(['cloudflare_edge_blocked', '2026-11-03']));
  // Missing, unparseable or future blocked_at falls back to the receive time.
  for (const bad of [undefined, null, 42, 'not a date', '2026-11-09T00:00:00Z']) assert.equal(cloudflareEdgeAlertKey(bad, now), key, String(bad));
});

test('last_rules_push reads the v1 ACK and tolerates 1.4.6 responses without it', () => {
  const now = Date.parse('2026-11-03T10:00:00Z');
  assert.deepEqual(buildLastRulesPush({ wpData: { success: true, applied: true, ip_trust_format: 'v1', ip_trust_status: 'applied', ip_trust_applied_revision: 1762160000000, applied_at: 'x' }, success: true, pluginVersion: '1.4.7', rulesCount: 7, now }),
    { pushed_at: '2026-11-03T10:00:00.000Z', success: true, applied: true, plugin_version: '1.4.7', ip_trust_status: 'applied', ip_trust_applied_revision: 1762160000000, rules_count: 7 });
  const legacy = buildLastRulesPush({ wpData: { success: true, applied: true, block_target_format: 'cidr-v1' }, success: true, pluginVersion: '1.4.6', rulesCount: 7, now });
  assert.equal(legacy.ip_trust_status, null); assert.equal(legacy.ip_trust_applied_revision, null); assert.equal(legacy.applied, true);
  const forged = buildLastRulesPush({ wpData: { ip_trust_format: 'v1', ip_trust_status: 'pwned', ip_trust_applied_revision: '1' }, success: false, pluginVersion: null, rulesCount: 0, now });
  assert.equal(forged.ip_trust_status, null); assert.equal(forged.ip_trust_applied_revision, null); assert.equal(forged.applied, false);
  // Every status the plugin's siemwp_apply_ip_trust() can answer is kept.
  for (const status of ['applied', 'unchanged', 'stale_revision', 'invalid', 'site_mismatch', 'lock_busy', 'sync_failed']) {
    assert.equal(buildLastRulesPush({ wpData: { ip_trust_format: 'v1', ip_trust_status: status }, success: true, pluginVersion: '1.4.7', rulesCount: 0, now }).ip_trust_status, status);
  }
});
