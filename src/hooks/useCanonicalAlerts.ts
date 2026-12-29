import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { supabaseSilenceService } from '@/services/SupabaseSilenceService';
import { ALERT_RETENTION_DAYS } from '@/config/retention';
import { isRecoverableFetchError } from '@/utils/recoverableFetchError';
import { parseGroupStatusResult, type GroupStatusResult } from '@/utils/groupStatusResult';
import {
  AlertWithMeta, AlertFilters, AlertMetrics
} from '@/types/canonical-alerts';

const SYSTEM_EVENT_TYPES = ['ip_blocked', 'mitigation_triggered', 'ip_unblocked', 'auto_mitigation'];

export interface ManualGroup {
  id: string;
  name: string;
  description?: string;
  color: string;
  status: 'open' | 'acknowledged' | 'resolved';
  alert_count: number;
  open_count?: number;
  created_at: string;
  updated_at: string;
  acknowledged_at?: string;
  resolved_at?: string;
  site_id?: string;
  alerts: AlertWithMeta[];
}

/** Paginación server-side de la lista de alertas (por pestaña). */
export interface AlertsPageOpts {
  /** Estados de la pestaña activa; tiene prioridad sobre filters.status
   *  (el llamador calcula la intersección pestaña ∩ filtro). Un array vacío
   *  significa "intersección imposible": no se llama al RPC. */
  statuses?: ('open' | 'acknowledged' | 'resolved')[];
  limit?: number;
  offset?: number;
  /** Filtro leído/no-leído del modo solo-lectura (null = ambos). */
  read?: boolean | null;
}

export interface UseCanonicalAlertsReturn {
  alerts: AlertWithMeta[];
  /** Total real de alertas que cumplen los filtros (server-side), aunque la
   *  lista cargada esté acotada a ALERTS_WINDOW filas. */
  alertsTotal: number;
  loading: boolean;
  error: string | null;
  metrics: AlertMetrics | null;
  manualGroups: ManualGroup[];
  fetchAlerts: (filters?: AlertFilters, pageOpts?: AlertsPageOpts) => Promise<void>;
  /** Total de alertas para unos filtros/estados, sin tocar el estado de la
   *  lista (p_limit=1: solo lee total_count). null si la consulta falla. */
  countAlerts: (filters?: AlertFilters, opts?: { statuses?: AlertsPageOpts['statuses']; read?: boolean | null }) => Promise<number | null>;
  /** UUIDs (hasta 1000) de las alertas que cumplen filtros/estados/read, sin
   *  tocar el estado de la lista. Para acciones "sobre todas" (p.ej. marcar
   *  todo como leído) ahora que la lista es solo una página. */
  fetchAlertUuids: (filters?: AlertFilters, opts?: { statuses?: AlertsPageOpts['statuses']; read?: boolean | null }) => Promise<string[]>;
  /** Refetch de métricas con debounce, para acciones individuales que ya
   *  actualizan el estado local y no necesitan recargar lista + grupos. */
  scheduleMetricsRefresh: () => void;
  /** Marca alertas como leídas (RPC) y parchea read_at en la lista y en los
   *  grupos locales, sin recargar nada. */
  markAlertsRead: (eventUuids: string[]) => Promise<{ success: boolean; error?: string }>;
  fetchMetrics: () => Promise<AlertMetrics>;
  refresh: () => Promise<void>;
  acknowledgeAlert: (alertId: string) => Promise<{ success: boolean; error?: string }>;
  resolveAlert: (alertId: string, resolutionType?: 'manual' | 'filter_bulk') => Promise<{ success: boolean; error?: string }>;
  reopenAlert: (alertId: string) => Promise<{ success: boolean; error?: string }>;
  deleteAlert: (alertId: string) => Promise<{ success: boolean; error?: string }>;
  deleteAlerts: (alertIds: string[]) => Promise<{ success: boolean; error?: string }>;
  createManualGroup: (alertIds: string[], name: string, description?: string, color?: string) => Promise<{ success: boolean; error?: string; groupId?: string }>;
  fetchManualGroups: () => Promise<void>;
  updateManualGroup: (groupId: string, updates: Partial<ManualGroup>) => Promise<{ success: boolean; error?: string }>;
  deleteManualGroup: (groupId: string) => Promise<{ success: boolean; error?: string }>;
  ungroupManualGroup: (groupId: string) => Promise<{ success: boolean; error?: string }>;
  acknowledgeManualGroup: (groupId: string) => Promise<GroupStatusResult>;
  resolveManualGroup: (groupId: string) => Promise<GroupStatusResult>;
  reopenManualGroup: (groupId: string) => Promise<GroupStatusResult>;
}

