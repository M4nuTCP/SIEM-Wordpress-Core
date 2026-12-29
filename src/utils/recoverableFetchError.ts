export function isRecoverableFetchError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String((err as any)?.message || err);
  const details = String((err as any)?.details || '');
  return /Failed to fetch|NetworkError|Load failed/i.test(message + ' ' + details);
}
