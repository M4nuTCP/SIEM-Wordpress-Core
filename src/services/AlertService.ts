import { supabase } from "@/integrations/supabase/client";

interface SiemOverviewData {
  alertsOverTime: Array<{ date: string; critical: number; high: number; medium: number; low: number }>;
  topAlertTypes: Array<{ type: string; count: number }>;
  topActors: Array<{ ip: string; count: number }>;
  hourlyTrends: Array<{ hour: string; alerts: number; trend: 'up' | 'down' | 'stable' }>;
  severityDistribution: Array<{ name: string; value: number; color: string }>;
  advancedKPIs: {
    alertsLast24h: number;
    alertsLast7d: number;
    resolutionRate: number;
    criticalTrend: 'up' | 'down' | 'stable';
  };
}

class AlertService {
  // Cache site IDs to avoid redundant auth+sites queries
  private cachedSiteIds: string[] | null = null;
  private cacheTimestamp: number = 0;
  private readonly CACHE_TTL = 60_000; // 1 minute

  // System event types excluded from visible alerts
  private readonly SYSTEM_EVENTS = ['ip_blocked', 'mitigation_triggered', 'ip_unblocked', 'auto_mitigation'];

  private async getSiteIds(): Promise<string[]> {
    const now = Date.now();
    if (this.cachedSiteIds && (now - this.cacheTimestamp) < this.CACHE_TTL) {
      return this.cachedSiteIds;
    }

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data: sites } = await supabase
      .from('sites')
      .select('id')
      .eq('user_id', user.id);

    this.cachedSiteIds = sites?.map(s => s.id) || [];
    this.cacheTimestamp = now;
    return this.cachedSiteIds;
  }

  /** Get silenced alert types for the user's sites */
  private async getSilencedTypes(siteIds: string[]): Promise<string[]> {
    if (siteIds.length === 0) return [];
    const { data } = await supabase
      .from('alert_silences')
      .select('alert_type')
      .or(siteIds.map(id => `site_id.eq.${id}`).join(',') + ',site_id.is.null')
      .or('expires_at.is.null,expires_at.gt.now()');
    return (data || []).map(s => s.alert_type).filter(Boolean) as string[];
  }

  /** Get all excluded event types (system + silenced) */
  private async getExcludedTypes(siteIds: string[]): Promise<string[]> {
    const silenced = await this.getSilencedTypes(siteIds);
    return [...new Set([...this.SYSTEM_EVENTS, ...silenced])];
  }

  private emptyOverviewData(): SiemOverviewData {
    return {
      alertsOverTime: [],
      topAlertTypes: [],
      topActors: [],
      hourlyTrends: [],
      severityDistribution: [],
      advancedKPIs: {
        alertsLast24h: 0,
        alertsLast7d: 0,
        resolutionRate: 0,
        criticalTrend: 'stable',
      },
    };
  }

  async getOverviewData(dateRange?: { from?: Date; to?: Date }): Promise<SiemOverviewData> {
    try {
      const siteIds = await this.getSiteIds();
      if (siteIds.length === 0) return this.emptyOverviewData();

      const excludedTypes = await this.getExcludedTypes(siteIds);
      const { data, error } = await (supabase as any).rpc('get_siem_overview_data', {
        p_site_id: null,
        p_site_ids: siteIds,
        p_date_from: dateRange?.from?.toISOString() || null,
        p_date_to: dateRange?.to?.toISOString() || null,
        p_excluded_event_types: excludedTypes,
      });

      if (error) throw error;

      const payload = data || {};
      const advanced = payload.advancedKPIs || {};
      const trend = ['up', 'down', 'stable'].includes(advanced.criticalTrend)
        ? advanced.criticalTrend
        : 'stable';

      return {
        alertsOverTime: Array.isArray(payload.alertsOverTime) ? payload.alertsOverTime : [],
        topAlertTypes: Array.isArray(payload.topAlertTypes) ? payload.topAlertTypes : [],
        topActors: Array.isArray(payload.topActors) ? payload.topActors : [],
        hourlyTrends: Array.isArray(payload.hourlyTrends) ? payload.hourlyTrends : [],
        severityDistribution: Array.isArray(payload.severityDistribution) ? payload.severityDistribution : [],
        advancedKPIs: {
          alertsLast24h: Number(advanced.alertsLast24h || 0),
          alertsLast7d: Number(advanced.alertsLast7d || 0),
          resolutionRate: Number(advanced.resolutionRate || 0),
          criticalTrend: trend,
        },
      };
    } catch (error) {
      console.error('Error fetching SIEM overview data:', error);
      return this.emptyOverviewData();
    }
  }
}

export const alertService = new AlertService();
