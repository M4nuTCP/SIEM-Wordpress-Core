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

    // Verify admin role
    const { data: adminRole } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .single()

    if (adminRole?.role !== 'admin') {
      return new Response(JSON.stringify({ error: 'Only administrators can manage join requests' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Get admin's org
    const { data: adminProfile } = await supabase
      .from('profiles')
      .select('organization_id')
      .eq('user_id', user.id)
      .single()

    if (!adminProfile?.organization_id) {
      return new Response(JSON.stringify({ error: 'You do not have an organization' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const body = await req.json()
    const { request_id, action } = body

    // LIST action: return pending requests with profile data
    if (action === 'list') {
      const { data: requests } = await supabase
        .from('join_requests')
        .select('*')
        .eq('organization_id', adminProfile.organization_id)
        .eq('status', 'pending')
        .order('created_at', { ascending: false })

      if (!requests || requests.length === 0) {
        return new Response(JSON.stringify({ requests: [] }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      const userIds = requests.map((r: any) => r.user_id)
      const { data: profiles } = await supabase
        .from('profiles')
        .select('user_id, full_name, email')
        .in('user_id', userIds)

      const enriched = requests.map((r: any) => ({
        ...r,
        profile: profiles?.find((p: any) => p.user_id === r.user_id) || null
      }))

      return new Response(JSON.stringify({ requests: enriched }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    if (!request_id || !['approve', 'deny'].includes(action)) {
      return new Response(JSON.stringify({ error: 'request_id and action (approve/deny/list) are required' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Get the join request
    const { data: request, error: reqError } = await supabase
      .from('join_requests')
      .select('*')
      .eq('id', request_id)
      .single()

    if (reqError || !request) {
      return new Response(JSON.stringify({ error: 'Join request not found' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Verify request belongs to admin's org
    if (request.organization_id !== adminProfile.organization_id) {
      return new Response(JSON.stringify({ error: 'Not authorized for this join request' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    if (request.status !== 'pending') {
      return new Response(JSON.stringify({ error: 'This join request was already processed' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    if (action === 'approve') {
      // Alta atómica y guardada: la RPC re-valida (dentro de la transacción, con lock)
      // que el usuario SIGUE sin organización antes de asignarle esta. Evita que una
      // solicitud obsoleta pise una membresía nueva, degrade a un fundador o arrastre
      // sus dominios a otra org. También cancela las demás pendientes del usuario.
      const { data: approveResult, error: approveError } = await supabase.rpc('approve_join_request', {
        p_request_id: request_id,
        p_reviewer: user.id
      })

      if (approveError) {
        console.error('approve_join_request RPC error:', approveError)
        return new Response(JSON.stringify({ error: 'Could not approve the join request' }), {
          status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      if (!approveResult?.ok) {
        const code = approveResult?.code as string | undefined
        const map: Record<string, { status: number; message: string }> = {
          already_member:  { status: 409, message: 'The user already belongs to an organization' },
          // El usuario trae dominios activos y la organización no tiene hueco. La
          // solicitud sigue pendiente: se puede aprobar tras liberar dominios.
          quota_exceeded:  { status: 409, message: 'This user has active domains and the organization would exceed the domain limit configured for this installation. Free some domains before approving the request.' },
          not_pending:     { status: 400, message: 'This join request was already processed' },
          not_found:       { status: 404, message: 'Join request not found' },
          wrong_org:       { status: 403, message: 'Not authorized for this join request' },
          not_admin:       { status: 403, message: 'Only administrators can manage join requests' },
          reviewer_no_org: { status: 400, message: 'You do not have an organization' },
          forbidden:       { status: 403, message: 'Operation not allowed' }
        }
        const m = (code && map[code]) || { status: 400, message: 'Could not approve the join request' }
        return new Response(JSON.stringify({ error: m.message, code }), {
          status: m.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      return new Response(JSON.stringify({ success: true, message: 'User approved and added to the organization' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    } else {
      // Deny
      await supabase
        .from('join_requests')
        .update({
          status: 'denied',
          reviewed_at: new Date().toISOString(),
          reviewed_by: user.id
        })
        .eq('id', request_id)

      return new Response(JSON.stringify({ success: true, message: 'Join request denied' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }
  } catch (error) {
    // `error` es `unknown` en un catch de Deno/TS: se normaliza de forma segura
    // para el LOG del servidor y al cliente sólo le llega un mensaje genérico
    // controlado — los detalles internos (stack, SQL, config) no salen.
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    console.error('manage-join-request error:', detail)
    return new Response(JSON.stringify({ error: 'Could not process the join request' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
