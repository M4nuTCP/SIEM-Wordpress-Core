import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { requireAal2IfEnrolled } from '../_shared/mfa-assurance.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    )

    // Verify the calling user is authenticated
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'No authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get the authenticated user
    const token = authHeader.replace('Bearer ', '')
    const { data: { user: callingUser }, error: authError } = await supabaseAdmin.auth.getUser(token)
    
    if (authError || !callingUser) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Con TOTP activado, la sesión debe ser aal2.
    const mfa = await requireAal2IfEnrolled(supabaseAdmin, callingUser.id, token, '[delete-user]')
    if (!mfa.ok) {
      return new Response(
        JSON.stringify({ error: 'mfa_required' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Check if calling user is admin
    const { data: callingUserRole } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', callingUser.id)
      .single()

    if (callingUserRole?.role !== 'admin') {
      return new Response(
        JSON.stringify({ error: 'Only administrators can remove users' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get target user ID and action from request
    const { targetUserId, action } = await req.json()
    
    if (!targetUserId) {
      return new Response(
        JSON.stringify({ error: 'targetUserId is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get organization of calling user
    const { data: callingProfile } = await supabaseAdmin
      .from('profiles')
      .select('organization_id, created_at')
      .eq('user_id', callingUser.id)
      .single()

    // Get organization and creation date of target user
    const { data: targetProfile } = await supabaseAdmin
      .from('profiles')
      .select('organization_id, created_at, full_name, email')
      .eq('user_id', targetUserId)
      .single()

    // Verify both users are in the same organization
    if (!callingProfile?.organization_id || 
        callingProfile.organization_id !== targetProfile?.organization_id) {
      return new Response(
        JSON.stringify({ error: 'You cannot manage users of another organization' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Prevent action on organization founder. Fuente: organizations.founder_user_id
    // (columna explícita); fallback al miembro más antiguo para orgs sin backfill.
    const { data: orgRow } = await supabaseAdmin
      .from('organizations')
      .select('founder_user_id')
      .eq('id', callingProfile.organization_id)
      .maybeSingle()

    let founderUserId: string | null = orgRow?.founder_user_id || null
    if (!founderUserId) {
      const { data: firstUser } = await supabaseAdmin
        .from('profiles')
        .select('user_id')
        .eq('organization_id', callingProfile.organization_id)
        .order('created_at', { ascending: true })
        .limit(1)
        .single()
      founderUserId = firstUser?.user_id || null
    }

    if (founderUserId === targetUserId) {
      return new Response(
        JSON.stringify({ error: 'You cannot remove the founding administrator of the organization' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Prevent self-action
    if (targetUserId === callingUser.id) {
      return new Response(
        JSON.stringify({ error: 'You cannot remove yourself' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Los dominios pertenecen a la ORGANIZACION, no al miembro: reasignar los sites del
    // usuario al fundador antes de expulsarlo/eliminarlo para que permanezcan en la org.
    // Sin esto, el "kick" los sacaria (organization_id=NULL via sync_sites_org_id) y el
    // "delete" los borraria en cascada al eliminar el usuario de auth.
    if (founderUserId && founderUserId !== targetUserId) {
      const { error: reassignError } = await supabaseAdmin
        .from('sites')
        .update({ user_id: founderUserId })
        .eq('user_id', targetUserId)
      if (reassignError) {
        console.error('Error reasignando sites al fundador:', reassignError)
        return new Response(
          JSON.stringify({ error: 'Could not reassign the sites of the user' }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
    }

    // Default action is "kick" (remove from organization), not "delete"
    const requestedAction = action || 'kick'

    if (requestedAction === 'kick') {
      // KICK: Remove user from organization by clearing organization_id
      const { error: updateError } = await supabaseAdmin
        .from('profiles')
        .update({ organization_id: null })
        .eq('user_id', targetUserId)

      if (updateError) {
        console.error('Error kicking user:', updateError)
        return new Response(
          JSON.stringify({ error: 'Could not remove the user' }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Also remove their role so they get a fresh admin role when they create/join a new org
      await supabaseAdmin
        .from('user_roles')
        .delete()
        .eq('user_id', targetUserId)

      // Clean up any pending join requests from this user for this org
      await supabaseAdmin
        .from('join_requests')
        .delete()
        .eq('user_id', targetUserId)
        .eq('organization_id', callingProfile.organization_id)

      console.log(`[delete-user] User ${targetUserId} kicked from org ${callingProfile.organization_id}`)

      return new Response(
        JSON.stringify({ success: true, message: 'User removed. They can create or join another SIEM.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    } else if (requestedAction === 'delete') {
      // DELETE: Permanently delete user from auth (destructive)
      const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(targetUserId)

      if (deleteError) {
        console.error('Error deleting user:', deleteError)
        return new Response(
          JSON.stringify({ error: 'Could not delete the user' }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      return new Response(
        JSON.stringify({ success: true, message: 'User permanently deleted' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    } else {
      return new Response(
        JSON.stringify({ error: 'Invalid action. Use "kick" or "delete".' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

  } catch (error) {
    console.error('Error in delete-user function:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})