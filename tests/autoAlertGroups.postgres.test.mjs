import assert from 'node:assert/strict';
import { before, beforeEach, test as nodeTest } from 'node:test';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

// No app environment/client is imported. This suite writes only to a database
// reserved for synthetic tests. A WSL/container transport may be supplied as an
// argv JSON array; it is executed without a shell, never as command text.
// Skipped unless SIEMWP_SQL_TEST=1; set it only for the disposable siemwp_sql_test database.
const enabled = process.env.SIEMWP_SQL_TEST === '1';
const test = (name, fn) => nodeTest(name, { skip: enabled ? false : 'needs a disposable PostgreSQL and SIEMWP_SQL_TEST=1' }, fn);
const database = 'siemwp_sql_test';
const prefix = process.env.SIEMWP_PSQL_PREFIX
  ? JSON.parse(process.env.SIEMWP_PSQL_PREFIX) : ['psql'];
assert.ok(Array.isArray(prefix) && prefix.length && prefix.every(v => typeof v === 'string'));
if (enabled && !process.env.SIEMWP_PSQL_PREFIX) {
  assert.ok(['127.0.0.1', '::1', 'localhost'].includes(process.env.PGHOST || '127.0.0.1'), 'Only a loopback PostgreSQL host is allowed');
  assert.ok(!process.env.PGHOSTADDR || ['127.0.0.1', '::1'].includes(process.env.PGHOSTADDR));
}
const env = { ...process.env, PGHOST: process.env.PGHOST || '127.0.0.1', PGDATABASE: database, PGOPTIONS: '', PGCONNECT_TIMEOUT: '5' };
delete env.PGSERVICE;
function launch(sql, onOutput) {
  const child = spawn(prefix[0], [...prefix.slice(1), '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', database], {
    env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '', stderr = '';
  const done = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { child.kill(); reject(new Error('PostgreSQL test timed out')); }, 20000);
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.stdout.on('data', data => { stdout += data; onOutput?.(stdout); });
    child.stderr.on('data', data => { stderr += data; });
    child.on('close', code => {
      clearTimeout(timeout);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || `psql exited ${code}`));
    });
  });
  child.stdin.on('error', () => {});
  child.stdin.end(`SET statement_timeout = '12s'; SET lock_timeout = '8s';\n${sql}\n`);
  return { child, done };
}
const sql = text => launch(text).done;
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const asUser = (n, text) => `SET ROLE authenticated; SET request.jwt.claims = '${JSON.stringify({ role: 'authenticated', ...(n ? { sub: uid(n) } : {}) })}'; ${text}`;
const action = (g, state) => `SELECT public.set_manual_alert_group_status(qa_uuid(${g}), '${state}');`;
const autoBlock = (ids, ip = '192.0.2.10') => `SELECT public.resolve_alerts_after_auto_block(qa_uuid(101), '${ip}', 'scanner_detected', '3', '1 hour', ARRAY[${ids.map(id => `qa_uuid(${id})`).join(',')}]::uuid[]);`;
async function state(group) {
  return JSON.parse(await sql(`SELECT json_build_object('status', status, 'count', alert_count) FROM manual_alert_groups WHERE id = qa_uuid(${group});`));
}
async function concurrent(first, second) {
  let firstRun;
  await new Promise((resolve, reject) => {
    firstRun = launch(`BEGIN; ${first} SELECT 'LOCK_HELD'; SELECT pg_sleep(2); COMMIT;`, text => {
      if (text.includes('LOCK_HELD')) resolve();
    });
    firstRun.done.catch(reject);
  });
  const secondRun = launch(`SET application_name = 'siemwp-concurrent-second'; BEGIN; ${second} COMMIT;`);
  let waiting = false;
  for (let attempt = 0; attempt < 5 && !waiting; attempt++) {
    waiting = await sql(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'siemwp-concurrent-second' AND wait_event_type = 'Lock');`) === 't';
    if (!waiting) await new Promise(resolve => setTimeout(resolve, 40));
  }
  await Promise.all([firstRun.done, secondRun.done]);
  assert.equal(waiting, true, 'Observed a real overlapping transaction waiting for a database lock');
}

before(async () => {
  if (!enabled) return;
  assert.equal(await sql('SELECT current_database();'), database);
  const marker = await sql("SELECT to_regclass('public.siemwp_fixture_marker') IS NOT NULL;");
  if (marker === 't') {
    assert.equal(await sql('SELECT purpose FROM public.siemwp_fixture_marker;'), 'synthetic-auto-group-tests-only');
    await sql('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } else {
    assert.equal(await sql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public';"), '0', 'Refusing to overwrite a nonempty, unmarked database');
  }
  await sql(await readFile(new URL('./sql/auto-alert-groups.fixture.sql', import.meta.url), 'utf8'));
  await sql(await readFile(new URL('../supabase/migrations/20260925120000_auto_alert_group_state.sql', import.meta.url), 'utf8'));
});
beforeEach(async () => {
  if (!enabled) return;
  await sql('TRUNCATE manual_alert_group_members, manual_alert_groups, alerts, system_activity_log;');
});

test('six individually resolved alerts close their three automatic groups; empty is open', async () => {
  await sql(`SELECT qa_group(g) FROM generate_series(11,13) g;
    SELECT qa_alert(a) FROM generate_series(21,26) a;
    SELECT qa_member(11,21), qa_member(11,22), qa_member(12,23), qa_member(12,24), qa_member(13,25), qa_member(13,26);`);
  for (let a = 21; a <= 26; a++) {
    await sql(asUser(1, `UPDATE alerts SET status = 'resolved', resolution_type = 'manual', resolved_by = qa_uuid(1) WHERE event_uuid = qa_uuid(${a});`));
  }
  assert.equal(await sql("SELECT count(*) FROM manual_alert_groups WHERE status = 'resolved' AND alert_count = 2;"), '3');
  await sql("SELECT qa_group(14, 'similar_alerts', 'resolved');");
  assert.deepEqual(await state(14), { status: 'open', count: 0 });
});

test('open / acknowledged / resolved precedence, timestamps, and manual-group compatibility', async () => {
  await sql("SELECT qa_group(11), qa_group(12, NULL, 'acknowledged'); SELECT qa_alert(21), qa_alert(22,'acknowledged'); SELECT qa_member(11,21),qa_member(11,22),qa_member(12,21);");
  assert.equal((await state(11)).status, 'open');
  await sql("UPDATE alerts SET status='resolved' WHERE event_uuid=qa_uuid(21);");
  assert.equal((await state(11)).status, 'acknowledged');
  assert.equal((await state(12)).status, 'acknowledged');
  await sql("UPDATE alerts SET status='resolved' WHERE event_uuid=qa_uuid(22);");
  const timestamp = await sql('SELECT resolved_at FROM manual_alert_groups WHERE id=qa_uuid(11);');
  assert.ok(timestamp);
  await sql("UPDATE manual_alert_groups SET status='open',resolved_at=now()+interval '1 day',alert_count=99 WHERE id=qa_uuid(11);");
  assert.equal((await state(11)).status, 'resolved');
  assert.equal(await sql('SELECT resolved_at FROM manual_alert_groups WHERE id=qa_uuid(11);'), timestamp);
  await sql("UPDATE alerts SET status='open' WHERE event_uuid=qa_uuid(22);");
  await sql("SELECT qa_assert(status='open' AND resolved_at IS NULL AND acknowledged_at IS NULL, 'reopen clears group dates') FROM manual_alert_groups WHERE id=qa_uuid(11);");
});

test('new members reopen, duplicate inserts stay idempotent, moves and cascades reconcile all groups', async () => {
  await sql("SELECT qa_group(11),qa_group(12); SELECT qa_alert(21,'resolved','manual'),qa_alert(22); SELECT qa_member(11,21),qa_member(12,21);");
  await sql('SELECT qa_member(11,22);');
  assert.deepEqual(await state(11), { status: 'open', count: 2 });
  await sql("INSERT INTO manual_alert_group_members(group_id,alert_id) VALUES(qa_uuid(11),qa_uuid(22)) ON CONFLICT DO NOTHING;");
  assert.equal((await state(11)).count, 2);
  await sql('UPDATE manual_alert_group_members SET group_id=qa_uuid(12) WHERE group_id=qa_uuid(11) AND alert_id=qa_uuid(22);');
  assert.deepEqual(await state(11), { status: 'resolved', count: 1 });
  assert.deepEqual(await state(12), { status: 'open', count: 2 });
  await sql('DELETE FROM alerts WHERE event_uuid=qa_uuid(22);');
  assert.deepEqual(await state(12), { status: 'resolved', count: 1 });
  await sql('DELETE FROM alerts WHERE event_uuid=qa_uuid(21);');
  assert.deepEqual(await state(11), { status: 'open', count: 0 });
  assert.deepEqual(await state(12), { status: 'open', count: 0 });
  await sql('DELETE FROM manual_alert_groups;');
});

test('group cascade and reopening preserve all prior individual resolutions and notes', async () => {
  await sql(`SELECT qa_group(11); SELECT qa_alert(21,'acknowledged');
    SELECT qa_alert(22,'resolved','manual'),qa_alert(23,'resolved','filter_bulk'),qa_alert(24,'resolved','auto_block'),qa_alert(25,'resolved','heartbeat_recovery');
    SELECT qa_member(11,a) FROM generate_series(21,25) a;`);
  const before = await sql('SELECT json_agg(a ORDER BY event_uuid) FROM alerts a WHERE event_uuid<>qa_uuid(21);');
  let result = JSON.parse(await sql(asUser(2, action(11, 'resolved'))));
  assert.equal(result.alerts_updated, 1);
  assert.equal(result.status, 'resolved');
  result = JSON.parse(await sql(asUser(1, action(11, 'open'))));
  assert.equal(result.alerts_updated, 1);
  assert.equal(result.status, 'open');
  assert.equal(await sql('SELECT json_agg(a ORDER BY event_uuid) FROM alerts a WHERE event_uuid<>qa_uuid(21);'), before);
  await sql("SELECT qa_assert(status='open' AND resolution_type IS NULL AND acknowledged_at IS NULL AND resolution_note='preserve note 21', 'cascade reopen metadata') FROM alerts WHERE event_uuid=qa_uuid(21);");
});

test('all individually resolved members stay resolved and RPC returns their effective state', async () => {
  await sql("SELECT qa_group(11); SELECT qa_alert(21,'resolved','manual'); SELECT qa_member(11,21);");
  assert.deepEqual(JSON.parse(await sql(asUser(1, action(11, 'open')))), { group_id: uid(11), status: 'resolved', alerts_updated: 0 });
  assert.equal(JSON.parse(await sql(asUser(1, action(11, 'acknowledged')))).status, 'resolved');
});

test('NULL session, anon, outsider and public helper permissions are rejected; organization peer is allowed', async () => {
  await sql('SELECT qa_group(11); SELECT qa_alert(21); SELECT qa_member(11,21);');
  await assert.rejects(sql(`SET ROLE anon; ${action(11,'resolved')}`), /permission denied/);
  await assert.rejects(sql(asUser(null, action(11,'resolved'))), /not authenticated/);
  await assert.rejects(sql(asUser(3, action(11,'resolved'))), /not authorized/);
  await assert.rejects(sql(asUser(1, "SELECT reconcile_alert_groups(ARRAY[qa_uuid(11)]);")), /permission denied/);
  await assert.rejects(sql(asUser(1, autoBlock([21]))), /permission denied/);
  await assert.rejects(sql(asUser(1, 'SELECT set_manual_alert_group_status(qa_uuid(11),NULL);')), /invalid status/);
  assert.equal((await state(11)).status, 'open');
  assert.equal(JSON.parse(await sql(asUser(2, action(11,'resolved')))).status, 'resolved');
});

test('privileged cascade refuses a foreign-tenant member even when group itself is owned', async () => {
  await sql("SELECT qa_group(11); SELECT qa_alert(21,'open',NULL,102),qa_alert(22);");
  await sql(asUser(1, 'SELECT qa_member(11,22);'));
  await assert.rejects(sql(asUser(1, 'SELECT qa_member(11,21);')), /row-level security/);
  // Simulate an invalid membership that bypassed the policy.
  await sql('SELECT qa_member(11,21);');
  await assert.rejects(sql(asUser(1, action(11,'resolved'))), /not authorized for group members/);
  assert.equal(await sql('SELECT status FROM alerts WHERE event_uuid=qa_uuid(21);'), 'open');
});

test('auto-block transaction counts actual resolutions, preserves notes, and is idempotent', async () => {
  await sql("SELECT qa_alert(21),qa_alert(22,'resolved','manual');");
  let result = JSON.parse(await sql(`SET ROLE service_role; ${autoBlock([21,21,22])}`));
  assert.equal(result.resolved_count, 1);
  assert.equal(result.status, 'resolved');
  assert.equal(await sql(`SELECT alert_count FROM manual_alert_groups WHERE id='${result.group_id}';`), '1');
  assert.equal(await sql('SELECT resolution_note FROM alerts WHERE event_uuid=qa_uuid(21);'), 'preserve note 21');
  assert.equal(await sql('SELECT resolution_type FROM alerts WHERE event_uuid=qa_uuid(22);'), 'manual');
  result = JSON.parse(await sql(`SET ROLE service_role; ${autoBlock([21,22])}`));
  assert.equal(result.resolved_count, 0);
  assert.equal(await sql('SELECT count(*) FROM system_activity_log;'), '1');
});

test('auto-block reuse cannot hide a reopened older member, and rejects cross-site IDs', async () => {
  await sql('SELECT qa_alert(21),qa_alert(22);');
  const first = JSON.parse(await sql(`SET ROLE service_role; ${autoBlock([21])}`));
  await sql("UPDATE alerts SET status='open',resolution_type=NULL WHERE event_uuid=qa_uuid(21);");
  const second = JSON.parse(await sql(`SET ROLE service_role; ${autoBlock([22])}`));
  assert.equal(second.group_id, first.group_id);
  assert.equal(second.status, 'open');
  await sql("SELECT qa_alert(23,'open',NULL,102);");
  await assert.rejects(sql(`SET ROLE service_role; ${autoBlock([23])}`), /invalid auto-block members/);
});

test('a conflicting auto-group key cannot attach alerts to a foreign-owned group', async () => {
  await sql(`SELECT qa_alert(21);
    INSERT INTO manual_alert_groups(user_id,site_id,auto_group_kind,auto_group_key)
    VALUES(qa_uuid(3),qa_uuid(102),'auto_resolve_on_block','auto_resolve_on_block:' || qa_uuid(101) || ':scanner_detected:192.0.2.10');`);
  await assert.rejects(sql(`SET ROLE service_role; ${autoBlock([21])}`), /invalid auto-block group ownership/);
  assert.equal(await sql('SELECT count(*) FROM manual_alert_group_members;'), '0');
  assert.equal(await sql('SELECT status FROM alerts WHERE event_uuid=qa_uuid(21);'), 'open');
});

test('membership failure rolls back auto-resolution, group and audit together', async () => {
  await sql(`SELECT qa_alert(21);
    CREATE FUNCTION qa_reject_member() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic member failure'; END $$;
    CREATE TRIGGER qa_reject_member BEFORE INSERT ON manual_alert_group_members FOR EACH ROW EXECUTE FUNCTION qa_reject_member();`);
  try {
    await assert.rejects(sql(`SET ROLE service_role; ${autoBlock([21])}`), /synthetic member failure/);
    assert.equal(await sql('SELECT status FROM alerts WHERE event_uuid=qa_uuid(21);'), 'open');
    assert.equal(await sql('SELECT count(*) FROM manual_alert_groups;'), '0');
    assert.equal(await sql('SELECT count(*) FROM system_activity_log;'), '0');
  } finally { await sql('DROP TRIGGER qa_reject_member ON manual_alert_group_members; DROP FUNCTION qa_reject_member();'); }
});

test('historical reconciliation is idempotent, automatic-only in status, and never edits alerts', async () => {
  await sql(`SELECT qa_group(11),qa_group(12,NULL,'open'); SELECT qa_alert(21,'resolved','manual'); SELECT qa_member(11,21),qa_member(12,21);
    ALTER TABLE manual_alert_groups DISABLE TRIGGER guard_auto_alert_group_state;
    UPDATE manual_alert_groups SET status='open',resolved_at=NULL WHERE id=qa_uuid(11);
    ALTER TABLE manual_alert_groups ENABLE TRIGGER guard_auto_alert_group_state;`);
  const before = await sql('SELECT json_agg(a ORDER BY event_uuid) FROM alerts a;');
  const reconciliation = await readFile(new URL('../scripts/reconcile-auto-alert-groups.sql', import.meta.url), 'utf8');
  await sql(reconciliation);
  assert.equal((await state(11)).status, 'open', 'Historical script previews without applying by default');
  await sql(`\\set apply true\n${reconciliation}`);
  assert.equal((await state(11)).status, 'resolved');
  assert.equal((await state(12)).status, 'open');
  const groups = await sql('SELECT json_agg(g ORDER BY id) FROM manual_alert_groups g;');
  await sql(`\\set apply true\n${reconciliation}`);
  assert.equal(await sql('SELECT json_agg(g ORDER BY id) FROM manual_alert_groups g;'), groups);
  assert.equal(await sql('SELECT json_agg(a ORDER BY event_uuid) FROM alerts a;'), before);
});

test('concurrent resolutions of the last two members close the group after both commits', async () => {
  await sql('SELECT qa_group(11); SELECT qa_alert(21),qa_alert(22); SELECT qa_member(11,21),qa_member(11,22);');
  await concurrent("UPDATE alerts SET status='resolved' WHERE event_uuid=qa_uuid(21);", "UPDATE alerts SET status='resolved' WHERE event_uuid=qa_uuid(22);");
  assert.deepEqual(await state(11), { status: 'resolved', count: 2 });
});

test('concurrent open-member insertion wins over resolution without FK lock-upgrade deadlock', async () => {
  await sql('SELECT qa_group(11); SELECT qa_alert(21),qa_alert(22); SELECT qa_member(11,21);');
  await concurrent("UPDATE alerts SET status='resolved' WHERE event_uuid=qa_uuid(21);", 'SELECT qa_member(11,22);');
  assert.deepEqual(await state(11), { status: 'open', count: 2 });
});

test('new membership waits for an uncommitted status change even when no previous group exists', async () => {
  await sql('SELECT qa_group(11); SELECT qa_alert(21);');
  await concurrent("UPDATE alerts SET status='resolved' WHERE event_uuid=qa_uuid(21);", 'SELECT qa_member(11,21);');
  assert.deepEqual(await state(11), { status: 'resolved', count: 1 });
});

test('overlapping group cascades serialize shared alerts without a group/alert lock cycle', async () => {
  await sql('SELECT qa_group(11),qa_group(12); SELECT qa_alert(21),qa_alert(22),qa_alert(23); SELECT qa_member(11,21),qa_member(11,22),qa_member(12,22),qa_member(12,23);');
  await concurrent(asUser(1,action(11,'resolved')), asUser(2,action(12,'resolved')));
  assert.deepEqual(await state(11), { status: 'resolved', count: 2 });
  assert.deepEqual(await state(12), { status: 'resolved', count: 2 });
});
