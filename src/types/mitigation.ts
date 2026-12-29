import i18n from '@/i18n';

export type MitigationPolicy = 'conservative' | 'recommended' | 'strict' | 'ecommerce' | 'agency' | 'staging' | 'custom';

export type BlockDuration =
  | '15min' | '30min' | '1h' | '6h' | '24h'
  | '7days' | '30days' | 'permanent' | 'custom';

export type AlertTypeMitigation =
  | 'brute_force'
  | 'brute_force_breach'
  | 'php_file_uploaded'
  | 'suspicious_query'
  | 'scanner_detected'
  | 'manage-user'
  | 'file_editor_used';

export interface MitigationConfig {
  alertType: AlertTypeMitigation;
  enabled: boolean;
  threshold: number; // number of events before blocking
  duration: BlockDuration;
  countWindowMinutes?: number; // independent counting window; absent preserves legacy plugin semantics
  customMinutes?: number; // custom duration in minutes when duration is 'custom'
  minSeverity: 'low' | 'medium' | 'high' | 'critical';
}

export interface MitigationPolicyConfig {
  name: string;
  description: string;
  configs: Record<AlertTypeMitigation, Omit<MitigationConfig, 'alertType'>>;
}

export interface WhitelistedIP {
  id: string;
  ip_address: string;
  description: string;
  created_at: string;
  /** Set on the entries read from the whitelist of a paired site. */
  created_by?: 'plugin-pairing';
}

export interface SiemWpBlacklistSettings {
  enabled: boolean;
  lastSync: string | null;
  totalIPs: number;
}

export type BlockOrigin =
  | 'plugin_manual'
  | 'plugin_automatic'
  | 'siem_manual'
  | 'siem_global';

export interface BlockedIPExtended {
  sync_status?: 'unknown' | 'pending' | 'applied';
  id: string;
  ip_address: string;
  site_id: string;
  site_name?: string;
  site_domain?: string;
  reason: string;
  block_duration: string;
  blocked_at: string;
  expires_at: string | null;
  is_active: boolean;
  blocked_automatically: boolean;
  alert_type?: string;
  source?: 'siem' | 'plugin';
  origin?: BlockOrigin;
}

export interface PluginBlockedIP {
  ip: string;
  reason: string;
  blocked_at: string;
  expires_at?: string | null;
  type?: 'manual' | 'automatic';
}

export interface PluginSyncData {
  blocked_ips: PluginBlockedIP[];
  whitelist_ips: string[];
  last_sync: string | null;
}

export interface AlertTypeMetadata {
  title: string;
  defaultThreshold: number;
  canAutoBlock: boolean;
  requiresWarning: boolean;
  warningMessage?: string;
  description: string;
  defaultDuration: BlockDuration;
  defaultSeverity: 'low' | 'medium' | 'high' | 'critical';
}

const isEn = () => (i18n?.language || 'en').startsWith('en');

const ALERT_TYPE_INFO_ES: Record<AlertTypeMitigation, AlertTypeMetadata> = {
  brute_force: {
    title: 'Ataques de Fuerza Bruta',
    description: 'Múltiples intentos de inicio de sesión fallidos desde la misma IP',
    defaultThreshold: 5,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '1h',
    defaultSeverity: 'high'
  },
  brute_force_breach: {
    title: 'Inicio Exitoso tras Fuerza Bruta',
    description: 'Inicio de sesión exitoso después de múltiples intentos fallidos',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '24h',
    defaultSeverity: 'critical'
  },
  php_file_uploaded: {
    title: 'Subida de Archivos PHP',
    description: 'Intento de subir archivos PHP potencialmente maliciosos',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '7days',
    defaultSeverity: 'critical'
  },
  suspicious_query: {
    title: 'Consultas Sospechosas',
    description: 'Consultas sospechosas (SQLi, RCE, XSS, PT, LDAPi, XXE)',
    defaultThreshold: 3,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '6h',
    defaultSeverity: 'high'
  },
  scanner_detected: {
    title: 'Escáner de Vulnerabilidades',
    description: 'Herramientas automáticas escaneando vulnerabilidades',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '24h',
    defaultSeverity: 'medium'
  },
  'manage-user': {
    title: 'Manipulación de Usuarios',
    description: 'Creación o modificación de cuentas de usuario',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: true,
    warningMessage: '⚠️ ADVERTENCIA: Se recomienda no activar esta regla sin antes haberse asegurado de tener las IPs de los administradores del WordPress en la Whitelist.',
    defaultDuration: '1h',
    defaultSeverity: 'medium'
  },
  file_editor_used: {
    title: 'Uso del Editor de Archivos',
    description: 'Uso del editor de archivos/temas de WordPress',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: true,
    warningMessage: '⚠️ ADVERTENCIA: Se recomienda no activar esta regla sin antes haberse asegurado de tener las IPs de los administradores del WordPress en la Whitelist.',
    defaultDuration: '1h',
    defaultSeverity: 'medium'
  }
};

