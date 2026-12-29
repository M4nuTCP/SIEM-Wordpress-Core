import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';
import { trustedClientIp } from '../_shared/client-ip.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      {
        global: {
          headers: { Authorization: req.headers.get('Authorization')! },
        },
      }
    )

    const { data: { user } } = await getUserEnforcingMfa(supabaseClient, req)
    if (!user) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders })
    }

    const { action, sessionData } = await req.json()

    switch (action) {
      case 'create_session':
        return await createSession(supabaseClient, user.id, sessionData, req)
      case 'update_activity':
        return await updateActivity(supabaseClient, user.id, sessionData.sessionId)
      case 'terminate_session':
        return await terminateSession(supabaseClient, user.id, sessionData.sessionId)
      case 'get_ip_location':
        return await getIpLocation(sessionData.ip || getClientIP(req))
      case 'get_current_ip':
        return await getCurrentIpInfo(req)
      default:
        return new Response('Invalid action', { status: 400, headers: corsHeaders })
    }
  } catch (error) {
    console.error('Error:', error)
    return new Response('Internal Server Error', { status: 500, headers: corsHeaders })
  }
})

async function createSession(supabaseClient: any, userId: string, sessionData: any, req: Request) {
  try {
    // Get client IP from request headers
    const ip = sessionData.ip || getClientIP(req)
    const location = getLocationFromIP(ip)

    // Mark other sessions as not current
    await supabaseClient
      .from('user_sessions')
      .update({ is_current: false })
      .eq('user_id', userId)

    // Create new session
    const { data, error } = await supabaseClient
      .from('user_sessions')
      .insert({
        user_id: userId,
        session_id: sessionData.sessionId,
        ip_address: ip,
        user_agent: sessionData.userAgent,
        location: location,
        is_current: true,
        last_activity: new Date().toISOString()
      })
      .select()
      .single()

    if (error) throw error

    return new Response(JSON.stringify({ success: true, session: data }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('Error creating session:', error)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
}

async function updateActivity(supabaseClient: any, userId: string, sessionId: string) {
  try {
    const { error } = await supabaseClient
      .from('user_sessions')
      .update({ last_activity: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('session_id', sessionId)

    if (error) throw error

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('Error updating activity:', error)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
}

async function terminateSession(supabaseClient: any, userId: string, sessionId: string) {
  try {
    const { error } = await supabaseClient
      .from('user_sessions')
      .update({ 
        terminated_at: new Date().toISOString(),
        is_current: false 
      })
      .eq('user_id', userId)
      .eq('session_id', sessionId)

    if (error) throw error

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('Error terminating session:', error)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
}

// There is no geolocation service. null lets the panel show its own translated text.
function getLocationFromIP(ip: string): string | null {
  if (ip === '127.0.0.1' || ip === '::1' || ip.startsWith('192.168.') || ip.startsWith('10.') || ip.startsWith('172.')) {
    return 'Local network'
  }
  return null
}

async function getIpLocation(ip: string) {
  try {
    const location = getLocationFromIP(ip)
    return new Response(JSON.stringify({ location }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('Error reading IP information:', error)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
}

async function getCurrentIpInfo(req: Request) {
  try {
    const ip = getClientIP(req)
    const location = getLocationFromIP(ip)
    
    return new Response(JSON.stringify({ 
      ip, 
      location,
      timestamp: new Date().toISOString()
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('Error reading IP information:', error)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
}

// x-forwarded-for is ignored on purpose: the client controls it.
function getClientIP(req: Request): string {
  return trustedClientIp(req) ?? '127.0.0.1'
}