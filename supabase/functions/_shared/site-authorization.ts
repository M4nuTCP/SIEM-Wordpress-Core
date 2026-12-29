// Shared owner / organization check for functions that act on a site on
// behalf of an authenticated panel user. Mirrors push-mitigation's rule: the
// site owner, or an admin / SIEM manager of the owner's organization.
// Returns the HTTP status and error to answer with when not authorized; the
// "not found" answer is used for foreign sites so site ids are not confirmed.

export interface SiteAuthorization {
  authorized: boolean;
  status: number;
  error: string;
}

// deno-lint-ignore no-explicit-any
export async function authorizeUserForSite(supabase: any, userId: string, site: { user_id?: string | null }): Promise<SiteAuthorization> {
  if (!site?.user_id) return { authorized: false, status: 404, error: 'Site not found' };
  if (site.user_id === userId) return { authorized: true, status: 200, error: '' };

  const { data: profiles, error: profilesError } = await supabase
    .from('profiles')
    .select('user_id, organization_id')
    .in('user_id', [site.user_id, userId]);
  if (profilesError) return { authorized: false, status: 500, error: 'Internal server error' };

  // deno-lint-ignore no-explicit-any
  const ownerProfile = profiles?.find((profile: any) => profile.user_id === site.user_id);
  // deno-lint-ignore no-explicit-any
  const callerProfile = profiles?.find((profile: any) => profile.user_id === userId);
  if (!ownerProfile?.organization_id || !callerProfile?.organization_id || callerProfile.organization_id !== ownerProfile.organization_id) {
    return { authorized: false, status: 404, error: 'Site not found' };
  }

  const { data: roles, error: rolesError } = await supabase
    .from('user_roles')
    .select('role')
    .eq('user_id', userId);
  if (rolesError) return { authorized: false, status: 500, error: 'Internal server error' };
  // deno-lint-ignore no-explicit-any
  const roleNames = (roles || []).map((role: any) => role.role);
  if (!roleNames.includes('admin') && !roleNames.includes('siem_manager')) {
    return { authorized: false, status: 403, error: 'Forbidden' };
  }
  return { authorized: true, status: 200, error: '' };
}

/**
 * Only http(s) URLs to public hosts: no credentials, no localhost / .local,
 * no private, loopback or link-local addresses. Returns the normalized URL.
 */
export function safePublicHttpUrl(raw: unknown): string | null {
  try {
    const value = String(raw || '').trim();
    if (!value) return null;
    const url = new URL(value.startsWith('http://') || value.startsWith('https://') ? value : `https://${value}`);
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (url.username || url.password || !hostname) return null;
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return null;
    const v4 = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4) {
      const [a, b] = [Number(v4[1]), Number(v4[2])];
      if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224) return null;
    }
    if (hostname.includes(':')) {
      if (hostname === '::1' || hostname === '::' || hostname.startsWith('fc') || hostname.startsWith('fd') || hostname.startsWith('fe80') || hostname.startsWith('::ffff:')) return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

/** Cron / service entry points: service-role bearer or the shared cron secret. */
export function isCronRequest(req: Request): boolean {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const secret = Deno.env.get('CRON_SECRET') || '';
  const authorization = req.headers.get('authorization') || '';
  const cronSecret = req.headers.get('x-cron-secret') || '';
  return (Boolean(key) && authorization === `Bearer ${key}`) || (Boolean(secret) && cronSecret === secret);
}