const ALERT_TYPE_INFO_EN: Record<AlertTypeMitigation, AlertTypeMetadata> = {
  brute_force: {
    title: 'Brute Force Attacks',
    description: 'Multiple failed login attempts from the same IP',
    defaultThreshold: 5,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '1h',
    defaultSeverity: 'high'
  },
  brute_force_breach: {
    title: 'Successful Login after Brute Force',
    description: 'Successful login after multiple failed attempts',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '24h',
    defaultSeverity: 'critical'
  },
  php_file_uploaded: {
    title: 'PHP File Upload',
    description: 'Attempt to upload potentially malicious PHP files',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '7days',
    defaultSeverity: 'critical'
  },
  suspicious_query: {
    title: 'Suspicious Queries',
    description: 'Suspicious queries (SQLi, RCE, XSS, PT, LDAPi, XXE)',
    defaultThreshold: 3,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '6h',
    defaultSeverity: 'high'
  },
  scanner_detected: {
    title: 'Vulnerability Scanner',
    description: 'Automated tools scanning for vulnerabilities',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: false,
    defaultDuration: '24h',
    defaultSeverity: 'medium'
  },
  'manage-user': {
    title: 'User Manipulation',
    description: 'Creation or modification of user accounts',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: true,
    warningMessage: '⚠️ WARNING: It is recommended not to enable this rule without first making sure the WordPress administrator IPs are in the Whitelist.',
    defaultDuration: '1h',
    defaultSeverity: 'medium'
  },
  file_editor_used: {
    title: 'File Editor Usage',
    description: 'Use of the WordPress file/theme editor',
    defaultThreshold: 1,
    canAutoBlock: true,
    requiresWarning: true,
    warningMessage: '⚠️ WARNING: It is recommended not to enable this rule without first making sure the WordPress administrator IPs are in the Whitelist.',
    defaultDuration: '1h',
    defaultSeverity: 'medium'
  }
};

export const ALERT_TYPE_INFO: Record<AlertTypeMitigation, AlertTypeMetadata> = new Proxy({} as Record<AlertTypeMitigation, AlertTypeMetadata>, {
  get(_t, key: string | symbol) {
    const source = isEn() ? ALERT_TYPE_INFO_EN : ALERT_TYPE_INFO_ES;
    return (source as any)[key];
  },
  has(_t, key: string | symbol) {
    const source = isEn() ? ALERT_TYPE_INFO_EN : ALERT_TYPE_INFO_ES;
    return key in (source as any);
  },
  ownKeys() {
    const source = isEn() ? ALERT_TYPE_INFO_EN : ALERT_TYPE_INFO_ES;
    return Reflect.ownKeys(source as any);
  },
  getOwnPropertyDescriptor(_t, key: string | symbol) {
    const source = isEn() ? ALERT_TYPE_INFO_EN : ALERT_TYPE_INFO_ES;
    return Reflect.getOwnPropertyDescriptor(source as any, key);
  }
});