// Map database record to AlertWithMeta type
export function mapDatabaseToCanonicalAlert(record: any, readMap?: Map<string, string>): AlertWithMeta {
  const metadata = record.metadata || {};
  const eventUuid = metadata.event_uuid || record.event_uuid;

  return {
    // From metadata (structured data from plugin)
    schema_version: metadata.schema_version || '1.0',
    event_version: metadata.event_version || '1.0',
    event_uuid: metadata.event_uuid || record.event_uuid,
    site_id: record.site_id,
    domain: metadata.domain || record.domain || '',
    event_type: record.event_type,
    severity: record.severity as any,
    occurred_at: metadata.occurred_at || record.occurred_at,
    detected_at: metadata.detected_at || record.detected_at,
    dedup_key: metadata.dedup_key || record.dedup_key,
    summary: record.summary,
    description: record.description || '',
    metrics: metadata.metrics || record.metrics || { count: 1, window_seconds: 0 },
    source: metadata.source || record.source || {},
    details: metadata.details || record.details || {},
    remediation: metadata.remediation || record.remediation || {
      summary: 'Review the alert',
      steps: ['Review the alert details'],
      action_url: undefined
    },
    ui: metadata.ui || record.ui || {
      group: 'General',
      icon: 'shield-alert',
      color: record.severity === 'critical' ? 'red' : 
             record.severity === 'high' ? 'orange' : 
             record.severity === 'medium' ? 'yellow' : 'blue'
    },
    trace: metadata.trace || record.trace || {},
    
    // From database record  
    created_at: record.created_at,
    last_seen_at: record.last_seen_at,
    id: record.event_uuid, // Use event_uuid as id for compatibility
    count: metadata.metrics?.count || record.metrics?.count || 1,
    status: record.status || 'open', // Read real status from database
    resolved_at: record.resolved_at,
    acknowledged_at: record.acknowledged_at,
    resolved_by: record.resolved_by,
    read_at: readMap?.get(eventUuid) ?? null,
  };
}

// Fetch the caller's read state for the given alert uuids. RLS restricts the
// result to auth.uid()'s own rows, so we don't need to filter by user_id here.
async function fetchAlertReadMap(eventUuids: string[]): Promise<Map<string, string>> {
  if (eventUuids.length === 0) return new Map();
  const { data, error } = await supabase
    .from('alert_read_state')
    .select('alert_event_uuid, read_at')
    .in('alert_event_uuid', eventUuids);
  if (error) {
    if (!isRecoverableFetchError(error)) {
      console.error('[useCanonicalAlerts] fetchAlertReadMap failed:', error.message);
    }
    return new Map();
  }
  return new Map((data || []).map((r: any) => [r.alert_event_uuid, r.read_at]));
}

// Ventana de filas cargadas por fetch. El total real llega en alertsTotal.
const ALERTS_WINDOW = 500;

