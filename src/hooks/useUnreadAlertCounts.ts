import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';

export interface SiteCounts {
  security: number;
  info: number;
}

interface UnreadCounts {
  [siteId: string]: SiteCounts;
}

const SYSTEM_EVENTS = ['ip_blocked', 'mitigation_triggered', 'ip_unblocked', 'auto_mitigation'] as const;

export function useUnreadAlertCounts(siteIds: string[]) {
  const [counts, setCounts] = useState<UnreadCounts>({});
  const siteIdsKey = useMemo(() => [...siteIds].sort().join(','), [siteIds]);
  const stableSiteIds = useMemo(() => siteIdsKey ? siteIdsKey.split(',') : [], [siteIdsKey]);
  // Nombre estable, para que cada remount reutilice la suscripción existente
  // en vez de crear un canal nuevo en el servidor de realtime.
  const channelRef = useRef<string>('unread-counts-sidebar');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchCounts = useCallback(async () => {
    if (stableSiteIds.length === 0) {
      setCounts({});
      return;
    }

    // Active silences expand the excluded event_type set on the server side.
    const { data: silencesData } = await supabase
      .from('alert_silences')
      .select('alert_type')
      .or('expires_at.is.null,expires_at.gt.now()');

    const silencedTypes = (silencesData || [])
      .map(s => s.alert_type)
      .filter((t): t is string => t !== null);

    const excludedEventTypes = Array.from(new Set([...SYSTEM_EVENTS, ...silencedTypes]));

    // Single aggregated RPC instead of 2 queries per site.
    const { data, error } = await supabase.rpc('get_unread_alert_counts', {
      site_ids: stableSiteIds,
      excluded_event_types: excludedEventTypes,
    });

    if (error) {
      if (import.meta.env.DEV) {
        console.warn('[useUnreadAlertCounts] RPC unavailable; keeping notification badges empty.', error.message);
      }
      setCounts({});
      return;
    }

    const newCounts: UnreadCounts = {};
    for (const row of data || []) {
      const security = Number((row as any).security_count ?? 0);
      const info = Number((row as any).info_count ?? 0);
      if (security > 0 || info > 0) {
        newCounts[(row as any).site_id] = { security, info };
      }
    }
    setCounts(newCounts);
  }, [stableSiteIds]);

  const debouncedFetchCounts = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    // 1500ms: a shorter debounce refetches almost continuously when several
    // operators are connected and the alert stream is busy.
    debounceRef.current = setTimeout(() => {
      fetchCounts();
    }, 1500);
  }, [fetchCounts]);

  useEffect(() => {
    if (stableSiteIds.length === 0) return;
    fetchCounts();
  }, [fetchCounts, stableSiteIds.length]);

  useEffect(() => {
    if (stableSiteIds.length === 0) return;

    const watchedIds = new Set(stableSiteIds);
    const channelName = channelRef.current;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'alerts',
        },
        (payload) => {
          // Client-side filter so a busy alert stream from sites that don't
          // belong to this user does not trigger a refetch on every event.
          const alertSiteId =
            (payload.new as { site_id?: string } | null)?.site_id ??
            (payload.old as { site_id?: string } | null)?.site_id;
          if (alertSiteId && watchedIds.has(alertSiteId)) {
            debouncedFetchCounts();
          }
        }
      )
      .subscribe();

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      supabase.removeChannel(channel);
    };
  }, [stableSiteIds, debouncedFetchCounts]);

  return counts;
}
