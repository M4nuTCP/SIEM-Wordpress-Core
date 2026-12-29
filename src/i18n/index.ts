import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import esCommon from './locales/es/common.json';
import esDomains from './locales/es/domains.json';
import esAlerts from './locales/es/alerts.json';
import esSettings from './locales/es/settings.json';
import esReports from './locales/es/reports.json';
import esSecurity from './locales/es/security.json';
import esAdmin from './locales/es/admin.json';
import esAuth from './locales/es/auth.json';
import esDemo from './locales/es/demo.json';

import enCommon from './locales/en/common.json';
import enDomains from './locales/en/domains.json';
import enAlerts from './locales/en/alerts.json';
import enSettings from './locales/en/settings.json';
import enReports from './locales/en/reports.json';
import enSecurity from './locales/en/security.json';
import enAdmin from './locales/en/admin.json';
import enAuth from './locales/en/auth.json';
import enDemo from './locales/en/demo.json';

export const namespaces = [
  'common', 'domains', 'alerts', 'settings', 'reports',
  'security', 'admin', 'auth', 'demo'
] as const;

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      es: {
        common: esCommon,
        domains: esDomains,
        alerts: esAlerts,
        settings: esSettings,
        reports: esReports,
        security: esSecurity,
        admin: esAdmin,
        auth: esAuth,
        demo: esDemo,
      },
      en: {
        common: enCommon,
        domains: enDomains,
        alerts: enAlerts,
        settings: enSettings,
        reports: enReports,
        security: enSecurity,
        admin: enAdmin,
        auth: enAuth,
        demo: enDemo,
      },
    },
    defaultNS: 'common',
    ns: [...namespaces],
    fallbackLng: 'en',
    keySeparator: false,
    interpolation: {
      escapeValue: false,
    },
    detection: {
      // `?lang=es|en` manda sobre la preferencia guardada: permite forzar el
      // idioma por URL. Se guarda igual que un cambio manual.
      order: ['querystring', 'localStorage'],
      lookupQuerystring: 'lang',
      lookupLocalStorage: 'preferred-language',
      caches: ['localStorage'],
    },
  });

export default i18n;
