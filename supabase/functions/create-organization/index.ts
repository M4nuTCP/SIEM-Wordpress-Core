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

const requireNoError = async <T>(step: string, promise: PromiseLike<T>) => {
  const result = await promise as T & { error?: { message?: string } | null }
  if (result.error) {
    console.error(`create-organization step failed: ${step}`, result.error)
    throw new Error(`Step failed: ${step}`)
  }
  return result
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

    const { name } = await req.json()
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      return new Response(JSON.stringify({ error: 'Organization name required (at least 2 characters)' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Check user doesn't already have an org
    const { data: profile } = await supabase
      .from('profiles')
      .select('organization_id')
      .eq('user_id', user.id)
      .single()

    if (profile?.organization_id) {
      return new Response(JSON.stringify({ error: 'You already belong to an organization. Leave it first.' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Generate unique SIEM ID
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    let siemId = ''
    let exists = true
    while (exists) {
      const bytes = new Uint8Array(6)
      crypto.getRandomValues(bytes)
      siemId = 'SIEM-' + Array.from(bytes).map(b => chars[b % 36]).join('').substring(0, 6)
      const { data: existing } = await supabase
        .from('organizations')
        .select('id')
        .eq('siem_id', siemId)
        .limit(1)
      exists = !!(existing && existing.length > 0)
    }

    // Generate join password (10 alphanumeric chars)
    const pwBytes = new Uint8Array(10)
    crypto.getRandomValues(pwBytes)
    const joinPassword = Array.from(pwBytes).map(b => chars[b % 36]).join('')

    // Create organization
    const { data: org, error: orgError } = await supabase
      .from('organizations')
      .insert({
        name: name.trim(),
        siem_id: siemId,
        join_password: joinPassword,
        founder_user_id: user.id
      })
      .select()
      .single()

    if (orgError) {
      console.error('Error creating org:', orgError)
      return new Response(JSON.stringify({ error: 'Could not create the organization' }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Update user's profile with org
    await requireNoError('assign_profile_organization', supabase
      .from('profiles')
      .update({ organization_id: org.id })
      .eq('user_id', user.id))

    // Ensure user has admin role (RPC atómica: el usuario nunca se queda sin rol
    // a mitad del cambio).
    await requireNoError('assign_admin_role', supabase.rpc('set_user_role', { _user_id: user.id, _role: 'admin' }))

    return new Response(JSON.stringify({
      success: true,
      siem_id: siemId,
      join_password: joinPassword,
      organization_id: org.id
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  } catch (error) {
    console.error('create-organization error:', error)
    return new Response(JSON.stringify({ error: 'Could not create the organization' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
