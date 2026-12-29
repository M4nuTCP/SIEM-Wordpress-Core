export function isLocalDevelopmentUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.hostname.toLowerCase().replace(/\.$/, '').endsWith('.local');
  } catch {
    return false;
  }
}