const DURATION_OPTIONS_ES: { value: BlockDuration; label: string; minutes: number | null }[] = [
  { value: '15min', label: '15 minutos', minutes: 15 },
  { value: '30min', label: '30 minutos', minutes: 30 },
  { value: '1h', label: '1 hora', minutes: 60 },
  { value: '6h', label: '6 horas', minutes: 360 },
  { value: '24h', label: '24 horas', minutes: 1440 },
  { value: '7days', label: '7 días', minutes: 10080 },
  { value: '30days', label: '30 días', minutes: 43200 },
  { value: 'permanent', label: 'Permanente', minutes: null },
  { value: 'custom', label: 'Personalizado', minutes: null }
];

const DURATION_OPTIONS_EN: { value: BlockDuration; label: string; minutes: number | null }[] = [
  { value: '15min', label: '15 minutes', minutes: 15 },
  { value: '30min', label: '30 minutes', minutes: 30 },
  { value: '1h', label: '1 hour', minutes: 60 },
  { value: '6h', label: '6 hours', minutes: 360 },
  { value: '24h', label: '24 hours', minutes: 1440 },
  { value: '7days', label: '7 days', minutes: 10080 },
  { value: '30days', label: '30 days', minutes: 43200 },
  { value: 'permanent', label: 'Permanent', minutes: null },
  { value: 'custom', label: 'Custom', minutes: null }
];

// Proxy that returns the localized options array when read. Keeps the import
// shape as a const array so consumers can continue to call .map / .find on it.
export const DURATION_OPTIONS: { value: BlockDuration; label: string; minutes: number | null }[] = new Proxy(
  [] as { value: BlockDuration; label: string; minutes: number | null }[],
  {
    get(_t, key: string | symbol) {
      const source = isEn() ? DURATION_OPTIONS_EN : DURATION_OPTIONS_ES;
      return (source as any)[key];
    },
    has(_t, key: string | symbol) {
      const source = isEn() ? DURATION_OPTIONS_EN : DURATION_OPTIONS_ES;
      return key in (source as any);
    },
    ownKeys() {
      const source = isEn() ? DURATION_OPTIONS_EN : DURATION_OPTIONS_ES;
      return Reflect.ownKeys(source as any);
    },
    getOwnPropertyDescriptor(_t, key: string | symbol) {
      const source = isEn() ? DURATION_OPTIONS_EN : DURATION_OPTIONS_ES;
      return Reflect.getOwnPropertyDescriptor(source as any, key);
    }
  }
);

// Helper function to format minutes to readable text
export function formatMinutesToReadable(minutes: number): string {
  const en = isEn();
  if (minutes < 60) {
    if (en) return `${minutes} minute${minutes !== 1 ? 's' : ''}`;
    return `${minutes} minuto${minutes !== 1 ? 's' : ''}`;
  } else if (minutes < 1440) {
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    if (remainingMinutes === 0) {
      if (en) return `${hours} hour${hours !== 1 ? 's' : ''}`;
      return `${hours} hora${hours !== 1 ? 's' : ''}`;
    }
    return `${hours}h ${remainingMinutes}min`;
  } else if (minutes < 10080) {
    const days = Math.floor(minutes / 1440);
    const remainingHours = Math.floor((minutes % 1440) / 60);
    if (remainingHours === 0) {
      if (en) return `${days} day${days !== 1 ? 's' : ''}`;
      return `${days} día${days !== 1 ? 's' : ''}`;
    }
    return `${days}d ${remainingHours}h`;
  } else {
    const weeks = Math.floor(minutes / 10080);
    const remainingDays = Math.floor((minutes % 10080) / 1440);
    if (remainingDays === 0) {
      if (en) return `${weeks} week${weeks !== 1 ? 's' : ''}`;
      return `${weeks} semana${weeks !== 1 ? 's' : ''}`;
    }
    if (en) return `${weeks}w ${remainingDays}d`;
    return `${weeks}sem ${remainingDays}d`;
  }
}