export function useCanonicalAlerts(siteId?: string, options?: { autoFetch?: boolean }): UseCanonicalAlertsReturn {
  const autoFetch = options?.autoFetch ?? true;
  const [alerts, setAlerts] = useState<AlertWithMeta[]>([]);
  const [alertsTotal, setAlertsTotal] = useState(0);
  const [manualGroups, setManualGroups] = useState<ManualGroup[]>([]);
  // Con autoFetch off el primer fetch lo dispara el consumidor (workbench):
  // loading debe arrancar en false o un gate "spinner mientras loading" en el
  // padre impediría montar al propio consumidor que hace el fetch (deadlock).
  const [loading, setLoading] = useState(autoFetch);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<AlertMetrics | null>(null);
  const [lastFilters, setLastFilters] = useState<AlertFilters>({});
  const { toast } = useToast();

  // --- Session-level caches to avoid redundant queries ---
  const siteIdsCache = useRef<{ ids: string[]; ts: number } | null>(null);

  // Secuencia de fetches de alertas: un fetch que termina cuando ya hay otro
  // más nuevo en vuelo (cambio de filtros, reintento) no debe pisar su estado.
  const alertsFetchSeq = useRef(0);
  
  const CACHE_TTL = 60_000; // 1 minute

  // Helper: get user's site IDs with cache
  const getUserSiteIds = useCallback(async (): Promise<string[]> => {
    const now = Date.now();
    if (siteIdsCache.current && (now - siteIdsCache.current.ts) < CACHE_TTL) {
      return siteIdsCache.current.ids;
    }
    const { data } = await supabase.from('sites').select('id');
    const ids = (data || []).map(s => s.id);
    siteIdsCache.current = { ids, ts: now };
    return ids;
  }, []);

  // Info alert separation is always enabled
  const checkInfoSeparation = useCallback(async (): Promise<boolean> => {
    return true;
  }, []);

  const getExcludedEventTypes = useCallback(async (): Promise<string[]> => {
    const silences = await supabaseSilenceService.list({ siteId });
    const silencedTypes = silences.silences
      .filter(s => !s.expiresAt || new Date(s.expiresAt) > new Date())
      .map(s => s.alertType)
      .filter(Boolean);

    return [...new Set([...SYSTEM_EVENT_TYPES, ...silencedTypes])];
  }, [siteId]);

  // Parámetros del RPC comunes a fetchAlerts y countAlerts. Devuelve null si
  // el usuario no tiene sitios (no hay nada que consultar).
  const assembleRpcParams = useCallback(async (filters?: AlertFilters, pageOpts?: AlertsPageOpts) => {
    // Run independent pre-fetches in parallel
    const [excludedEventTypes, infoSeparationEnabled, userSiteIds] = await Promise.all([
      getExcludedEventTypes(),
      checkInfoSeparation(),
      siteId ? Promise.resolve(null) : getUserSiteIds(),
    ]);

    if (!siteId && userSiteIds && userSiteIds.length === 0) {
      return null;
    }

    // Calculate retention cutoff date
    const retentionCutoff = new Date();
    retentionCutoff.setDate(retentionCutoff.getDate() - ALERT_RETENTION_DAYS);

    return {
      p_site_id: siteId || null,
      // La RLS ya restringe la visibilidad; el array explícito de sitios es
      // para que el planner pueda usar los índices por site_id.
      p_site_ids: siteId ? null : userSiteIds,
      p_excluded_event_types: excludedEventTypes.length > 0 ? excludedEventTypes : null,
      p_severity: filters?.severity?.length ? filters.severity : null,
      p_event_type: filters?.event_type?.length ? filters.event_type : null,
      // La pestaña activa (statuses) manda sobre el filtro de estado de la
      // barra; el llamador ya calculó la intersección.
      p_status: pageOpts?.statuses ?? (filters?.status?.length ? filters.status : null),
      p_domain: filters?.domain?.length ? filters.domain : null,
      p_search: filters?.search || null,
      p_date_from: filters?.date_from || null,
      p_date_to: filters?.date_to || null,
      p_country: filters?.country?.length ? filters.country : null,
      p_retention_cutoff: retentionCutoff.toISOString(),
      p_info_separation: infoSeparationEnabled,
      p_exclude_grouped: true,
      p_read: pageOpts?.read ?? null,
      p_limit: pageOpts?.limit ?? ALERTS_WINDOW,
      p_offset: pageOpts?.offset ?? 0,
    };
  }, [siteId, checkInfoSeparation, getExcludedEventTypes, getUserSiteIds]);

  // Última combinación pedida, para que refresh() recargue la misma página.
  const lastPageOptsRef = useRef<AlertsPageOpts | undefined>(undefined);

  const fetchAlerts = useCallback(async (filters?: AlertFilters, pageOpts?: AlertsPageOpts) => {
    const fetchSeq = ++alertsFetchSeq.current;
    const isStale = () => fetchSeq !== alertsFetchSeq.current;
    try {
      setLoading(true);
      setError(null);

      if (filters) {
        setLastFilters(filters);
      }
      lastPageOptsRef.current = pageOpts;

      // Intersección pestaña ∩ filtro vacía: no hay nada que pedir.
      if (pageOpts?.statuses && pageOpts.statuses.length === 0) {
        setAlerts([]);
        setAlertsTotal(0);
        setLoading(false);
        return;
      }

      const params = await assembleRpcParams(filters, pageOpts);
      if (params === null) {
        setAlerts([]);
        setAlertsTotal(0);
        setLoading(false);
        return;
      }

      // Todo el filtrado (incluidos país sobre source->>'country', la exclusión
      // de alertas agrupadas y el estado de lectura del usuario) ocurre en SQL:
      // RPC get_siem_alerts_page (SECURITY DEFINER con visibilidad org
      // explícita). Devuelve además el total real antes del LIMIT.
      // El abort de 12s cubre peticiones colgadas (pool saturado, red): el
      // fetch no tiene timeout propio y la UI debe llegar a la tarjeta de error.
      const callAlertsRpc = () => (supabase as any).rpc('get_siem_alerts_page', params)
        .abortSignal(AbortSignal.timeout(12_000));

      const isRetryableRpcError = (e: any) =>
        e && (
          e.code === '57014' ||
          /abort/i.test(String(e.message ?? '') + ' ' + String(e.details ?? '')) ||
          isRecoverableFetchError(e)
        );

      let { data, error: rpcError } = await callAlertsRpc();

      // Un único reintento ante timeout (de Postgres o del abort local) o
      // corte de red.
      if (isRetryableRpcError(rpcError)) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (isStale()) return;
        ({ data, error: rpcError } = await callAlertsRpc());
      }

      if (rpcError) throw rpcError;
      if (isStale()) return;

      const rows = (data || []) as Array<{ alert: any; read_at: string | null; total_count: number }>;
      const mappedAlerts = rows.map(r => ({
        ...mapDatabaseToCanonicalAlert(r.alert),
        read_at: r.read_at ?? null,
      }));

      setAlerts(mappedAlerts);
      setAlertsTotal(rows.length > 0 ? Number(rows[0].total_count) : 0);

      // fetchManualGroups runs independently (useEffect in SIEM.tsx) to avoid a
      // sequential waterfall.

    } catch (err: any) {
      if (!isStale()) {
        setError(err.message);
      }
      if (!isRecoverableFetchError(err)) {
        console.error('Error fetching alerts:', err);
      }
    } finally {
      if (!isStale()) {
        setLoading(false);
      }
    }
  }, [assembleRpcParams]);

  const countAlerts = useCallback(async (
    filters?: AlertFilters,
    opts?: { statuses?: AlertsPageOpts['statuses']; read?: boolean | null }
  ): Promise<number | null> => {
    try {
      if (opts?.statuses && opts.statuses.length === 0) return 0;
      const params = await assembleRpcParams(filters, {
        statuses: opts?.statuses,
        read: opts?.read,
        limit: 1,
        offset: 0,
      });
      if (params === null) return 0;
      const { data, error: rpcError } = await (supabase as any)
        .rpc('get_siem_alerts_page', params)
        .abortSignal(AbortSignal.timeout(12_000));
      if (rpcError) throw rpcError;
      const rows = (data || []) as Array<{ total_count: number }>;
      return rows.length > 0 ? Number(rows[0].total_count) : 0;
    } catch (err) {
      // Contador degradable: el llamador muestra un placeholder, sin tarjeta
      // de error (esa la gobierna solo el fetch principal).
      if (!isRecoverableFetchError(err)) {
        console.error('Error counting alerts:', err);
      }
      return null;
    }
  }, [assembleRpcParams]);

  const fetchAlertUuids = useCallback(async (
    filters?: AlertFilters,
    opts?: { statuses?: AlertsPageOpts['statuses']; read?: boolean | null }
  ): Promise<string[]> => {
    try {
      if (opts?.statuses && opts.statuses.length === 0) return [];
      const params = await assembleRpcParams(filters, {
        statuses: opts?.statuses,
        read: opts?.read,
        limit: 1000,
        offset: 0,
      });
      if (params === null) return [];
      const { data, error: rpcError } = await (supabase as any)
        .rpc('get_siem_alerts_page', params)
        .abortSignal(AbortSignal.timeout(12_000));
      if (rpcError) throw rpcError;
      const rows = (data || []) as Array<{ alert: any }>;
      return rows.map(r => r.alert?.event_uuid).filter(Boolean);
    } catch (err) {
      if (!isRecoverableFetchError(err)) {
        console.error('Error fetching alert uuids:', err);
      }
      return [];
    }
  }, [assembleRpcParams]);

  const fetchMetrics = useCallback(async (): Promise<AlertMetrics> => {
    try {
      const [userSiteIds, excludedEventTypes] = await Promise.all([
        siteId ? Promise.resolve(null) : getUserSiteIds(),
        getExcludedEventTypes(),
      ]);

      if (!siteId && userSiteIds && userSiteIds.length === 0) {
        const emptyMetrics: AlertMetrics = {
          totalAlerts: 0,
          criticalAlerts: 0,
          highAlerts: 0,
          mediumAlerts: 0,
          lowAlerts: 0,
          infoAlerts: 0,
          openAlerts: 0,
          resolvedAlerts: 0,
          alertsLast24h: 0,
          totalGroups: 0,
        };
        setMetrics(emptyMetrics);
        return emptyMetrics;
      }

      const { data, error } = await (supabase as any).rpc('get_siem_alert_metrics', {
        p_site_id: siteId || null,
        p_site_ids: siteId ? null : userSiteIds,
        p_excluded_event_types: excludedEventTypes,
      });

      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;

      const metrics: AlertMetrics = {
        totalAlerts: row?.total_alerts || 0,
        criticalAlerts: row?.critical_alerts || 0,
        highAlerts: row?.high_alerts || 0,
        mediumAlerts: row?.medium_alerts || 0,
        lowAlerts: row?.low_alerts || 0,
        infoAlerts: row?.info_alerts || 0,
        openAlerts: row?.open_alerts || 0,
        resolvedAlerts: row?.resolved_alerts || 0,
        alertsLast24h: row?.alerts_last_24h || 0,
        totalGroups: row?.total_groups || 0,
      };

      setMetrics(metrics);
      return metrics;
    } catch (err: any) {
      if (!isRecoverableFetchError(err)) {
        console.error('Error fetching metrics:', err);
      }
      throw err;
    }
  }, [siteId, getUserSiteIds, getExcludedEventTypes]);

  // Refetch de métricas con debounce: las acciones individuales ya dejan la
  // lista local coherente, así que solo las métricas necesitan refrescarse y
  // pueden agruparse si el usuario encadena varias acciones seguidas.
  const metricsDebounceRef = useRef<number | null>(null);
  const scheduleMetricsRefresh = useCallback(() => {
    if (metricsDebounceRef.current !== null) {
      window.clearTimeout(metricsDebounceRef.current);
    }
    metricsDebounceRef.current = window.setTimeout(() => {
      metricsDebounceRef.current = null;
      fetchMetrics().catch(() => {
        // Errores ya logueados en fetchMetrics; el refetch es best-effort.
      });
    }, 600);
  }, [fetchMetrics]);

  useEffect(() => () => {
    if (metricsDebounceRef.current !== null) {
      window.clearTimeout(metricsDebounceRef.current);
    }
  }, []);

  // Marca alertas como leídas y refleja el read_at en local (lista y grupos)
  // sin recargar: sustituye a los refresh() completos tras abrir el drawer o
  // marcar leídas en bloque.
  const markAlertsRead = useCallback(async (eventUuids: string[]) => {
    if (eventUuids.length === 0) return { success: true };
    try {
      const { error } = await supabase.rpc('mark_alerts_read', { _event_uuids: eventUuids });
      if (error) throw error;

      const now = new Date().toISOString();
      const marked = new Set(eventUuids);
      const patch = (alert: AlertWithMeta): AlertWithMeta =>
        marked.has(alert.event_uuid) && !alert.read_at ? { ...alert, read_at: now } : alert;

      setAlerts(prev => prev.map(patch));
      setManualGroups(prev => prev.map(group => ({ ...group, alerts: group.alerts.map(patch) })));

      return { success: true };
    } catch (error: any) {
      console.error('Error marking alerts read:', error);
      return { success: false, error: error.message };
    }
  }, []);

  // Status management functions
  const acknowledgeAlert = useCallback(async (alertId: string) => {
    try {
      const now = new Date().toISOString();
      const { error } = await supabase
        .from('alerts')
        .update({
          status: 'acknowledged',
          acknowledged_at: now
        })
        .eq('event_uuid', alertId);

      if (error) throw error;

      await supabase.rpc('mark_alerts_read', { _event_uuids: [alertId] });

      setAlerts(prev => prev.map(alert =>
        alert.event_uuid === alertId
          ? { ...alert, status: 'acknowledged' as const, acknowledged_at: now, read_at: alert.read_at ?? now }
          : alert
      ));

      return { success: true };
    } catch (error: any) {
      console.error('Error acknowledging alert:', error);
      return { success: false, error: error.message };
    }
  }, []);

  // resolutionType distingue la proveniencia: 'manual' para la resolución
  // individual, 'filter_bulk' cuando viene de una selección masiva.
  const resolveAlert = useCallback(async (alertId: string, resolutionType: 'manual' | 'filter_bulk' = 'manual') => {
    try {
      const now = new Date().toISOString();
      const { error } = await supabase
        .from('alerts')
        .update({
          status: 'resolved',
          resolved_at: now,
          resolved_by: (await supabase.auth.getUser()).data.user?.id,
          resolution_type: resolutionType
        })
        .eq('event_uuid', alertId);

      if (error) throw error;

      await supabase.rpc('mark_alerts_read', { _event_uuids: [alertId] });

      setAlerts(prev => prev.map(alert =>
        alert.event_uuid === alertId
          ? { ...alert, status: 'resolved' as const, resolved_at: now, read_at: alert.read_at ?? now }
          : alert
      ));

      return { success: true };
    } catch (error: any) {
      console.error('Error resolving alert:', error);
      return { success: false, error: error.message };
    }
  }, []);

  const reopenAlert = useCallback(async (alertId: string) => {
    try {
      const now = new Date().toISOString();
      const { error } = await supabase
        .from('alerts')
        .update({
          status: 'open',
          resolved_at: null,
          acknowledged_at: null,
          resolved_by: null,
          resolution_type: null
        })
        .eq('event_uuid', alertId);

      if (error) throw error;

      await supabase.rpc('mark_alerts_read', { _event_uuids: [alertId] });

      setAlerts(prev => prev.map(alert =>
        alert.event_uuid === alertId
          ? { ...alert, status: 'open' as const, resolved_at: undefined, acknowledged_at: undefined, read_at: alert.read_at ?? now }
          : alert
      ));

      return { success: true };
    } catch (error: any) {
      console.error('Error reopening alert:', error);
      return { success: false, error: error.message };
    }
  }, []);

  // Fetch manual groups
  const fetchManualGroups = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data, error: fetchError } = await (supabase as any).rpc('get_manual_groups_with_alerts', {
        p_site_id: siteId || null,
      });

      if (fetchError) {
        if (!isRecoverableFetchError(fetchError)) {
          console.error('Error fetching manual groups:', fetchError);
        }
        return;
      }

      const groupedUuids: string[] = (data || []).flatMap((group: any) =>
        (Array.isArray(group.alerts) ? group.alerts : []).map(
          (a: any) => a.event_uuid || a?.metadata?.event_uuid
        ).filter(Boolean)
      );
      const groupedReadMap = await fetchAlertReadMap(groupedUuids);

      const groupsWithAlerts: ManualGroup[] = (data || []).map((group: any) => ({
        id: group.id,
        name: group.name,
        description: group.description || undefined,
        color: group.color || '#3b82f6',
        status: (group.status || 'open') as ManualGroup['status'],
        alert_count: group.alert_count || 0,
        open_count: typeof group.open_count === 'number' ? group.open_count : undefined,
        created_at: group.created_at,
        updated_at: group.updated_at || group.created_at,
        acknowledged_at: group.acknowledged_at || undefined,
        resolved_at: group.resolved_at || undefined,
        site_id: group.site_id || undefined,
        alerts: Array.isArray(group.alerts) ? group.alerts.map((a: any) => mapDatabaseToCanonicalAlert(a, groupedReadMap)) : [],
      }));

      setManualGroups(groupsWithAlerts);
    } catch (err) {
      if (!isRecoverableFetchError(err)) {
        console.error('Error in fetchManualGroups:', err);
      }
    }
  }, [siteId]);

  // Create manual group
  const createManualGroup = useCallback(async (alertIds: string[], name: string, description?: string, color?: string) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        return { success: false, error: 'User not authenticated' };
      }

      // Create group
      const { data: group, error: groupError } = await supabase
        .from('manual_alert_groups')
        .insert({
          user_id: user.id,
          site_id: siteId || null,
          name,
          description,
          color: color || '#3b82f6',
          status: 'open'
        })
        .select()
        .single();

      if (groupError || !group) {
        return { success: false, error: groupError?.message || 'Error creating group' };
      }

      // Add alerts to group
      const members = alertIds.map(alertId => ({
        group_id: group.id,
        alert_id: alertId
      }));

      const { error: membersError } = await supabase
        .from('manual_alert_group_members')
        .insert(members);

      if (membersError) {
        // Rollback: delete the group
        await supabase.from('manual_alert_groups').delete().eq('id', group.id);
        return { success: false, error: membersError.message };
      }

      await fetchManualGroups();
      return { success: true, groupId: group.id };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }, [siteId, fetchManualGroups]);

  // Update manual group
  const updateManualGroup = useCallback(async (groupId: string, updates: Partial<ManualGroup>) => {
    try {
      const { error: updateError } = await supabase
        .from('manual_alert_groups')
        .update(updates)
        .eq('id', groupId);

      if (updateError) {
        return { success: false, error: updateError.message };
      }

      await fetchManualGroups();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }, [fetchManualGroups]);

  // Delete manual group
  const deleteManualGroup = useCallback(async (groupId: string) => {
    try {
      const { error: deleteError } = await supabase
        .from('manual_alert_groups')
        .delete()
        .eq('id', groupId);

      if (deleteError) {
        return { success: false, error: deleteError.message };
      }

      await fetchManualGroups();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }, [fetchManualGroups]);

  // Ungroup manual group (delete group but keep alerts)
  const ungroupManualGroup = useCallback(async (groupId: string) => {
    try {
      // First delete the group members
      const { error: membersError } = await supabase
        .from('manual_alert_group_members')
        .delete()
        .eq('group_id', groupId);

      if (membersError) {
        return { success: false, error: membersError.message };
      }

      // Then delete the group itself
      const { error: groupError } = await supabase
        .from('manual_alert_groups')
        .delete()
        .eq('id', groupId);

      if (groupError) {
        return { success: false, error: groupError.message };
      }

      await fetchManualGroups();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }, [fetchManualGroups]);

  // Cambia el estado de un grupo vía RPC con cascada a sus alertas miembro
  // (resolver el grupo resuelve las open/ack; reabrir deshace solo la cascada).
  // La cascada altera estados de alertas y por tanto las métricas: refetch
  // de métricas además de grupos.
  const setManualGroupStatus = useCallback(async (groupId: string, status: 'open' | 'acknowledged' | 'resolved'): Promise<GroupStatusResult> => {
    try {
      const { data, error: rpcError } = await supabase.rpc('set_manual_alert_group_status', {
        p_group_id: groupId,
        p_status: status,
      });

      if (rpcError) {
        return { success: false, error: rpcError.message };
      }

      const result = parseGroupStatusResult(data);
      await Promise.all([fetchManualGroups(), fetchMetrics()]);
      return result;
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }, [fetchManualGroups, fetchMetrics]);

  // Acknowledge manual group
  const acknowledgeManualGroup = useCallback(
    (groupId: string) => setManualGroupStatus(groupId, 'acknowledged'),
    [setManualGroupStatus]
  );

  // Resolve manual group
  const resolveManualGroup = useCallback(
    (groupId: string) => setManualGroupStatus(groupId, 'resolved'),
    [setManualGroupStatus]
  );

  // Reopen manual group
  const reopenManualGroup = useCallback(
    (groupId: string) => setManualGroupStatus(groupId, 'open'),
    [setManualGroupStatus]
  );

  const refresh = useCallback(async () => {
    // Re-apply last filters when refreshing
    await fetchAlerts(lastFilters, lastPageOptsRef.current);
    await fetchMetrics();
    await fetchManualGroups();
  }, [fetchAlerts, fetchMetrics, lastFilters, fetchManualGroups]);

  const deleteAlert = useCallback(async (alertId: string) => {
    try {
      const { error } = await supabase
        .from('alerts')
        .delete()
        .eq('event_uuid', alertId);

      if (error) throw error;

      setAlerts(prev => prev.filter(alert => alert.event_uuid !== alertId));
      setAlertsTotal(prev => Math.max(0, prev - 1));
      // La alerta borrada puede ser miembro de un grupo (drawer sobre grupos).
      await fetchManualGroups();
      scheduleMetricsRefresh();

      return { success: true };
    } catch (error: any) {
      console.error('Error deleting alert:', error);
      return { success: false, error: error.message };
    }
  }, [fetchManualGroups, scheduleMetricsRefresh]);

  const deleteAlerts = useCallback(async (alertIds: string[]) => {
    try {
      const { error } = await supabase
        .from('alerts')
        .delete()
        .in('event_uuid', alertIds);

      if (error) throw error;

      const deleted = new Set(alertIds);
      setAlerts(prev => prev.filter(alert => !deleted.has(alert.event_uuid)));
      setAlertsTotal(prev => Math.max(0, prev - alertIds.length));
      // La selección múltiple puede incluir alertas agrupadas.
      await fetchManualGroups();
      scheduleMetricsRefresh();

      return { success: true };
    } catch (error: any) {
      console.error('Error deleting alerts:', error);
      return { success: false, error: error.message };
    }
  }, [fetchManualGroups, scheduleMetricsRefresh]);

  // Bulk actions by filter
  const resolveAlertsByFilter = useCallback(async (filters: AlertFilters) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      let query = supabase
        .from('alerts')
        .update({
          status: 'resolved',
          resolved_at: new Date().toISOString(),
          resolved_by: user.id,
          resolution_type: 'filter_bulk'
        })
        .eq('status', 'open'); // Only resolve open alerts

      if (siteId) query = query.eq('site_id', siteId);
      if (filters.severity?.length) query = query.in('severity', filters.severity);
      if (filters.event_type?.length) query = query.in('event_type', filters.event_type);
      if (filters.search) {
        query = query.or(`summary.ilike.%${filters.search}%,description.ilike.%${filters.search}%`);
      }

      const { error } = await query;
      if (error) throw error;

      await refresh();
      return { success: true };
    } catch (error) {
      console.error('Error resolving alerts by filter:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }, [siteId, refresh]);

  const acknowledgeAlertsByFilter = useCallback(async (filters: AlertFilters) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      let query = supabase
        .from('alerts')
        .update({ 
          status: 'acknowledged',
          acknowledged_at: new Date().toISOString()
        })
        .eq('status', 'open');

      if (siteId) query = query.eq('site_id', siteId);
      if (filters.severity?.length) query = query.in('severity', filters.severity);
      if (filters.event_type?.length) query = query.in('event_type', filters.event_type);
      if (filters.search) {
        query = query.or(`summary.ilike.%${filters.search}%,description.ilike.%${filters.search}%`);
      }

      const { error } = await query;
      if (error) throw error;

      await refresh();
      return { success: true };
    } catch (error) {
      console.error('Error acknowledging alerts by filter:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }, [siteId, refresh]);

  const reopenAlertsByFilter = useCallback(async (filters: AlertFilters) => {
    try {
      let query = supabase
        .from('alerts')
        .update({
          status: 'open',
          resolved_at: null,
          resolved_by: null,
          acknowledged_at: null,
          resolution_type: null
        })
        .neq('status', 'open');

      if (siteId) query = query.eq('site_id', siteId);
      if (filters.severity?.length) query = query.in('severity', filters.severity);
      if (filters.event_type?.length) query = query.in('event_type', filters.event_type);
      if (filters.search) {
        query = query.or(`summary.ilike.%${filters.search}%,description.ilike.%${filters.search}%`);
      }

      const { error } = await query;
      if (error) throw error;

      await refresh();
      return { success: true };
    } catch (error) {
      console.error('Error reopening alerts by filter:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }, [siteId, refresh]);


  // Initial load
  useEffect(() => {
    if (!autoFetch) return;
    fetchAlerts();
    fetchManualGroups();
  }, [autoFetch, fetchAlerts, fetchManualGroups]);

  return {
    alerts,
    alertsTotal,
    loading,
    error,
    metrics,
    manualGroups,
    fetchAlerts,
    countAlerts,
    fetchMetrics,
    scheduleMetricsRefresh,
    markAlertsRead,
    refresh,
    acknowledgeAlert,
    resolveAlert,
    reopenAlert,
    deleteAlert,
    deleteAlerts,
    createManualGroup,
    fetchManualGroups,
    updateManualGroup,
    deleteManualGroup,
    ungroupManualGroup,
    acknowledgeManualGroup,
    resolveManualGroup,
    reopenManualGroup
  } as UseCanonicalAlertsReturn;
}
