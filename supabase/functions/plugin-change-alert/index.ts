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
    const rateLimitResult = checkRateLimit(siteId, 200, 'plugin-change-alert');
    if (rateLimitResult.allowed !== true) {
      return rateLimitResponse(rateLimitResult);
    }

    // Parse request body
    const bodyRead = await readAlertBody(req);
    if (!bodyRead.ok) {
      return jsonResponse({ error: bodyRead.error }, bodyRead.status);
    }
    const body = bodyRead.body;
    let { alert_type, severity } = body;
    const { title, message, details } = body;

    // Store the complete original payload
    const originalPayload = { ...body, site_id: siteId };

    // Validate required fields
    if (!alert_type || !severity || !title || !message) {
      return jsonResponse({ error: 'Missing required fields' }, 400);
    }

    // Map generic alert_type to specific types based on details.action
    if (alert_type === 'plugin_change' && details?.action) {
      const actionMap = {
        'installed': 'plugin_installed',
        'activated': 'plugin_activated',
        'deactivated': 'plugin_deactivated',
        'deleted': 'plugin_deleted',
        'updated': 'plugin_updated'
      };
      alert_type = actionMap[details.action] || alert_type;
    }

    // Force info severity for lifecycle events
    const infoAlertTypes = ['plugin_installed', 'plugin_activated', 'plugin_deactivated', 'plugin_updated'];
    if (infoAlertTypes.includes(alert_type)) {
      severity = 'info';
    }

    // Validate severity
    const validSeverities = ['low', 'medium', 'high', 'critical', 'info'];
    if (!validSeverities.includes(severity)) {
      return jsonResponse({ error: 'Invalid severity' }, 400);
    }

    // Validate alert type (now includes mapped types)
    const validAlertTypes = ['plugin_change', 'plugin_installed', 'plugin_activated', 'plugin_deactivated', 'plugin_deleted', 'plugin_updated'];
    if (!validAlertTypes.includes(alert_type)) {
      return jsonResponse({ error: 'Invalid alert type' }, 400);
    }

    const supabase = createSupabaseAdmin();

    // Server-side deduplication: check if same alert_type + slug was received in last 60 seconds
    const slug = details?.plugin_slug || details?.slug || details?.name || 'unknown';
    const dedupCacheKey = `${siteId}_${alert_type}_${slug}`;
    
    const { data: existingDedup } = await supabase
      .from('alert_dedup_cache')
      .select('id')
      .eq('cache_key', dedupCacheKey)
      .eq('site_id', siteId)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();

    if (existingDedup) {
      console.log(`[plugin-change-alert] Duplicate suppressed: ${alert_type} for ${slug} on site ${siteId}`);
      return jsonResponse({
        success: true,
        deduplicated: true,
        message: 'Duplicate alert suppressed (within 60s window)',
      });
    }

    // Insert dedup cache entry (60 second window)
    await supabase
      .from('alert_dedup_cache')
      .upsert({
        cache_key: dedupCacheKey,
        site_id: siteId,
        alert_type: alert_type,
        expires_at: new Date(Date.now() + 60000).toISOString(),
      }, { onConflict: 'cache_key' })
      .select();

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
    await logActivity(supabase, 'alert_received', `Plugin change alert received: ${alert_type}`, {
      site_id: siteId,
      alert_type,
      severity,
      alert_id: canonicalAlert.event_uuid,
    });

    return jsonResponse({
      success: true,
      alert_id: canonicalAlert.event_uuid,
      message: 'Plugin change alert created successfully',
    });

  } catch (error) {
    console.error('Error processing plugin change alert:', error);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
});
