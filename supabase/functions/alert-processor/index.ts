import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { groupSimilarAlertIfNeeded, shouldSendGroupedNotification } from '../_shared/alert-grouping.ts';
import { createBellNotifications } from '../_shared/bell-notifications.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface AlertData {
  site_id: string;
  event_type: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  summary: string;
  description?: string;
  details?: Record<string, any>;
}

const handler = async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Internal endpoint: only other edge functions (siemwp-utils,
    // delegated-login-callback) call it, with the service role key. It is
    // deployed with verify_jwt=false, so the check is made here.
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!serviceRoleKey || authHeader !== `Bearer ${serviceRoleKey}`) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      serviceRoleKey
    );

    const { action, data } = await req.json();
    console.log(`Processing alert action: ${action}`, data);

    let result;

    // La detección y la resolución de heartbeats perdidos no pasan por aquí: las
    // hacen check-heartbeat-timeouts y heartbeat.
    switch (action) {
      case 'process_alert':
        result = await processAlert(supabase, data);
        break;
      case 'correlate_alerts':
        result = await correlateAlerts(supabase);
        break;
      case 'escalate_alerts':
        result = await escalateAlerts(supabase);
        break;
      default:
        return new Response(JSON.stringify({ error: 'Unknown action' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json', ...corsHeaders },
        });
    }

    return new Response(JSON.stringify(result), {
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });

  } catch (error: any) {
    console.error('Error in alert-processor:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { 
        status: 500,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      }
    );
  }
};

async function processAlert(supabase: any, alertData: any): Promise<any> {
  const eventType = alertData.event_type || alertData.alert_type;
  const summary = alertData.summary || alertData.title;
  const siteId = alertData.site_id;

  // If alert already has event_uuid (from createCanonicalAlert), skip dedup and go straight to notifications
  if (alertData.event_uuid) {
    console.log(`Canonical alert received: ${eventType} (${alertData.severity}) for site ${siteId} — triggering notifications`);
    await safeGroupSimilarAlert(supabase, alertData);
    await createBellNotifications(supabase, alertData);
    await triggerNotifications(supabase, alertData);
    return { alert: alertData, notified: true };
  }

  // Legacy path: dedup + insert + notify
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  
  const { data: duplicates } = await supabase
    .from('alerts')
    .select('event_uuid')
    .eq('site_id', siteId)
    .eq('event_type', eventType)
    .gte('created_at', oneHourAgo)
    .in('status', ['open', 'acknowledged']);

  if (duplicates && duplicates.length > 0) {
    console.log(`Duplicate alert suppressed: ${eventType} for site ${siteId}`);
    return { suppressed: true, reason: 'duplicate_within_hour' };
  }

  // Otherwise create canonical alert
  const now = new Date().toISOString();
  const { data: site } = await supabase
    .from('sites')
    .select('domain')
    .eq('id', siteId)
    .single();

  const { data: newAlert, error } = await supabase
    .from('alerts')
    .insert({
      event_uuid: crypto.randomUUID(),
      site_id: siteId,
      domain: site?.domain || 'unknown',
      event_type: eventType,
      severity: alertData.severity,
      occurred_at: now,
      detected_at: now,
      dedup_key: `${siteId}_${eventType}_${Date.now()}`,
      summary,
      description: alertData.description || summary,
      details: alertData.metadata || alertData.details || {},
      status: 'open',
      remediation: {
        summary: 'Review and investigate this alert',
        steps: ['Check the alert details', 'Investigate the source', 'Take appropriate action']
      }
    })
    .select()
    .single();

  if (error) throw error;

  await safeGroupSimilarAlert(supabase, newAlert);
  await createBellNotifications(supabase, newAlert);
  await triggerNotifications(supabase, newAlert);

  await supabase.from('system_activity_log').insert({
    activity_type: 'alert_processed',
    description: `Processed ${eventType} alert for site ${siteId}`,
    metadata: { alert_id: newAlert.event_uuid, severity: alertData.severity }
  });

  return { alert: newAlert };
}

async function safeGroupSimilarAlert(supabase: any, alert: any): Promise<void> {
  try {
    await groupSimilarAlertIfNeeded(supabase, alert);
  } catch (error: any) {
    console.warn('Smart alert grouping failed:', error?.message || error);
  }
}

