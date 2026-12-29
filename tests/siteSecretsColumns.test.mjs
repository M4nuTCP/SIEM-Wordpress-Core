import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

// api_key y pair_code de sites solo se leen por get_site_secrets (admins).
// Ver supabase/migrations/20261020120000_site_secrets_admin_only.sql.
const SINCE = '20261020120000';
const root = new URL('../', import.meta.url);

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
    if (entry.isDirectory()) out.push(...await walk(path));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path);
  }
  return out;
}

test('migrations that add columns to sites re-grant the panel columns', async () => {
  const dir = new URL('supabase/migrations/', root);
  for (const name of (await readdir(dir)).filter((n) => n.endsWith('.sql') && n.slice(0, 14) > SINCE).sort()) {
    const sql = await readFile(new URL(name, dir), 'utf8');
    if (/alter\s+table\s+(if\s+exists\s+)?(public\.)?sites\s+add\s+column/i.test(sql)) {
      assert.match(sql, /grant_sites_client_columns\(\)/, `${name} adds a column to sites without SELECT public.grant_sites_client_columns();`);
    }
  }
});

test('the panel column list never includes the site credentials', async () => {
  const source = await readFile(new URL('src/lib/siteSecrets.ts', root), 'utf8');
  const list = source.match(/SITE_CLIENT_COLUMNS =([\s\S]*?);/)[1];
  assert.doesNotMatch(list, /api_key|pair_code/);
});

test('no client code selects every column of sites', async () => {
  const offenders = [];
  for (const file of await walk(new URL('src/', root))) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/from\(\s*['"]sites['"]\s*\)([^;]{0,400})/g)) {
      if (/\.select\(\s*\)|\.select\(\s*['"`]\s*\*/.test(match[1])) offenders.push(file.pathname);
    }
    if (/sites!?[a-z_]*\(\s*\*\s*\)/.test(source)) offenders.push(file.pathname);
  }
  assert.deepEqual(offenders, []);
});
