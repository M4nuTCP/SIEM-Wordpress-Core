import { serve } from 'https://deno.land/std@0.208.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    let siteId: string;

    // Handle both GET (query params) and POST (JSON body) requests
    if (req.method === 'GET') {
      const url = new URL(req.url);
      siteId = url.searchParams.get('site_id') || '';
    } else if (req.method === 'POST') {
      const body = await req.json();
      siteId = body.site_id || '';
    } else {
      return new Response(
        JSON.stringify({ error: 'Method not allowed. Use GET or POST.' }),
        {
          status: 405,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }

    if (!siteId) {
      return new Response(
        JSON.stringify({ error: 'Missing site_id parameter' }),
        { 
          status: 400, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    console.log('Checking pair status for site:', siteId);

    // Get site information
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, status, created_at, last_heartbeat, signing_secret_revoked_at')
      .eq('id', siteId)
      .maybeSingle();

    if (siteError) {
      console.error('Database error:', siteError);
      return new Response(
        JSON.stringify({ error: 'Database error' }),
        { 
          status: 500, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    if (!site) {
      return new Response(
        JSON.stringify({ 
          active: false,
          revoked: false,
          revoked_at: null,
          paired_at: null,
          last_seen: null,
          error: 'Site not found'
        }),
        { 
          status: 404, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Get latest heartbeat for last_seen
    const { data: latestHeartbeat } = await supabase
      .from('heartbeats')
      .select('created_at')
      .eq('site_id', siteId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const isActive = site.status === 'active';
    const isRevoked = !!site.signing_secret_revoked_at;
    const lastSeen = latestHeartbeat?.created_at || site.last_heartbeat;

    const status = {
      active: isActive && !isRevoked,
      revoked: isRevoked,
      revoked_at: site.signing_secret_revoked_at,
      paired_at: site.created_at,
      last_seen: lastSeen,
      site_status: site.status
    };

    console.log('Pair status result:', {
      site_id: siteId,
      active: status.active,
      revoked: status.revoked
    });

    return new Response(
      JSON.stringify(status),
      { 
        status: 200, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );

  } catch (error) {
    console.error('Error in pair-status:', error.message);
    return new Response(
      JSON.stringify({ 
        error: 'Internal server error',
        active: false,
        revoked: false,
        revoked_at: null,
        paired_at: null,
        last_seen: null
      }),
      { 
        status: 500, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );
  }
})