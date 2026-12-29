import React from 'react';
import { useCanonicalAlerts } from '@/hooks/useCanonicalAlerts';
import { AlertFilters } from '@/types/canonical-alerts';
import { AlertsWorkbench } from '@/components/siem/AlertsWorkbench';

interface DomainAlertsDashboardProps {
  siteId: string;
  siteDomain: string;
}

// Vista de alertas de un dominio: wrapper fino sobre el AlertsWorkbench
// compartido con la página SIEM. Tiene sus propios filtros guardados por sitio
// y sus propios estados de carga y error.
export function DomainAlertsDashboardEnhanced({
  siteId,
  siteDomain
}: DomainAlertsDashboardProps) {
  const canonical = useCanonicalAlerts(siteId, { autoFetch: false });

  // Load filters from localStorage on mount
  const [filters, setFilters] = React.useState<AlertFilters>(() => {
    const saved = localStorage.getItem(`domain-siem-filters-${siteId}`);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return {};
      }
    }
    return {};
  });

  // El fetch de alertas y grupos lo orquesta el AlertsWorkbench (paginado por
  // pestaña); este wrapper solo gobierna los filtros persistidos por sitio.
  const handleFiltersChange = (newFilters: AlertFilters) => {
    setFilters(newFilters);
    localStorage.setItem(`domain-siem-filters-${siteId}`, JSON.stringify(newFilters));
  };
  const handleResetFilters = () => {
    setFilters({});
    localStorage.removeItem(`domain-siem-filters-${siteId}`);
  };

  // El spinner de primera carga y los errores (tarjeta con Reintentar) los
  // gestiona el propio workbench.
  return (
    <div className="space-y-6">
      <AlertsWorkbench
        data={canonical}
        siteId={siteId}
        siteDomain={siteDomain}
        filters={filters}
        onFiltersChange={handleFiltersChange}
        onFiltersReset={handleResetFilters}
      />
    </div>
  );
}
