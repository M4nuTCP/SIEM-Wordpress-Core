import { assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import {
  isChannelTokenRejection,
  isRestBlockedBySite,
  listChannelTokens,
  markChannelTokenSeen,
  pickChannelToken,
  sendWithChannelTokens,
} from './channel-token.ts';

type Call = { op: string; args: unknown[] };

// Cliente supabase mínimo: registra la cadena de llamadas y devuelve el
// resultado configurado para cada consulta en orden.
function fakeDb(results: Array<{ data?: unknown; error?: unknown }>) {
  const calls: Call[][] = [];
  let i = 0;
  const db = {
    from(table: string) {
      const chain: Call[] = [{ op: 'from', args: [table] }];
      calls.push(chain);
      const builder: Record<string, unknown> = {};
      for (const op of ['select', 'eq', 'gt', 'order', 'update', 'or']) {
        builder[op] = (...args: unknown[]) => {
          chain.push({ op, args });
          return builder;
        };
      }
      builder.limit = (...args: unknown[]) => {
        chain.push({ op: 'limit', args });
        return Promise.resolve(results[i++] ?? { data: [], error: null });
      };
      builder.then = (resolve: (v: unknown) => void) => resolve(results[i++] ?? { data: null, error: null });
      return builder;
    },
  };
  return { db, calls };
}

Deno.test('orders by last_seen_at first and de-duplicates', async () => {
  const { db, calls } = fakeDb([{ data: [{ token_hash: 'seen' }, { token_hash: 'newest' }, { token_hash: 'seen' }], error: null }]);
  assertEquals(await listChannelTokens(db, 'site-1'), ['seen', 'newest']);
  const orders = calls[0].filter((c) => c.op === 'order').map((c) => c.args[0]);
  assertEquals(orders, ['last_seen_at', 'created_at']);
});

Deno.test('falls back to created_at when last_seen_at does not exist yet', async () => {
  const { db, calls } = fakeDb([
    { data: null, error: { code: '42703', message: 'column site_tokens.last_seen_at does not exist' } },
    { data: [{ token_hash: 'only' }], error: null },
  ]);
  assertEquals(await pickChannelToken(db, 'site-1'), 'only');
  assertEquals(calls[1].filter((c) => c.op === 'order').map((c) => c.args[0]), ['created_at']);
});

Deno.test('no valid token returns null', async () => {
  const { db } = fakeDb([{ data: [], error: null }]);
  assertEquals(await pickChannelToken(db, 'site-1'), null);
});

Deno.test('markChannelTokenSeen never throws', async () => {
  const throwing = { from() { throw new Error('boom'); } };
  await markChannelTokenSeen(throwing, 'tok');
  const { db, calls } = fakeDb([{ data: null, error: { message: 'column does not exist' } }]);
  await markChannelTokenSeen(db, 'tok');
  assertEquals(calls[0].some((c) => c.op === 'or'), true);
  await markChannelTokenSeen(db, '');
});

Deno.test('classifies WordPress responses', () => {
  // El permiso del propio plugin de SIEM WordPress: probar otro token.
  assertEquals(isChannelTokenRejection(401, { code: 'rest_forbidden' }), true);
  assertEquals(isChannelTokenRejection(403, { code: 'rest_forbidden' }), false);
  assertEquals(isChannelTokenRejection(401, { code: 'rest_not_logged_in' }), false);
  assertEquals(isChannelTokenRejection(500, { success: false }), false);
  // Otro plugin bloquea la REST: no reintentar.
  assertEquals(isRestBlockedBySite(401, { code: 'rest_not_logged_in', message: 'No tienes permiso.' }), true);
  assertEquals(isRestBlockedBySite(403, { code: 'rest_cannot_access' }), true);
  assertEquals(isRestBlockedBySite(401, { code: 'rest_forbidden' }), false);
  assertEquals(isRestBlockedBySite(401, '<html>'), false);
});

type R = { ok: boolean; status: number | null; data: unknown };
const respond = (map: Record<string, R>) => {
  const sent: string[] = [];
  return { sent, send: (t: string) => { sent.push(t); return Promise.resolve(map[t]); } };
};

Deno.test('retries ONLY on token rejection and stops at first success', async () => {
  const forbidden = { ok: false, status: 401, data: { code: 'rest_forbidden' } };
  const ok = { ok: true, status: 200, data: { success: true } };
  const r = respond({ a: forbidden, b: ok, c: ok });
  const { result, acceptedToken } = await sendWithChannelTokens(['a', 'b', 'c'], r.send);
  assertEquals(r.sent, ['a', 'b']);
  assertEquals(result.ok, true);
  assertEquals(acceptedToken, 'b');
});

Deno.test('never retries after a failure that may have applied something or is not about the token', async () => {
  for (const failure of [
    { ok: false, status: 500, data: { message: 'Failed to apply configuration' } },
    { ok: false, status: 401, data: { code: 'rest_not_logged_in' } },
    { ok: false, status: null, data: null },
    { ok: false, status: 409, data: { error: 'no_pairing' } },
  ]) {
    const r = respond({ a: failure, b: { ok: true, status: 200, data: {} } });
    const { result, acceptedToken } = await sendWithChannelTokens(['a', 'b'], r.send);
    assertEquals(r.sent, ['a']);
    assertEquals(result, failure);
    assertEquals(acceptedToken, null);
  }
});

Deno.test('all tokens rejected: tries each once and returns the last rejection', async () => {
  const forbidden = { ok: false, status: 401, data: { code: 'rest_forbidden' } };
  const r = respond({ a: forbidden, b: forbidden, c: forbidden });
  const { result, acceptedToken } = await sendWithChannelTokens(['a', 'b', 'c'], r.send);
  assertEquals(r.sent, ['a', 'b', 'c']);
  assertEquals(result.status, 401);
  assertEquals(acceptedToken, null);
});