const PREDEFINED_POLICIES_ES: Record<MitigationPolicy, MitigationPolicyConfig> = {
  conservative: {
    name: 'Conservador',
    description: 'Para sitios con poco tráfico o donde no quieres arriesgar falsos positivos. Umbrales altos, duraciones cortas. Ideal si acabas de instalar el plugin y quieres ir probando sin riesgo.',
    configs: {
      brute_force: { enabled: true, threshold: 10, duration: '15min', minSeverity: 'high' },
      brute_force_breach: { enabled: true, threshold: 1, duration: '1h', minSeverity: 'critical' },
      php_file_uploaded: { enabled: true, threshold: 2, duration: '1h', minSeverity: 'critical' },
      suspicious_query: { enabled: false, threshold: 10, duration: '15min', minSeverity: 'high' },
      scanner_detected: { enabled: false, threshold: 5, duration: '30min', minSeverity: 'high' },
      'manage-user': { enabled: false, threshold: 3, duration: '15min', minSeverity: 'high' },
      file_editor_used: { enabled: false, threshold: 3, duration: '15min', minSeverity: 'high' }
    }
  },
  recommended: {
    name: 'Recomendado',
    description: 'Equilibrio ideal entre seguridad y usabilidad. Bloquea las amenazas más comunes con umbrales razonables. Perfecto para la mayoría de sitios WordPress en producción.',
    configs: {
      brute_force: { enabled: true, threshold: 5, duration: '1h', minSeverity: 'medium' },
      brute_force_breach: { enabled: true, threshold: 1, duration: '24h', minSeverity: 'critical' },
      php_file_uploaded: { enabled: true, threshold: 1, duration: '7days', minSeverity: 'critical' },
      suspicious_query: { enabled: true, threshold: 3, duration: '6h', minSeverity: 'medium' },
      scanner_detected: { enabled: true, threshold: 2, duration: '24h', minSeverity: 'medium' },
      'manage-user': { enabled: false, threshold: 1, duration: '1h', minSeverity: 'medium' },
      file_editor_used: { enabled: false, threshold: 2, duration: '1h', minSeverity: 'medium' }
    }
  },
  strict: {
    name: 'Estricto',
    description: 'Para sitios que reciben muchos ataques. Umbrales bajos y bloqueos largos. Activa todas las reglas incluyendo manipulación de usuarios y editor de archivos. Asegúrate de tener las IPs de administradores en whitelist.',
    configs: {
      brute_force: { enabled: true, threshold: 3, duration: '24h', minSeverity: 'medium' },
      brute_force_breach: { enabled: true, threshold: 1, duration: '7days', minSeverity: 'critical' },
      php_file_uploaded: { enabled: true, threshold: 1, duration: 'permanent', minSeverity: 'critical' },
      suspicious_query: { enabled: true, threshold: 2, duration: '24h', minSeverity: 'medium' },
      scanner_detected: { enabled: true, threshold: 1, duration: '30days', minSeverity: 'medium' },
      'manage-user': { enabled: true, threshold: 1, duration: '24h', minSeverity: 'high' },
      file_editor_used: { enabled: true, threshold: 1, duration: '24h', minSeverity: 'high' }
    }
  },
  ecommerce: {
    name: 'Ecommerce',
    description: 'Optimizado para tiendas online (WooCommerce, etc.). Protege contra inyecciones SQL y fuerza bruta sin interferir con el registro de clientes ni los procesos de pago. No bloquea manipulación de usuarios para permitir auto-registros.',
    configs: {
      brute_force: { enabled: true, threshold: 5, duration: '1h', minSeverity: 'medium' },
      brute_force_breach: { enabled: true, threshold: 1, duration: '24h', minSeverity: 'critical' },
      php_file_uploaded: { enabled: true, threshold: 1, duration: '7days', minSeverity: 'critical' },
      suspicious_query: { enabled: true, threshold: 3, duration: '6h', minSeverity: 'high' },
      scanner_detected: { enabled: true, threshold: 2, duration: '24h', minSeverity: 'medium' },
      'manage-user': { enabled: false, threshold: 5, duration: '30min', minSeverity: 'critical' },
      file_editor_used: { enabled: false, threshold: 2, duration: '1h', minSeverity: 'medium' }
    }
  },
  agency: {
    name: 'Agencia Técnica',
    description: 'Para agencias que gestionan múltiples sitios de clientes. Permite más flexibilidad en la gestión de usuarios y uso del editor de archivos (habitual en mantenimiento), pero es estricto con inyecciones y escaneos.',
    configs: {
      brute_force: { enabled: true, threshold: 5, duration: '1h', minSeverity: 'medium' },
      brute_force_breach: { enabled: true, threshold: 1, duration: '24h', minSeverity: 'critical' },
      php_file_uploaded: { enabled: true, threshold: 1, duration: '7days', minSeverity: 'critical' },
      suspicious_query: { enabled: true, threshold: 3, duration: '6h', minSeverity: 'high' },
      scanner_detected: { enabled: true, threshold: 1, duration: '24h', minSeverity: 'medium' },
      'manage-user': { enabled: false, threshold: 3, duration: '30min', minSeverity: 'high' },
      file_editor_used: { enabled: false, threshold: 5, duration: '15min', minSeverity: 'high' }
    }
  },
  staging: {
    name: 'Staging / Desarrollo',
    description: 'Para entornos de pruebas y desarrollo. Registra alertas pero apenas bloquea para no interrumpir el trabajo del equipo. Solo bloquea amenazas extremas como subidas PHP maliciosas o breaches confirmados.',
    configs: {
      brute_force: { enabled: false, threshold: 20, duration: '15min', minSeverity: 'critical' },
      brute_force_breach: { enabled: true, threshold: 1, duration: '1h', minSeverity: 'critical' },
      php_file_uploaded: { enabled: true, threshold: 1, duration: '1h', minSeverity: 'critical' },
      suspicious_query: { enabled: false, threshold: 10, duration: '15min', minSeverity: 'critical' },
      scanner_detected: { enabled: false, threshold: 10, duration: '15min', minSeverity: 'critical' },
      'manage-user': { enabled: false, threshold: 10, duration: '15min', minSeverity: 'critical' },
      file_editor_used: { enabled: false, threshold: 10, duration: '15min', minSeverity: 'critical' }
    }
  },
  custom: {
    name: 'Personalizada',
    description: 'Configura cada regla manualmente según tus necesidades específicas.',
    configs: {
      brute_force: { enabled: false, threshold: 5, duration: '1h', minSeverity: 'medium' },
      brute_force_breach: { enabled: false, threshold: 1, duration: '24h', minSeverity: 'critical' },
      php_file_uploaded: { enabled: false, threshold: 1, duration: '7days', minSeverity: 'critical' },
      suspicious_query: { enabled: false, threshold: 3, duration: '6h', minSeverity: 'high' },
      scanner_detected: { enabled: false, threshold: 1, duration: '24h', minSeverity: 'medium' },
      'manage-user': { enabled: false, threshold: 1, duration: '1h', minSeverity: 'medium' },
      file_editor_used: { enabled: false, threshold: 2, duration: '1h', minSeverity: 'medium' }
    }
  }
};

