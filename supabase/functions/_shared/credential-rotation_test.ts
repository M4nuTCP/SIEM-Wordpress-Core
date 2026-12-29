import { assert, assertEquals } from 'https://deno.land/std@0.208.0/assert/mod.ts';
import {
  commitRotationIfPluginSwitched,
  compareVersions,
  constantTimeEqual,
  expectedRotationProof,
  importRotationPrivateKey,
  pluginSupportsRotation,
  randomCredential,
  rotationMessage,
  signRotation,
} from './credential-rotation.ts';

const order = {
  rotationId: '0f8fad5b-d9cb-469f-a165-70867728950e',
  siteId: '11111111-1111-4111-8111-111111111111',
  newToken: 'TOKEN-NUEVO-0000000000000000000000000000000',
  newSigningSecret: 'SECRET-NUEVO-000000000000000000000000000000',
  issuedAt: 1792500000,
};

Deno.test('solo los plugins >= 1.4.6 reciben la rotación', () => {
  assertEquals(compareVersions('1.4.6', '1.4.6'), 0);
  assertEquals(compareVersions('1.4.10', '1.4.6'), 1);
  assertEquals(compareVersions('1.4.5', '1.4.6'), -1);
  assert(pluginSupportsRotation('1.4.6'));
  assert(pluginSupportsRotation('1.5.0'));
  assert(!pluginSupportsRotation('1.4.5'));
  assert(!pluginSupportsRotation(null));
  assert(!pluginSupportsRotation('1.4.6-beta'));
});

Deno.test('credenciales nuevas: base64 de 32 bytes, distintas cada vez', () => {
  const a = randomCredential();
  const b = randomCredential();
  assertEquals(atob(a).length, 32);
  assert(a !== b);
});

Deno.test('mensaje firmado idéntico al que verifica el plugin', () => {
  assertEquals(
    rotationMessage(order),
    `siem-wordpress-rotate-v1\n${order.rotationId}\n${order.siteId}\n${order.newToken}\n${order.newSigningSecret}\n${order.issuedAt}`,
  );
});

Deno.test('la firma Ed25519 verifica con la clave pública y no con un mensaje alterado', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const key = await importRotationPrivateKey(btoa(String.fromCharCode(...pkcs8)));
  const signature = Uint8Array.from(atob(await signRotation(key, order)), (c) => c.charCodeAt(0));
  assertEquals(signature.length, 64);
  const enc = (o: typeof order) => new TextEncoder().encode(rotationMessage(o));
  assert(await crypto.subtle.verify('Ed25519', pair.publicKey, signature, enc(order)));
  assert(!(await crypto.subtle.verify('Ed25519', pair.publicKey, signature, enc({ ...order, newToken: 'otro' }))));
});

Deno.test('la prueba es HMAC-SHA256 del acuse con el secreto nuevo', async () => {
  const proof = await expectedRotationProof(order.newSigningSecret, order.rotationId, order.siteId);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(order.newSigningSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`siem-wordpress-rotate-ack-v1|${order.rotationId}|${order.siteId}`)));
  assertEquals(proof, btoa(String.fromCharCode(...mac)));
  assert(constantTimeEqual(proof, proof));
  assert(!constantTimeEqual(proof, proof.slice(1)));
});

function fakeDb(pending: { id: string; new_token: string } | null, opts: { selectError?: boolean; rpcResult?: boolean; rpcError?: boolean } = {}) {
  const calls: unknown[] = [];
  const query = {
    select() { return query; },
    eq() { return query; },
    maybeSingle: async () => opts.selectError ? { data: null, error: { message: 'boom' } } : { data: pending, error: null },
  };
  return {
    calls,
    from() { return query; },
    rpc: async (name: string, args: unknown) => {
      calls.push([name, args]);
      return opts.rpcError ? { data: null, error: { message: 'rpc down' } } : { data: opts.rpcResult ?? true, error: null };
    },
  };
}

Deno.test('heartbeat: confirma solo si el plugin late con el token nuevo de la rotación pendiente', async () => {
  const db = fakeDb({ id: 'rot-1', new_token: 'NUEVO' });
  assert(await commitRotationIfPluginSwitched(db, 'site', 'NUEVO'));
  assertEquals(db.calls, [['commit_site_credential_rotation', { p_rotation_id: 'rot-1', p_source: 'heartbeat' }]]);

  const old = fakeDb({ id: 'rot-1', new_token: 'NUEVO' });
  assert(!(await commitRotationIfPluginSwitched(old, 'site', 'VIEJO')));
  assertEquals(old.calls.length, 0);

  const none = fakeDb(null);
  assert(!(await commitRotationIfPluginSwitched(none, 'site', 'NUEVO')));
  assertEquals(none.calls.length, 0);
});

Deno.test('heartbeat: un fallo de base de datos nunca lanza ni confirma', async () => {
  assert(!(await commitRotationIfPluginSwitched(fakeDb(null, { selectError: true }), 'site', 'NUEVO')));
  assert(!(await commitRotationIfPluginSwitched(fakeDb({ id: 'r', new_token: 'NUEVO' }, { rpcError: true }), 'site', 'NUEVO')));
  assert(!(await commitRotationIfPluginSwitched(fakeDb({ id: 'r', new_token: 'NUEVO' }, { rpcResult: false }), 'site', 'NUEVO')));
});
