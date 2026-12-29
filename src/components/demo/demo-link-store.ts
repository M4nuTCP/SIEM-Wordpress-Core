// Estado del enlazado simulado de la demo: promo.example pasa de "pendiente"
// a "activa" cuando el visitante completa el mini-wizard (DemoLinkWizard).
//
// Es un store a nivel de módulo porque el wizard vive en /demo/domains y las
// páginas que reflejan el resultado (sidebar, detalle, riesgo) se montan y
// desmontan al navegar. No se persiste: cada carga completa de /demo arranca
// con promo.example pendiente.

import { DEMO_LATEST_PLUGIN_VERSION, type DemoDomain } from '@/components/demo/DemoData';

export const DEMO_LINKED_EVENT = 'demo-domain-linked';

/** Dominio que enlaza el mini-wizard: el único `pending` de demoDomains. */
export const LINKED_DOMAIN = 'promo.example';

export const demoLinkStore = { linked: false };

/** La conexión simulada ha terminado: avisa a las páginas montadas. */
export const markDemoLinked = () => {
  demoLinkStore.linked = true;
  window.dispatchEvent(new Event(DEMO_LINKED_EVENT));
};

/**
 * Superpone el resultado del enlazado sobre la lista canónica: promo.example
 * aparece activa, con el plugin al día y heartbeat al minuto. `siteId`
 * 'site-5' no existe en DEMO_ALERTS: 0 alertas, coherente con una web
 * recién conectada. `preview` sigue null (la card usa el favicon).
 */
export const applyDemoLink = (domains: DemoDomain[]): DemoDomain[] => {
  if (!demoLinkStore.linked) return domains;
  return domains.map((d) =>
    d.domain === LINKED_DOMAIN
      ? {
          ...d,
          status: 'active' as const,
          siteId: 'site-5',
          pluginVersion: DEMO_LATEST_PLUGIN_VERSION,
          lastHeartbeatMinutesAgo: 0,
          heartbeatStatus: 'active' as const,
        }
      : d,
  );
};