const PREDEFINED_POLICIES_EN: Record<MitigationPolicy, MitigationPolicyConfig> = {
  conservative: {
    name: 'Conservative',
    description: 'For low-traffic sites or places where you can\'t risk false positives. High thresholds, short durations. Ideal if you just installed the plugin and want to try it without risk.',
    configs: PREDEFINED_POLICIES_ES.conservative.configs
  },
  recommended: {
    name: 'Recommended',
    description: 'The ideal balance between security and usability. Blocks the most common threats with reasonable thresholds. Perfect for most production WordPress sites.',
    configs: PREDEFINED_POLICIES_ES.recommended.configs
  },
  strict: {
    name: 'Strict',
    description: 'For sites receiving heavy attacks. Low thresholds and long blocks. Enables every rule including user manipulation and file editor. Make sure administrator IPs are on the whitelist.',
    configs: PREDEFINED_POLICIES_ES.strict.configs
  },
  ecommerce: {
    name: 'Ecommerce',
    description: 'Optimized for online stores (WooCommerce, etc.). Protects against SQL injection and brute force without interfering with customer registration or payment flows. User manipulation is not blocked so self-registration keeps working.',
    configs: PREDEFINED_POLICIES_ES.ecommerce.configs
  },
  agency: {
    name: 'Technical Agency',
    description: 'For agencies managing multiple client sites. Allows more flexibility around user management and file editor usage (common during maintenance) but stays strict on injections and scans.',
    configs: PREDEFINED_POLICIES_ES.agency.configs
  },
  staging: {
    name: 'Staging / Development',
    description: 'For test and development environments. Records alerts but barely blocks anything to avoid disrupting the team. Only blocks extreme threats such as malicious PHP uploads or confirmed breaches.',
    configs: PREDEFINED_POLICIES_ES.staging.configs
  },
  custom: {
    name: 'Custom',
    description: 'Configure each rule manually according to your specific needs.',
    configs: PREDEFINED_POLICIES_ES.custom.configs
  }
};

