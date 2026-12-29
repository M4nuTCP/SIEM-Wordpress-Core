import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import {
  corsHeaders,
  validateSiemWpToken,
  checkRateLimit,
  rateLimitResponse,
  createSupabaseAdmin,
  createCanonicalAlert,
  jsonResponse,
  logActivity
} from '../_shared/siemwp-utils.ts';
import { validateUserManagementAlert } from '../_shared/validation.ts';
import { invalidInputError, authenticationError, serverError, methodNotAllowedError } from '../_shared/error-handler.ts';

serve(async (req) => {
  try {
    // Handle CORS preflight requests
    if (req.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // Only allow POST method
    if (req.method !== 'POST') {
      return methodNotAllowedError(req.method);
    }

    // Validate SIEM WordPress token
    const { siteId, error: tokenError } = await validateSiemWpToken(req);
    if (tokenError) {
      return authenticationError(tokenError);
    }

    // Check rate limits
    const rateLimitResult = checkRateLimit(siteId, 200, 'manage-user');
    if (rateLimitResult.allowed !== true) {
      console.error('[ManageUser] Rate limit exceeded', { siteId });
      return rateLimitResponse(rateLimitResult);
    }

    // Parse and validate request body
    let body;
    try {
      body = await req.json();
    } catch {
      return invalidInputError('Invalid JSON body');
    }

    // Validate using schema
    const validation = validateUserManagementAlert(body);
    if (!validation.success) {
      console.error('[ManageUser] Validation failed', { error: validation.error });
      return invalidInputError(validation.error || 'Validation failed');
    }

    const { alert_type, severity, title, message, details } = validation.data!;

    // Validate alert type (specific to user management)
    const validUserAlertTypes = ['user_management', 'user_role_changed', 'user_created', 'user_deleted'];
    if (!validUserAlertTypes.includes(alert_type)) {
      console.error('[ManageUser] Invalid alert type', { alert_type });
      return invalidInputError('Invalid alert type');
    }

    const { action, user_id, user_login, user_email } = details;

    // Create Supabase admin client
    const supabase = createSupabaseAdmin();

    // Create canonical alert
    const { alert: canonicalAlert, error: canonicalError } = await createCanonicalAlert(supabase, {
      siteId,
      alertType: alert_type,
      severity,
      title,
      message,
      details
    });

    if (canonicalError) {
      console.error('[ManageUser] Failed to create canonical alert:', canonicalError);
      return serverError(new Error('Failed to create alert'));
    }

    // Log activity (without exposing user details in logs)
    await logActivity(
      supabase,
      'user_management_alert_received',
      `User management alert received: ${action}`,
      {
        site_id: siteId,
        alert_type,
        severity,
        action
      }
    );

    return jsonResponse({
      message: 'Alert received successfully',
      alert_id: canonicalAlert.event_uuid
    });

  } catch (error) {
    console.error('[ManageUser] Unexpected error:', error instanceof Error ? error.message : error);
    return serverError(error);
  }
});
