import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { isCronRequest } from '../_shared/site-authorization.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (!isCronRequest(req)) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const RETENTION_DAYS = Number(Deno.env.get('ALERT_RETENTION_DAYS') ?? '365') || 365;
    console.log(`Starting cleanup of old alerts (retention ${RETENTION_DAYS} days)...`);

    // Every user profile; retention is global (ALERT_RETENTION_DAYS)
    const { data: owners, error: ownersError } = await supabaseClient
      .from('profiles')
      .select('user_id');

    if (ownersError) {
      console.error('Error fetching profiles:', ownersError);
      throw ownersError;
    }

    let totalDeleted = 0;
    const deletionResults: Array<{ user_id: string; deleted: number; retention_days: number }> = [];

    // Process each user's alerts
    for (const owner of owners || []) {
      const retentionDays = RETENTION_DAYS;
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

      console.log(`Processing user ${owner.user_id} with ${retentionDays} days retention`);

      // Get sites for this user
      const { data: sites } = await supabaseClient
        .from('sites')
        .select('id')
        .eq('user_id', owner.user_id);

      if (!sites || sites.length === 0) {
        console.log(`No sites found for user ${owner.user_id}`);
        continue;
      }

      const siteIds = sites.map(s => s.id);

      // Delete old alerts for this user's sites (canonical alerts table)
      const { data: deleted, error: deleteError } = await supabaseClient
        .from('alerts')
        .delete()
        .in('site_id', siteIds)
        .lt('created_at', cutoffDate.toISOString())
        .select();

      if (deleteError) {
        console.error(`Error deleting alerts for user ${owner.user_id}:`, deleteError);
        continue;
      }

      const deletedCount = deleted?.length || 0;
      totalDeleted += deletedCount;

      if (deletedCount > 0) {
        deletionResults.push({
          user_id: owner.user_id,
          deleted: deletedCount,
          retention_days: retentionDays
        });
        console.log(`Deleted ${deletedCount} alerts for user ${owner.user_id}`);
      }
    }

    console.log(`Successfully cleaned up ${totalDeleted} old alerts across all users`);

    // Also clean up alerts past the 2-day grace period from deleted domains
    let gracePeriodDeleted = 0;
    try {
      const { data: gpCount } = await supabaseClient.rpc('cleanup_scheduled_alert_deletions');
      gracePeriodDeleted = gpCount || 0;
      if (gracePeriodDeleted > 0) {
        console.log(`Cleaned up ${gracePeriodDeleted} alerts past 2-day grace period`);
      }
    } catch (gpErr) {
      console.warn('Grace period cleanup error:', gpErr);
    }

    // Clean up old delivery logs with the same retention
    let deliveryLogsDeleted = 0;
    try {
      for (const owner of owners || []) {
        const retentionDays = RETENTION_DAYS;
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

        // Get org_id for this user
        const { data: profile } = await supabaseClient
          .from('profiles')
          .select('organization_id')
          .eq('user_id', owner.user_id)
          .maybeSingle();

        if (profile?.organization_id) {
          const { data: deleted } = await supabaseClient
            .from('report_delivery_log')
            .delete()
            .eq('organization_id', profile.organization_id)
            .lt('created_at', cutoffDate.toISOString())
            .select();

          deliveryLogsDeleted += deleted?.length || 0;
        }
      }
      if (deliveryLogsDeleted > 0) {
        console.log(`Cleaned up ${deliveryLogsDeleted} old delivery log entries`);
      }
    } catch (dlErr) {
      console.warn('Delivery log cleanup error:', dlErr);
    }

    // Log cleanup activity
    await supabaseClient
      .from('system_activity_log')
      .insert({
        activity_type: 'alert_cleanup',
        description: `Automatic cleanup of old alerts completed`,
        metadata: {
          total_deleted: totalDeleted,
          users_processed: deletionResults.length,
          deletion_details: deletionResults,
          executed_at: new Date().toISOString()
        }
      });

    return new Response(
      JSON.stringify({ 
        success: true, 
        total_deleted: totalDeleted,
        users_processed: deletionResults.length,
        details: deletionResults,
        executed_at: new Date().toISOString()
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Unexpected error in cleanup-old-alerts:', error);
    return new Response(
      JSON.stringify({ 
        success: false, 
        error: 'Internal server error'
      }), 
      { 
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
});
