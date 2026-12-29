import { serve } from "https://deno.land/std@0.208.0/http/server.ts"
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { compareVersions, getVersionDelta } from '../_shared/version-comparison.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-site-id, x-plugin-version, x-signature',
}

// Utility function to generate request ID
function generateRequestId(): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 8);
  return `req_${timestamp}_${random}`;
}

// Utility function to verify HMAC signature
async function verifyHMACSignature(body: string, signature: string, secret: string): Promise<boolean> {
  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    
    const expectedSignature = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
    const expectedBase64 = btoa(String.fromCharCode(...new Uint8Array(expectedSignature)));
    
    return signature === expectedBase64;
  } catch (error) {
    console.error('HMAC verification error:', error);
    return false;
  }
}

interface PluginData {
  slug: string;
  name: string;
  version: string;
  previous_version?: string;
  status: 'active' | 'inactive';
  action?: 'updated' | 'installed' | 'deleted';
}

interface ThemeData {
  slug: string;
  name: string;
  version: string;
  previous_version?: string;
  status: 'active' | 'inactive';
  action?: 'updated' | 'installed' | 'deleted' | 'activated';
}

interface SiteInfoData {
  site_id: string;
  wordpress_core: {
    version: string;
    previous_version?: string;
  };
  plugins: PluginData[];
  themes: ThemeData[];
  server_info: {
    php_version?: string;
    mysql_version?: string;
  };
  scan_type: 'initial' | 'update' | 'auto_sync';
}

