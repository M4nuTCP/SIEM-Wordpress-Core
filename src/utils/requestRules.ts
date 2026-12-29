/** Versioned, bounded request matching. Keep fixtures identical to the PHP engine. */
export interface RequestRule {
  id: string;
  name: string;
  enabled: boolean;
  mode: 'observe' | 'block';
  path: { match: 'exact' | 'prefix'; value: string };
  userAgent: { match: 'exact' | 'contains'; value: string };
  methods: string[];
}

const methods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const printable = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && /^[\x20-\x7e]+$/.test(value);

/** Decode once, remove query, collapse slashes and dot segments. Invalid input never matches. */
export function normalizeRequestPath(uri: unknown): string | null {
  if (typeof uri !== 'string' || uri.length > 4096 || !uri.startsWith('/')) return null;
  let path: string;
  try { path = decodeURIComponent(uri.split('?')[0]); } catch { return null; }
  if (!printable(path, 4096) || /[\\?#]/.test(path)) return null;
  const segments: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') segments.pop(); else segments.push(part);
  }
  return '/' + segments.join('/') + (path.endsWith('/') && segments.length ? '/' : '');
}

export function validateRequestRules(input: unknown): RequestRule[] {
  if (!Array.isArray(input) || input.length > 50) throw new Error('rules');
  const ids = new Set<string>();
  return input.map((rule) => {
    if (!rule || typeof rule !== 'object' || !printable(rule.id, 64) || !/^[a-zA-Z0-9_-]+$/.test(rule.id) || ids.has(rule.id)) throw new Error('id');
    ids.add(rule.id);
    if (typeof rule.name !== 'string' || !rule.name.trim() || new TextEncoder().encode(rule.name).length > 400 || [...rule.name].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) || typeof rule.enabled !== 'boolean' || !['observe', 'block'].includes(rule.mode)) throw new Error('rule');
    if (!rule.path || !['exact', 'prefix'].includes(rule.path.match) || !printable(rule.path.value, 512) || rule.path.value.includes('?') || normalizeRequestPath(rule.path.value) !== rule.path.value) throw new Error('path');
    if (!rule.userAgent || !['exact', 'contains'].includes(rule.userAgent.match) || !printable(rule.userAgent.value, 256) || !rule.userAgent.value.trim()) throw new Error('userAgent');
    if (!Array.isArray(rule.methods) || !rule.methods.length || rule.methods.length > methods.length || rule.methods.some((m: unknown) => typeof m !== 'string' || !methods.includes(m)) || new Set(rule.methods).size !== rule.methods.length) throw new Error('methods');
    return { id: rule.id, name: rule.name.trim(), enabled: rule.enabled, mode: rule.mode,
      path: { match: rule.path.match, value: rule.path.value },
      userAgent: { match: rule.userAgent.match, value: rule.userAgent.value }, methods: [...rule.methods] };
  });
}

export function isRequestRecoveryPath(uri: string): boolean {
  const path = normalizeRequestPath(uri);
  if (!path) return true;
  if (/(^|\/)(wp-admin(?:\/|$)|wp-login\.php(?:\/|$)|wp-cron\.php(?:\/|$)|xmlrpc\.php(?:\/|$))/.test(path) || /\/wp-json\/siem-wordpress\/v1(?:\/|$)/.test(path)) return true;
  const query = new URLSearchParams(uri.includes('?') ? uri.slice(uri.indexOf('?') + 1) : '');
  return query.getAll('rest_route').some(route => /^\/?siem-wordpress\/v1(?:\/|$)/.test(route));
}

/** Block rules take priority over observations; both require path AND UA AND method. */
export function matchRequestRule(rules: RequestRule[], uri: string, userAgent: string, method: string): RequestRule | null {
  const path = normalizeRequestPath(uri);
  if (!path || isRequestRecoveryPath(uri) || !printable(userAgent, 2048)) return null;
  let observed: RequestRule | null = null;
  for (const rule of rules) {
    if (!rule.enabled || !rule.methods.includes(method)) continue;
    const pathMatch = rule.path.match === 'exact' ? path === rule.path.value : path.startsWith(rule.path.value);
    const uaMatch = rule.userAgent.match === 'exact' ? userAgent === rule.userAgent.value : userAgent.includes(rule.userAgent.value);
    if (!pathMatch || !uaMatch) continue;
    if (rule.mode === 'block') return rule;
    observed ||= rule;
  }
  return observed;
}
