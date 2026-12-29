import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRequestRules, matchRequestRule, normalizeRequestPath } from '../src/utils/requestRules.ts';

const rule = { id: 'git-finder', name: 'Escáner Git', enabled: true, mode: 'block', path: { match: 'exact', value: '/.git/config' }, userAgent: { match: 'contains', value: 'GitFinder/' }, methods: ['GET', 'HEAD'] };
const scenarios = [
  ['/.git/config', 'GitFinder/1.0', 'GET', true],
  ['/.git/config?x=1', 'GitFinder/2.0', 'HEAD', true],
  ['/%2egit/config', 'GitFinder/1.0', 'GET', true],
  ['/a/../.git//config', 'GitFinder/1.0', 'GET', true],
  ['/.git/config', 'Mozilla/5.0', 'GET', false],
  ['/normal', 'GitFinder/1.0', 'GET', false],
  ['/.git/config', 'GitFinder/1.0', 'POST', false],
  ['/.git/config', 'gitfinder/1.0', 'GET', false],
  ['/.git/config.bak', 'GitFinder/1.0', 'GET', false],
  ['/other?x=/.git/config', 'GitFinder/1.0', 'GET', false],
  ['/%252egit/config', 'GitFinder/1.0', 'GET', false],
  ['/%ff', 'GitFinder/1.0', 'GET', false],
  ['/foo%00', 'GitFinder/1.0', 'GET', false],
  ['/%2e%2egit/config', 'GitFinder/1.0', 'GET', false],
  ['/.git/config?rest_route=%2Fsiem-wordpress%2Fv1%2Frequest-rules', 'GitFinder/1.0', 'GET', false],
  ['/.git/config?rest_route=/other&rest_route=/siem-wordpress/v1/ping', 'GitFinder/1.0', 'GET', false],
  ['/.git/config?rest_route=/siem-wordpress/v1/ping&rest_route=/other', 'GitFinder/1.0', 'GET', false],
  ['/.git/config?rest_route[]=/siem-wordpress/v1/ping', 'GitFinder/1.0', 'GET', true],
];
test('path AND user-agent AND method, canonicalization and false positive controls', () => {
  const rules = validateRequestRules([rule]);
  for (const [path, ua, method, expected] of scenarios) assert.equal(!!matchRequestRule(rules, path, ua, method), expected, path + ' / ' + ua + ' / ' + method);
});
test('protected routes, including subdirectory and plain REST channel', () => {
  const broad = [{ ...rule, path: { match: 'prefix', value: '/' } }];
  for (const uri of ['/wp-login.php', '/blog/wp-admin/admin.php', '/wp-cron.php', '/xmlrpc.php', '/blog/wp-json/siem-wordpress/v1/request-rules', '/?rest_route=%2Fsiem-wordpress%2Fv1%2Frequest-rules']) assert.equal(matchRequestRule(broad, uri, 'GitFinder/1.0', 'GET'), null, uri);
  assert.ok(matchRequestRule(broad, '/wp-login.php.evil', 'GitFinder/1.0', 'GET'));
});
test('observations never mask block rules, disabled rules do not match', () => {
  const observed = { ...rule, id: 'observe', mode: 'observe' };
  assert.equal(matchRequestRule([observed, rule], '/.git/config', 'GitFinder/1.0', 'GET')?.id, rule.id);
  assert.equal(matchRequestRule([{ ...rule, enabled: false }, observed], '/.git/config', 'GitFinder/1.0', 'GET')?.mode, 'observe');
});
test('strict bounded validation does not coerce dangerous values', () => {
  for (const patch of [{ enabled: 'false' }, { mode: 'allow' }, { methods: [] }, { methods: ['GET', 'GET'] }, { methods: ['TRACE'] }, { name: '' }, { id: '../x' }, { path: { match: 'regex', value: '/.*' } }, { path: { match: 'exact', value: '/%2egit/config' } }, { path: { match: 'exact', value: '/a/../b' } }, { userAgent: { match: 'contains', value: '' } }]) assert.throws(() => validateRequestRules([{ ...rule, ...patch }]));
  assert.throws(() => validateRequestRules([rule, rule]));
  assert.throws(() => validateRequestRules(Array.from({ length: 51 }, (_, i) => ({ ...rule, id: String(i) }))));
  assert.deepEqual(validateRequestRules([]), []);
  assert.equal(normalizeRequestPath('/a%5cb'), null);
  assert.equal(normalizeRequestPath('/a%3fb'), null);
  assert.equal(normalizeRequestPath('/%zz'), null);
});
