import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { requireAal2IfEnrolled } from '../_shared/mfa-assurance.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

class FunctionError extends Error {
  status: number
  code: string
  step: string

  constructor(message: string, status: number, code: string, step: string) {
    super(message)
    this.status = status
    this.code = code
    this.step = step
  }
}

const requireNoError = async <T>(step: string, promise: PromiseLike<T>) => {
  const result = await promise as T & { error?: { message?: string; code?: string } | null }
  if (result.error) {
    console.error(`delete-organization step failed: ${step}`, result.error)
    throw new FunctionError(
      'Could not delete the organization',
      500,
      'database_error',
      step
    )
  }
  return result
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  let step = 'start'

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    const audit = async (activity_type: string, description: string, metadata: Record<string, unknown>) => {
      try {
        await supabase.from('system_activity_log').insert({ activity_type, description, metadata })
      } catch (error) {
        console.warn('delete-organization audit failed:', error)
      }
    }

    step = 'auth_header'
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      throw new FunctionError('Not authenticated', 401, 'unauthenticated', step)
    }

    step = 'get_user'
    const { data: authData, error: authError } = await supabase.auth.getUser(
      authHeader.replace('Bearer ', '')
    )
    if (authError || !authData.user) {
      throw new FunctionError('Not authenticated', 401, 'unauthenticated', step)
    }

    const user = authData.user

    // Con TOTP activado, borrar la organización exige una sesión aal2.
    step = 'mfa_assurance'
    const mfa = await requireAal2IfEnrolled(supabase, user.id, authHeader.replace('Bearer ', ''), '[delete-organization]')
    if (!mfa.ok) {
      throw new FunctionError('The second factor is required for this operation', 401, 'mfa_required', step)
    }

    step = 'parse_body'
    const body = await req.json().catch(() => ({}))
    if (body.organization_id || body.org_id || body.siem_id) {
      await audit('organization_delete_rejected', `Attempt to delete an organization with an external identifier by ${user.id}`, {
        deleted_by: user.id,
        provided_organization_id: body.organization_id ?? body.org_id ?? null,
        provided_siem_id: body.siem_id ?? null,
        reason: 'client_supplied_org_identifier',
      })
      throw new FunctionError('The organization is taken from your session, not from the request', 400, 'invalid_request', step)
    }

    step = 'verify_admin_role'
    const { data: role } = await requireNoError(step, supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .maybeSingle())

    if (role?.role !== 'admin') {
      await audit('organization_delete_rejected', `User without the admin role tried to delete the organization: ${user.id}`, {
        deleted_by: user.id,
        role: role?.role ?? null,
        reason: 'not_admin',
      })
      throw new FunctionError('Only administrators can delete the organization', 403, 'forbidden', step)
    }

    step = 'load_profile'
    const { data: profile } = await requireNoError(step, supabase
      .from('profiles')
      .select('organization_id')
      .eq('user_id', user.id)
      .maybeSingle())

    if (!profile?.organization_id) {
      throw new FunctionError('You do not belong to any organization', 400, 'no_organization', step)
    }

    const orgId = profile.organization_id

    step = 'load_organization'
    const { data: org } = await requireNoError(step, supabase
      .from('organizations')
      .select('id, siem_id')
      .eq('id', orgId)
      .maybeSingle())

    if (!org) {
      throw new FunctionError('Organization not found', 404, 'organization_not_found', step)
    }

    step = 'validate_confirmation'
    const expectedConfirmations = new Set([
      `CONFIRMO LA ELIMINACION DE MI PANEL CON ID: ${org.siem_id}`,
      `I CONFIRM THE DELETION OF MY PANEL WITH ID: ${org.siem_id}`,
      `Confirmo la eliminacion de mi panel con ID: ${org.siem_id}`,
      `Confirmo la eliminación de mi panel con ID: ${org.siem_id}`,
      `Confirmo la eliminacion de mi siem con ID: ${org.siem_id}`,
      `I confirm the deletion of my panel with ID: ${org.siem_id}`,
    ])

    if (!expectedConfirmations.has(String(body.confirmation || ''))) {
      await audit('organization_delete_rejected', `Incorrect confirmation for ${org.siem_id} by ${user.id}`, {
        organization_id: orgId,
        siem_id: org.siem_id,
        deleted_by: user.id,
        reason: 'bad_confirmation',
      })
      throw new FunctionError(
        'Incorrect confirmation',
        400,
        'bad_confirmation',
        step
      )
    }

    step = 'load_members'
    const { data: members } = await requireNoError(step, supabase
      .from('profiles')
      .select('user_id')
      .eq('organization_id', orgId))

    const memberIds = members?.map((m) => m.user_id).filter(Boolean) || []

    await audit('organization_delete_started', `Deletion of organization ${org.siem_id} started by administrator ${user.id}`, {
      organization_id: orgId,
      siem_id: org.siem_id,
      deleted_by: user.id,
      members_count: memberIds.length,
    })

    // Toda la limpieza en UNA transacción (RPC delete_organization_cascade): si
    // algo falla a mitad, la organización no queda medio borrada.
    step = 'delete_organization_cascade'
    const { data: cleanupResult } = await requireNoError(step, supabase
      .rpc('delete_organization_cascade', { p_org_id: orgId }))

    const counts: Record<string, number> = (cleanupResult || {}) as Record<string, number>

    await audit('organization_deleted', `Organization ${org.siem_id} deleted by administrator ${user.id}`, {
      organization_id: orgId,
      siem_id: org.siem_id,
      deleted_by: user.id,
      cleanup_counts: counts,
    })

    return json({ success: true, message: 'Organization deleted', cleanup: counts })
  } catch (error) {
    console.error('delete-organization error:', error)

    if (error instanceof FunctionError) {
      return json({ error: error.message, code: error.code, step: error.step }, error.status)
    }

    return json({ error: 'Could not delete the organization', code: 'internal_error', step }, 500)
  }
})
