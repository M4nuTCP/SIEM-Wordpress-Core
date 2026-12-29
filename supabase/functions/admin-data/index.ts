import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import {
  normalizeTargetUserId,
  summarizeAnnouncementAudience,
} from '../_shared/announcement-targeting.ts';
import { verifyAdminToken } from '../_shared/admin-session.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Validar token de admin
    const authHeader = req.headers.get('Authorization');
    const expectedToken = Deno.env.get('ADMIN_PANEL_TOKEN');
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return new Response(
        JSON.stringify({ error: 'Missing token' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const token = authHeader.replace('Bearer ', '');
    if (!(await verifyAdminToken(token, expectedToken))) {
      console.log('[ADMIN-DATA] Invalid token attempt');
      return new Response(
        JSON.stringify({ error: 'Invalid token' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const { action, query } = await req.json();
    const attachOrganizationMembers = async (organizations: any[]) => {
      const organizationIds = [...new Set((organizations || []).map((organization) => organization.organization_id).filter(Boolean))];
      if (organizationIds.length === 0) return organizations || [];

      const { data: profiles, error } = await supabase
        .from('profiles')
        .select('user_id, organization_id, email, full_name, username, created_at')
        .eq('is_demo', false)
        .in('organization_id', organizationIds)
        .order('created_at', { ascending: true });

      if (error) throw error;

      const membersByOrganization = new Map<string, any[]>();
      for (const profile of profiles || []) {
        const organizationId = profile.organization_id;
        if (!organizationId) continue;
        const current = membersByOrganization.get(organizationId) || [];
        current.push({
          user_id: profile.user_id,
          email: profile.email,
          full_name: profile.full_name,
          username: profile.username,
          created_at: profile.created_at,
        });
        membersByOrganization.set(organizationId, current);
      }

      return (organizations || []).map((organization) => ({
        ...organization,
        members: membersByOrganization.get(organization.organization_id) || [],
      }));
    };

    // Queries predefinidas para el admin panel
    switch (action) {
      case 'get_organizations': {
        const { data, error } = await supabase.rpc('admin_organization_summaries');

        if (error) {
          const message = String(error.message || '');
          if (!message.includes('admin_organization_summaries')) {
            throw error;
          }

          console.warn('[ADMIN-DATA] admin_organization_summaries RPC missing, using compatibility fallback');

          const [
            organizationsResult,
            profilesResult,
            sitesResult,
          ] = await Promise.all([
            supabase.from('organizations').select('id, name, siem_id, created_at').order('created_at', { ascending: false }),
            supabase.from('profiles').select('user_id, organization_id, email, full_name, username, created_at').eq('is_demo', false).not('organization_id', 'is', null),
            supabase.from('sites').select('id, user_id, status').eq('is_demo', false),
          ]);

          if (organizationsResult.error) throw organizationsResult.error;
          if (profilesResult.error) throw profilesResult.error;
          if (sitesResult.error) throw sitesResult.error;

          const profiles = profilesResult.data || [];
          const profileToOrg = new Map(profiles.map((profile: any) => [profile.user_id, profile.organization_id]));
          const membersByOrg = new Map<string, any[]>();
          for (const profile of profiles) {
            const current = membersByOrg.get(profile.organization_id) || [];
            current.push(profile);
            membersByOrg.set(profile.organization_id, current);
          }

          const domainsByOrg = new Map<string, { total: number; active: number }>();
          for (const site of sitesResult.data || []) {
            const organizationId = profileToOrg.get(site.user_id);
            if (!organizationId) continue;
            const current = domainsByOrg.get(organizationId) || { total: 0, active: 0 };
            current.total += 1;
            if (site.status === 'active') current.active += 1;
            domainsByOrg.set(organizationId, current);
          }

          const fallbackData = (organizationsResult.data || [])
            .map((organization: any) => {
              const members = membersByOrg.get(organization.id) || [];
              if (members.length === 0) return null;
              const domains = domainsByOrg.get(organization.id) || { total: 0, active: 0 };
              return {
                organization_id: organization.id,
                organization_name: organization.name,
                siem_id: organization.siem_id,
                created_at: organization.created_at,
                member_count: members.length,
                domain_count: domains.total,
                active_domain_count: domains.active,
                members: members.map((member: any) => ({
                  user_id: member.user_id,
                  email: member.email,
                  full_name: member.full_name ?? null,
                  username: member.username ?? null,
                  created_at: member.created_at,
                })),
              };
            })
            .filter(Boolean);

          return new Response(
            JSON.stringify({ data: fallbackData }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // La función SQL devuelve más columnas; el panel solo usa estas.
        const summaries = (data || []).map((organization: any) => ({
          organization_id: organization.organization_id,
          organization_name: organization.organization_name,
          siem_id: organization.siem_id,
          created_at: organization.created_at,
          member_count: organization.member_count,
          domain_count: organization.domain_count,
          active_domain_count: organization.active_domain_count,
        }));
        const organizationsWithMembers = await attachOrganizationMembers(summaries);
        return new Response(
          JSON.stringify({ data: organizationsWithMembers }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'get_users': {
        const { data: profiles, error: profilesError } = await supabase
          .from('profiles')
          .select('*')
          .eq('is_demo', false)
          .order('created_at', { ascending: false });

        if (profilesError) throw profilesError;

        const { data: roles, error: rolesError } = await supabase
          .from('user_roles')
          .select('*');

        if (rolesError) throw rolesError;

        const usersWithRoles = profiles.map(profile => ({
          ...profile,
          roles: roles?.filter(r => r.user_id === profile.user_id) || [],
        }));

        return new Response(
          JSON.stringify({ data: usersWithRoles }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'get_registered_domains': {
        const { data: sites, error: sitesError } = await supabase
          .from('sites')
          .select('id, domain, name, status, created_at, last_heartbeat, plugin_version, user_id')
          .eq('is_demo', false)
          .order('created_at', { ascending: false });

        if (sitesError) throw sitesError;

        const { data: profiles, error: profilesError } = await supabase
          .from('profiles')
          .select('user_id, full_name, email')
          .eq('is_demo', false);

        if (profilesError) throw profilesError;

        const domainsWithProfiles = sites.map(site => ({
          ...site,
          profiles: profiles?.find(p => p.user_id === site.user_id) || null,
        }));

        return new Response(
          JSON.stringify({ data: domainsWithProfiles }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'get_plugin_version_config': {
        const { data, error } = await supabase
          .from('system_configurations')
          .select('config_key, config_value, description, updated_at')
          .eq('config_key', 'latest_siemwp_plugin_version')
          .maybeSingle();

        if (error) throw error;
        return new Response(
          JSON.stringify({ data }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'set_plugin_version_config': {
        const version = String(query?.version || '').trim();
        const message = String(query?.message || '').trim();

        if (!/^\d+\.\d+\.\d+$/.test(version)) {
          return new Response(
            JSON.stringify({ error: 'The version must have the format x.y.z' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const configValue = JSON.stringify({ version, message });
        const { data, error } = await supabase
          .from('system_configurations')
          .upsert({
            config_key: 'latest_siemwp_plugin_version',
            config_value: configValue,
            description: 'Latest SIEM WordPress Plugin version shown as an update notice in domain management',
          }, { onConflict: 'config_key' })
          .select('config_key, config_value, description, updated_at')
          .single();

        if (error) throw error;
        return new Response(
          JSON.stringify({ data }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'create_announcement': {
        const { title, version, content, announcement_type } = query;
        if (!title || !content) {
          return new Response(
            JSON.stringify({ error: 'Title and content are required' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        let targetUserId: string | null;
        try {
          targetUserId = normalizeTargetUserId(query?.target_user_id);
        } catch {
          return new Response(
            JSON.stringify({ error: 'Invalid recipient' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        if (targetUserId) {
          const { data: targetProfile, error: targetError } = await supabase
            .from('profiles')
            .select('user_id')
            .eq('user_id', targetUserId)
            .eq('is_demo', false)
            .eq('is_active', true)
            .maybeSingle();

          if (targetError) throw targetError;
          if (!targetProfile) {
            return new Response(
              JSON.stringify({ error: 'The selected user does not exist or is not active' }),
              { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
          }
        }

        const { data, error } = await supabase
          .from('update_announcements')
          .insert({
            title,
            version: version || null,
            content,
            announcement_type: announcement_type || 'general',
            target_user_id: targetUserId,
          })
          .select()
          .single();
        if (error) throw error;
        return new Response(
          JSON.stringify({ data }),
          { status: 201, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'get_announcements': {
        const { data: anns, error: annsErr } = await supabase
          .from('update_announcements')
          .select('*')
          .order('created_at', { ascending: false });
        if (annsErr) throw annsErr;

        const { data: dismissals, error: dismissalsError } = await supabase
          .from('announcement_dismissals')
          .select('announcement_id, user_id');
        if (dismissalsError) throw dismissalsError;

        const { data: profiles, error: profilesError } = await supabase
          .from('profiles')
          .select('user_id, full_name, email, is_active, is_demo')
          .eq('is_demo', false);
        if (profilesError) throw profilesError;

        const profileRows = profiles || [];
        const profilesById = new Map(profileRows.map((profile) => [profile.user_id, profile]));
        const enriched = anns.map((announcement) => {
          const dismissedUserIds = (dismissals || [])
            .filter((dismissal) => dismissal.announcement_id === announcement.id)
            .map((dismissal) => dismissal.user_id);
          const summary = summarizeAnnouncementAudience(
            announcement.target_user_id,
            profileRows,
            dismissedUserIds,
          );

          return {
            ...announcement,
            dismissal_count: summary.dismissalCount,
            total_users: summary.totalUsers,
            target_user: announcement.target_user_id
              ? profilesById.get(announcement.target_user_id) || null
              : null,
          };
        });

        return new Response(
          JSON.stringify({ data: enriched }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'deactivate_announcement': {
        const { announcement_id } = query;
        const { error } = await supabase
          .from('update_announcements')
          .update({ is_active: false })
          .eq('id', announcement_id);
        if (error) throw error;
        return new Response(
          JSON.stringify({ success: true }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'delete_announcement': {
        const { announcement_id } = query;
        // First delete all dismissals for this announcement
        const { error: dismissalsDeleteError } = await supabase
          .from('announcement_dismissals')
          .delete()
          .eq('announcement_id', announcement_id);
        if (dismissalsDeleteError) throw dismissalsDeleteError;
        // Then delete the announcement itself
        const { error } = await supabase
          .from('update_announcements')
          .delete()
          .eq('id', announcement_id);
        if (error) throw error;
        return new Response(
          JSON.stringify({ success: true }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'get_announcement_stats': {
        const { announcement_id: annId } = query;

        const { data: announcement, error: announcementError } = await supabase
          .from('update_announcements')
          .select('id, target_user_id')
          .eq('id', annId)
          .maybeSingle();

        if (announcementError) throw announcementError;
        if (!announcement) {
          return new Response(
            JSON.stringify({ error: 'Announcement not found' }),
            { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const { data: dismissals, error: dismissalsError } = await supabase
          .from('announcement_dismissals')
          .select('user_id, dismissed_at')
          .eq('announcement_id', annId);
        if (dismissalsError) throw dismissalsError;

        const { data: allProfiles, error: profilesError } = await supabase
          .from('profiles')
          .select('user_id, full_name, email, is_active, is_demo')
          .eq('is_demo', false);
        if (profilesError) throw profilesError;

        const summary = summarizeAnnouncementAudience(
          announcement.target_user_id,
          allProfiles || [],
          dismissals?.map((dismissal) => dismissal.user_id) || [],
        );

        return new Response(
          JSON.stringify({ data: { dismissed: summary.dismissed, not_dismissed: summary.notDismissed } }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'get_capacity_metrics': {
        // Métricas de capacidad del tab "Capacidad". La función SQL solo la puede
        // ejecutar service_role, así que el panel la pide aquí con la sesión admin.
        const { data, error } = await supabase.rpc('get_capacity_metrics');
        if (error) throw error;
        return new Response(
          JSON.stringify({ data }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'get_platform_metrics': {
        // Métricas globales para el tab "Métricas": todo el trabajo lo hace la
        // función SQL get_platform_metrics (SECURITY DEFINER, EXECUTE solo
        // para service_role), aquí solo se normaliza el rango de fechas.
        const parseIso = (value: unknown): string | null => {
          const parsed = new Date(String(value ?? ''));
          return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
        };
        const to = parseIso(query?.to) ?? new Date().toISOString();
        const from = parseIso(query?.from) ?? new Date(Date.now() - 30 * 86_400_000).toISOString();

        const { data, error } = await supabase.rpc('get_platform_metrics', {
          p_date_from: from,
          p_date_to: to,
        });

        if (error) {
          // PGRST202 = la función no existe en el schema cache → migración
          // pendiente. Cualquier otro error (p. ej. permission denied) es un
          // problema real y cae al catch genérico para no enmascararlo.
          if ((error as { code?: string }).code === 'PGRST202') {
            return new Response(
              JSON.stringify({ error: 'The function get_platform_metrics is not available (pending migration)' }),
              { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
          }
          throw error;
        }

        return new Response(
          JSON.stringify({ data }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      default:
        return new Response(
          JSON.stringify({ error: 'Invalid action' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }
  } catch (error) {
    console.error('[ADMIN-DATA] Error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
