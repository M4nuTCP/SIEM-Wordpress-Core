export type GroupStatus = 'open' | 'acknowledged' | 'resolved';

export type GroupStatusResult =
  | { success: true; status: GroupStatus; alertsUpdated: number }
  | { success: false; error: string };

/** Do not substitute the requested state: an automatic group follows its members. */
export function parseGroupStatusResult(value: unknown): GroupStatusResult {
  const result = value as { status?: unknown; alerts_updated?: unknown } | null;
  if (!result || typeof result.status !== 'string' || !['open', 'acknowledged', 'resolved'].includes(result.status) ||
      typeof result.alerts_updated !== 'number' || !Number.isInteger(result.alerts_updated) || result.alerts_updated < 0) {
    return { success: false, error: 'Invalid group status response' };
  }
  return { success: true, status: result.status as GroupStatus, alertsUpdated: Number(result.alerts_updated) };
}

export function groupStatusMessageKey(actual: GroupStatus, requested: GroupStatus): string {
  if (actual !== requested) return 'siem_p.group_follows_members';
  return { open: 'siem_p.group_reopened', acknowledged: 'siem_p.group_ack', resolved: 'siem_p.group_resolved' }[actual];
}
