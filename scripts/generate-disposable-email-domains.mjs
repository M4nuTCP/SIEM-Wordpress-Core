// Genera una migración con la semilla de public.blocked_email_domains.
//
//   node scripts/generate-disposable-email-domains.mjs <YYYYMMDDHHMMSS>
//
// Fuentes (públicas, mantenidas a diario):
//   - disposable-email-domains/disposable-email-domains (CC0)
//   - 7c/fakefilter (BSD-3-Clause)
// Más las altas manuales de MANUAL_DOMAINS (dominios que añada quien mantiene la
// instalación).
//
// Es idempotente (ON CONFLICT DO NOTHING): para refrescar, se genera una
// migración nueva con otra marca de tiempo. Nunca borra entradas.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SOURCES = [
  {
    name: 'disposable-email-domains',
    url: 'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf',
  },
  {
    name: 'fakefilter',
    url: 'https://raw.githubusercontent.com/7c/fakefilter/main/txt/data.txt',
  },
]

const PUBLIC_SUFFIX_LIST = 'https://publicsuffix.org/list/public_suffix_list.dat'

// Dominios que no figuran en las fuentes. Formato:
//   { domain: 'disposable.example', reason: 'motivo' }
const MANUAL_DOMAINS = []

// Proveedores de correo legítimos que jamás deben acabar en la tabla, aunque
// una lista de origen se equivoque.
const NEVER_BLOCK = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.es', 'hotmail.com', 'hotmail.es',
  'live.com', 'msn.com', 'yahoo.com', 'yahoo.es', 'icloud.com', 'me.com', 'aol.com',
  'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.es', 'gmx.de', 'web.de',
  'zoho.com', 'yandex.com', 'mail.ru', 'tutanota.com', 'tuta.io', 'fastmail.com',
  'hey.com', 'telefonica.net', 'movistar.es', 'orange.es', 'libero.it', 'qq.com',
  '163.com', 'naver.com', 'example.com',
])

const DOMAIN_RE = /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/

async function fetchText(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`)
  return res.text()
}

function parseDomains(text) {
  const out = new Set()
  for (const raw of text.split('\n')) {
    const line = raw.trim().toLowerCase().replace(/\.$/, '')
    if (!line || line.startsWith('#')) continue
    if (DOMAIN_RE.test(line)) out.add(line)
  }
  return out
}

function parsePublicSuffixes(text) {
  const out = new Set()
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('//')) continue
    out.add(line.replace(/^[*!]\./, '').replace(/^!/, '').toLowerCase())
  }
  return out
}

const sqlString = (s) => `'${s.replace(/'/g, "''")}'`

async function main() {
  const stamp = process.argv[2]
  if (!/^\d{14}$/.test(stamp ?? '')) {
    console.error('Uso: node scripts/generate-disposable-email-domains.mjs <YYYYMMDDHHMMSS>')
    process.exit(1)
  }

  const suffixes = parsePublicSuffixes(await fetchText(PUBLIC_SUFFIX_LIST))
  const rows = new Map()

  for (const source of SOURCES) {
    const domains = parseDomains(await fetchText(source.url))
    console.log(`${source.name}: ${domains.size} dominios`)
    for (const domain of domains) {
      if (NEVER_BLOCK.has(domain) || rows.has(domain)) continue
      rows.set(domain, { source: source.name, reason: null })
    }
  }
  for (const { domain, reason } of MANUAL_DOMAINS) {
    rows.set(domain, { source: 'manual', reason })
  }

  const values = [...rows.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([domain, { source, reason }]) =>
      `(${sqlString(domain)}, ${suffixes.has(domain) ? 'false' : 'true'}, ${sqlString(source)}, ${reason ? sqlString(reason) : 'NULL'})`,
    )

  const sql = [
    `-- Semilla de public.blocked_email_domains (${values.length} dominios).`,
    '-- Generado con scripts/generate-disposable-email-domains.mjs; no editar a mano.',
    '-- match_subdomains = false en los dominios que son sufijo público (Public Suffix List).',
    'INSERT INTO public.blocked_email_domains (domain, match_subdomains, source, reason) VALUES',
    values.join(',\n'),
    'ON CONFLICT (domain) DO NOTHING;',
    '',
  ].join('\n')

  const file = join('supabase', 'migrations', `${stamp}_seed_blocked_email_domains.sql`)
  writeFileSync(file, sql)
  const exactOnly = [...rows.keys()].filter((d) => suffixes.has(d))
  console.log(`Escrito ${file}: ${values.length} dominios (sólo exactos: ${exactOnly.join(', ') || 'ninguno'})`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
