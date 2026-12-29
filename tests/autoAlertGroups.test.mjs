import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { parseGroupStatusResult, groupStatusMessageKey } from '../src/utils/groupStatusResult.ts';
import { groupSimilarAlertIfNeeded } from '../supabase/functions/_shared/alert-grouping.ts';

test('UI reports effective state instead of falsely announcing a reopening', () => {
  const result = parseGroupStatusResult({ group_id: 'g', status: 'resolved', alerts_updated: 0 });
  assert.deepEqual(result, { success: true, status: 'resolved', alertsUpdated: 0 });
  assert.equal(groupStatusMessageKey(result.status, 'open'), 'siem_p.group_follows_members');
  assert.equal(groupStatusMessageKey('open', 'open'), 'siem_p.group_reopened');
  assert.equal(groupStatusMessageKey('acknowledged', 'acknowledged'), 'siem_p.group_ack');
  for (const invalid of [null, {}, { status: ['open'], alerts_updated: 1 }, { status: 'open', alerts_updated: '1' },
    { status: 'resolved', alerts_updated: -1 }, { status: 'resolved', alerts_updated: 1.5 }]) {
    assert.equal(parseGroupStatusResult(invalid).success, false);
  }
});

const source = await readFile(new URL('../supabase/functions/mitigation-update/index.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('mitigation-update.ts', source, ts.ScriptTarget.Latest, true);
const declaration = ast.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === 'upsertResolvedAutoBlockGroup');
assert.ok(declaration);
const javascript = ts.transpileModule(`${declaration.getText(ast)}\nglobalThis.resolveGroup = upsertResolvedAutoBlockGroup;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const context = vm.createContext({ console: { error() {} } });
vm.runInContext(javascript, context);

test('real mitigation writer delegates atomically and returns only the actual database count', async () => {
  const calls = [];
  const client = { async rpc(name, params) {
    calls.push({ name, params });
    return { data: { group_id: 'g', resolved_count: 1, status: 'open' }, error: null };
  } };
  const input = { siteId: 'site', userId: 'unused-owner', ip: '192.0.2.10', ruleType: 'scanner_detected', threshold: 3, ruleDuration: '1h', alertUuids: ['a', 'a', 'b'] };
  const result = await context.resolveGroup(client, input);
  assert.equal(result.resolved_count, 1);
  assert.equal(result.status, 'open');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'resolve_alerts_after_auto_block');
  assert.deepEqual(Array.from(calls[0].params.p_alert_ids), ['a', 'b']);
  assert.equal(calls[0].params.p_threshold, '3');
  assert.equal(await context.resolveGroup({ async rpc() { return { data: null, error: new Error('synthetic transaction failure') }; } }, input), null);
});

function groupingClient(memberError) {
  const writes = [];
  const alert = { event_uuid: 'a', site_id: 's', event_type: 'scanner_detected', source: { ip: '192.0.2.10', path: '/.git/config' }, created_at: '2026-09-25T10:00:00Z' };
  return { writes, alert, from(table) {
    let operation = 'select';
    const query = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return (resolve, reject) => {
        const data = table === 'sites' ? { user_id: 'owner' } : table === 'profiles' ? { organization_id: 'org' }
          : table === 'organization_settings' ? null : table === 'alerts' ? [alert, { ...alert, event_uuid: 'b' }]
          : table === 'manual_alert_groups' ? { id: 'g' } : [];
        return Promise.resolve({ data, error: table === 'manual_alert_group_members' && operation === 'upsert' ? memberError : null }).then(resolve, reject);
      };
      return (...args) => {
        if (['update', 'insert', 'upsert'].includes(key)) { operation = key; writes.push({ table, operation, value: args[0] }); }
        return query;
      };
    } });
    return query;
  } };
}

test('real grouping writer does not overwrite database status/count after adding members', async () => {
  const client = groupingClient(null);
  assert.equal((await groupSimilarAlertIfNeeded(client, client.alert)).grouped, true);
  for (const write of client.writes.filter(w => w.table === 'manual_alert_groups')) {
    assert.equal('status' in write.value, false);
    assert.equal('alert_count' in write.value, false);
  }
});

test('real grouping writer does not announce success after member insertion fails', async () => {
  const client = groupingClient({ message: 'synthetic member failure' });
  assert.equal((await groupSimilarAlertIfNeeded(client, client.alert)).grouped, false);
  assert.equal(client.writes.some(w => w.table === 'manual_alert_groups'), false);
});
