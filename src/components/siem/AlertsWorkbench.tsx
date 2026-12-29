import { groupStatusMessageKey, type GroupStatus } from '@/utils/groupStatusResult';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Warning as AlertTriangle, CheckCircle, Clock, Shield, ArrowsClockwise as RefreshCw } from '@phosphor-icons/react';
import { AlertDrawer } from '@/components/AlertDrawer';
import { AlertsFiltersBar } from '@/components/siem/AlertsFiltersBar';
import { CreateGroupDialog } from '@/components/siem/CreateGroupDialog';
import { AlertTableRow } from '@/components/siem/workbench/AlertTableRow';
import { AlertGroupTableRow } from '@/components/siem/workbench/AlertGroupTableRow';
import { AlertsBulkBar } from '@/components/siem/workbench/AlertsBulkBar';
import { AlertsPageSizeBar, AlertsPaginationNav } from '@/components/siem/workbench/AlertsPagination';
import { useAlertTabs, AlertTabKey, TAB_STATUS } from '@/hooks/useAlertTabs';
import { UseCanonicalAlertsReturn, ManualGroup, AlertsPageOpts, mapDatabaseToCanonicalAlert } from '@/hooks/useCanonicalAlerts';
import { useSIEMAdvancedMode } from '@/hooks/useSIEMAdvancedMode';
import { useLanguage } from '@/contexts/LanguageContext';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { AlertWithMeta, AlertFilters } from '@/types/canonical-alerts';
import { ALL_EVENT_TYPES } from '@/data/alertCatalog';
import { LoadingSpinner } from '@/components/ui/loading-spinner';

export interface AlertsWorkbenchProps {
  /** El objeto completo de useCanonicalAlerts de la página (global o por sitio). */
  data: UseCanonicalAlertsReturn;
  /** Vista por dominio: se pasa al drawer y al alert virtual de los grupos. */
  siteId?: string;
  siteDomain?: string;
  /** Columna de dominio (solo la vista SIEM global multi-sitio). */
  showDomainColumn?: boolean;
  /** Opciones del filtro de dominio de AlertsFiltersBar (solo SIEM global). */
  domains?: { id: string; name: string; domain: string }[];
  /** Filtros controlados por la página; el fetch de la lista lo hace el
   *  workbench (paginado por pestaña contra el servidor). */
  filters: AlertFilters;
  onFiltersChange: (filters: AlertFilters) => void;
  onFiltersReset: () => void;
  /** Refresco de métricas propio de la página tras acciones (además del del hook). */
  onMetricsShouldRefresh?: () => void;
  /** Deep-link ?alert=<uuid>: abre el drawer de esa alerta y avisa al terminar. */
  focusAlertId?: string | null;
  onFocusHandled?: () => void;
}

