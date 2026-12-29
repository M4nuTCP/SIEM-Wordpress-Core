const ADMIN_SESSION_KEY = 'siemwp_admin_session';

export interface AdminSession {
  token: string;
  created_at: string;
  expires_at: string;
}

export const validateAdminSession = (): boolean => {
  const sessionStr = localStorage.getItem(ADMIN_SESSION_KEY);
  if (!sessionStr) return false;
  
  try {
    const session: AdminSession = JSON.parse(sessionStr);
    const now = new Date();
    const expiresAt = new Date(session.expires_at);
    
    return now < expiresAt;
  } catch {
    return false;
  }
};

export const createAdminSession = (token: string, expiresAt: string): void => {
  const now = new Date();
  
  const session: AdminSession = {
    token,
    created_at: now.toISOString(),
    expires_at: expiresAt,
  };
  
  localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(session));
};

export const clearAdminSession = (): void => {
  localStorage.removeItem(ADMIN_SESSION_KEY);
};

export const getAdminSession = (): AdminSession | null => {
  const sessionStr = localStorage.getItem(ADMIN_SESSION_KEY);
  if (!sessionStr) return null;
  
  try {
    return JSON.parse(sessionStr) as AdminSession;
  } catch {
    return null;
  }
};
