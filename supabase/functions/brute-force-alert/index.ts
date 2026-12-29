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
  checkDeduplicated,
} from '../_shared/siemwp-utils.ts';

interface BruteForceAlert {
  site_id: string;
  ip_address: string;
  username?: string; // Optional for breach alerts
  total_attempts: number;
  recent_attempts?: number; // Optional for breach alerts
  attack_duration_seconds: number;
  alert_type?: string; // Optional field from plugin
  severity?: string; // Optional field from plugin
  title?: string; // Optional field from plugin
  message?: string; // Optional field from plugin
  details?: {
    breach?: boolean;
    successful_user?: string;
    unique_usernames_tried?: number;
    usernames_tried?: string[];
    attack_duration?: number;
    risk_level?: string;
    recommended_action?: string;
    [key: string]: any;
  };
}

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    // Validate token and get site ID
    const validation = await validateSiemWpToken(req);
    if (!validation.valid) {
      return jsonResponse({ error: validation.error }, 401);
    }

    const siteId = validation.siteId!;

    // Check rate limit
    const rateLimitResult = checkRateLimit(siteId, 200, 'brute-force-alert');
    if (rateLimitResult.allowed !== true) {
      return rateLimitResponse(rateLimitResult);
    }

    // Parse request body
    const bodyRead = await readAlertBody(req);
    if (!bodyRead.ok) {
      return jsonResponse({ error: bodyRead.error }, bodyRead.status);
    }
    const alertData: BruteForceAlert = bodyRead.body;

    // Store the complete original payload
    const originalPayload = { ...alertData };

    // Validate required fields
    if (!alertData.ip_address || !alertData.total_attempts) {
      return jsonResponse({ error: 'Missing required fields: ip_address, total_attempts' }, 400);
    }

    // Validate that site_id matches token
    if (alertData.site_id !== siteId) {
      return jsonResponse({ error: 'Site ID mismatch' }, 403);
    }

    const supabase = createSupabaseAdmin();

    // Check for deduplication (prevent spam from same IP)
    const identifier = alertData.ip_address;
    const isDuplicated = await checkDeduplicated(supabase, siteId, 'brute_force_attack', identifier);
    
    if (isDuplicated) {
      return jsonResponse({
        success: true,
        message: 'Alert deduplicated - similar alert recently processed',
        deduplicated: true
      }, 200);
    }

    // Get site details
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('domain, name, user_id')
      .eq('id', siteId)
      .single();

    if (siteError || !site) {
      return jsonResponse({ error: 'Site not found' }, 404);
    }

    // Detect alert type - breach or normal brute force
    const isBreach = alertData.details?.breach === true;
    
    let severity: string;
    let title: string;
    let message: string;
    let alertType: string;
    let targetUser: string;

    if (isBreach) {
      // Successful login after brute force - always critical
      severity = 'critical';
      alertType = 'successful_login_after_brute_force';
      targetUser = alertData.details?.successful_user || 'unknown';
      title = alertData.title || `Successful Login After Brute Force Attack`;
      message = alertData.message || `BREACH: User "${targetUser}" successfully logged in after ${alertData.total_attempts} failed attempts from IP ${alertData.ip_address}`;
    } else {
      // Regular brute force attack
      severity = alertData.total_attempts >= 50 ? 'critical' : 
                 alertData.total_attempts >= 20 ? 'high' : 'medium';
      alertType = 'brute_force_attack';
      targetUser = alertData.username || 'unknown';
      title = alertData.title || `Brute Force Attack - ${alertData.total_attempts} attempts`;
      message = alertData.message || `Brute force attack detected from IP ${alertData.ip_address} targeting username "${targetUser}". Total attempts: ${alertData.total_attempts} (${alertData.recent_attempts || 0} recent). Attack duration: ${Math.round(alertData.attack_duration_seconds / 60)} minutes.`;
    }

    const alertDetails = {
      ip_address: alertData.ip_address,
      username: targetUser,
      total_attempts: alertData.total_attempts,
      recent_attempts: alertData.recent_attempts,
      attack_duration_seconds: alertData.attack_duration_seconds,
      site_domain: site.domain,
      site_name: site.name,
      detection_time: new Date().toISOString(),
      site_url: `https://${site.domain}`,
      // Include breach-specific details if available
      ...(isBreach && alertData.details && {
        breach: true,
        successful_user: alertData.details.successful_user,
        unique_usernames_tried: alertData.details.unique_usernames_tried,
        usernames_tried: alertData.details.usernames_tried,
        attack_duration: alertData.details.attack_duration,
        risk_level: alertData.details.risk_level,
        recommended_action: alertData.details.recommended_action
      })
    };

    try {
      // Create canonical alert
      const { alert: canonicalAlert, error: canonicalError } = await createCanonicalAlert(supabase, {
        siteId,
        alertType,
        severity,
        title,
        message,
        details: alertDetails,
      });

      if (canonicalError) {
        console.error('Error creating canonical alert:', canonicalError);
        // The plugin keeps the alert in its own retry queue on any 5xx.
        return jsonResponse({ error: 'Failed to create alert' }, 500);
      }

      // Log security event
      await supabase
        .from('security_events')
        .insert({
          event_type: isBreach ? 'successful_login_after_brute_force' : 'brute_force_detected',
          severity: severity,
          description: isBreach 
            ? `Successful login after brute force: User "${targetUser}" logged in after ${alertData.total_attempts} attempts from ${alertData.ip_address}`
            : `Brute force attack from ${alertData.ip_address} with ${alertData.total_attempts} attempts`,
          source_ip: alertData.ip_address,
          metadata: {
            ...alertDetails,
            alert_id: canonicalAlert.event_uuid,
            alert_type: alertType
          }
        });

      // Log activity
      await logActivity(supabase, 'alert_received', `Brute force alert received: ${alertData.total_attempts} attempts`, {
        site_id: siteId,
        alert_type: 'brute_force_attack',
        severity,
        ip_address: alertData.ip_address,
        alert_id: canonicalAlert.event_uuid,
      });

      return jsonResponse({
        success: true,
        alert_id: canonicalAlert.event_uuid,
        message: 'Brute force alert created successfully',
        block_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/block-ip`
      });

    } catch (error) {
      console.error('Error processing brute force alert:', error);
      return jsonResponse({ error: 'Failed to process alert' }, 500);
    }

  } catch (error) {
    console.error('Error processing brute force alert:', error);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
});