// Banco de trabajo de alertas del SIEM: pestañas por estado con paginación
// server-side (la pestaña activa pide su página a get_siem_alerts_page y las
// demás solo su total), grupos manuales fijos al principio de cada pestaña,
// selección masiva, drawer de gestión y diálogos. Compartido por la página
// SIEM global y la vista por dominio.
export function AlertsWorkbench({
  data,
  siteId,
  siteDomain,
  showDomainColumn = false,
  domains,
  filters,
  onFiltersChange,
  onFiltersReset,
  onMetricsShouldRefresh,
  focusAlertId,
  onFocusHandled,
}: AlertsWorkbenchProps) {
  const { t } = useLanguage();
  const { toast } = useToast();
  const { advancedMode } = useSIEMAdvancedMode();
  const readonlyMode = !advancedMode;

  const {
    alerts,
    alertsTotal,
    loading,
    error,
    manualGroups,
    fetchAlerts,
    countAlerts,
    fetchAlertUuids,
    fetchManualGroups,
    scheduleMetricsRefresh,
    markAlertsRead,
    acknowledgeAlert,
    resolveAlert,
    reopenAlert,
    deleteAlert,
    deleteAlerts,
    createManualGroup,
    acknowledgeManualGroup,
    resolveManualGroup,
    reopenManualGroup,
    deleteManualGroup,
    ungroupManualGroup,
    refresh,
  } = data;

  // Particionado de GRUPOS por estado + page-state por pestaña. Las alertas ya
  // llegan del servidor particionadas (statuses de la pestaña activa).
  const {
    unresolvedGroups,
    inProgressGroups,
    resolvedGroups,
    pages,
    setPage,
    itemsPerPage,
    handleItemsPerPageChange,
    resetPages,
  } = useAlertTabs({ manualGroups });

  const [activeTab, setActiveTab] = useState<AlertTabKey>('unresolved');
  // Totales server-side por pestaña (los no activos vienen de countAlerts;
  // null = contador no disponible, se muestra un guion).
  const [tabTotals, setTabTotals] = useState<Partial<Record<AlertTabKey, number | null>>>({});
  const [readTotals, setReadTotals] = useState<{ all: number | null; unread: number | null; read: number | null }>({ all: null, unread: null, read: null });
  const [readonlyFilter, setReadonlyFilter] = useState<'all' | 'unread' | 'read'>('all');

  // Estado local del banco de trabajo
  const [selectedAlerts, setSelectedAlerts] = useState<Set<string>>(new Set());
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [isProcessingBulk, setIsProcessingBulk] = useState(false);
  const [isGroupDialogOpen, setIsGroupDialogOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteMode, setDeleteMode] = useState<'selected' | 'all'>('selected');
  const [selectedAlert, setSelectedAlert] = useState<AlertWithMeta | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  const eventTypes = useMemo(() => ALL_EVENT_TYPES as unknown as string[], []);

  // Spinner solo en la PRIMERA carga (el gate vive aquí y no en las páginas:
  // si el padre desmonta el workbench mientras loading, nadie haría el fetch).
  const hasLoadedOnceRef = useRef(false);
  useEffect(() => {
    if (!loading) hasLoadedOnceRef.current = true;
  }, [loading]);

  // Última pestaña cuyo fetch se lanzó: evita que el total/clamp de la
  // pestaña anterior se atribuya a la nueva antes de que responda su fetch.
  const lastFetchedTabRef = useRef<AlertTabKey>('unresolved');
  // Secuencia de rondas de contadores: descarta respuestas obsoletas.
  const countsSeqRef = useRef(0);

  const pageSize = itemsPerPage;

  const groupsByTab: Record<AlertTabKey, ManualGroup[]> = {
    unresolved: unresolvedGroups,
    inProgress: inProgressGroups,
    resolved: resolvedGroups,
  };

  // Intersección pestaña ∩ filtro de estado de la barra
  const tabStatuses = useCallback((tab: AlertTabKey): AlertsPageOpts['statuses'] => {
    const status = TAB_STATUS[tab];
    if (filters.status?.length) {
      return filters.status.includes(status) ? [status] : [];
    }
    return [status];
  }, [filters.status]);

  // ------- fetch orquestado por el workbench -------
  const fetchActivePage = useCallback(() => {
    if (readonlyMode) {
      return fetchAlerts(filters, {
        read: readonlyFilter === 'all' ? null : readonlyFilter === 'read',
        limit: pageSize,
        offset: (pages.unresolved - 1) * pageSize,
      });
    }
    lastFetchedTabRef.current = activeTab;
    return fetchAlerts(filters, {
      statuses: tabStatuses(activeTab),
      limit: pageSize,
      offset: (pages[activeTab] - 1) * pageSize,
    });
  }, [readonlyMode, readonlyFilter, filters, pageSize, pages, activeTab, tabStatuses, fetchAlerts]);

  const refreshInactiveTotals = useCallback(() => {
    const seq = ++countsSeqRef.current;
    const fresh = () => seq === countsSeqRef.current;
    if (readonlyMode) {
      countAlerts(filters, { read: null }).then(v => fresh() && setReadTotals(p => ({ ...p, all: v })));
      countAlerts(filters, { read: false }).then(v => fresh() && setReadTotals(p => ({ ...p, unread: v })));
      countAlerts(filters, { read: true }).then(v => fresh() && setReadTotals(p => ({ ...p, read: v })));
      return;
    }
    (['unresolved', 'inProgress', 'resolved'] as AlertTabKey[]).forEach(tab => {
      if (tab === activeTab) return;
      countAlerts(filters, { statuses: tabStatuses(tab) }).then(v =>
        fresh() && setTabTotals(p => ({ ...p, [tab]: v }))
      );
    });
  }, [readonlyMode, filters, activeTab, tabStatuses, countAlerts]);

  // Página activa: refetch cuando cambian filtros, pestaña, página o tamaño.
  useEffect(() => {
    fetchActivePage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, activeTab, pages, itemsPerPage, readonlyMode, readonlyFilter]);

  // Grupos + contadores de pestañas no activas: solo en cambios de filtros/modo.
  useEffect(() => {
    fetchManualGroups();
    refreshInactiveTotals();
    resetPages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, readonlyMode]);

  // El total de la pestaña activa es el del último fetch de lista — solo
  // cuando ese fetch era de ESTA pestaña y ya terminó (evita atribuir a la
  // pestaña nueva el total de la anterior durante el cambio).
  useEffect(() => {
    if (!readonlyMode && !loading && lastFetchedTabRef.current === activeTab) {
      setTabTotals(p => ({ ...p, [activeTab]: alertsTotal }));
    }
  }, [alertsTotal, activeTab, readonlyMode, loading]);

  // Clamp: si una mutación vació la página actual, retrocede a la última.
  // Solo con el total fresco de la propia pestaña (ver lastFetchedTabRef).
  useEffect(() => {
    if (loading || error) return;
    if (!readonlyMode && lastFetchedTabRef.current !== activeTab) return;
    const totalPages = Math.max(1, Math.ceil(alertsTotal / pageSize));
    const tabKey = readonlyMode ? 'unresolved' : activeTab;
    if (pages[tabKey] > totalPages) {
      setPage(tabKey, totalPages);
    }
  }, [alertsTotal, pageSize, pages, activeTab, readonlyMode, loading, error, setPage]);

  // Tras cualquier mutación que cambie pertenencia de listas (estado, borrado,
  // agrupación): recargar la página activa y los contadores.
  const afterListMutation = useCallback(() => {
    fetchActivePage();
    refreshInactiveTotals();
  }, [fetchActivePage, refreshInactiveTotals]);

  // ------- lectura / vista -------
  const markReadOnOpen = async (alert: AlertWithMeta): Promise<boolean> => {
    if (alert.read_at) return false;
    // markAlertsRead parchea read_at en lista y grupos locales: sin refresh.
    const result = await markAlertsRead([alert.event_uuid]);
    return result.success;
  };

  const handleOpenDrawer = (alert: AlertWithMeta) => {
    setSelectedAlert(alert);
    setIsDrawerOpen(true);
    markReadOnOpen(alert).catch(() => { /* already logged inside markAlertsRead */ });
  };
  const handleCloseDrawer = () => {
    setIsDrawerOpen(false);
    setSelectedAlert(null);
  };

  const toggleSeenAlert = async (alertId: string) => {
    const alert = alerts.find(a => a.event_uuid === alertId);
    if (!alert || alert.read_at) return;
    await markAlertsRead([alertId]);
    if (readonlyMode) {
      refreshInactiveTotals();
      // Con el filtro No-leídas el servidor decide la pertenencia: refetch
      // para que la alerta recién leída salga de la lista.
      if (readonlyFilter !== 'all') fetchActivePage();
    }
  };

  const markAllAlertsAsRead = async () => {
    // La lista local es solo una página del servidor: los uuids no leídos
    // que cumplen los filtros se piden aparte (hasta 1000).
    const serverUnreadIds = await fetchAlertUuids(filters, { read: false });
    const groupedUnreadIds = manualGroups.flatMap(group =>
      group.alerts.filter(alert => !alert.read_at).map(alert => alert.event_uuid)
    );
    const unreadIds = Array.from(new Set([...serverUnreadIds, ...groupedUnreadIds]));
    if (unreadIds.length === 0) {
      toast({ title: t('common.info'), description: t('siem_p.all_read') });
      return;
    }
    const result = await markAlertsRead(unreadIds);
    if (result.success) {
      toast({ title: t('siem.toast.all_read'), description: t('siem_p.marked_read') });
      if (readonlyMode) {
        refreshInactiveTotals();
        if (readonlyFilter !== 'all') fetchActivePage();
      }
    }
  };

  const groupHasUnreadAlerts = (group: ManualGroup) =>
    group.alerts.some(alert => !alert.read_at);

  // Deep-link ?alert=<uuid>: abrir el drawer cuando la página lo pida
  const handledFocusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusAlertId) return;
    if (handledFocusRef.current === focusAlertId) return;
    if (loading) return;

    let cancelled = false;
    handledFocusRef.current = focusAlertId;

    const openLinkedAlert = async () => {
      const found = alerts.find(
        (a) => a?.event_uuid === focusAlertId || a?.id === focusAlertId
      );

      if (found) {
        if (!cancelled) {
          setSelectedAlert(found);
          setIsDrawerOpen(true);
          await markReadOnOpen(found);
        }
      } else {
        const { data: row } = await supabase
          .from('alerts')
          .select('*')
          .eq('event_uuid', focusAlertId)
          .maybeSingle();

        if (!cancelled && row) {
          const mapped = mapDatabaseToCanonicalAlert(row);
          setSelectedAlert(mapped);
          setIsDrawerOpen(true);
          await markReadOnOpen(mapped);
        } else if (!cancelled) {
          toast({
            title: t('siem_p.alert_not_found_title'),
            description: t('siem_p.alert_not_found_desc'),
            variant: 'destructive'
          });
        }
      }

      if (!cancelled) {
        onFocusHandled?.();
      }
    };

    openLinkedAlert();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusAlertId, alerts, loading]);

  // ------- acciones individuales -------
  // La lista de la pestaña activa viene del servidor: al cambiar el estado de
  // una alerta hay que recargar su página (la alerta sale de la pestaña) y
  // los contadores; grupos solo si la alerta era miembro.
  const afterIndividualAlertAction = (alertId: string) => {
    if (!alerts.some(a => a.event_uuid === alertId)) {
      fetchManualGroups();
    }
    afterListMutation();
    scheduleMetricsRefresh();
    onMetricsShouldRefresh?.();
  };

  const handleAcknowledgeAlert = async (alertId: string) => {
    const result = await acknowledgeAlert(alertId);
    if (result.success) {
      toast({ title: t('siem_p.alert_ack'), description: t('siem_p.alert_ack_desc') });
      afterIndividualAlertAction(alertId);
    } else {
      toast({ title: t('common.error'), description: result.error || t('siem_p.alert_ack_error'), variant: "destructive" });
    }
  };
  const handleResolveAlert = async (alertId: string) => {
    const result = await resolveAlert(alertId);
    if (result.success) {
      toast({ title: t('siem_p.alert_resolved'), description: t('siem_p.alert_resolved_desc') });
      afterIndividualAlertAction(alertId);
    } else {
      toast({ title: t('common.error'), description: result.error || t('siem_p.alert_resolve_error'), variant: "destructive" });
    }
  };
  const handleReopenAlert = async (alertId: string) => {
    const result = await reopenAlert(alertId);
    if (result.success) {
      toast({ title: t('siem_p.alert_reopened'), description: t('siem_p.alert_reopened_desc') });
      afterIndividualAlertAction(alertId);
    } else {
      toast({ title: t('common.error'), description: result.error || t('siem_p.alert_reopen_error'), variant: "destructive" });
    }
  };
  const handleStateChange = async (alertId: string, newState: 'acknowledged' | 'resolved' | 'open') => {
    if (newState === 'acknowledged') {
      await handleAcknowledgeAlert(alertId);
    } else if (newState === 'resolved') {
      await handleResolveAlert(alertId);
    } else if (newState === 'open') {
      await handleReopenAlert(alertId);
    }
  };

  // ------- selección y acciones masivas -------
  const handleSelectAll = (alertIds: string[], checked: boolean) => {
    if (checked) {
      setSelectedAlerts(new Set(alertIds));
    } else {
      setSelectedAlerts(new Set());
    }
  };
  const handleSelectAlert = (alertId: string, checked: boolean) => {
    const newSelected = new Set(selectedAlerts);
    if (checked) {
      newSelected.add(alertId);
    } else {
      newSelected.delete(alertId);
    }
    setSelectedAlerts(newSelected);
  };
  const clearSelection = () => setSelectedAlerts(new Set());
  const toggleSelectionMode = () => {
    setIsSelectionMode((current) => {
      if (current) {
        setSelectedAlerts(new Set());
      }
      return !current;
    });
  };

  const handleBulkStateChange = async (newState: 'acknowledged' | 'resolved' | 'open') => {
    if (selectedAlerts.size === 0) return;
    setIsProcessingBulk(true);
    let successCount = 0;
    let errorCount = 0;
    for (const alertId of Array.from(selectedAlerts)) {
      try {
        let result;
        if (newState === 'acknowledged') {
          result = await acknowledgeAlert(alertId);
        } else if (newState === 'resolved') {
          result = await resolveAlert(alertId, 'filter_bulk');
        } else if (newState === 'open') {
          result = await reopenAlert(alertId);
        }
        if (result?.success) {
          successCount++;
        } else {
          errorCount++;
        }
      } catch {
        errorCount++;
      }
    }
    setIsProcessingBulk(false);
    setSelectedAlerts(new Set());
    if (successCount > 0) {
      toast({
        title: t('siem_p.changes_applied'),
        description: t('siem_p.alerts_bulk_updated', { count: successCount })
      });
      // La selección puede incluir miembros de grupos: grupos + página activa
      // + contadores + métricas.
      fetchManualGroups();
      afterListMutation();
      scheduleMetricsRefresh();
      onMetricsShouldRefresh?.();
    } else if (errorCount > 0) {
      toast({ title: t('common.error'), description: t('siem_p.bulk_error'), variant: "destructive" });
    }
  };

  const handleDeleteSelected = () => {
    setDeleteMode('selected');
    setDeleteConfirmOpen(true);
  };
  const confirmDelete = async () => {
    setIsProcessingBulk(true);
    try {
      const alertIds = deleteMode === 'selected' ? Array.from(selectedAlerts) : alerts.map(a => a.id);
      const result = await deleteAlerts(alertIds);
      if (result.success) {
        toast({
          title: t('siem_p.alerts_deleted'),
          description: t('siem_p.alerts_deleted_desc', { count: alertIds.length })
        });
        if (deleteMode === 'selected') setSelectedAlerts(new Set());
        refresh();
        refreshInactiveTotals();
      } else {
        throw new Error(result.error || t('siem.error_delete_alerts'));
      }
    } catch (error: any) {
      toast({
        title: t('common.error'),
        description: error.message || t('siem.alerts_delete_error'),
        variant: "destructive"
      });
    } finally {
      setIsProcessingBulk(false);
      setDeleteConfirmOpen(false);
    }
  };

  // ------- grupos manuales -------
  const handleCreateGroup = async (name: string, description: string, color: string) => {
    if (selectedAlerts.size === 0) return;
    const alertIds = Array.from(selectedAlerts);
    const result = await createManualGroup(alertIds, name, description, color);
    if (result.success) {
      toast({ title: t('siem_p.group_created'), description: t('siem_p.group_created_desc', { name }) });
      setSelectedAlerts(new Set());
      setIsGroupDialogOpen(false);
      await fetchManualGroups();
      refresh();
      refreshInactiveTotals();
    } else {
      toast({ title: t('siem_p.group_create_error'), description: result.error, variant: 'destructive' });
    }
  };
  const handleGroupStatusChange = async (groupId: string, requested: GroupStatus) => {
    const action = { open: reopenManualGroup, acknowledged: acknowledgeManualGroup, resolved: resolveManualGroup }[requested];
    const result = await action(groupId);
    if (result.success === true) {
      toast({
        title: t(groupStatusMessageKey(result.status, requested)),
        description: result.status !== requested ? t('siem_p.group_follows_members_desc') : undefined,
      });
      afterListMutation();
      onMetricsShouldRefresh?.();
    } else {
      toast({ title: t('common.error'), description: result.error, variant: 'destructive' });
    }
    return result;
  };
  const handleAcknowledgeGroup = (groupId: string) => handleGroupStatusChange(groupId, 'acknowledged');
  const handleResolveGroup = (groupId: string) => handleGroupStatusChange(groupId, 'resolved');
  const handleReopenGroup = (groupId: string) => handleGroupStatusChange(groupId, 'open');
  const handleDeleteGroup = async (groupId: string) => {
    const result = await deleteManualGroup(groupId);
    if (result.success) {
      toast({ title: t('siem_p.group_deleted') });
      await fetchManualGroups();
      refresh();
      refreshInactiveTotals();
    } else {
      toast({ title: t('common.error'), description: result.error, variant: 'destructive' });
    }
  };
  const handleUngroupGroup = async (groupId: string) => {
    const result = await ungroupManualGroup(groupId);
    if (result.success) {
      toast({ title: t('siem_p.group_ungrouped'), description: t('siem_p.group_ungrouped_desc') });
      await fetchManualGroups();
      refresh();
      refreshInactiveTotals();
    } else {
      toast({ title: t('common.error'), description: result.error, variant: 'destructive' });
    }
  };

  // ------- tabla -------
  // La lista de alertas ya es la página del servidor de la pestaña activa;
  // los grupos de la pestaña van fijos delante (sin paginar: son pocos y así
  // la paginación de alertas es honesta).
  const renderAlertTable = (tabKey: AlertTabKey, tabGroups: ManualGroup[], total: number) => {
    // Cinturón client-side sobre la página del servidor: durante el cambio de
    // pestaña la lista aún es la de la pestaña anterior; filtrar por estado
    // (o por leído/no-leído en solo-lectura) evita mostrar filas ajenas.
    const visibleAlerts = readonlyMode
      ? (readonlyFilter === 'all' ? alerts : alerts.filter(a => (readonlyFilter === 'read') === !!a.read_at))
      : alerts.filter(a => a.status === TAB_STATUS[tabKey]);
    const currentPage = pages[tabKey];
    const setCurrentPage = (page: number) => setPage(tabKey, page);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    const rangeStart = total === 0 ? 0 : (currentPage - 1) * pageSize + 1;
    const rangeEnd = Math.min(currentPage * pageSize, total);

    const allAlertIds = [
      ...visibleAlerts.map(a => a.event_uuid),
      ...tabGroups.flatMap((g) => (g.alerts || []).map((a) => a.event_uuid)),
    ];
    const isAllSelected = allAlertIds.length > 0 && allAlertIds.every(id => selectedAlerts.has(id));

    return <div className="space-y-4">
        {isSelectionMode && (
          <AlertsBulkBar
            selectedCount={selectedAlerts.size}
            readonlyMode={readonlyMode}
            isProcessing={isProcessingBulk}
            onGroup={() => setIsGroupDialogOpen(true)}
            onBulkState={handleBulkStateChange}
            onDeleteSelected={handleDeleteSelected}
            onClear={clearSelection}
          />
        )}

        <AlertsPageSizeBar
          itemsPerPage={itemsPerPage}
          totalItems={total}
          rangeStart={rangeStart}
          rangeEnd={rangeEnd}
          onItemsPerPageChange={handleItemsPerPageChange}
        />

        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">
                  {isSelectionMode && (
                    <Checkbox checked={isAllSelected} onCheckedChange={checked => handleSelectAll(allAlertIds, checked as boolean)} aria-label={t('siem_p.select_all')} />
                  )}
                </TableHead>
                <TableHead>{t('siem_p.date_col')}</TableHead>
                {showDomainColumn && <TableHead>{t('siem_p.domain_col')}</TableHead>}
                <TableHead>{t('siem_p.type_col')}</TableHead>
                <TableHead>{t('siem_p.severity_col')}</TableHead>
                <TableHead>{t('siem_p.title_col')}</TableHead>
                {!readonlyMode && <TableHead>{t('siem_p.status_col')}</TableHead>}
                <TableHead>{t('siem_p.actions_col')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tabGroups.map((group) => (
                <AlertGroupTableRow
                  key={group.id}
                  group={group}
                  readonlyMode={readonlyMode}
                  selectionMode={isSelectionMode}
                  domainView={!showDomainColumn}
                  selectedAlerts={selectedAlerts}
                  onSelectGroupAlerts={(alertIds, checked) => {
                    const newSelected = new Set(selectedAlerts);
                    alertIds.forEach((id) => {
                      if (checked) newSelected.add(id);
                      else newSelected.delete(id);
                    });
                    setSelectedAlerts(newSelected);
                  }}
                  onAcknowledge={handleAcknowledgeGroup}
                  onResolve={handleResolveGroup}
                  onReopen={handleReopenGroup}
                  onDelete={handleDeleteGroup}
                  onOpenDrawer={(alert) => {
                    setSelectedAlert(alert);
                    setIsDrawerOpen(true);
                  }}
                  siteDomain={siteDomain}
                  siteId={siteId}
                />
              ))}
              {visibleAlerts.map((alert) => (
                <AlertTableRow
                  key={alert.id || alert.event_uuid}
                  alert={alert}
                  readonlyMode={readonlyMode}
                  selectionMode={isSelectionMode}
                  selected={selectedAlerts.has(alert.event_uuid)}
                  showDomainColumn={showDomainColumn}
                  onSelectChange={handleSelectAlert}
                  onStateChange={handleStateChange}
                  onOpenDrawer={handleOpenDrawer}
                  onToggleSeen={toggleSeenAlert}
                />
              ))}
            </TableBody>
          </Table>
        </div>

        <AlertsPaginationNav currentPage={currentPage} totalPages={totalPages} onPageChange={setCurrentPage} />
      </div>;
  };

  const formatTabCount = (total: number | null | undefined, groupsCount: number) =>
    total === null || total === undefined ? '–' : String(total + groupsCount);

  if (loading && !hasLoadedOnceRef.current) {
    return <LoadingSpinner message={t('siem_p.loading_alerts')} fullPage />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div>
            <h3 className="text-lg font-semibold text-foreground">
              {readonlyMode ? t('siem_p.security_log') : t('siem_p.alert_management')}
            </h3>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant={isSelectionMode ? "default" : "outline"}
            size="sm"
            onClick={toggleSelectionMode}
            className="shrink-0"
          >
            {isSelectionMode ? t('siem_p.cancel_selection') : t('siem_p.select_alerts')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={markAllAlertsAsRead}
            className="shrink-0"
          >
            <CheckCircle className="h-4 w-4 mr-2" />
            {t('siem_p.mark_all_read')}
          </Button>
        </div>
      </div>

      <AlertsFiltersBar
        filters={filters}
        onFiltersChange={onFiltersChange}
        onReset={onFiltersReset}
        eventTypes={eventTypes}
        domains={domains}
      />

      {error ? (
        // El RPC de la lista falló (p.ej. timeout 57014): se avisa, porque una
        // lista parcial (solo grupos) no se distingue de "no hay alertas".
        <Card className="border shadow-sm rounded-xl">
          <CardContent className="p-8 flex flex-col items-center gap-3 text-center">
            <AlertTriangle className="h-8 w-8 text-destructive" />
            <h4 className="font-semibold text-foreground">{t('siem_p.alerts_load_error_title')}</h4>
            <p className="text-sm text-muted-foreground max-w-md">{t('siem_p.alerts_load_error_desc')}</p>
            <Button variant="outline" size="sm" onClick={() => fetchActivePage()}>
              <RefreshCw className="h-4 w-4 mr-2" />
              {t('siem_p.retry')}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card className="border shadow-sm rounded-xl">
          <CardContent className="p-4 md:p-6">
            {readonlyMode ? (
              // Readonly mode: filter tabs for read/unread + chronological list
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <Button
                    variant={readonlyFilter === 'all' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => { setPage('unresolved', 1); setReadonlyFilter('all'); }}
                  >
                    {t('siem_p.all_tab')} ({formatTabCount(readTotals.all, manualGroups.length)})
                  </Button>
                  <Button
                    variant={readonlyFilter === 'unread' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => { setPage('unresolved', 1); setReadonlyFilter('unread'); }}
                  >
                    {t('siem_p.unread')} ({formatTabCount(readTotals.unread, manualGroups.filter(groupHasUnreadAlerts).length)})
                  </Button>
                  <Button
                    variant={readonlyFilter === 'read' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => { setPage('unresolved', 1); setReadonlyFilter('read'); }}
                  >
                    {t('siem_p.read')} ({formatTabCount(readTotals.read, manualGroups.filter(group => !groupHasUnreadAlerts(group)).length)})
                  </Button>
                </div>
                {(() => {
                  const filteredReadonlyGroups = readonlyFilter === 'all'
                    ? manualGroups
                    : readonlyFilter === 'unread'
                      ? manualGroups.filter(groupHasUnreadAlerts)
                      : manualGroups.filter(group => !groupHasUnreadAlerts(group));
                  return renderAlertTable('unresolved', filteredReadonlyGroups, alertsTotal);
                })()}
              </div>
            ) : (
              // Normal mode: status tabs (controladas — la pestaña activa pide
              // su página al servidor)
              <Tabs value={activeTab === 'inProgress' ? 'in-progress' : activeTab} onValueChange={(v) => {
                const tab = (v === 'in-progress' ? 'inProgress' : v) as AlertTabKey;
                setPage(tab, 1);
                setActiveTab(tab);
              }}>
                <TabsList className="grid w-full grid-cols-3 mb-2">
                  <TabsTrigger value="unresolved">
                    {t('siem_p.unresolved')} ({formatTabCount(tabTotals.unresolved, unresolvedGroups.length)})
                  </TabsTrigger>
                  <TabsTrigger value="in-progress">
                    {t('siem_p.in_progress')} ({formatTabCount(tabTotals.inProgress, inProgressGroups.length)})
                  </TabsTrigger>
                  <TabsTrigger value="resolved">
                    {t('siem_p.resolved')} ({formatTabCount(tabTotals.resolved, resolvedGroups.length)})
                  </TabsTrigger>
                </TabsList>

                {(['unresolved', 'inProgress', 'resolved'] as AlertTabKey[]).map((tab) => (
                  <TabsContent key={tab} value={tab === 'inProgress' ? 'in-progress' : tab} className="mt-4">
                    {tab === 'unresolved' && alertsTotal === 0 && unresolvedGroups.length === 0 && !loading ? <div className="text-center py-8 text-muted-foreground">
                        <Shield className="h-12 w-12 mx-auto mb-4 text-success" />
                        <h3 className="text-lg font-medium text-success mb-2">{t('siem_p.empty_unresolved_title')}</h3>
                        <p>{t('siem_p.empty_unresolved_desc')}</p>
                      </div>
                    : tab === 'inProgress' && alertsTotal === 0 && inProgressGroups.length === 0 && !loading ? <div className="text-center py-8 text-muted-foreground">
                        <Clock className="h-12 w-12 mx-auto mb-4 text-warning" />
                        <h3 className="text-lg font-medium mb-2">{t('siem_p.empty_inprogress_title')}</h3>
                        <p>{t('siem_p.empty_inprogress_desc')}</p>
                      </div>
                    : tab === 'resolved' && alertsTotal === 0 && resolvedGroups.length === 0 && !loading ? <div className="text-center py-8 text-muted-foreground">
                        <CheckCircle className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                        <h3 className="text-lg font-medium mb-2">{t('siem_p.empty_resolved_title')}</h3>
                        <p>{t('siem_p.empty_resolved_desc')}</p>
                      </div>
                    : renderAlertTable(tab, groupsByTab[tab], alertsTotal)}
                  </TabsContent>
                ))}
              </Tabs>
            )}
          </CardContent>
        </Card>
      )}

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('siem_p.confirm_delete')}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteMode === 'selected' ? t('siem_p.delete_selected_desc', { count: selectedAlerts.size }) : t('siem_p.delete_all_desc', { count: alerts.length })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isProcessingBulk}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} disabled={isProcessingBulk} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {isProcessingBulk ? t('siem_p.deleting') : t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Alert Drawer */}
      <AlertDrawer alert={selectedAlert} open={isDrawerOpen} onOpenChange={handleCloseDrawer} readonlyMode={readonlyMode} siteId={siteId} onStateChange={async (alertId, newState) => {
        const mappedState = (newState === 'ack' ? 'acknowledged' : newState) as 'acknowledged' | 'resolved' | 'open';
        // Los grupos manuales cambian de estado vía RPC con cascada a sus
        // miembros, nunca como una alerta individual.
        if (selectedAlert?.event_type === 'manual_group' && selectedAlert?.details?.group_id) {
          const groupId = selectedAlert.details.group_id as string;
          return handleGroupStatusChange(groupId, mappedState);
        } else {
          await handleStateChange(alertId, mappedState);
        }
        handleCloseDrawer();
      }} onDelete={async alertId => {
        // El drawer también puede mostrar un grupo (alert virtual): borrar el
        // grupo, no una alerta con su id.
        if (selectedAlert?.event_type === 'manual_group' && selectedAlert?.details?.group_id) {
          await handleDeleteGroup(selectedAlert.details.group_id as string);
        } else {
          const result = await deleteAlert(alertId);
          if (result.success) {
            toast({ title: t('siem_p.alert_deleted'), description: t('siem_p.alert_deleted_desc') });
            afterListMutation();
          } else {
            toast({ title: t('common.error'), description: result.error || t('siem_p.delete_error'), variant: "destructive" });
          }
        }
        handleCloseDrawer();
      }} onUngroup={handleUngroupGroup} />

      {/* Create Group Dialog */}
      <CreateGroupDialog
        open={isGroupDialogOpen}
        onOpenChange={setIsGroupDialogOpen}
        selectedCount={selectedAlerts.size}
        selectedAlerts={alerts.filter(alert => selectedAlerts.has(alert.event_uuid))}
        onConfirm={handleCreateGroup}
      />
    </div>
  );
}
