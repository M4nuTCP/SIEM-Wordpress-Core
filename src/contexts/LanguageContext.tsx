import React, { createContext, useContext, useCallback, useEffect, useMemo } from 'react';
import type { TOptions } from 'i18next';
import { useTranslation } from 'react-i18next';
import { namespaces } from '@/i18n';
import { supabase } from '@/integrations/supabase/client';

type Language = 'es' | 'en';
type Namespace = (typeof namespaces)[number];

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string, options?: TOptions) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t: i18nT, i18n } = useTranslation([...namespaces]);
  const namespaceCache = useMemo(() => new Map<string, Namespace | null>(), []);

  const resolveNamespaceForKey = useCallback((key: string): Namespace | null => {
    if (key.includes(':')) return null;

    const cachedNamespace = namespaceCache.get(key);
    if (cachedNamespace !== undefined) return cachedNamespace;

    for (const namespace of namespaces) {
      if (i18n.exists(key, { ns: namespace })) {
        namespaceCache.set(key, namespace);
        return namespace;
      }
    }

    namespaceCache.set(key, null);
    return null;
  }, [i18n, namespaceCache]);

  const language = (i18n.language?.startsWith('es') ? 'es' : 'en') as Language;

  const setLanguage = useCallback((lang: Language) => {
    i18n.changeLanguage(lang);
    try {
      localStorage.setItem('preferred-language', lang);
    } catch {
      // localStorage may be blocked; not critical.
    }

    // Persist to profiles.language so the preference survives across
    // devices / browsers / cleared localStorage. Best-effort: failures
    // are logged but never block the UI change.
    void (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { error } = await supabase
          .from('profiles')
          .update({ language: lang })
          .eq('user_id', user.id);
        if (error) {
          console.warn('[i18n] Could not persist language preference:', error.message);
        }
      } catch (err) {
        console.warn('[i18n] Could not persist language preference:', err);
      }
    })();
  }, [i18n]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const t = useCallback((key: string, options?: TOptions): string => {
    const namespace = resolveNamespaceForKey(key);

    return (namespace
      ? i18nT(key, { ns: namespace, ...options })
      : i18nT(key, options)) as string;
  }, [i18nT, resolveNamespaceForKey]);

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};
