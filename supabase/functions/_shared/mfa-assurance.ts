// Garantía de segundo factor para las Edge Functions sensibles.
//
// Con el 2FA de cuenta (TOTP de Supabase), entrar solo con la contraseña da una
// sesión AAL1 que la API acepta. Por eso el servidor no se fía de la comprobación
// del navegador (useAuth.tsx): si el usuario tiene algún factor verificado, el
// JWT debe venir con aal = 'aal2'.
//
// Un usuario sin factores no se ve afectado (el 2FA es opcional).

// deno-lint-ignore no-explicit-any
type AnyClient = any;

export interface MfaAssuranceResult {
  ok: boolean;
  /** 'mfa_required' cuando el usuario tiene TOTP y la sesión es AAL1. */
  error?: 'mfa_required';
}

export function decodeJwtPayloadSafe(jwt: string): Record<string, unknown> | null {
  try {
    let p = jwt.split('.')[1];
    if (!p) return null;
    p = p.replace(/-/g, '+').replace(/_/g, '/');
    while (p.length % 4 !== 0) p += '=';
    return JSON.parse(atob(p));
  } catch {
    return null;
  }
}

/**
 * Exige AAL2 solo a los usuarios que tienen un factor TOTP verificado.
 * `adminClient` debe ser un cliente con service_role (auth.admin).
 * Ante un error al listar factores se deja pasar y se registra: la
 * disponibilidad del panel no puede depender de la API de MFA.
 */
export async function requireAal2IfEnrolled(
  adminClient: AnyClient,
  userId: string,
  jwt: string,
  logPrefix = '[mfa]',
): Promise<MfaAssuranceResult> {
  const payload = decodeJwtPayloadSafe(jwt);
  const aal = String(payload?.aal ?? '');
  if (aal === 'aal2') return { ok: true };

  try {
    const { data, error } = await adminClient.auth.admin.mfa.listFactors({ userId });
    if (error) {
      console.warn(`${logPrefix} listFactors failed, skipping AAL check:`, error.message ?? error);
      return { ok: true };
    }
    // deno-lint-ignore no-explicit-any
    const factors: any[] = Array.isArray(data?.factors) ? data.factors : [];
    const enrolled = factors.some((f) => f?.status === 'verified');
    if (enrolled) {
      console.warn(`${logPrefix} user ${userId} has a verified MFA factor but the session is ${aal || 'aal1'}; denying`);
      return { ok: false, error: 'mfa_required' };
    }
    return { ok: true };
  } catch (err) {
    console.warn(`${logPrefix} listFactors threw, skipping AAL check:`, err instanceof Error ? err.message : String(err));
    return { ok: true };
  }
}

/** Bearer del header Authorization (sin el prefijo), o '' si no hay. */
export function bearerToken(req: Request): string {
  const header = req.headers.get('authorization') ?? req.headers.get('Authorization') ?? '';
  return header.replace(/^Bearer\s+/i, '').trim();
}

/**
 * true si el usuario tiene un factor MFA verificado y el JWT no es aal2.
 * Usa los factores que GoTrue ya devuelve dentro del usuario (getUser), sin
 * ninguna llamada extra. Si el usuario no trae la lista, no bloquea (mismo
 * criterio de disponibilidad que requireAal2IfEnrolled).
 */
// deno-lint-ignore no-explicit-any
export function sessionNeedsAal2(user: any, jwt: string): boolean {
  const aal = String(decodeJwtPayloadSafe(jwt)?.aal ?? '');
  if (aal === 'aal2') return false;
  // deno-lint-ignore no-explicit-any
  const factors: any[] = Array.isArray(user?.factors) ? user.factors : [];
  return factors.some((factor) => factor?.status === 'verified');
}

/**
 * Sustituto directo de `client.auth.getUser(token)` para las Edge Functions
 * que actúan en nombre de un usuario del panel. Misma forma de respuesta; si el
 * usuario tiene 2FA y la sesión es AAL1 (solo contraseña), devuelve user=null
 * con error `mfa_required`, de modo que el `if (error || !user) return 401` que
 * ya tiene cada función lo rechaza.
 *
 * `token` es opcional: si no se pasa se toma del header Authorization de `req`
 * (las funciones que crean un cliente con ese header y llaman a getUser()).
 */
export async function getUserEnforcingMfa(
  client: AnyClient,
  req: Request,
  token?: string,
  // deno-lint-ignore no-explicit-any
): Promise<{ data: { user: any }; error: any }> {
  const jwt = (token ?? bearerToken(req)).replace(/^Bearer\s+/i, '').trim();
  const result = jwt ? await client.auth.getUser(jwt) : await client.auth.getUser();
  const user = result?.data?.user ?? null;
  if (result?.error || !user) return result;
  if (sessionNeedsAal2(user, jwt)) {
    console.warn(`[mfa] user ${user.id} has a verified MFA factor but the session is not aal2; denying`);
    return {
      data: { user: null },
      error: { name: 'AuthMfaRequiredError', message: 'mfa_required', code: 'mfa_required', status: 401 },
    };
  }
  return result;
}
