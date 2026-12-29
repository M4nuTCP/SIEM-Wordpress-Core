import { createContext, useContext, useEffect, useState, ReactNode, useRef } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import i18n from '@/i18n';
import { isRecoverableFetchError } from '@/utils/recoverableFetchError';
import { clearAppCaches } from '@/utils/clearAppCaches';

interface UserProfile {
  id: string;
  user_id: string;
  email: string;
  full_name?: string;
  company?: string;
  position?: string;
  phone?: string;
  avatar_url?: string;
  role?: 'admin' | 'siem_manager';
  organization_id?: string;
  language?: 'es' | 'en';
  created_at: string;
  updated_at: string;
}

interface UserRole {
  role: 'admin' | 'siem_manager';
}

type ResultError = { message?: string } | null;

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: UserProfile | null;
  userRole: 'admin' | 'siem_manager' | null;
  isAdmin: boolean;
  canManageSiem: boolean;
  isPlatformAdmin: boolean;
  loading: boolean;
  /** Sesión iniciada con contraseña pero con 2FA activo y aún sin verificar (AAL1 → AAL2). */
  mfaPending: boolean;
  /** Factor TOTP verificado que hay que superar cuando mfaPending es true. */
  mfaFactorId: string | null;
  verifyMfa: (code: string) => Promise<{ error: ResultError }>;
  signIn: (email: string, password: string) => Promise<{ error: ResultError }>;
  signInWithGoogle: () => Promise<{ error: ResultError }>;
  signUp: (email: string, password: string, profileData: Partial<UserProfile>) => Promise<{ data: { user: User | null; session: Session | null } | null; error: ResultError }>;
  signOut: () => Promise<void>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<{ error: ResultError }>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [userRole, setUserRole] = useState<'admin' | 'siem_manager' | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mfaPending, setMfaPending] = useState(false);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);

  // 2FA opcional (TOTP de Supabase Auth): si el usuario tiene un factor
  // verificado y la sesión sigue en AAL1, la app no se muestra hasta que el
  // código la sube a AAL2. Se calcula de forma SÍNCRONA desde la propia sesión
  // (claim `aal` del JWT + factores del usuario): llamar a
  // supabase.auth.mfa.getAuthenticatorAssuranceLevel() dentro de
  // onAuthStateChange espera el lock interno de auth que ese callback ya tiene
  // y la app no saldría de «Cargando».
  const refreshMfaState = (session: Session | null) => {
    if (!session) {
      setMfaPending(false);
      setMfaFactorId(null);
      return;
    }
    let currentLevel: string | null = null;
    try {
      const payload = session.access_token.split('.')[1] || '';
      const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='));
      currentLevel = JSON.parse(json)?.aal ?? null;
    } catch {
      currentLevel = null;
    }
    const verifiedTotp = (session.user.factors || []).find((factor) => factor.factor_type === 'totp' && factor.status === 'verified');
    const pending = currentLevel === 'aal1' && Boolean(verifiedTotp);
    setMfaPending(pending);
    setMfaFactorId(pending ? verifiedTotp?.id ?? null : null);
  };

  const isAdmin = userRole === 'admin';
  const canManageSiem = userRole === 'admin' || userRole === 'siem_manager';

  // Dedup de fetchUserProfile: onAuthStateChange se dispara con TOKEN_REFRESHED, USER_UPDATED, INITIAL_SESSION, etc.
  // Sin dedup, cada evento mete una request a /profiles + /user_roles.
  // Reglas: skip si (a) el userId es el mismo Y se ha fetchado hace <60s, o (b) ya hay otro fetch en vuelo para ese userId.
  const lastFetchRef = useRef<{ userId: string | null; at: number; promise: Promise<void> | null }>({
    userId: null,
    at: 0,
    promise: null,
  });

  const fetchUserProfile = async (userId: string) => {
    const now = Date.now();
    const last = lastFetchRef.current;
    if (last.promise && last.userId === userId) {
      return last.promise;
    }
    if (last.userId === userId && now - last.at < 60_000) {
      return;
    }

    const promise = (async () => {
    try {
      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('*')
        .eq('user_id', userId)
        .single();

      const { data: roleData, error: roleError } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', userId)
        .maybeSingle();

      if (profileError) {
        if (!isRecoverableFetchError(profileError)) {
          console.error('AUTH: Profile fetch error:', profileError);
        }
      } else if (profileData) {
        setProfile(profileData as UserProfile);

        // Apply the user's stored language preference. Without this the UI
        // would only honour what's in localStorage, so the same user on a
        // different device/browser/incognito would fall back to fallbackLng.
        const storedLang = profileData.language;
        if ((storedLang === 'es' || storedLang === 'en') && i18n.language !== storedLang) {
          i18n.changeLanguage(storedLang);
          try {
            localStorage.setItem('preferred-language', storedLang);
          } catch {
            // localStorage may be blocked in some browsers; not critical.
          }
        }
      }

      if (roleError) {
        if (!isRecoverableFetchError(roleError)) {
          console.error('AUTH: Role fetch error:', roleError);
        }
        setUserRole(null);
      } else if (roleData) {
        // Convert legacy 'user' role to 'siem_manager'
        const normalizedRole = roleData.role === 'user' ? 'siem_manager' : roleData.role;
        setUserRole(normalizedRole as 'admin' | 'siem_manager');
      } else {
        setUserRole(null);
      }

      // Administrador de la instalación (distinto del admin de organización). RPC con
      // SECURITY DEFINER: el cliente no puede leer platform_admins directamente.
      try {
        const { data: platformAdmin } = await (supabase as any).rpc('current_user_is_platform_admin');
        setIsPlatformAdmin(platformAdmin === true);
      } catch {
        setIsPlatformAdmin(false);
      }

      lastFetchRef.current = { userId, at: Date.now(), promise: null };
    } catch (error) {
      if (!isRecoverableFetchError(error)) {
        console.error('AUTH: Unexpected error in fetchUserProfile:', error);
      }
      lastFetchRef.current = { userId: null, at: 0, promise: null };
    }
    })();

    lastFetchRef.current = { userId, at: now, promise };
    return promise;
  };

  useEffect(() => {
    // Set up auth state listener FIRST
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        setSession(session);
        setUser(session?.user ?? null);
        refreshMfaState(session);
        
        if (session?.user) {
          // Fetch profile and role data when user signs in
          setTimeout(() => {
            fetchUserProfile(session.user.id);
          }, 0);
        } else {
          // También cubre el cierre de sesión desde otra pestaña o por caducidad.
          if (event === 'SIGNED_OUT') void clearAppCaches();
          setProfile(null);
          setUserRole(null);
          setIsPlatformAdmin(false);
        }
        
        setLoading(false);
      }
    );

    // THEN check for existing session
    supabase.auth.getSession().then(async ({ data: { session }, error }) => {
      if (error) {
        console.error('AUTH: Error getting session:', error);
        setLoading(false);
        return;
      }
      
      // Check if this was a temporary session that should be cleared
      const wasTemp = localStorage.getItem('siemwp_was_temp');
      const isStillTemp = sessionStorage.getItem('siemwp_temp_session');
      
      if (session && wasTemp && !isStillTemp) {
        // Sesión temporal («Recordarme» desmarcado) y navegador ya cerrado: fuera.
        localStorage.removeItem('siemwp_was_temp');
        await supabase.auth.signOut();
        setSession(null);
        setUser(null);
        setLoading(false);
        return;
      }
      
      setSession(session);
      setUser(session?.user ?? null);
      refreshMfaState(session);
      
      if (session?.user) {
        fetchUserProfile(session.user.id);
      }
      
      setLoading(false);
    }).catch(error => {
      console.error('AUTH: Failed to get session:', error);
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    return { error };
  };

  const signInWithGoogle = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/app`,
      }
    });
    return { error };
  };

  const signUp = async (email: string, password: string, profileData: Partial<UserProfile>) => {
    // Use current origin to ensure proper redirect regardless of environment
    const currentOrigin = window.location.origin;
    const redirectUrl = `${currentOrigin}/auth/confirm`;
    
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: redirectUrl,
          data: {
          full_name: profileData.full_name || '',
          company: profileData.company || '',
          position: profileData.position || '',
          phone: profileData.phone || '',
          role: 'admin'  // First user is always admin
        }
      }
    });
    return { data, error };
  };

  const verifyMfa = async (code: string) => {
    if (!mfaFactorId) return { error: { message: 'No verified authenticator' } };
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: mfaFactorId, code });
    if (!error) {
      const { data: { session: refreshed } } = await supabase.auth.getSession();
      refreshMfaState(refreshed);
    }
    return { error };
  };

  const signOut = async () => {
    localStorage.removeItem('siemwp_was_temp');
    sessionStorage.removeItem('siemwp_temp_session');
    await supabase.auth.signOut();
    await clearAppCaches();
    setProfile(null);
    setUserRole(null);
    setIsPlatformAdmin(false);
    setMfaPending(false);
    setMfaFactorId(null);
    lastFetchRef.current = { userId: null, at: 0, promise: null };
  };

  const updateProfile = async (updates: Partial<UserProfile>) => {
    if (!user) {
      return { error: { message: 'No user logged in' } };
    }

    const safeUpdates: Partial<UserProfile> = {};
    if (Object.prototype.hasOwnProperty.call(updates, 'full_name')) safeUpdates.full_name = updates.full_name;
    if (Object.prototype.hasOwnProperty.call(updates, 'company')) safeUpdates.company = updates.company;
    if (Object.prototype.hasOwnProperty.call(updates, 'position')) safeUpdates.position = updates.position;
    if (Object.prototype.hasOwnProperty.call(updates, 'phone')) safeUpdates.phone = updates.phone;
    if (Object.prototype.hasOwnProperty.call(updates, 'avatar_url')) safeUpdates.avatar_url = updates.avatar_url;
    if (Object.prototype.hasOwnProperty.call(updates, 'language')) safeUpdates.language = updates.language;

    const { error } = await supabase
      .from('profiles')
      .update(safeUpdates)
      .eq('user_id', user.id);

    if (!error) {
      setProfile(prev => prev ? { ...prev, ...safeUpdates } : null);
    }

    return { error };
  };

  const refreshProfile = async () => {
    if (user) {
      // Forzar refetch invalidando la cache de dedup
      lastFetchRef.current = { userId: null, at: 0, promise: null };
      await fetchUserProfile(user.id);
    }
  };

  const value = {
    user,
    session,
    profile,
    userRole,
    isAdmin,
    canManageSiem,
    isPlatformAdmin,
    loading,
    mfaPending,
    mfaFactorId,
    verifyMfa,
    signIn,
    signInWithGoogle,
    signUp,
    signOut,
    updateProfile,
    refreshProfile,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
