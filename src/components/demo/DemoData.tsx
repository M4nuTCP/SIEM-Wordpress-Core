/** Última versión del plugin SIEM WordPress en la demo — sirve para el badge "actualización disponible". */
export const DEMO_LATEST_PLUGIN_VERSION = '1.5.2';

export interface DemoDomain {
  id: string;
  domain: string;
  name: string;
  environment: 'production' | 'staging';
  status: 'active' | 'pending' | 'inactive';
  alertsCount: number;
  criticalAlerts: number;
  /** Sitio de DEMO_ALERTS/DEMO_SITES (src/data/demoData.ts) al que mapea
   *  este dominio; null si aún no está emparejado (sin alertas). */
  siteId: string | null;
  /** Cliente al que pertenece el dominio (columna "Cliente" de la vista lista). */
  client: string;
  /** Versión del plugin instalada; null cuando el dominio aún está pendiente de emparejar. */
  pluginVersion: string | null;
  /** Fecha de alta (ISO) para la columna "Fecha de creación". */
  createdAt: string;
  /** Minutos desde el último heartbeat; null si nunca ha reportado. */
  lastHeartbeatMinutesAgo: number | null;
  heartbeatStatus: 'active' | 'warning' | 'critical' | 'never';
  /** Captura estática de la web (mock) mostrada en la vista de tarjetas. */
  preview: string | null;
}

// Lista canónica de dominios demo. La consumen el sidebar, la página de Gestión de
// Dominios y el detalle por dominio, para que todo el recorrido muestre lo mismo.
export const demoDomains: DemoDomain[] = [
  {
    id: '1',
    domain: 'agency.example',
    name: 'Creative Agency',
    environment: 'production',
    status: 'active',
    alertsCount: 5,
    criticalAlerts: 2,
    siteId: 'site-1',
    client: 'Creative Agency Ltd',
    pluginVersion: '1.5.2',
    createdAt: '2025-11-03T09:12:00Z',
    lastHeartbeatMinutesAgo: 2,
    heartbeatStatus: 'active',
    preview: '/demo/previews/agency.svg',
  },
  {
    id: '2',
    domain: 'shop.example',
    name: 'Online Shop',
    environment: 'production',
    status: 'active',
    alertsCount: 4,
    criticalAlerts: 2,
    siteId: 'site-3',
    client: 'Online Shop Ltd',
    pluginVersion: '1.4.0',
    createdAt: '2026-01-15T16:40:00Z',
    lastHeartbeatMinutesAgo: 4,
    heartbeatStatus: 'active',
    preview: '/demo/previews/shop.svg',
  },
  {
    id: '3',
    domain: 'company.example',
    name: 'Company Site',
    environment: 'production',
    status: 'active',
    alertsCount: 2,
    criticalAlerts: 0,
    siteId: 'site-4',
    client: 'Company Site',
    pluginVersion: '1.5.2',
    createdAt: '2025-09-01T08:00:00Z',
    lastHeartbeatMinutesAgo: 1,
    heartbeatStatus: 'active',
    preview: '/demo/previews/company.svg',
  },
  {
    id: '4',
    domain: 'blog.example',
    name: 'Corporate Blog',
    environment: 'production',
    status: 'active',
    alertsCount: 4,
    criticalAlerts: 0,
    siteId: 'site-2',
    client: 'Publishing Group',
    pluginVersion: '1.3.0',
    createdAt: '2026-02-20T11:25:00Z',
    lastHeartbeatMinutesAgo: 47,
    heartbeatStatus: 'warning',
    preview: '/demo/previews/blog.svg',
  },
  {
    id: '5',
    domain: 'promo.example',
    name: 'Promo Landing',
    environment: 'production',
    status: 'pending',
    alertsCount: 0,
    criticalAlerts: 0,
    siteId: null,
    client: 'Marketing',
    pluginVersion: null,
    createdAt: '2026-06-28T10:05:00Z',
    lastHeartbeatMinutesAgo: null,
    heartbeatStatus: 'never',
    preview: '/demo/previews/promo.svg',
  },
];

export const demoAnalysts = [
  {
    user_id: 'demo-analyst-1',
    email: 'alex@agency.example',
    full_name: 'Alex Morgan',
    username: 'alex',
  },
  {
    user_id: 'demo-analyst-2',
    email: 'sam@agency.example',
    full_name: 'Sam Rivera',
    username: 'sam',
  },
];
