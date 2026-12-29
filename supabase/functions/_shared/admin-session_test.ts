import { assert, assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import { ADMIN_SESSION_TTL_MS, issueAdminSession, verifyAdminToken } from './admin-session.ts';

const secret = 'test-signing-secret';
const now = 1_767_225_600_000;

Deno.test('a signed session is accepted until it expires', async () => {
  const { token, expires_at } = await issueAdminSession(secret, now);
  assertEquals(expires_at, new Date(now + ADMIN_SESSION_TTL_MS).toISOString());
  assert(await verifyAdminToken(token, secret, { now }));
  assert(!await verifyAdminToken(token, secret, { now: now + ADMIN_SESSION_TTL_MS }));
});

Deno.test('the signing secret itself is never a valid session', async () => {
  assert(!await verifyAdminToken(secret, secret, { now }));
  assert(!await verifyAdminToken('', secret, { now }));
  assert(!await verifyAdminToken(null, secret, { now }));
  assert(!await verifyAdminToken(secret, undefined, { now }));
});

Deno.test('altered, foreign or over-long sessions are rejected', async () => {
  const { token } = await issueAdminSession(secret, now);
  const [prefix, expires, nonce, signature] = token.split('.');
  assert(!await verifyAdminToken([prefix, String(Number(expires) + 1000), nonce, signature].join('.'), secret, { now }));
  assert(!await verifyAdminToken((await issueAdminSession('another-secret', now)).token, secret, { now }));
  assert(!await verifyAdminToken((await issueAdminSession(secret, now, ADMIN_SESSION_TTL_MS * 2)).token, secret, { now }));
});
