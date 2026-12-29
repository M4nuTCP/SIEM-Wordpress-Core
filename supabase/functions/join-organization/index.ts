import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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
      return new Response(JSON.stringify({ error: 'Not authenticated' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req,
      authHeader.replace('Bearer ', '')
    )
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Not authenticated' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const { siem_id, password } = await req.json()
    if (typeof siem_id !== 'string' || typeof password !== 'string' || !siem_id || !password) {
      return new Response(JSON.stringify({ error: 'SIEM ID and password are required' }), {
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

    // Find organization by SIEM ID
    const { data: org, error: orgError } = await supabase
      .from('organizations')
      .select('id, join_password, name')
      .eq('siem_id', siem_id.toUpperCase())
      .maybeSingle()

    if (orgError) throw orgError

    // Same answer for an unknown SIEM ID and for a wrong password, so that the
    // endpoint cannot be used to find out which SIEM IDs exist.
    if (!org || org.join_password !== password) {
      return new Response(JSON.stringify({ error: 'Invalid SIEM ID or password' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Check for existing requests
    const { data: existing } = await supabase
      .from('join_requests')
      .select('id, status')
      .eq('user_id', user.id)
      .eq('organization_id', org.id)

    if (existing && existing.length > 0) {
      const pending = existing.find((r: any) => r.status === 'pending')
      if (pending) {
        return new Response(JSON.stringify({ error: 'You already have a pending request for this organization' }), {
          status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }
      // Delete denied/old requests to allow retry
      await supabase
        .from('join_requests')
        .delete()
        .eq('user_id', user.id)
        .eq('organization_id', org.id)
    }

    // Create join request
    const { error: insertError } = await supabase
      .from('join_requests')
      .insert({
        user_id: user.id,
        organization_id: org.id,
        status: 'pending'
      })

    if (insertError) {
      // 23505 = violación del índice único (user_id, organization_id): doble envío o
      // carrera entre dos solicitudes simultáneas. Mensaje claro en vez de 500 genérico.
      if ((insertError as { code?: string }).code === '23505') {
        return new Response(JSON.stringify({ error: 'You already have a pending request for this organization' }), {
          status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }
      console.error('Error creating join request:', insertError)
      return new Response(JSON.stringify({ error: 'Could not create the request' }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    return new Response(JSON.stringify({
      success: true,
      organization_name: org.name,
      message: 'Request sent. An administrator has to approve it.'
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  } catch (error) {
    console.error('join-organization error:', error)
    return new Response(JSON.stringify({ error: 'Could not process the request' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
