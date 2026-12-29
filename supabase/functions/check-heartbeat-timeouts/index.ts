import { probeConnection } from '../_shared/connection-probe.ts'
import { syncOrganizationWhitelist } from '../_shared/organization-whitelist.ts'
import { connectionAlertCopy } from '../_shared/connection-alert-copy.ts'
import { serve } from 'https://deno.land/std@0.208.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { createBellNotifications } from '../_shared/bell-notifications.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
}

type HeartbeatDisconnectSetting = {
  enabled?: boolean
  timeout_hours?: number
  cooldown_hours?: number
  recipients?: string[]
  smtp_account_id?: string | null
}

const HEARTBEAT_SYSTEM_RULE_NAME = 'SIEM WordPress disconnection alerts'
// Name given by earlier versions; the rule is renamed on its next update.
const HEARTBEAT_OLD_RULE_NAME = 'Avisos de desconexión SIEM WordPress'

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function parseTimeoutHours() {
  const raw = Number(Deno.env.get('HEARTBEAT_TIMEOUT_HOURS') || '26')
  if (!Number.isFinite(raw) || raw < 8 || raw > 168) return 26
  return raw
}

function normalizeEmailList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value
    .map((email) => String(email || '').trim().toLowerCase())
    .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    .filter((email) => {
      if (seen.has(email)) return false
      seen.add(email)
      return true
    })
}

async function triggerNotifications(supabase: any, alert: any): Promise<void> {
  if (!alert.site_id) return

  const { data: site } = await supabase
    .from('sites')
    .select('user_id')
    .eq('id', alert.site_id)
    .single()

  if (!site) return

  const { data: profile } = await supabase
    .from('profiles')
    .select('organization_id')
    .eq('user_id', site.user_id)
    .single()

  if (!profile?.organization_id) return

  await syncHeartbeatDisconnectRule(supabase, profile.organization_id)

  const { data: rules } = await supabase
    .from('notification_rules')
    .select('id, conditions')
    .eq('organization_id', profile.organization_id)
    .eq('rule_type', 'realtime')
    .eq('enabled', true)

  for (const rule of rules || []) {
    const conditions = rule.conditions || {}
    const alertType = alert.event_type || alert.alert_type
    if (conditions.severities?.length > 0 && !conditions.severities.includes(alert.severity)) continue
    if (conditions.alert_types?.length > 0 && !conditions.alert_types.includes(alertType)) continue
    if (conditions.site_ids?.length > 0 && !conditions.site_ids.includes(alert.site_id)) continue

    const cooldownHours = Number(conditions.cooldown_hours || 0)
    const cooldownMs = Number.isFinite(cooldownHours) && cooldownHours > 0
      ? Math.min(cooldownHours, 168) * 60 * 60 * 1000
      : 5 * 60 * 1000
    const cooldownKey = `notif_${rule.id}_${alert.site_id}_${alert.event_type}_${alert.details?.connection_state || 'unknown'}`
    const { data: existingCooldown } = await supabase
      .from('alert_dedup_cache')
      .select('id')
      .eq('cache_key', cooldownKey)
      .gt('expires_at', new Date().toISOString())
      .limit(1)

    if (existingCooldown && existingCooldown.length > 0) continue

    try {
      const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
      const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
      const resp = await fetch(`${supabaseUrl}/functions/v1/send-alert-notification`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({ alert, rule_id: rule.id }),
      })

      if (resp.ok) {
        await supabase.from('alert_dedup_cache').insert({
          cache_key: cooldownKey,
          alert_type: alert.event_type || 'notification',
          site_id: alert.site_id,
          expires_at: new Date(Date.now() + cooldownMs).toISOString(),
        })
      }
    } catch (err: any) {
      console.error('[check-heartbeat-timeouts] Notification failed', { ruleId: rule.id, message: err?.message })
    }
  }
}

