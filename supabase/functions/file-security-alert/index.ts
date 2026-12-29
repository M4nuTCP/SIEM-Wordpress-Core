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
    const rateLimitResult = checkRateLimit(siteId, 200, 'file-security-alert');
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

    // Validate alert type
    const validAlertTypes = ['php_file_uploaded', 'suspicious_file_modification', 'file_security_violation'];
    if (!validAlertTypes.includes(alert_type)) {
      return jsonResponse({ error: 'Invalid alert type' }, 400);
    }

    const supabase = createSupabaseAdmin();
    const normalizedDetails = normalizeFileSecurityDetails(details || {});
    const canonicalTitle = alert_type === 'php_file_uploaded' && normalizedDetails.filename && !String(title).includes(String(normalizedDetails.filename))
      ? String(title) + ': ' + String(normalizedDetails.filename)
      : title;

    // Create canonical alert
    const { alert: canonicalAlert, error: canonicalError } = await createCanonicalAlert(supabase, {
      siteId,
      alertType: alert_type,
      severity,
      title: canonicalTitle,
      message,
      details: normalizedDetails,
    });

    if (canonicalError) {
      console.error('Error creating canonical alert:', canonicalError);
      return jsonResponse({ error: 'Failed to create alert' }, 500);
    }

    // Log activity
    await logActivity(supabase, 'alert_received', `File security alert received: ${alert_type}`, {
      site_id: siteId,
      alert_type,
      severity,
      alert_id: canonicalAlert.event_uuid,
    });

    return jsonResponse({
      success: true,
      alert_id: canonicalAlert.event_uuid,
      message: 'File security alert created successfully',
    });

  } catch (error) {
    console.error('Error processing file security alert:', error);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
});

function normalizeString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeFileSecurityDetails(rawDetails: unknown): Record<string, unknown> {
  const details = rawDetails && typeof rawDetails === 'object' ? rawDetails as Record<string, unknown> : {};
  const normalized: Record<string, unknown> = { ...details };
  const fileName = normalizeString(details.filename) || normalizeString(details.file_name);
  const filePath = normalizeString(details.file_path) || normalizeString(details.absolute_path) || normalizeString(details.full_path);
  const relativePath = normalizeString(details.relative_path) || normalizeString(details.upload_relative_path);
  const sha256 = normalizeString(details.file_sha256) || normalizeString(details.sha256) || normalizeString(details.hash);
  const md5 = normalizeString(details.file_md5) || normalizeString(details.md5);
  const userIp = normalizeString(details.user_ip);
  const userLogin = normalizeString(details.user_login);
  const mitigationStatus = normalizeString(details.mitigation_status);
  const mitigationAction = normalizeString(details.mitigation_action);
  const mitigationReason = normalizeString(details.mitigation_reason);

  if (fileName) {
    normalized.filename = fileName;
    normalized.file_name = fileName;
  }

  if (filePath) {
    normalized.file_path = filePath;
    normalized.absolute_path = filePath;
  }

  if (relativePath) normalized.relative_path = relativePath;

  if (sha256) {
    normalized.file_sha256 = sha256;
    normalized.hash = sha256;
    normalized.hash_algorithm = normalized.hash_algorithm || 'sha256';
  }

  if (md5) normalized.file_md5 = md5;

  normalized.hashes = {
    ...(typeof details.hashes === 'object' && details.hashes !== null ? details.hashes as Record<string, unknown> : {}),
    ...(sha256 ? { sha256 } : {}),
    ...(md5 ? { md5 } : {}),
  };

  if (userIp && !normalized.ip_address) normalized.ip_address = userIp;
  if (userLogin && !normalized.username) normalized.username = userLogin;
  if (mitigationStatus) normalized.mitigation_status = mitigationStatus;
  if (mitigationAction) normalized.mitigation_action = mitigationAction;
  if (mitigationReason) normalized.mitigation_reason = mitigationReason;

  return normalized;
}
