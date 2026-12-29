import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { ReportAutomation, ReportDeliveryEntry } from "@/types/reports";

export interface AutomationLite {
  id: string;
  name: string;
  frequency: ReportAutomation["frequency"];
  next_run: string | null;
  last_run: string | null;
  email_enabled: boolean;
  recipients_count: number;
  enabled: boolean;
}

export interface DomainSendStats {
  total: number;
  sent: number;
  partial: number;
  failed: number;
  pending: number;
}

export interface DomainOverview {
  site_id: string;
  site_name: string;
  domain: string;
  avatar_url: string | null;
  automations: AutomationLite[];
  stats30d: DomainSendStats;
  lastSend: ReportDeliveryEntry | null;
  recentSends: ReportDeliveryEntry[];
  hasActiveAutomation: boolean;
  pausedCount: number;
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function useAutomatedDomainOverview(enabled: boolean = true) {
  const { user } = useAuth();

  const orgQuery = useQuery({
    queryKey: ["user-org-id", user?.id],
    enabled: !!user?.id && enabled,
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("organization_id")
        .eq("user_id", user!.id)
        .maybeSingle();
      return (data?.organization_id as string | null) ?? null;
    },
  });

  const organizationId = orgQuery.data ?? null;

  const overviewQuery = useQuery({
    queryKey: ["automated-domain-overview", organizationId],
    enabled: !!organizationId && enabled,
    queryFn: async (): Promise<DomainOverview[]> => {
      const { data: autosRaw, error: autosErr } = await supabase
        .from("report_automations" as any)
        .select(
          "id, name, site_ids, frequency, next_run, last_run, enabled, email_enabled, recipients, organization_id"
        )
        .eq("organization_id", organizationId!);

      if (autosErr) throw autosErr;
      const automations = ((autosRaw as any[]) || []) as ReportAutomation[];
      if (automations.length === 0) return [];

      const hasOrgWide = automations.some((a) => (a.site_ids || []).length === 0);
      const siteIdSet = new Set<string>();
      for (const a of automations) {
        for (const sid of a.site_ids || []) siteIdSet.add(sid);
      }

      let sitesRaw: { id: string; name: string | null; domain: string | null; avatar_url: string | null }[] | null;
      if (hasOrgWide) {
        // Automatizaciones con site_ids vacío = "todos los sitios de la org":
        // el overview debe cubrir todos, no devolver vacío.
        const { data: orgMembers } = await supabase
          .from("profiles")
          .select("user_id")
          .eq("organization_id", organizationId!);
        const memberIds = (orgMembers || []).map((m) => m.user_id);
        const { data, error: sitesErr } = await supabase
          .from("sites")
          .select("id, name, domain, avatar_url")
          .in("user_id", memberIds);
        if (sitesErr) throw sitesErr;
        sitesRaw = data;
        for (const s of data || []) siteIdSet.add(s.id);
      } else {
        if (siteIdSet.size === 0) return [];
        const { data, error: sitesErr } = await supabase
          .from("sites")
          .select("id, name, domain, avatar_url")
          .in("id", Array.from(siteIdSet));
        if (sitesErr) throw sitesErr;
        sitesRaw = data;
      }
      const siteIds = Array.from(siteIdSet);
      if (siteIds.length === 0) return [];
      const sitesById = new Map<
        string,
        { id: string; name: string | null; domain: string | null; avatar_url: string | null }
      >();
      for (const s of (sitesRaw as any[]) || []) sitesById.set(s.id, s);

      const autoIds = automations.map((a) => a.id);
      const { data: logsRaw, error: logsErr } = await supabase
        .from("report_delivery_log" as any)
        .select("*")
        .in("automation_id", autoIds)
        .order("created_at", { ascending: false })
        .limit(500);
      if (logsErr) throw logsErr;
      const allDeliveries = ((logsRaw as any[]) || []) as ReportDeliveryEntry[];

      const cutoff = Date.now() - THIRTY_DAYS_MS;

      const overviews: DomainOverview[] = siteIds
        .map((siteId) => {
          const site = sitesById.get(siteId);
          if (!site) return null;

          const autosOfSite = automations.filter((a) => {
            const ids = a.site_ids || [];
            return ids.length === 0 || ids.includes(siteId);
          });
          if (autosOfSite.length === 0) return null;

          const autoIdsOfSite = new Set(autosOfSite.map((a) => a.id));
          const deliveriesOfSite = allDeliveries.filter((d) => {
            if (!d.automation_id || !autoIdsOfSite.has(d.automation_id)) return false;
            if (!d.sites_filter || d.sites_filter.length === 0) return true;
            return d.sites_filter.includes(siteId);
          });

          const stats30d: DomainSendStats = {
            total: 0,
            sent: 0,
            partial: 0,
            failed: 0,
            pending: 0,
          };
          for (const d of deliveriesOfSite) {
            const createdMs = d.created_at ? new Date(d.created_at).getTime() : NaN;
            if (!Number.isFinite(createdMs) || createdMs < cutoff) continue;
            stats30d.total += 1;
            const s = (d.send_status || "").toLowerCase();
            if (s === "sent") stats30d.sent += 1;
            else if (s === "partial") stats30d.partial += 1;
            else if (s === "failed") stats30d.failed += 1;
            else if (s === "pending") stats30d.pending += 1;
          }

          const lastSend = deliveriesOfSite[0] ?? null;
          const recentSends = deliveriesOfSite.slice(0, 5);

          const automationsLite: AutomationLite[] = autosOfSite.map((a) => ({
            id: a.id,
            name: a.name,
            frequency: a.frequency,
            next_run: a.next_run,
            last_run: a.last_run,
            email_enabled: !!a.email_enabled,
            recipients_count: (a.recipients || []).length,
            enabled: !!a.enabled,
          }));

          return {
            site_id: siteId,
            site_name: site.name || site.domain || siteId,
            domain: site.domain || site.name || siteId,
            avatar_url: site.avatar_url ?? null,
            automations: automationsLite,
            stats30d,
            lastSend,
            recentSends,
            hasActiveAutomation: autosOfSite.some((a) => !!a.enabled),
            pausedCount: autosOfSite.filter((a) => !a.enabled).length,
          } satisfies DomainOverview;
        })
        .filter((x): x is DomainOverview => x !== null)
        .sort((a, b) => {
          if (a.hasActiveAutomation !== b.hasActiveAutomation) {
            return a.hasActiveAutomation ? -1 : 1;
          }
          const tA = a.lastSend?.created_at ? new Date(a.lastSend.created_at).getTime() : 0;
          const tB = b.lastSend?.created_at ? new Date(b.lastSend.created_at).getTime() : 0;
          return tB - tA;
        });

      return overviews;
    },
  });

  return {
    data: overviewQuery.data || [],
    isLoading: orgQuery.isLoading || overviewQuery.isLoading,
    error: overviewQuery.error,
    refetch: overviewQuery.refetch,
  };
}