async function syncHeartbeatDisconnectRule(supabase: any, organizationId: string): Promise<void> {
  const { data: settingRow } = await supabase
    .from('organization_settings')
    .select('setting_value')
    .eq('organization_id', organizationId)
    .eq('setting_key', 'heartbeat_disconnect_alerts')
    .maybeSingle()

  const setting = (settingRow?.setting_value || {}) as HeartbeatDisconnectSetting
  const recipients = normalizeEmailList(setting.recipients)
  const smtpAccountId = setting.smtp_account_id ? String(setting.smtp_account_id) : null
  const enabled = setting.enabled === true && recipients.length > 0 && !!smtpAccountId
  const conditions = {
    severities: ['medium', 'high', 'critical'],
    alert_types: ['heartbeat_lost'],
    site_ids: [],
    cooldown_hours: Math.min(168, Math.max(1, Number(setting.cooldown_hours) || 24)),
    managed_by: 'heartbeat_disconnect_alerts',
  }

  const { data: existingRule } = await supabase
    .from('notification_rules')
    .select('id, enabled, recipients, smtp_account_id')
    .eq('organization_id', organizationId)
    .in('name', [HEARTBEAT_SYSTEM_RULE_NAME, HEARTBEAT_OLD_RULE_NAME])
    .eq('rule_type', 'realtime')
    .limit(1)
    .maybeSingle()

  if (!enabled) {
    if (existingRule?.id && existingRule.enabled) {
      await supabase
        .from('notification_rules')
        .update({ enabled: false, updated_at: new Date().toISOString() })
        .eq('id', existingRule.id)
    }
    return
  }

  const payload = {
    organization_id: organizationId,
    name: HEARTBEAT_SYSTEM_RULE_NAME,
    enabled: true,
    rule_type: 'realtime',
    smtp_account_id: smtpAccountId,
    recipients,
    conditions,
    email_subject: 'SIEM WordPress: connection check - {dominio}',
    updated_at: new Date().toISOString(),
  }

  if (existingRule?.id) {
    await supabase
      .from('notification_rules')
      .update(payload)
      .eq('id', existingRule.id)
    return
  }

  await supabase
    .from('notification_rules')
    .insert(payload)
}

serve(async (req) => {
  if(req.method==='OPTIONS')return new Response(null,{headers:corsHeaders})
  if(req.method!=='POST')return jsonResponse({error:'Method not allowed'},405)
  const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||''
  const secret=Deno.env.get('CRON_SECRET')||''
  if(!(key && req.headers.get('authorization')==='Bearer '+key) && !(secret && req.headers.get('x-cron-secret')===secret))return jsonResponse({error:'Unauthorized'},401)
  try {
    const db=createClient(Deno.env.get('SUPABASE_URL')||'',key)
    const claimed=await db.rpc('claim_due_connection_checks',{p_default_hours:Math.round(parseTimeoutHours())})
    if(claimed.error)throw claimed.error
    const results=[]
    for(let start=0;start<claimed.data.length;start+=5){
      results.push(...await Promise.allSettled(claimed.data.slice(start,start+5).map(async (site:any)=>{
        const observation=await probeConnection(site)
        const saved=await db.rpc('finish_connection_check',{p_site:site.id,p_lease:site.lease,p_reference:site.last_heartbeat,p_verified:observation.pluginVerified,p_web:observation.webResult,p_http:observation.webStatus})
        if(saved.error)throw saved.error
        if(saved.data && observation.pluginVerified)await syncOrganizationWhitelist(db,{id:site.id,domain:site.domain,status:'active'})
        if(!saved.data?.confirmed_failure)return {checked:true,plugin_verified:observation.pluginVerified}
        const copy=connectionAlertCopy(observation.kind,site.domain)
        const details={reason:'heartbeat_timeout',connection_state:observation.kind,last_heartbeat:site.last_heartbeat,timeout_hours:site.timeout_hours,external_check_at:saved.data.checked_at,web_result:observation.webResult,http_status:observation.webStatus,consecutive_checks:saved.data.consecutive_failures}
        const alert=await db.rpc('save_connection_alert',{p_site:site.id,p_checked:saved.data.checked_at,p_reference:site.last_heartbeat,p_kind:observation.kind,p_alert:{...copy,details}})
        if(alert.error)throw alert.error
        if(alert.data?.notify){await createBellNotifications(db,alert.data.alert);await triggerNotifications(db,alert.data.alert)}
        return {checked:true,alert_created:!!alert.data?.notify}
      })))
    }
    return jsonResponse({success:true,checked:results.filter(r=>r.status==='fulfilled').length,failed:results.filter(r=>r.status==='rejected').length})
  }catch{return jsonResponse({error:'Could not verify connection states'},500)}
})
