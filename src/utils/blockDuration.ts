/** Shared Core/Edge contract. Durations are exact, bounded whole minutes. */
export const MAX_BLOCK_MINUTES = 525600;
export const BLOCK_MINUTES: Record<string, number> = {
  '1min': 1, '10min': 10, '15min': 15, '30min': 30,
  '1h': 60, '1hour': 60, '6h': 360, '24h': 1440, '1day': 1440,
  '7d': 10080, '7days': 10080, '1week': 10080,
  '30d': 43200, '30days': 43200, '1month': 43200, '1year': 525600,
};
export function validMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_BLOCK_MINUTES;
}
export function parseBlockDuration(duration: unknown, customMinutes?: unknown): { duration: string; minutes: number | null } {
  if (duration === 'permanent') return { duration, minutes: null };
  if (typeof duration !== 'string') throw new Error('Invalid block duration');
  if (duration === 'custom' || duration.startsWith('custom:')) {
    const minutes = duration === 'custom' ? customMinutes : (/^custom:\d+$/.test(duration) ? Number(duration.slice(7)) : NaN);
    if (!validMinutes(minutes)) throw new Error('Custom duration must be 1–525600 whole minutes');
    return { duration: `custom:${minutes}`, minutes };
  }
  if (!Object.hasOwn(BLOCK_MINUTES, duration)) throw new Error('Invalid block duration');
  return { duration, minutes: BLOCK_MINUTES[duration] };
}
export function utcTimestamp(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid block timestamp');
  const raw = value.trim();
  const iso = /(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : raw.replace(' ', 'T') + 'Z';
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) throw new Error('Invalid block timestamp');
  return timestamp;
}
export function blockExpiration(duration: unknown, customMinutes?: unknown, expiresAt?: unknown, blockedAt?: unknown, now = Date.now()): string | null {
  const parsed = parseBlockDuration(duration, customMinutes);
  if (parsed.minutes === null) {
    if (expiresAt !== undefined && expiresAt !== null && expiresAt !== '') throw new Error('Permanent block cannot have an expiry');
    return null;
  }
  if (expiresAt === null || expiresAt === '') throw new Error('Temporary block requires an expiry');
  const timestamp = expiresAt !== undefined ? utcTimestamp(expiresAt)
    : (blockedAt !== undefined ? utcTimestamp(blockedAt) : Math.floor(now / 1000) * 1000) + parsed.minutes * 60000;
  return new Date(timestamp).toISOString();
}
export interface WindowRule { duration?: string; customMinutes?: number; countWindowMinutes?: number }
/** Legacy plugin counted over its duration, including its old parser aliases.
 * Keep that window until an operator explicitly edits it; never derive it from
 * a newly selected block duration once countWindowMinutes is materialized.
 */
export function countWindowMinutes(rule: WindowRule): number {
  if (rule.countWindowMinutes !== undefined) {
    if (!validMinutes(rule.countWindowMinutes)) throw new Error('Invalid counting window');
    return rule.countWindowMinutes;
  }
  if (rule.duration === 'custom') return Math.max(1, Math.abs(Math.trunc(rule.customMinutes || 0)));
  const match = /(\d+)([hmd])/.exec(rule.duration || '1h');
  return match ? Math.max(1, Number(match[1]) * ({ h: 60, m: 1, d: 1440 }[match[2]] || 1)) : 60;
}
export function withCountingWindow<T extends WindowRule>(rule: T): T & { countWindowMinutes: number } {
  return { ...rule, countWindowMinutes: countWindowMinutes(rule) };
}
