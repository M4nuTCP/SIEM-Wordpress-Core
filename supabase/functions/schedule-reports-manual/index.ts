import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { processReportAutomations } from '../_shared/report-scheduler.ts';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function jsonResponse(data: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function getAuthenticatedUser(supabaseClient: any, req: Request) {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization');
  if (!authHeader) {
    return { user: null, error: 'Missing authorization' };
  }

  const jwt = authHeader.replace(/^Bearer\s+/i, '');
  const { data: { user }, error } = await getUserEnforcingMfa(supabaseClient, req, jwt);
  if (error || !user) {
    return { user: null, error: 'Unauthorized' };
  }

  return { user, error: null };
}

async function getUserContext(supabaseClient: any, userId: string) {
  const { data: profile, error: profileError } = await supabaseClient
    .from('profiles')
    .select('organization_id')
    .eq('user_id', userId)
    .maybeSingle();

  if (profileError || !profile?.organization_id) {
    return { profile: null, roles: [], error: 'Organization not found' };
  }

  const { data: roles, error: rolesError } = await supabaseClient
    .from('user_roles')
    .select('role')
    .eq('user_id', userId);

  if (rolesError) {
    return { profile: null, roles: [], error: 'Roles not found' };
  }

  return { profile, roles: roles || [], error: null };
}

async function validateAutomationScope(supabaseClient: any, automation: any, organizationId: string) {
  if (!automation || automation.organization_id !== organizationId) {
    return false;
  }

  const template = automation.report_templates;
  if (!template || template.organization_id !== organizationId) {
    return false;
  }

  const siteIds = automation.site_ids || [];
  if (siteIds.length > 0) {
    const { data: sites, error: sitesError } = await supabaseClient
      .from('sites')
      .select('id, user_id')
      .in('id', siteIds);

    if (sitesError || !sites || sites.length !== siteIds.length) {
      return false;
    }

    const siteUserIds = Array.from(new Set(sites.map((site: any) => site.user_id).filter(Boolean)));
    const { data: profiles, error: profilesError } = await supabaseClient
      .from('profiles')
      .select('user_id, organization_id')
      .in('user_id', siteUserIds);

    if (profilesError || !profiles || profiles.length !== siteUserIds.length) {
      return false;
    }

    if (!profiles.every((profile: any) => profile.organization_id === organizationId)) {
      return false;
    }
  }

  if (automation.smtp_account_id) {
    const { data: smtpAccount, error: smtpError } = await supabaseClient
      .from('smtp_accounts')
      .select('id')
      .eq('id', automation.smtp_account_id)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (smtpError || !smtpAccount) {
      return false;
    }
  }

  return true;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const { user, error: authError } = await getAuthenticatedUser(supabaseClient, req);
    if (authError || !user) {
      return jsonResponse({ success: false, error: 'Unauthorized' }, 401);
    }

    let body: any = null;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400);
    }

    const automationId = body?.automation_id;
    if (!automationId || typeof automationId !== 'string') {
      return jsonResponse({ success: false, error: 'automation_id is required' }, 400);
    }

    const { profile, roles, error: contextError } = await getUserContext(supabaseClient, user.id);
    if (contextError || !profile?.organization_id) {
      return jsonResponse({ success: false, error: 'Forbidden' }, 403);
    }

    const roleNames = roles.map((role: any) => role.role);
    const canManageReports = roleNames.includes('admin') || roleNames.includes('siem_manager');

    const { data: automation, error: automationError } = await supabaseClient
      .from('report_automations')
      .select('*, report_templates(*)')
      .eq('id', automationId)
      .maybeSingle();

    if (automationError) {
      console.error('[schedule-reports-manual] Automation lookup failed:', automationError.message);
      return jsonResponse({ success: false, error: 'Report automation not found' }, 404);
    }

    if (!automation || automation.organization_id !== profile.organization_id) {
      return jsonResponse({ success: false, error: 'Report automation not found' }, 404);
    }

    if (automation.user_id !== user.id && !canManageReports) {
      return jsonResponse({ success: false, error: 'Forbidden' }, 403);
    }

    const automationInScope = await validateAutomationScope(supabaseClient, automation, profile.organization_id);
    if (!automationInScope) {
      return jsonResponse({ success: false, error: 'Report automation not found' }, 404);
    }

    console.log('[schedule-reports-manual] Manual run authorized', {
      automationId,
      userId: user.id,
      organizationId: profile.organization_id,
    });

    const now = new Date().toISOString();
    const results = await processReportAutomations(supabaseClient, [automation], {
      isManualRun: true,
      now,
    });

    return jsonResponse({
      success: true,
      processed: results.length,
      results,
    });
  } catch (error: any) {
    console.error('[schedule-reports-manual] Error:', error);
    return jsonResponse({ success: false, error: 'Internal server error' }, 500);
  }
});
