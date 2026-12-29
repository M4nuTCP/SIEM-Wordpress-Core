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
    const rateLimitResult = checkRateLimit(siteId, 200, 'suspicious-query-alert');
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

    // Validate alert type for suspicious queries
    const validAlertTypes = [
      'suspicious_query',
      'sql_injection_attempt', 
      'database_tampering',
      'unauthorized_query',
      'malicious_sql'
    ];
    if (!validAlertTypes.includes(alert_type)) {
      return jsonResponse({ error: 'Invalid alert type for suspicious query' }, 400);
    }

    const supabase = createSupabaseAdmin();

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

    // Log security event
    await supabase
      .from('security_events')
      .insert({
        event_type: 'suspicious_query_detected',
        severity: severity,
        description: `Suspicious database query detected: ${title}`,
        metadata: {
          alert_type,
          site_id: siteId,
          ...details
        }
      });

    // Log activity
    await logActivity(supabase, 'alert_received', `Suspicious query alert received: ${alert_type}`, {
      site_id: siteId,
      alert_type,
      severity,
      alert_id: canonicalAlert.event_uuid,
    });

    return jsonResponse({
      success: true,
      alert_id: canonicalAlert.event_uuid,
      message: 'Suspicious query alert created successfully',
    });

  } catch (error) {
    console.error('Error processing suspicious query alert:', error);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
});
