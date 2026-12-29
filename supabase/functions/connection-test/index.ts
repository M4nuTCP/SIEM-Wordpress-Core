import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  corsHeaders,
  validateSiemWpToken,
  jsonResponse,
} from '../_shared/siemwp-utils.ts';
import { authenticationError, serverError } from '../_shared/error-handler.ts';

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Validate token using shared validation function
    const validation = await validateSiemWpToken(req);
    if (!validation.valid) {
      return authenticationError(validation.error || 'Authentication failed');
    }

    const siteId = validation.siteId!;

    // Parse request body (optional, for internal logging only)
    const body = await req.json().catch(() => ({}));

    // Return success response (no internal details exposed)
    return jsonResponse({
      success: true,
      message: "Connection established.",
      timestamp: new Date().toISOString(),
    }, 200);

  } catch (error) {
    console.error('[ConnectionTest] Error:', error instanceof Error ? error.message : error);
    return serverError(error);
  }
});
