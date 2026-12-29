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
    console.error(`delete-account step failed: ${step}`, result.error)
    throw new FunctionError(
      'Could not delete the account',
      500,
      'database_error',
      step
    )
  }
  return result
}

const hasForbiddenClientIdentifier = (body: Record<string, unknown>) => {
  const forbiddenKeys = [
    'user_id',
    'userId',
    'target_user_id',
    'targetUserId',
    'organization_id',
    'organizationId',
    'org_id',
    'orgId',
    'siem_id',
    'siemId',
    'email',
  ]
  return forbiddenKeys.some((key) => Object.prototype.hasOwnProperty.call(body, key))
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
        console.warn('delete-account audit failed:', error)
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

    // Con TOTP activado, borrar la cuenta exige una sesión aal2.
    step = 'mfa_assurance'
    const mfa = await requireAal2IfEnrolled(supabase, user.id, authHeader.replace('Bearer ', ''), '[delete-account]')
    if (!mfa.ok) {
      throw new FunctionError('The second factor is required for this operation', 401, 'mfa_required', step)
    }

    step = 'parse_body'
    const rawBody = await req.json().catch(() => ({}))
    const body = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
      ? rawBody as Record<string, unknown>
      : {}

    if (hasForbiddenClientIdentifier(body)) {
      await audit('account_delete_rejected', `Attempt to delete an account with an external identifier by ${user.id}`, {
        deleted_by: user.id,
        reason: 'client_supplied_identifier',
      })
      throw new FunctionError('The account is taken from your session, not from the request', 400, 'invalid_request', step)
    }

    step = 'load_profile'
    const { data: profile } = await requireNoError(step, supabase
      .from('profiles')
      .select('email, organization_id')
      .eq('user_id', user.id)
      .maybeSingle())

    step = 'load_role'
    const { data: role } = await requireNoError(step, supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .maybeSingle())

    const normalizedRole = role?.role === 'user' ? 'siem_manager' : role?.role
    const accountEmail = user.email || profile?.email
    if (!accountEmail) {
      throw new FunctionError('Could not determine the email of the account', 400, 'missing_email', step)
    }

    if (normalizedRole === 'admin' && profile?.organization_id) {
      await audit('account_delete_rejected', `Administrator with an active organization tried to delete their account: ${user.id}`, {
        deleted_by: user.id,
        organization_id: profile.organization_id,
        reason: 'admin_has_active_organization',
      })
      throw new FunctionError('Delete your SIEM before deleting your account', 400, 'admin_has_active_organization', step)
    }

    let fallbackOwnerId: string | null = null
    if (profile?.organization_id) {
      step = 'load_org_members'
      const { data: orgMembers } = await requireNoError(step, supabase
        .from('profiles')
        .select('user_id')
        .eq('organization_id', profile.organization_id)
        .neq('user_id', user.id))

      const memberIds = orgMembers?.map((member) => member.user_id).filter(Boolean) || []
      if (memberIds.length === 0) {
        throw new FunctionError('No other member of the organization can take over the resources', 409, 'no_fallback_owner', step)
      }

      step = 'load_fallback_admin'
      const { data: fallbackAdmin } = await requireNoError(step, supabase
        .from('user_roles')
        .select('user_id')
        .in('user_id', memberIds)
        .eq('role', 'admin')
        .limit(1)
        .maybeSingle())

      if (!fallbackAdmin?.user_id) {
        throw new FunctionError('No administrator of the organization can take over the resources', 409, 'no_fallback_admin', step)
      }

      fallbackOwnerId = fallbackAdmin.user_id
    }

    step = 'validate_confirmation'
    const expectedConfirmations = new Set([
      `ELIMINAR MI CUENTA: ${accountEmail}`,
      `DELETE MY ACCOUNT: ${accountEmail}`,
    ])

    if (!expectedConfirmations.has(String(body.confirmation || ''))) {
      await audit('account_delete_rejected', `Incorrect confirmation when deleting the account: ${user.id}`, {
        deleted_by: user.id,
        reason: 'bad_confirmation',
      })
      throw new FunctionError('Incorrect confirmation', 400, 'bad_confirmation', step)
    }

    await audit('account_delete_started', `Account deletion started by ${user.id}`, {
      deleted_by: user.id,
      role: normalizedRole ?? null,
      had_organization: !!profile?.organization_id,
    })

    if (fallbackOwnerId) {
      step = 'reassign_sites'
      await requireNoError(step, supabase.from('sites').update({ user_id: fallbackOwnerId }).eq('user_id', user.id))

      step = 'reassign_blocked_ips'
      await requireNoError(step, supabase.from('blocked_ips').update({ blocked_by_user_id: fallbackOwnerId }).eq('blocked_by_user_id', user.id))

      step = 'reassign_siem_credentials'
      await requireNoError(step, supabase.from('siem_credentials').update({ created_by_user_id: fallbackOwnerId }).eq('created_by_user_id', user.id))
    }

    step = 'load_manual_groups'
    const { data: manualGroups } = await requireNoError(step, supabase
      .from('manual_alert_groups')
      .select('id')
      .eq('user_id', user.id))

    const manualGroupIds = manualGroups?.map((group) => group.id).filter(Boolean) || []
    if (manualGroupIds.length > 0) {
      step = 'delete_manual_group_members'
      await requireNoError(step, supabase.from('manual_alert_group_members').delete().in('group_id', manualGroupIds))

      step = 'delete_manual_groups'
      await requireNoError(step, supabase.from('manual_alert_groups').delete().in('id', manualGroupIds))
    }

    step = 'clear_alert_assignments'
    await requireNoError(step, supabase.from('alerts').update({ assigned_to: null }).eq('assigned_to', user.id))

    step = 'clear_alert_resolutions'
    await requireNoError(step, supabase.from('alerts').update({ resolved_by: null }).eq('resolved_by', user.id))

    step = 'clear_wordpress_alert_assignments'
    await requireNoError(step, supabase.from('wordpress_alerts').update({ assigned_to: null }).eq('assigned_to', user.id))

    step = 'clear_manual_group_assignments'
    await requireNoError(step, supabase.from('manual_alert_groups').update({ assigned_to: null }).eq('assigned_to', user.id))

    const deleteByUserIdTables = [
      'alert_silences',
      'announcement_dismissals',
      'api_usage_logs',
      'backup_jobs',
      'domain_templates',
      'join_requests',
      'report_automations',
      'report_history',
      'report_templates',
      'scheduled_plan_changes',
      'scheduled_reports',
      'security_audit_log',
      'security_events',
      'user_notifications',
      'user_sessions',
      'user_subscriptions',
      'user_roles',
    ]

    for (const table of deleteByUserIdTables) {
      step = `delete_${table}`
      await requireNoError(step, supabase.from(table).delete().eq('user_id', user.id))
    }

    step = 'delete_profile'
    await requireNoError(step, supabase.from('profiles').delete().eq('user_id', user.id))

    step = 'delete_auth_user'
    const { error: deleteUserError } = await supabase.auth.admin.deleteUser(user.id)
    if (deleteUserError) {
      console.error('delete-account auth delete failed:', deleteUserError)
      throw new FunctionError('Could not delete the account', 500, 'auth_delete_error', step)
    }

    await audit('account_deleted', `Account deleted by ${user.id}`, {
      deleted_by: user.id,
      role: normalizedRole ?? null,
    })

    return json({ success: true, message: 'Account deleted' })
  } catch (error) {
    console.error('delete-account error:', error)

    if (error instanceof FunctionError) {
      return json({ error: error.message, code: error.code, step: error.step }, error.status)
    }

    return json({ error: 'Could not delete the account', code: 'internal_error', step }, 500)
  }
})
