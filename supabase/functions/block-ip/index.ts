import { parseBlockDuration, blockExpiration } from '../../../src/utils/blockDuration.ts';
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { normalizeIPTarget, equivalentIPTargetRecords } from '../../../src/utils/ipTarget.ts';
import { readAllIdentityRows, mutateIdentityIds, assertIdentityPostcondition } from '../../../src/utils/release-identity-pagination.ts';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';
import { targetOverlapsCloudflare } from '../../../src/utils/cloudflareRanges.ts';
import { CLOUDFLARE_CONFIRMED_REASON_TAG } from '../_shared/proxy-detection.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface BlockIPRequest {
  ip_address: string;
  site_id: string;
  duration: string; // '1hour', '1day', '1week', '1month', '1year', 'permanent'
  reason?: string;
  confirm_cloudflare?: boolean;
}


async function pushBlockToPluginWithFallback(
  authHeader: string,
  siteId: string,
  ipAddress: string,
  duration: string,
  reason: string,
  expiresAt: string | null,
  confirmCloudflare: boolean
): Promise<void> {
  const pushUrl = `${Deno.env.get('SUPABASE_URL')}/functions/v1/push-mitigation`;

  const primaryBody = {
    site_id: siteId,
    action: 'push_block',
    payload: {
      ip_address: ipAddress,
      duration,
      reason,
      block_type: 'manual',
      expires_at: expiresAt,
      confirm_cloudflare: confirmCloudflare
    }
  };

  const primaryResp = await fetch(pushUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': authHeader
    },
    body: JSON.stringify(primaryBody)
  });

  const primaryText = await primaryResp.text();
  console.log(`[block-ip] push_block response (${primaryResp.status}): ${primaryText}`);

  if (primaryResp.ok) {
    console.log(`[block-ip] Push-mitigation sent for IP ${ipAddress} on site ${siteId}`);
    return;
  }

  // Fallback to full config push (same behavior as manual sync actions in SIEM)
  const fallbackBody = {
    site_id: siteId,
    action: 'push_full_config',
    payload: {
      trigger: 'block_ip_fallback',
      ip_address: ipAddress,
      duration,
      reason
    }
  };

  const fallbackResp = await fetch(pushUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': authHeader
    },
    body: JSON.stringify(fallbackBody)
  });

  const fallbackText = await fallbackResp.text();
  console.log(`[block-ip] push_full_config fallback response (${fallbackResp.status}): ${fallbackText}`);

  if (!fallbackResp.ok) {
    throw new Error(`Plugin sync failed. push_block=${primaryResp.status}, push_full_config=${fallbackResp.status}`);
  }

  console.log(`[block-ip] Push-mitigation fallback sent for IP ${ipAddress} on site ${siteId}`);
}

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // Verify user authentication
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Authorization header required' }),
        { 
          status: 401, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }

    // Get current user from JWT
    const jwt = authHeader.replace('Bearer ', '');
    const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req, jwt);
    
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication' }),
        { 
          status: 401, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }

    const { ip_address, site_id, duration, reason: requestedReason = 'Manual block', confirm_cloudflare }: BlockIPRequest = await req.json();
    const normalizedIpAddress = typeof ip_address === 'string' ? normalizeIPTarget(ip_address) : '';
    const normalizedDuration = typeof duration === 'string' ? duration.trim() : '';

    if (!normalizedIpAddress) {
      return new Response(
        JSON.stringify({ error: 'Invalid IP address' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }

    if (!normalizedDuration) {
      return new Response(
        JSON.stringify({ error: 'Invalid duration' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }

    // Blocking a Cloudflare edge can cut every visitor of a site behind
    // Cloudflare: nothing is stored or pushed without explicit confirmation.
    const isCloudflareTarget = targetOverlapsCloudflare(normalizedIpAddress);
    if (isCloudflareTarget && confirm_cloudflare !== true) {
      return new Response(
        JSON.stringify({
          error: 'cloudflare_edge_ip',
          error_code: 'cloudflare_edge_ip',
          message: 'This address belongs to Cloudflare. On a site behind Cloudflare, blocking it can block every visitor. Confirm to block it anyway.'
        }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    const reason = isCloudflareTarget && !String(requestedReason).includes(CLOUDFLARE_CONFIRMED_REASON_TAG)
      ? `${CLOUDFLARE_CONFIRMED_REASON_TAG} ${requestedReason}`
      : requestedReason;

    // Verify user owns the site
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id')
      .eq('id', site_id)
      .eq('user_id', user.id)
      .single();

    if (siteError || !site) {
      return new Response(
        JSON.stringify({ error: 'Site not found or unauthorized' }),
        { 
          status: 403, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }

    let expires_at: string | null;
    let canonicalDuration: string;
    try {
      canonicalDuration = parseBlockDuration(normalizedDuration).duration;
      expires_at = blockExpiration(canonicalDuration);
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid block duration' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    let pluginApplied = false;

    // Check if IP is already blocked for this site
    const activeBlocks = await readAllIdentityRows(() => supabase
      .from('blocked_ips')
      .select('id, is_active, ip_address')
      .eq('site_id', site_id)
      .eq('is_active', true));
    const equivalentBlocks = equivalentIPTargetRecords(activeBlocks, normalizedIpAddress);
    const existingBlock = equivalentBlocks[0];
    const verifyBlock = async () => assertIdentityPostcondition(
      await readAllIdentityRows(() => supabase.from('blocked_ips')
        .select('id, ip_address, expires_at').eq('site_id', site_id).eq('is_active', true)),
      normalizedIpAddress, expires_at,
    );

    if (existingBlock) {
      // Update existing block
      const { data: updatedBlock, error: updateError } = await supabase
        .from('blocked_ips')
        .update({
          ip_address: normalizedIpAddress,
          expires_at,
          block_duration: canonicalDuration,
          sync_status: 'pending',
          reason,
          updated_at: new Date().toISOString()
        })
        .eq('id', existingBlock.id)
        .select()
        .single();

      if (updateError) {
        throw updateError;
      }

      await mutateIdentityIds(equivalentBlocks.slice(1).map((block) => block.id), (ids) => supabase
        .from('blocked_ips').update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('site_id', site_id).in('id', ids));
      await verifyBlock();

      // Push updated block to WordPress plugin too
      try {
        await pushBlockToPluginWithFallback(authHeader, site_id, normalizedIpAddress, canonicalDuration, reason, expires_at, isCloudflareTarget);
        pluginApplied = true;
      } catch (pushError) {
        console.error('[block-ip] Failed to push mitigation to plugin (update path):', pushError);
        // The desired block remains stored; the response explicitly reports pending application.
      }

      return new Response(
        JSON.stringify({ 
          success: true, 
          message: 'IP block updated successfully',
          blocked_ip: updatedBlock,
          plugin_applied: pluginApplied,
          sync_status: pluginApplied ? 'applied' : 'pending'
        }),
        { 
          status: 200, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    } else {
      // Create new block
      const { data: newBlock, error: insertError } = await supabase
        .from('blocked_ips')
        .insert({
          ip_address: normalizedIpAddress,
          site_id,
          blocked_by_user_id: user.id,
          expires_at,
          block_duration: canonicalDuration,
          sync_status: 'pending',
          reason,
          is_active: true
        })
        .select()
        .single();

      if (insertError) {
        throw insertError;
      }
      await verifyBlock();

      // Get site domain for SIEM notification and plugin push
      const { data: siteData } = await supabase
        .from('sites')
        .select('domain, api_key')
        .eq('id', site_id)
        .single();

      // NOTE: Manual IP block/unblock alerts removed from SIEM - only Auto-Block alerts are shown

      // Push block to WordPress plugin
      if (siteData) {
        try {
          await pushBlockToPluginWithFallback(authHeader, site_id, normalizedIpAddress, canonicalDuration, reason, expires_at, isCloudflareTarget);
        pluginApplied = true;
        } catch (pushError) {
          console.error('[block-ip] Failed to push mitigation to plugin:', pushError);
          // The desired block remains stored; the response explicitly reports pending application.
        }
      }

      return new Response(
        JSON.stringify({ 
          success: true,
          message: 'IP blocked successfully',
          blocked_ip: newBlock,
          plugin_applied: pluginApplied,
          sync_status: pluginApplied ? 'applied' : 'pending'
        }),
        { 
          status: 200, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
  } catch (error) {
    console.error('Block IP error:', error instanceof Error ? error.message : error);
    return new Response(
      JSON.stringify({ error: 'An error occurred', request_id: crypto.randomUUID() }),
      { 
        status: 500, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
});