async function triggerNotifications(supabase: any, alert: any): Promise<void> {
  if (!alert.site_id) return;

  // Get the organization_id for this alert's site
  const { data: site } = await supabase
    .from('sites')
    .select('user_id')
    .eq('id', alert.site_id)
    .single();

  if (!site) return;

  const { data: profile } = await supabase
    .from('profiles')
    .select('organization_id')
    .eq('user_id', site.user_id)
    .single();

  if (!profile?.organization_id) return;

  // Get realtime notification rules for this organization
  const { data: rules } = await supabase
    .from('notification_rules')
    .select('id, conditions')
    .eq('organization_id', profile.organization_id)
    .eq('rule_type', 'realtime')
    .eq('enabled', true);

  for (const rule of rules || []) {
    const conditions = rule.conditions || {};
    if (matchesConditions(alert, conditions)) {
      const shouldNotify = await shouldSendGroupedNotification(supabase, alert, rule.id);
      if (!shouldNotify) {
        console.log(`Grouped notification cooldown active for rule ${rule.id}, event_type ${alert.event_type} — skipping`);
        continue;
      }

      // Fallback cooldown: max 1 notification per rule + site + event_type every
      // 5 minutes. El site_id forma parte de la clave (igual que en
      // check-heartbeat-timeouts): sin él, una regla multi-dominio suprimía las
      // notificaciones de otros sitios durante la ventana.
      const cooldownKey = `notif_${rule.id}_${alert.site_id}_${alert.event_type}`;
      const { data: existingCooldown } = await supabase
        .from('alert_dedup_cache')
        .select('id')
        .eq('cache_key', cooldownKey)
        .gt('expires_at', new Date().toISOString())
        .limit(1);

      if (existingCooldown && existingCooldown.length > 0) {
        console.log(`Notification cooldown active for rule ${rule.id}, event_type ${alert.event_type} — skipping`);
        continue;
      }

      // Invoke the send-alert-notification function
      try {
        const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
        const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
        const resp = await fetch(`${supabaseUrl}/functions/v1/send-alert-notification`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${serviceRoleKey}`,
          },
          body: JSON.stringify({ alert, rule_id: rule.id }),
        });

        if (resp.ok) {
          // Insert cooldown record (5 minutes)
          await supabase.from('alert_dedup_cache').insert({
            cache_key: cooldownKey,
            alert_type: alert.event_type || 'notification',
            site_id: alert.site_id,
            expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          });
        }
      } catch (err: any) {
        console.error(`Failed to trigger notification for rule ${rule.id}:`, err.message);
      }
    }
  }
}

function matchesConditions(alert: any, conditions: any): boolean {
  if (conditions.severities?.length > 0 && !conditions.severities.includes(alert.severity)) return false;
  
  const alertType = alert.event_type || alert.alert_type;
  if (conditions.alert_types?.length > 0 && !conditions.alert_types.includes(alertType)) return false;
  if (conditions.site_ids?.length > 0 && !conditions.site_ids.includes(alert.site_id)) return false;

  return true;
}

async function correlateAlerts(supabase: any): Promise<any> {
  const recentTime = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  
  const { data: recentAlerts } = await supabase
    .from('alerts')
    .select('*')
    .gte('created_at', recentTime)
    .eq('status', 'open')
    .order('created_at', { ascending: false });

  let correlationsCreated = 0;

  for (let i = 0; i < (recentAlerts?.length || 0); i++) {
    for (let j = i + 1; j < (recentAlerts?.length || 0); j++) {
      const alert1 = recentAlerts![i];
      const alert2 = recentAlerts![j];

      const correlation = findCorrelation(alert1, alert2);
      if (correlation) {
        const { data: existing } = await supabase
          .from('alert_correlations')
          .select('id')
          .eq('parent_alert_id', alert1.event_uuid)
          .eq('child_alert_id', alert2.event_uuid)
          .single();

        if (!existing) {
          await supabase.from('alert_correlations').insert({
            parent_alert_id: alert1.event_uuid,
            child_alert_id: alert2.event_uuid,
            correlation_type: correlation.type,
            confidence_score: correlation.confidence
          });
          correlationsCreated++;
        }
      }
    }
  }

  return { correlationsCreated };
}

function findCorrelation(alert1: any, alert2: any): { type: string; confidence: number } | null {
  if (alert1.site_id === alert2.site_id && alert1.event_type !== alert2.event_type) {
    return { type: 'related', confidence: 0.8 };
  }

  const source1 = alert1.source || {};
  const source2 = alert2.source || {};
  
  if (alert1.event_type === alert2.event_type && 
      source1.ip === source2.ip && 
      source1.ip !== 'System') {
    return { type: 'duplicate', confidence: 0.9 };
  }

  return null;
}

async function escalateAlerts(supabase: any): Promise<any> {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  
  const { data: alertsToEscalate } = await supabase
    .from('alerts')
    .select('*')
    .eq('status', 'open')
    .lt('created_at', oneHourAgo)
    .neq('severity', 'critical');

  let escalated = 0;

  for (const alert of alertsToEscalate || []) {
    const newSeverity = alert.severity === 'high' ? 'critical' : 
                       alert.severity === 'medium' ? 'high' : 'medium';

    await supabase
      .from('alerts')
      .update({ severity: newSeverity, last_seen_at: new Date().toISOString() })
      .eq('event_uuid', alert.event_uuid);

    escalated++;

    await supabase.from('system_activity_log').insert({
      activity_type: 'alert_escalated',
      description: `Alert escalated from ${alert.severity} to ${newSeverity}`,
      metadata: { alert_id: alert.event_uuid, old_severity: alert.severity, new_severity: newSeverity }
    });
  }

  return { escalated };
}

serve(handler);
