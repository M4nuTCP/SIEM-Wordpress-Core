import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { parseBlockDuration, blockExpiration } from '../src/utils/blockDuration.ts';
import { validateMitigationUpdate, isValidUUID } from '../supabase/functions/_shared/validation.ts';
import { isCloudflareIP } from '../src/utils/cloudflareRanges.ts';
import * as proxyDetection from '../supabase/functions/_shared/proxy-detection.ts';

const siteId = '11111111-1111-4111-8111-111111111111';
const ip = '192.0.2.77';
async function load(path, globals, extra = '') {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const code = ast.statements.filter(s => !ts.isImportDeclaration(s)).map(s => s.getText(ast).replace(/^export\s+/, '')).join('\n');
  const context = vm.createContext({ console: { log() {}, error() {}, warn() {} }, crypto, TextEncoder, Request, Response, Date, ...globals });
  vm.runInContext(ts.transpileModule(code + extra, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText, context);
  return context;
}

function database() {
  const state = { alerts: new Map(), block: null, logs: [], rpcCalls: [], crossSiteChecks: 0, rpcFail: false, completionFail: false, alertFail: false, readFail: false, resolveEnabled: true, siteStatus: 'active', cloudflareDetection: null, invokes: [], logUpdates: [], blockUpdates: [] };
  const db = { state, from(table) {
    let op = 'select', value, single = false;
    const filters = [];
    const q = new Proxy({}, { get(_, key) {
      if (key === 'then') return resolve => {
        let data = null, error = null;
        const matches = row => filters.every(([method, field, value]) => method === 'eq' ? row[field] === value : method === 'in' ? value.includes(row[field]) : true);
        if (table === 'site_tokens') data = { site_id: siteId, sites: { id: siteId, domain: 'example.test', user_id: siteId, status: state.siteStatus } };
        if (table === 'sites') data = { id: siteId, domain: 'example.test', user_id: siteId };
        if (table === 'profiles') data = { organization_id: siteId };
        if (table === 'organization_settings') {
          const auto = filters.some(f => f[1] === 'setting_key' && f[2] === 'auto_resolve_on_block');
          if (!auto) state.crossSiteChecks++;
          data = { setting_value: { enabled: auto && state.resolveEnabled, all_sites: true } };
        }
        if (table === 'site_configurations') data = state.cloudflareDetection ? { config_value: state.cloudflareDetection } : null;
        if (table === 'blocked_ips') {
          if (op === 'update') state.blockUpdates.push({ value, filters: [...filters] });
          if (op === 'insert' || op === 'update') state.block = { id: 'block', ...state.block, ...value };
          data = state.block;
        }
        if (table === 'mitigation_logs' && op === 'insert') { state.logs.push(value); data = { id: `log-${state.logs.length}` }; }
        if (table === 'mitigation_logs' && op === 'update') state.logUpdates.push(value);
        if (table === 'alerts') {
          if (op === 'insert') {
            if (state.alertFail) error = { code: 'XX000', message: 'synthetic storage failure' };
            else if (state.alerts.has(value.event_uuid)) error = { code: '23505', message: 'duplicate identity' };
            else { data = structuredClone(value); state.alerts.set(value.event_uuid, data); }
          } else if (op === 'update') {
            if (state.completionFail) error = { message: 'synthetic marker failure' };
            else for (const [id, row] of state.alerts) if (matches(row)) state.alerts.set(id, { ...row, ...structuredClone(value) });
          } else if (state.readFail && !single) error = { message: 'synthetic candidate read failure' };
          else { data = [...state.alerts.values()].filter(matches).map(a => structuredClone(a)); if (single) data = data[0] || null; }
        }
        return Promise.resolve({ data, error }).then(resolve);
      };
      return (...args) => {
        if (['eq', 'in', 'gte'].includes(key)) filters.push([key, ...args]);
        if (['insert', 'update'].includes(key)) { op = key; value = args[0]; }
        if (['single', 'maybeSingle'].includes(key)) single = true;
        return q;
      };
    } }); return q;
  }, functions: { async invoke(name, options) { state.invokes.push({ name, body: structuredClone(options.body) }); return { data: { success: true }, error: null }; } },
  async rpc(name, params) {
    state.rpcCalls.push({ name, params: structuredClone(params) });
    return state.rpcFail ? { data: null, error: { message: 'synthetic transaction failure' } }
      : { data: { group_id: 'synthetic-group', resolved_count: 1 }, error: null };
  } };
  return db;
}

async function setup() {
  const db = database(), notifications = [], tasks = [];
  const globals = { Deno: { env: { get: () => 'synthetic' } }, fetch: async (...args) => { notifications.push(args); return {}; },
    EdgeRuntime: { waitUntil: promise => tasks.push(promise) }, setTimeout: fn => fn() };
  const utils = await load('../supabase/functions/_shared/siemwp-utils.ts', globals, '\nglobalThis.createAlert = createCanonicalAlert;');
  let handler;
  const error = status => () => new Response('{}', { status });
  await load('../supabase/functions/mitigation-update/index.ts', { ...globals, parseBlockDuration, blockExpiration, validateMitigationUpdate, isValidUUID,
    createCanonicalAlert: utils.createAlert, createClient: () => db, serve: fn => { handler = fn; }, isCloudflareIP, ...proxyDetection,
    invalidInputError: error(400), authenticationError: error(401), authorizationError: error(403), serverError: error(500) });
  const send = input => handler(new Request('https://synthetic.invalid', { method: 'POST', headers: { 'x-siemwp-token': 'synthetic' }, body: JSON.stringify(input) }));
  const payload = { site_id: siteId, ip_address: ip, action: 'ip_blocked', block_type: 'automatic', block_duration: 'permanent', expires_at: null,
    blocked_at: '2026-09-25T12:00:00Z', applied: true, rule_triggered: { alert_type: 'scanner_detected', threshold: 3, countWindowMinutes: 60 } };
  return { db, notifications, send, payload, tasks, createAlert: utils.createAlert };
}

test('unconfirmed, false, truthy and expired automatic receipts have no automatic effects', async () => {
  for (const fields of [{ applied: undefined }, { applied: false }, { applied: 'true' }, { block_duration: '1h', blocked_at: '2020-01-01T00:00:00Z', expires_at: '2020-01-01T01:00:00Z' }]) {
    const { db, notifications, send, payload } = await setup();
    assert.equal((await send({ ...payload, ...fields })).status, 200);
    assert.equal(db.state.alerts.size, 0); assert.equal(db.state.rpcCalls.length, 0); assert.equal(db.state.crossSiteChecks, 0); assert.equal(notifications.length, 0);
    assert.equal(db.state.logs[0].details.auto_resolved, false);
    assert.equal(db.state.logs[0].details.success, fields.applied === undefined && 'applied' in fields ? false : fields.applied === false || fields.applied === 'true' ? false : true);
  }
  const { send, payload } = await setup();
  assert.equal((await send({ ...payload, blocked_at: undefined })).status, 400);
});

test('same confirmed block is one canonical event, notification, propagation and completed resolution', async () => {
  const { db, send, payload, notifications } = await setup();
  assert.equal((await send(payload)).status, 200);
  assert.equal((await send(payload)).status, 200);
  assert.equal(db.state.alerts.size, 1); assert.equal(notifications.length, 1); assert.equal(db.state.crossSiteChecks, 1); assert.equal(db.state.logs.length, 1); assert.equal(db.state.rpcCalls.length, 1);
  assert.equal([...db.state.alerts.values()][0].details.auto_resolution_completed, true);
});

for (const failure of ['rpcFail', 'completionFail']) test(`${failure}: retry uses persisted candidate IDs and does not repeat notification or propagation`, async () => {
  const { db, send, payload, notifications } = await setup();
  db.state.alerts.set('initial', { event_uuid: 'initial', site_id: siteId, status: 'open', source: { ip }, created_at: new Date().toISOString() });
  db.state[failure] = true;
  assert.equal((await send(payload)).status, 500);
  const event = [...db.state.alerts.values()].find(a => a.event_type === 'auto_ip_block');
  assert.equal(event.details.auto_resolution_completed, false);
  const ids = db.state.rpcCalls[0].params.p_alert_ids;
  db.state.alerts.set('new-arrival', { event_uuid: 'new-arrival', site_id: siteId, status: 'open', source: { ip }, created_at: new Date().toISOString() });
  db.state[failure] = false;
  assert.equal((await send(payload)).status, 200);
  assert.deepEqual(db.state.rpcCalls[1].params.p_alert_ids, ids);
  assert.equal(ids.includes('new-arrival'), false);
  assert.equal(notifications.length, 1); assert.equal(db.state.crossSiteChecks, 1); assert.equal(db.state.logs.length, 1);
});

test('canonical identity arbitrates concurrent retries and namespaces different events', async () => {
  const { db, createAlert, notifications } = await setup();
  const input = { siteId, alertType: 'auto_ip_block', severity: 'info', title: 'Synthetic', message: 'Synthetic', details: {}, idempotencyKey: 'same-snapshot' };
  const results = await Promise.all([createAlert(db, input), createAlert(db, input), createAlert(db, input)]);
  assert.equal(results.filter(r => r.created).length, 1); assert.equal(new Set(results.map(r => r.alert.event_uuid)).size, 1); assert.equal(notifications.length, 1);
  assert.equal(isValidUUID(results[0].alert.event_uuid), true);
  const distinct = await createAlert(db, { ...input, idempotencyKey: 'next-snapshot' });
  const otherSite = await createAlert(db, { ...input, siteId: '22222222-2222-4222-8222-222222222222' });
  const otherType = await createAlert(db, { ...input, alertType: 'another_type' });
  assert.equal(new Set([results[0], distinct, otherSite, otherType].map(r => r.alert.event_uuid)).size, 4);
});

test('storage or candidate read failure is retriable and a disabled policy stays disabled on replay', async () => {
  for (const failure of ['alertFail', 'readFail']) {
    const { db, send, payload } = await setup(); db.state[failure] = true;
    assert.equal((await send(payload)).status, 500); assert.equal(db.state.rpcCalls.length, 0); assert.equal(db.state.crossSiteChecks, 0);
  }
  const { db, send, payload } = await setup(); db.state.resolveEnabled = false;
  assert.equal((await send(payload)).status, 200); db.state.resolveEnabled = true;
  assert.equal((await send(payload)).status, 200); assert.equal(db.state.rpcCalls.length, 0);
});

test('a token of a disconnected or inactive site cannot write blocks', async () => {
  for (const siteStatus of ['inactive', 'pending', 'error']) {
    const { db, send, payload } = await setup();
    db.state.siteStatus = siteStatus;
    assert.equal((await send(payload)).status, 403);
    assert.equal(db.state.block, null); assert.equal(db.state.logs.length, 0);
  }
});

const edge = '104.16.0.10';
test('automatic block of a Cloudflare edge on a marked site: recorded, alerted, not resolved or propagated, and success===true', async () => {
  const { db, send, payload, tasks } = await setup();
  db.state.cloudflareDetection = { behind: true, method: 'alerts_heuristic', share: 1, sample: 80, checked_at: new Date().toISOString() };
  const response = await send({ ...payload, ip_address: edge });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.equal(body.ignored, 'cloudflare_edge');
  assert.equal(db.state.block.is_active, true);
  assert.match(db.state.block.reason, /^\[cloudflare-edge\]\[plugin:automatic\] /);
  const alerts = [...db.state.alerts.values()];
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].event_type, 'cloudflare_edge_blocked');
  assert.equal(alerts[0].status, 'open');
  assert.equal(db.state.rpcCalls.length, 0);
  assert.equal(db.state.crossSiteChecks, 0);
  assert.equal(db.state.logs[0].action, 'blocked');
  assert.equal(db.state.logs[0].details.cloudflare_edge, true);
  // Transition unblock runs after the response through EdgeRuntime.waitUntil.
  assert.equal(tasks.length, 1);
  await Promise.all(tasks);
  assert.deepEqual(db.state.invokes.map(i => [i.name, i.body.action, i.body.payload.ip]), [['push-mitigation', 'push_unblock', edge]]);
  assert.equal(db.state.logs[1].details.source, 'cloudflare_edge_transition');
  assert.equal(db.state.logUpdates.at(-1).details.success, true);
  assert.equal(db.state.blockUpdates.at(-1).value.is_active, false);
  // A plugin retry of the same receipt is still a success and does not duplicate the alert.
  const retry = await send({ ...payload, ip_address: edge });
  assert.equal((await retry.json()).success, true);
  assert.equal(db.state.alerts.size, 1);
});

test('a Cloudflare edge on an unmarked site and a non-edge IP on a marked site keep the normal path', async () => {
  {
    const { db, send, payload } = await setup();
    const body = await (await send({ ...payload, ip_address: edge })).json();
    assert.equal(body.success, true); assert.equal(body.ignored, undefined);
    assert.equal([...db.state.alerts.values()][0].event_type, 'auto_ip_block');
    assert.match(db.state.block.reason, /^\[plugin:automatic\]/);
    assert.equal(db.state.crossSiteChecks, 0, 'Cloudflare edges are never propagated cross-site');
  }
  {
    const { db, send, payload, tasks } = await setup();
    db.state.cloudflareDetection = { behind: true };
    const body = await (await send(payload)).json();
    assert.equal(body.ignored, undefined); assert.equal(tasks.length, 0);
    assert.equal(db.state.crossSiteChecks, 1);
  }
});
