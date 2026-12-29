import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

// Fundador de la org: columna dedicada con fallback al perfil más antiguo (excluyendo al saliente).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function resolveFounder(
  supabase: any,
  orgId: string,
  excludeUserId: string,
): Promise<string | null> {
  const { data: org } = await supabase
    .from('organizations')
    .select('founder_user_id')
    .eq('id', orgId)
    .maybeSingle()
  if (org?.founder_user_id) return org.founder_user_id as string

  const { data: oldest } = await supabase
    .from('profiles')
    .select('user_id')
    .eq('organization_id', orgId)
    .neq('user_id', excludeUserId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (oldest?.user_id as string) ?? null
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return json({ error: 'Not authenticated' }, 401)
    }

    const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req,
      authHeader.replace('Bearer ', '')
    )
    if (authError || !user) {
      return json({ error: 'Not authenticated' }, 401)
    }

    const { data: role, error: roleError } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .maybeSingle()

    if (roleError) {
      throw roleError
    }

    if (role?.role === 'admin') {
      return json({
        error: 'Administrators cannot leave their organization. Transfer the administration or delete the organization first.',
      }, 400)
    }

    // Los dominios pertenecen a la ORGANIZACION, no al miembro. Antes de vaciar su
    // organizacion, reasignar sus sites al fundador para que permanezcan en la org y
    // sigan gestionandose por el equipo. Debe ir ANTES del organization_id=null: el
    // trigger sync_sites_org_id sacaria de la org (organization_id=NULL) todo site que
    // el saliente siguiera poseyendo.
    const { data: leavingProfile, error: leavingProfileError } = await supabase
      .from('profiles')
      .select('organization_id')
      .eq('user_id', user.id)
      .maybeSingle()
    if (leavingProfileError) {
      throw leavingProfileError
    }

    const orgId = leavingProfile?.organization_id as string | null | undefined
    if (orgId) {
      const founderId = await resolveFounder(supabase, orgId, user.id)
      if (founderId && founderId !== user.id) {
        const { error: reassignError } = await supabase
          .from('sites')
          .update({ user_id: founderId })
          .eq('user_id', user.id)
        if (reassignError) {
          throw reassignError
        }
      }
    }

    const { error: profileError } = await supabase
      .from('profiles')
      .update({ organization_id: null })
      .eq('user_id', user.id)
    if (profileError) {
      throw profileError
    }

    const { error: joinRequestsError } = await supabase
      .from('join_requests')
      .delete()
      .eq('user_id', user.id)
    if (joinRequestsError) {
      throw joinRequestsError
    }

    const { error: rolesError } = await supabase
      .from('user_roles')
      .delete()
      .eq('user_id', user.id)
    if (rolesError) {
      throw rolesError
    }

    return json({ success: true, message: 'You have left the organization' })
  } catch (error) {
    console.error('leave-organization error:', error)
    return json({ error: 'Could not leave the organization' }, 500)
  }
})