serve(async (req) => {
  const requestId = generateRequestId();
  
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    if (req.method !== 'POST') {
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'Method not allowed. Only POST requests are accepted.' 
        }),
        { 
          status: 405, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Extract and validate required headers
    const siteIdHeader = req.headers.get('x-site-id');
    const pluginVersionHeader = req.headers.get('x-plugin-version');
    const signatureHeader = req.headers.get('x-signature');

    if (!siteIdHeader) {
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'Missing required header: x-site-id' 
        }),
        { 
          status: 400, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    if (!pluginVersionHeader) {
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'Missing required header: x-plugin-version' 
        }),
        { 
          status: 400, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    if (!signatureHeader) {
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'Missing required header: x-signature' 
        }),
        { 
          status: 400, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Get raw body for signature verification
    const rawBody = await req.text();
    let data: SiteInfoData;
    
    try {
      data = JSON.parse(rawBody);
    } catch (parseError) {
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'Invalid JSON payload' 
        }),
        { 
          status: 400, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    console.log('scan_site_info_request', {
      site_id: data.site_id,
      plugin_version: pluginVersionHeader,
      signature_present: !!signatureHeader,
      body_size: rawBody.length,
      scan_type: data.scan_type,
      wordpress_version: data.wordpress_core?.version,
      plugins_count: data.plugins?.length || 0,
      themes_count: data.themes?.length || 0,
      request_id: requestId
    })
    
    console.log('Received site info data:', JSON.stringify(data, null, 2));

    // Validate required fields
    if (!data.site_id || !data.wordpress_core?.version || !Array.isArray(data.plugins) || !Array.isArray(data.themes)) {
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'Missing required fields: site_id, wordpress_core.version, plugins, themes' 
        }),
        { 
          status: 400, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Verify site_id matches between header and body
    if (siteIdHeader !== data.site_id) {
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'Site ID mismatch between header and body' 
        }),
        { 
          status: 400, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Verify site exists and get signing secret
    const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, user_id, domain, status, api_key, signing_secret_revoked_at')
      .eq('id', data.site_id)
      .single();

    if (siteError || !site) {
      console.error('Site not found:', siteError);
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'Site not found or invalid site_id' 
        }),
        { 
          status: 404, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Check if site is active
    if (site.status === 'deleted' || site.status === 'inactive') {
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: `Site is ${site.status} and cannot receive updates` 
        }),
        { 
          status: 403, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Check if signing secret is revoked
    if (site.signing_secret_revoked_at) {
      console.log('Secret has been revoked', { 
        siteId: data.site_id, 
        revokedAt: site.signing_secret_revoked_at,
        siteStatus: site.status,
        request_id: requestId
      })
      
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'site_secret_revoked',
          error_code: 'SECRET_REVOKED',
          recovery: 're-pair-required',
          revoked_at: site.signing_secret_revoked_at,
          site_status: site.status,
          message: 'Site signing secret has been revoked. Please re-pair the plugin.'
        }),
        { 
          status: 403, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Verify HMAC signature using the site's API key as signing secret
    const isValidSignature = await verifyHMACSignature(rawBody, signatureHeader, site.api_key);
    
    if (!isValidSignature) {
      console.error('Invalid HMAC signature for site:', { 
        siteId: data.site_id, 
        signatureLength: signatureHeader.length,
        request_id: requestId 
      })
      
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'invalid_signature',
          error_code: 'SIGNATURE_MISMATCH', 
          recovery: 'check_signing_secret',
          message: 'HMAC signature verification failed. Check your signing secret.'
        }),
        { 
          status: 401, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Update heartbeat for the site (consolidating scan-site-info as heartbeat)
    // This keeps the site "active" when it sends its system information
    console.log('Updating heartbeat for site:', {
      site_id: data.site_id,
      plugin_version: pluginVersionHeader,
      request_id: requestId
    });

    const { error: heartbeatUpdateError } = await supabase
      .from('sites')
      .update({
        last_heartbeat: new Date().toISOString(),
        plugin_version: pluginVersionHeader,
        status: 'active',
        consecutive_failures: 0
      })
      .eq('id', data.site_id);

    if (heartbeatUpdateError) {
      console.error('Failed to update heartbeat:', heartbeatUpdateError);
    } else {
      console.log('Heartbeat updated successfully');
    }

    // Insert record in heartbeats table for historical tracking
    const { error: heartbeatInsertError } = await supabase
      .from('heartbeats')
      .insert({
        site_id: data.site_id,
        status: 'online',
        plugin_version: pluginVersionHeader,
        wordpress_version: data.wordpress_core?.version,
        php_version: data.server_info?.php_version || null
      });

    if (heartbeatInsertError) {
      console.error('Failed to insert heartbeat record:', heartbeatInsertError);
    }

    // Check if site_info already exists for this site
    const { data: existingInfo, error: existingError } = await supabase
      .from('site_info')
      .select('id')
      .eq('site_id', data.site_id)
      .maybeSingle();

    const siteInfoPayload = {
      site_id: data.site_id,
      wordpress_version: data.wordpress_core.version,
      php_version: data.server_info?.php_version || null,
      mysql_version: data.server_info?.mysql_version || null,
      plugins: data.plugins,
      themes: data.themes,
      last_scan: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    // Insert or update site_info (UPSERT)
    let siteInfoResult;
    if (existingInfo) {
      // Update existing record
      siteInfoResult = await supabase
        .from('site_info')
        .update(siteInfoPayload)
        .eq('site_id', data.site_id)
        .select()
        .single();
    } else {
      // Insert new record
      siteInfoResult = await supabase
        .from('site_info')
        .insert({
          ...siteInfoPayload,
          created_at: new Date().toISOString()
        })
        .select()
        .single();
    }

    if (siteInfoResult.error) {
      console.error('Error storing site info:', siteInfoResult.error);
      return new Response(
        JSON.stringify({ 
          request_id: requestId,
          error: 'Failed to store site information in database' 
        }),
        { 
          status: 500, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    console.log('Site info stored successfully:', siteInfoResult.data);

    // NOTE: Outdated component detection is handled in the Sistema tab via site_info data.
    // No alerts are generated for outdated plugins/themes to avoid SIEM noise.

    // Generate alerts for WordPress core updates if this is an update
    if (data.scan_type === 'update' && data.wordpress_core.previous_version) {
      const now = new Date().toISOString();
      const coreAlertPayload = {
        event_uuid: crypto.randomUUID(),
        site_id: data.site_id,
        domain: site.domain,
        event_type: 'wordpress_core_update',
        severity: 'medium',
        occurred_at: now,
        detected_at: now,
        dedup_key: `${data.site_id}_wordpress_core_update_${Date.now()}`,
        summary: `WordPress Core Updated`,
        description: `WordPress core updated from ${data.wordpress_core.previous_version} to ${data.wordpress_core.version}`,
        status: 'open',
        details: {
          previous_version: data.wordpress_core.previous_version,
          new_version: data.wordpress_core.version,
          component_type: 'core'
        },
        remediation: {
          summary: 'WordPress core has been updated successfully',
          steps: ['Verify site is working correctly after update', 'Check plugin compatibility']
        }
      };

      await supabase.from('alerts').insert(coreAlertPayload);
      console.log('Core update alert created');
    }

    // Generate alerts for plugin/theme changes
    const alertsToCreate: any[] = [];
    const now = new Date().toISOString();

    // Plugin alerts
    for (const plugin of data.plugins) {
      if (plugin.action && ['updated', 'installed', 'deleted'].includes(plugin.action)) {
        let alertType = '';
        let description = '';
        
        switch (plugin.action) {
          case 'updated':
            alertType = 'plugin_update';
            description = `Plugin "${plugin.name}" updated from ${plugin.previous_version} to ${plugin.version}`;
            break;
          case 'installed':
            alertType = 'component_installed';
            description = `New plugin "${plugin.name}" (${plugin.version}) installed`;
            break;
          case 'deleted':
            alertType = 'component_deleted';
            description = `Plugin "${plugin.name}" removed`;
            break;
        }

        alertsToCreate.push({
          event_uuid: crypto.randomUUID(),
          site_id: data.site_id,
          domain: site.domain,
          event_type: alertType,
          severity: plugin.action === 'deleted' ? 'low' : 'info',
          occurred_at: now,
          detected_at: now,
          dedup_key: `${data.site_id}_${alertType}_${plugin.slug}_${Date.now()}`,
          summary: `Plugin ${plugin.action}: ${plugin.name}`,
          description,
          status: 'open',
          details: {
            component_type: 'plugin',
            component_slug: plugin.slug,
            component_name: plugin.name,
            action: plugin.action,
            version: plugin.version,
            previous_version: plugin.previous_version
          },
          remediation: {
            summary: `Plugin ${plugin.action} detected`,
            steps: ['Verify plugin functionality', 'Check for compatibility issues']
          }
        });
      }
    }

    // Theme alerts
    for (const theme of data.themes) {
      if (theme.action && ['updated', 'installed', 'deleted', 'activated'].includes(theme.action)) {
        let alertType = '';
        let description = '';
        
        switch (theme.action) {
          case 'updated':
            alertType = 'theme_update';
            description = `Theme "${theme.name}" updated from ${theme.previous_version} to ${theme.version}`;
            break;
          case 'installed':
            alertType = 'component_installed';
            description = `New theme "${theme.name}" (${theme.version}) installed`;
            break;
          case 'deleted':
            alertType = 'component_deleted';
            description = `Theme "${theme.name}" removed`;
            break;
          case 'activated':
            alertType = 'theme_changed';
            description = `Theme "${theme.name}" activated`;
            break;
        }

        alertsToCreate.push({
          event_uuid: crypto.randomUUID(),
          site_id: data.site_id,
          domain: site.domain,
          event_type: alertType,
          severity: theme.action === 'deleted' ? 'low' : 'info',
          occurred_at: now,
          detected_at: now,
          dedup_key: `${data.site_id}_${alertType}_${theme.slug}_${Date.now()}`,
          summary: `Theme ${theme.action}: ${theme.name}`,
          description,
          status: 'open',
          details: {
            component_type: 'theme',
            component_slug: theme.slug,
            component_name: theme.name,
            action: theme.action,
            version: theme.version,
            previous_version: theme.previous_version
          },
          remediation: {
            summary: `Theme ${theme.action} detected`,
            steps: ['Verify theme functionality', 'Check site appearance']
          }
        });
      }
    }

    // Insert all alerts into canonical alerts table
    if (alertsToCreate.length > 0) {
      const { error: alertError } = await supabase
        .from('alerts')
        .insert(alertsToCreate);
        
      if (alertError) {
        console.error('Error creating alerts:', alertError);
      } else {
        console.log(`Created ${alertsToCreate.length} alerts for component changes`);
      }
    }

    return new Response(
      JSON.stringify({ 
        request_id: requestId,
        success: true,
        message: 'Site info processed successfully',
        components_scanned: data.plugins.length + data.themes.length,
        alerts_created: alertsToCreate.length
      }),
      { 
        status: 200, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );

  } catch (error) {
    console.error('Error processing site info:', error);
    return new Response(
      JSON.stringify({ 
        request_id: requestId,
        error: 'Internal server error. Please try again later.' 
      }),
      { 
        status: 500, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );
  }
});