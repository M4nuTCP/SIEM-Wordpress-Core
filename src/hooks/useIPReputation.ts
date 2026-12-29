import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { readAllIdentityRows, readIdentityRowsByIds } from '@/utils/release-identity-pagination';
import { consolidateIPAddressRecords, equivalentIPAddressRecords, normalizeIPAddress } from '@/utils/ipAddress';

export interface IPReputationEntry {
  id: string;
  ip_address: string;
  total_alerts: number;
  sites_affected: number;
  site_ids: string[];
  domains: string[];
  event_types: string[];
  alerts_critical: number;
  alerts_high: number;
  alerts_medium: number;
  alerts_low: number;
  first_seen_at: string;
  last_seen_at: string;
}

export interface IPBlockStatus {
  site_id: string;
  domain: string;
  is_blocked: boolean;
  block_id?: string;
  expires_at?: string | null;
}

export function useIPReputation() {
  const [entries, setEntries] = useState<IPReputationEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchReputation = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await readAllIdentityRows(() => supabase.from('ip_reputation').select('*'));
      const allRows = data.map((d): IPReputationEntry => ({
          id: d.id,
          ip_address: d.ip_address,
          total_alerts: d.total_alerts,
          sites_affected: d.sites_affected,
          site_ids: d.site_ids || [],
          domains: d.domains || [],
          event_types: d.event_types || [],
          alerts_critical: d.alerts_critical,
          alerts_high: d.alerts_high,
          alerts_medium: d.alerts_medium,
          alerts_low: d.alerts_low,
          first_seen_at: d.first_seen_at,
          last_seen_at: d.last_seen_at,
        }));


      const consolidated = consolidateIPAddressRecords(allRows, (current, next) => {
        const siteIds = [...new Set([...current.site_ids, ...next.site_ids])];
        return {
          ...current,
          total_alerts: current.total_alerts + next.total_alerts,
          sites_affected: siteIds.length,
          site_ids: siteIds,
          domains: [...new Set([...current.domains, ...next.domains])],
          event_types: [...new Set([...current.event_types, ...next.event_types])],
          alerts_critical: current.alerts_critical + next.alerts_critical,
          alerts_high: current.alerts_high + next.alerts_high,
          alerts_medium: current.alerts_medium + next.alerts_medium,
          alerts_low: current.alerts_low + next.alerts_low,
          first_seen_at: current.first_seen_at < next.first_seen_at ? current.first_seen_at : next.first_seen_at,
          last_seen_at: current.last_seen_at > next.last_seen_at ? current.last_seen_at : next.last_seen_at,
        };
      });
      consolidated.sort((a, b) => b.total_alerts - a.total_alerts);
      setEntries(consolidated.slice(0, 200));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchBlockStatusForIP = useCallback(async (ipAddress: string, siteIds: string[]): Promise<IPBlockStatus[]> => {
    if (siteIds.length === 0) return [];
    const canonicalIp = normalizeIPAddress(ipAddress);

    // Get sites info
    const sites = await readIdentityRowsByIds(siteIds, (ids) => supabase
      .from('sites')
      .select('id, domain')
      .in('id', ids));

    // Get active blocks for this IP
    const blocks = await readIdentityRowsByIds(siteIds, (ids) => supabase
      .from('blocked_ips')
      .select('id, site_id, ip_address, expires_at, is_active')
      .eq('is_active', true)
      .in('site_id', ids));

    const equivalentBlocks = canonicalIp
      ? equivalentIPAddressRecords(blocks, canonicalIp)
      : [];

    return (sites || []).map((site) => {
      const block = equivalentBlocks.find((b) => b.site_id === site.id);
      return {
        site_id: site.id,
        domain: site.domain,
        is_blocked: !!block,
        block_id: block?.id,
        expires_at: block?.expires_at,
      };
    });
  }, []);

  useEffect(() => {
    fetchReputation();

    // ip_reputation no está en la publicación realtime. La tabla se alimenta por batch (~horario), así que
    // un polling espaciado es más que suficiente.
    const interval = setInterval(fetchReputation, 120_000);

    return () => { clearInterval(interval); };
  }, [fetchReputation]);

  return { entries, loading, error, refetch: fetchReputation, fetchBlockStatusForIP };
}