export const PREDEFINED_POLICIES: Record<MitigationPolicy, MitigationPolicyConfig> = new Proxy({} as Record<MitigationPolicy, MitigationPolicyConfig>, {
  get(_t, key: string | symbol) {
    const source = isEn() ? PREDEFINED_POLICIES_EN : PREDEFINED_POLICIES_ES;
    return (source as any)[key];
  },
  has(_t, key: string | symbol) {
    const source = isEn() ? PREDEFINED_POLICIES_EN : PREDEFINED_POLICIES_ES;
    return key in (source as any);
  },
  ownKeys() {
    const source = isEn() ? PREDEFINED_POLICIES_EN : PREDEFINED_POLICIES_ES;
    return Reflect.ownKeys(source as any);
  },
  getOwnPropertyDescriptor(_t, key: string | symbol) {
    const source = isEn() ? PREDEFINED_POLICIES_EN : PREDEFINED_POLICIES_ES;
    return Reflect.getOwnPropertyDescriptor(source as any, key);
  }
});

/** Panel setting sent to plugin >= 1.4.7 as push_rules.ip_trust (site_configurations.ip_trust). */
export interface IpTrustSetting {
  cloudflare: 'auto' | 'on' | 'off';
  proxies: string[];
}

/** site_configurations.cloudflare_detection, computed by the heartbeat. */
export interface CloudflareDetection {
  behind: boolean;
  method: 'plugin' | 'alerts_heuristic';
  share: number | null;
  sample: number;
  checked_at: string;
  /** Heuristic mark kept (since confirmed_at) while recent windows are too small to decide; share/sample are the current window's. */
  held?: true;
  confirmed_at?: string;
}

/** site_configurations.plugin_ip_resolution, as reported by plugin >= 1.4.7. */
export interface PluginIpResolution {
  mode: IpTrustSetting['cloudflare'];
  behind_cloudflare: boolean;
  cf_share: number | null;
  sample: number;
  ip_trust_revision: number | null;
  received_at?: string;
}

/** site_configurations.last_rules_push, written by push-mitigation (display only). */
export interface LastRulesPush {
  pushed_at: string;
  success: boolean;
  applied: boolean;
  plugin_version: string | null;
  ip_trust_status: string | null;
  ip_trust_applied_revision: number | null;
  rules_count: number;
}

export interface IpTrustState {
  setting: IpTrustSetting | null;
  detection: CloudflareDetection | null;
  resolution: PluginIpResolution | null;
  lastPush: LastRulesPush | null;
}
