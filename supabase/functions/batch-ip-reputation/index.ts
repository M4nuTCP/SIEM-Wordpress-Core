import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { isCronRequest } from '../_shared/site-authorization.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (!isCronRequest(req)) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    // Fetch unprocessed alerts (limit batch size to avoid timeouts)
    const { data: alerts, error: fetchError } = await supabase
      .from('alerts')
      .select('event_uuid, site_id, domain, event_type, severity, details, source, description, summary, occurred_at')
      .eq('ip_reputation_processed', false)
      .order('created_at', { ascending: true })
      .limit(500);

    if (fetchError) {
      console.error('Error fetching unprocessed alerts:', fetchError);
      return new Response(JSON.stringify({ error: 'Could not read the pending alerts' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!alerts || alerts.length === 0) {
      return new Response(JSON.stringify({ processed: 0, message: 'No pending alerts' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    console.log(`[batch-ip-reputation] Processing ${alerts.length} alerts`);

    // Extract IPs and aggregate data
    const ipAggregations = new Map<string, {
      siteIds: Set<string>;
      domains: Set<string>;
      eventTypes: Set<string>;
      critical: number;
      high: number;
      medium: number;
      low: number;
      total: number;
      firstSeen: string;
      lastSeen: string;
      orgId: string | null;
    }>();

    const processedIds: string[] = [];
    const candidateSiteIds = Array.from(new Set(
      alerts
        .filter((alert: any) => extractIP(alert) && alert.site_id)
        .map((alert: any) => alert.site_id),
    ));

    const siteUserIds = new Map<string, string>();
    const userOrgIds = new Map<string, string | null>();
    const siteOrgCache = new Map<string, string | null>();

    if (candidateSiteIds.length > 0) {
      const { data: sites, error: sitesError } = await supabase
        .from('sites')
        .select('id, user_id')
        .in('id', candidateSiteIds);

      if (sitesError) {
        console.error('Error fetching site owners for IP reputation:', sitesError);
      }

      const userIds = Array.from(new Set((sites || []).map((site: any) => site.user_id).filter(Boolean)));

      for (const site of sites || []) {
        if (site.user_id) siteUserIds.set(site.id, site.user_id);
      }

      if (userIds.length > 0) {
        const { data: profiles, error: profilesError } = await supabase
          .from('profiles')
          .select('user_id, organization_id')
          .in('user_id', userIds);

        if (profilesError) {
          console.error('Error fetching organizations for IP reputation:', profilesError);
        }

        for (const profile of profiles || []) {
          userOrgIds.set(profile.user_id, profile.organization_id || null);
        }
      }

      for (const siteId of candidateSiteIds) {
        const userId = siteUserIds.get(siteId);
        siteOrgCache.set(siteId, userId ? (userOrgIds.get(userId) || null) : null);
      }
    }

    for (const alert of alerts) {
      const ip = extractIP(alert);
      if (!ip) {
        processedIds.push(alert.event_uuid);
        continue;
      }

      if (!alert.site_id) {
        processedIds.push(alert.event_uuid);
        continue;
      }

      const orgId = siteOrgCache.get(alert.site_id) || null;

      if (!orgId) {
        processedIds.push(alert.event_uuid);
        continue;
      }

      const key = `${orgId}:${ip}`;
      let agg = ipAggregations.get(key);
      if (!agg) {
        agg = {
          siteIds: new Set(),
          domains: new Set(),
          eventTypes: new Set(),
          critical: 0, high: 0, medium: 0, low: 0,
          total: 0,
          firstSeen: alert.occurred_at,
          lastSeen: alert.occurred_at,
          orgId,
        };
        ipAggregations.set(key, agg);
      }

      agg.total++;
      if (alert.site_id) agg.siteIds.add(alert.site_id);
      if (alert.domain) agg.domains.add(alert.domain);
      if (alert.event_type) agg.eventTypes.add(alert.event_type);
      
      if (alert.severity === 'critical') agg.critical++;
      else if (alert.severity === 'high') agg.high++;
      else if (alert.severity === 'medium') agg.medium++;
      else if (alert.severity === 'low') agg.low++;

      if (alert.occurred_at < agg.firstSeen) agg.firstSeen = alert.occurred_at;
      if (alert.occurred_at > agg.lastSeen) agg.lastSeen = alert.occurred_at;

      processedIds.push(alert.event_uuid);
    }

    // Upsert aggregated data into ip_reputation
    let upsertCount = 0;
    for (const [key, agg] of ipAggregations) {
      const ip = key.split(':').slice(1).join(':'); // Handle IPv6
      
      const { error: upsertError } = await supabase.rpc('batch_upsert_ip_reputation', {
        p_org_id: agg.orgId,
        p_ip: ip,
        p_total: agg.total,
        p_site_ids: Array.from(agg.siteIds),
        p_domains: Array.from(agg.domains),
        p_event_types: Array.from(agg.eventTypes),
        p_critical: agg.critical,
        p_high: agg.high,
        p_medium: agg.medium,
        p_low: agg.low,
        p_first_seen: agg.firstSeen,
        p_last_seen: agg.lastSeen,
      });

      if (upsertError) {
        console.error(`Error upserting IP reputation for ${ip}:`, upsertError);
      } else {
        upsertCount++;
      }
    }

    // Mark alerts as processed in batches
    if (processedIds.length > 0) {
      const batchSize = 500;
      for (let i = 0; i < processedIds.length; i += batchSize) {
        const batch = processedIds.slice(i, i + batchSize);
        await supabase
          .from('alerts')
          .update({ ip_reputation_processed: true })
          .in('event_uuid', batch);
      }
    }

    console.log(`[batch-ip-reputation] Done: ${processedIds.length} alerts processed, ${upsertCount} IPs updated`);

    return new Response(JSON.stringify({
      processed: processedIds.length,
      ips_updated: upsertCount,
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('[batch-ip-reputation] Error:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});

function extractIP(alert: any): string | null {
  const details = alert.details;
  const source = alert.source;
  
  if (details) {
    const ip = details.ip_address || details.ip || details.source_ip || details.attacker_ip;
    if (ip) return ip;
  }

  if (source) {
    const ip = source.ip || source.ip_address;
    if (ip) return ip;
  }

  // Regex fallback from description/summary
  const text = `${alert.description || ''} ${alert.summary || ''}`;
  const match = text.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})/);
  return match ? match[1] : null;
}
