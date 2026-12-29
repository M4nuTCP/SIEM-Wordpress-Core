import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { processReportAutomations } from '../_shared/report-scheduler.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};

function jsonResponse(data: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function hasValidCronSecret(req: Request) {
  const configuredSecret = Deno.env.get('CRON_SECRET') ?? '';
  const providedSecret = req.headers.get('x-cron-secret') ?? '';

  if (!configuredSecret) {
    console.error('[schedule-reports] CRON_SECRET is not configured');
    return false;
  }

  return providedSecret.length > 0 && providedSecret === configuredSecret;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (!hasValidCronSecret(req)) {
    return jsonResponse({ success: false, error: 'Unauthorized' }, 401);
  }

  let body: any = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }

  if (body?.automation_id) {
    return jsonResponse({
      success: false,
      error: 'Manual report execution is not allowed on the cron endpoint',
    }, 400);
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    console.log('[schedule-reports] Running scheduled reports check...');

    const now = new Date().toISOString();
    const { data: dueAutomations, error } = await supabaseClient
      .from('report_automations')
      .select('*, report_templates(*)')
      .eq('enabled', true)
      .or(`next_run.is.null,next_run.lte.${now}`);

    if (error) {
      throw error;
    }

    console.log(`[schedule-reports] Found ${dueAutomations?.length || 0} due automations`);

    const results = await processReportAutomations(supabaseClient, dueAutomations || [], {
      isManualRun: false,
      now,
    });

    console.log('[schedule-reports] Scheduled reports processing completed:', results);

    return jsonResponse({
      success: true,
      processed: results.length,
      results,
    });
  } catch (error: any) {
    console.error('[schedule-reports] Error:', error);
    return jsonResponse({ success: false, error: 'Internal server error' }, 500);
  }
});
