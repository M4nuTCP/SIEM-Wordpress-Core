import { serve } from 'https://deno.land/std@0.208.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';
import { targetOverlapsCloudflare } from '../../../src/utils/cloudflareRanges.ts';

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

    // Get the authorization header
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      throw new Error('Missing authorization header')
    }

    // Verify user authentication
    const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req,
      authHeader.replace('Bearer ', '')
    )
    
    if (authError || !user) {
      throw new Error('Invalid authentication token')
    }

    const { domain, name, environment, client, tags, description, template_id, contact_email } = await req.json()

    // Validate required fields
    if (!domain || !name || !environment) {
      throw new Error('Missing required fields: domain, name, environment')
    }

    // Validate URL format (now accepts full WordPress URLs)
    try {
      new URL(domain.startsWith('http') ? domain : `https://${domain}`)
    } catch {
      throw new Error('Invalid URL format. Please provide a complete WordPress URL (e.g., http://localhost/wordpress/)')
    }

    // Cuota por ORGANIZACIÓN: límite del admin de la org + conteo de sites de
    // todos los miembros. Un siem_manager hereda el cupo de su org.
    const { data: quota, error: quotaError } = await supabase.rpc('get_domain_quota', { _user_id: user.id })

    if (quotaError || !quota) {
      console.error('Failed to fetch domain quota:', quotaError)
      throw new Error('Could not check the domain limit')
    }

    const memberIds: string[] = Array.isArray(quota.member_ids) && quota.member_ids.length > 0
      ? quota.member_ids
      : [user.id]

    // Check if domain already exists in this organization
    const { data: existingSite } = await supabase
      .from('sites')
      .select('id, name, status, created_at')
      .eq('domain', domain)
      .in('user_id', memberIds)
      .limit(1)
      .maybeSingle()

    if (existingSite) {
      console.error('Error in register-site: Domain already registered in this organization', { domain, userId: user.id, existingSiteId: existingSite.id });
      return new Response(
        JSON.stringify({
          success: false,
          error: 'DOMAIN_ALREADY_EXISTS',
          message: `The domain "${domain}" is already registered in your organization`,
          details: {
            domain,
            existingSite: {
              id: existingSite.id,
              name: existingSite.name,
              status: existingSite.status,
              created_at: existingSite.created_at
            }
          }
        }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 409
        }
      );
    }

    const totalDomains = Number(quota.total_domains) || 0
    const maxDomains = Number(quota.max_domains) || 1

    console.log('Domain quota check:', { totalDomains, maxDomains })

    // If already at limit, reject registration
    if (totalDomains >= maxDomains) {
      console.warn('Domain limit reached during registration:', { totalDomains, maxDomains })
      return new Response(
        JSON.stringify({
          success: false,
          error: 'DOMAIN_LIMIT_REACHED',
          message: `You have reached the domain limit configured for this installation (${maxDomains}). Delete a domain or ask the administrator of the installation to raise the limit.`,
          details: {
            currentDomains: totalDomains,
            maxDomains
          }
        }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 403
        }
      )
    }

    // Create new site
    const { data: newSite, error: insertError } = await supabase
      .from('sites')
      .insert({
        user_id: user.id,
        domain,
        name,
        environment,
        client,
        contact_email: contact_email || null,
        tags: tags || [],
        description: description || null
      })
      .select()
      .single()

    if (insertError) {
      console.error('Insert error:', insertError)
      throw new Error('Failed to create site')
    }

    console.log('Site registered successfully:', newSite.id)

    // Restore alerts if this domain was previously deleted (2-day grace period)
    try {
      const { data: restoredCount } = await supabase.rpc('restore_scheduled_alerts_for_domain', {
        p_domain: domain,
        p_new_site_id: newSite.id
      })
      if (restoredCount && restoredCount > 0) {
        console.log(`✅ Restored ${restoredCount} alerts from previous registration of ${domain}`)
      }
    } catch (restoreErr) {
      console.warn('⚠️ Alert restoration check failed (non-critical):', restoreErr)
    }
    // Intentar extraer favicon automáticamente (no bloqueante)
    try {
      console.log('🔄 Attempting automatic favicon extraction...')
      const faviconResponse = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/extract-favicon`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`
        },
        body: JSON.stringify({
          site_id: newSite.id,
          domain: newSite.domain,
          user_id: user.id
        })
      });
      
      if (faviconResponse.ok) {
        const faviconData = await faviconResponse.json()
        console.log('✅ Favicon extracted automatically:', faviconData.method);
      } else {
        console.log('⚠️ Auto-favicon extraction failed (non-critical)');
      }
    } catch (error) {
      console.warn('⚠️ Auto-favicon extraction error (non-critical):', error.message);
    }

    // Apply domain template if provided
    if (template_id) {
      try {
        console.log('📋 Applying domain template:', template_id)
        const { data: template, error: tplError } = await supabase
          .from('domain_templates')
          .select('*')
          .eq('id', template_id)
          .single()

        // Validar propiedad de la plantilla: este cliente usa service-role e ignora
        // RLS, así que hay que comprobar aquí que la plantilla es del usuario o de
        // su organización, igual que en pair-plugin y bulk-pairing.
        const { data: requesterProfile } = await supabase
          .from('profiles')
          .select('organization_id')
          .eq('user_id', user.id)
          .maybeSingle()

        const templateBelongsToRequester = !!template && (
          template.user_id === user.id ||
          (!!requesterProfile?.organization_id && template.organization_id === requesterProfile.organization_id)
        )

        if (tplError || !template) {
          console.warn('⚠️ Template not found (non-critical):', tplError?.message)
        } else if (!templateBelongsToRequester) {
          console.warn('⚠️ Template does not belong to the requesting user/org — skipping (non-critical)')
        } else {
          // Apply mitigation rules
          if (template.mitigation_rules && Array.isArray(template.mitigation_rules) && template.mitigation_rules.length > 0) {
            await supabase.from('site_configurations').upsert({
              site_id: newSite.id,
              config_key: 'mitigation_rules',
              config_value: template.mitigation_rules
            }, { onConflict: 'site_id,config_key' })
            console.log('✅ Mitigation rules applied from template')
          }

          // Apply hardening config
          if (template.hardening_config && Object.keys(template.hardening_config).length > 0) {
            await supabase.from('site_configurations').upsert({
              site_id: newSite.id,
              config_key: 'hardening_state',
              config_value: template.hardening_config
            }, { onConflict: 'site_id,config_key' })
            console.log('✅ Hardening config applied from template')
          }

          // Apply blocked IPs snapshot
          // Cloudflare edges are never applied from a template (they would
          // block every visitor of a site behind Cloudflare).
          const templateBlocks = Array.isArray(template.blocked_ips_snapshot)
            ? template.blocked_ips_snapshot.filter((ip: any) => !targetOverlapsCloudflare(ip?.ip_address))
            : []
          if (template.include_blocked_ips && templateBlocks.length > 0) {
            const blockedIpRows = templateBlocks.map((ip: any) => ({
              site_id: newSite.id,
              ip_address: ip.ip_address,
              reason: ip.reason || 'Applied from onboarding template',
              block_duration: ip.block_duration || 'permanent',
              blocked_by_user_id: user.id,
              is_active: true
            }))
            await supabase.from('blocked_ips').insert(blockedIpRows)
            console.log(`✅ ${blockedIpRows.length} blocked IPs applied from template`)
          }

          // Apply whitelist snapshot
          if (template.include_whitelist && Array.isArray(template.whitelist_snapshot) && template.whitelist_snapshot.length > 0) {
            await supabase.from('site_configurations').upsert({
              site_id: newSite.id,
              config_key: 'ip_whitelist',
              config_value: template.whitelist_snapshot
            }, { onConflict: 'site_id,config_key' })
            console.log(`✅ ${template.whitelist_snapshot.length} whitelist IPs applied from template`)
          }

          console.log('📋 Template applied successfully')
        }
      } catch (tplErr) {
        console.warn('⚠️ Template application error (non-critical):', tplErr)
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        site: {
          id: newSite.id,
          domain: newSite.domain,
          name: newSite.name,
          environment: newSite.environment,
          status: newSite.status,
          pair_code: newSite.pair_code,
          created_at: newSite.created_at
        }
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200
      }
    )
  } catch (error) {
    console.error('Error in register-site:', error instanceof Error ? error.message : error)
    return new Response(
      JSON.stringify({
        success: false,
        error: 'An error occurred',
        request_id: crypto.randomUUID()
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500
      }
    )
  }
})