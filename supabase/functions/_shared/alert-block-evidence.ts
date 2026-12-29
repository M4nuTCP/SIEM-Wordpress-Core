/** A recorded request block is independent of the analyst's investigation status.
 * Do not infer it from resolved/mitigated, HTTP status, IP lists or truthy strings.
 * Keep the strict JSON-boolean predicate aligned with get_report_alert_stats.
 */
export function hasRecordedRequestBlock(details: unknown): boolean {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return false;
  const evidence = details as Record<string, unknown>;
  return evidence.blocked === true || evidence.was_blocked === true;
}

export function countRecordedRequestBlocks(alerts: readonly { details?: unknown }[]): number {
  return alerts.filter(alert => hasRecordedRequestBlock(alert.details)).length;
}
