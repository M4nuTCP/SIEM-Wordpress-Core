import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import {
  readAlertBody,
  corsHeaders,
  validateSiemWpToken,
  checkRateLimit,
  rateLimitResponse,
  createCanonicalAlert,
  createSupabaseAdmin,
  jsonResponse,
  logActivity,
} from '../_shared/siemwp-utils.ts';

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    // Validate token
    const validation = await validateSiemWpToken(req);
    if (!validation.valid) {
      return jsonResponse({ error: validation.error }, 401);
    }

    const siteId = validation.siteId!;

    // Check rate limit
    const rateLimitResult = checkRateLimit(siteId, 200, 'generic-alert');
    if (rateLimitResult.allowed !== true) {
      return rateLimitResponse(rateLimitResult);
    }

    // Parse request body
    const bodyRead = await readAlertBody(req);
    if (!bodyRead.ok) {
      return jsonResponse({ error: bodyRead.error }, bodyRead.status);
    }
    const body = bodyRead.body;
    const { alert_type, severity, title, message, details } = body;

    // Store the complete original payload
    const originalPayload = { ...body, site_id: siteId };

    // Validate required fields
    if (!alert_type || !severity || !title || !message) {
      return jsonResponse({ error: 'Missing required fields' }, 400);
    }

    // Validate severity
    const validSeverities = ['low', 'medium', 'high', 'critical', 'info'];
    if (!validSeverities.includes(severity)) {
      return jsonResponse({ error: 'Invalid severity' }, 400);
    }

    // Validate alert type (flexible for generic alerts)
    const validAlertTypes = [
      // Security alerts
      'suspicious_query',
      'sql_injection_attempt',
      'xss_attempt',
      'malware_detected',
      'unauthorized_access',
      'suspicious_activity',
      'security_violation',
      'custom_alert',
      'other',
      
      // System alerts
      'system_notification',      // General system notifications
      'panic_mode_activated',     // Anti-collapse panic mode
      'rate_limit_exceeded',      // Rate limiting events
      'system_overload',          // System overload conditions
      'aggregation_enabled',      // Alert aggregation mode
      'plugin_error',             // Plugin-level errors
      'sync_error',               // Synchronization errors
      
      // IP Management
      'ip_blocked',               // IP blocking alerts
      'ip_unblocked'              // IP unblocking alerts
    ];
    if (!validAlertTypes.includes(alert_type)) {
      return jsonResponse({ error: 'Invalid alert type' }, 400);
    }

    const supabase = createSupabaseAdmin();

    // Handle IP blocking/unblocking
    if (alert_type === 'ip_blocked' && details?.ip_address) {
      const duration = details.duration || '24h';
      const DURATION_MAP: Record<string, number> = {
        '1min': 60, '10min': 600, '30min': 1800, '1h': 3600,
        '6h': 21600, '24h': 86400, '1week': 604800,
        '1month': 2592000, '1year': 31536000
      };
      
      const expiresAt = duration !== 'permanent' && DURATION_MAP[duration]
        ? new Date(Date.now() + DURATION_MAP[duration] * 1000)
        : null;

      await supabase.from('blocked_ips').insert({
        site_id: siteId,
        ip_address: details.ip_address,
        reason: details.reason || 'Automatic block',
        block_duration: duration,
        expires_at: expiresAt,
        duration_seconds: DURATION_MAP[duration] || null,
        blocked_by_user_id: siteId,
        is_active: true
      });
    } else if (alert_type === 'ip_unblocked' && details?.ip_address) {
      await supabase.from('blocked_ips')
        .update({ is_active: false, unblock_reason: details.reason || 'Automatic unblock' })
        .eq('site_id', siteId)
        .eq('ip_address', details.ip_address)
        .eq('is_active', true);
    }

    // Skip SIEM alert creation for ip_blocked/ip_unblocked - only Auto-Block alerts should appear
    if (alert_type === 'ip_blocked' || alert_type === 'ip_unblocked') {
      return jsonResponse({ success: true, message: 'IP action processed (no SIEM alert)' });
    }

    // Create canonical alert
    const { alert: canonicalAlert, error: canonicalError } = await createCanonicalAlert(supabase, {
      siteId,
      alertType: alert_type,
      severity,
      title,
      message,
      details: details || {},
    });

    if (canonicalError) {
      console.error('Error creating canonical alert:', canonicalError);
      return jsonResponse({ error: 'Failed to create alert' }, 500);
    }

    // Log activity
    await logActivity(supabase, 'alert_received', `Generic alert received: ${alert_type}`, {
      site_id: siteId,
      alert_type,
      severity,
      alert_id: canonicalAlert.event_uuid,
    });

    return jsonResponse({
      success: true,
      alert_id: canonicalAlert.event_uuid,
      message: 'Generic alert created successfully',
    });

  } catch (error) {
    console.error('Error processing generic alert:', error);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
});
