import { useMemo, useState, useCallback } from 'react';
import { ManualGroup } from '@/hooks/useCanonicalAlerts';

// Pestañas de estado del SIEM. 'all' (modo solo-lectura) no es una pestaña
// propia: reutiliza la página de 'unresolved'.
export type AlertTabKey = 'unresolved' | 'inProgress' | 'resolved';

export const TAB_STATUS: Record<AlertTabKey, 'open' | 'acknowledged' | 'resolved'> = {
  unresolved: 'open',
  inProgress: 'acknowledged',
  resolved: 'resolved',
};

export interface UseAlertTabsReturn {
  unresolvedGroups: ManualGroup[];
  inProgressGroups: ManualGroup[];
  resolvedGroups: ManualGroup[];
  pages: Record<AlertTabKey, number>;
  setPage: (tab: AlertTabKey, page: number) => void;
  itemsPerPage: number;
  /** Cambia el tamaño de página y resetea las tres pestañas a la página 1. */
  handleItemsPerPageChange: (value: string) => void;
  /** Vuelve a la página 1 en todas las pestañas (cambios de filtro). */
  resetPages: () => void;
}

// Particionado de los grupos manuales por estado + estado de paginación por
// pestaña. Las alertas sueltas ya llegan del servidor particionadas por la
// pestaña activa (paginación server-side), así que no se particionan aquí.
export function useAlertTabs(args: { manualGroups: ManualGroup[] }): UseAlertTabsReturn {
  const { manualGroups } = args;

  const [pages, setPages] = useState<Record<AlertTabKey, number>>({
    unresolved: 1,
    inProgress: 1,
    resolved: 1,
  });
  const [itemsPerPage, setItemsPerPage] = useState(25);

  const unresolvedGroups = useMemo(
    () => manualGroups.filter(group => group.status === 'open'),
    [manualGroups]
  );
  const inProgressGroups = useMemo(
    () => manualGroups.filter(group => group.status === 'acknowledged'),
    [manualGroups]
  );
  const resolvedGroups = useMemo(
    () => manualGroups.filter(group => group.status === 'resolved'),
    [manualGroups]
  );

  const setPage = useCallback((tab: AlertTabKey, page: number) => {
    setPages(prev => (prev[tab] === page ? prev : { ...prev, [tab]: page }));
  }, []);

  // Preserva la identidad si ya está todo en página 1: `pages` es dependencia
  // del effect de fetch del workbench y un objeto nuevo idéntico provocaría
  // un refetch duplicado en cada cambio de filtros.
  const resetPages = useCallback(() => {
    setPages(prev =>
      prev.unresolved === 1 && prev.inProgress === 1 && prev.resolved === 1
        ? prev
        : { unresolved: 1, inProgress: 1, resolved: 1 }
    );
  }, []);

  const handleItemsPerPageChange = useCallback((value: string) => {
    setItemsPerPage(parseInt(value));
    setPages(prev =>
      prev.unresolved === 1 && prev.inProgress === 1 && prev.resolved === 1
        ? prev
        : { unresolved: 1, inProgress: 1, resolved: 1 }
    );
  }, []);

  return {
    unresolvedGroups,
    inProgressGroups,
    resolvedGroups,
    pages,
    setPage,
    itemsPerPage,
    handleItemsPerPageChange,
    resetPages,
  };
}
