import { serve } from 'https://deno.land/std@0.208.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.106.1'
import { constantTimeEqual } from '../_shared/credential-rotation.ts';
import { authorizeUserForSite, safePublicHttpUrl } from '../_shared/site-authorization.ts'
import { buildSafeWordPressBase } from '../_shared/wordpress-push.ts'
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

interface FaviconMethod {
  name: string;
  execute: (domain: string) => Promise<Blob | null>;
}

const MAX_ICON_BYTES = 2 * 1024 * 1024;

/** Fetch an image from a public URL only; redirects are re-validated. */
async function fetchImage(url: string, hops = 0): Promise<Blob | null> {
  const safe = safePublicHttpUrl(url);
  if (!safe) return null;
  const response = await fetch(safe, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location');
    if (!location || hops >= 3) return null;
    return fetchImage(new URL(location, safe).href, hops + 1);
  }
  if (!response.ok) return null;
  const type = (response.headers.get('content-type') || '').toLowerCase();
  if (!type.startsWith('image/')) return null;
  const length = Number(response.headers.get('content-length') || 0);
  if (length > MAX_ICON_BYTES) return null;
  const blob = await response.blob();
  if (blob.size < 100 || blob.size > MAX_ICON_BYTES) return null;
  return blob;
}

async function fetchGoogleFavicon(domain: string): Promise<Blob | null> {
  try {
    return await fetchImage(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`);
  } catch {
    return null;
  }
}

async function fetchDuckDuckGoFavicon(domain: string): Promise<Blob | null> {
  try {
    return await fetchImage(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`);
  } catch {
    return null;
  }
}

async function fetchDirectFavicon(domain: string): Promise<Blob | null> {
  try {
    const baseUrl = buildSafeWordPressBase(domain);
    if (!baseUrl) return null;
    return await fetchImage(`${baseUrl}/favicon.ico`);
  } catch {
    return null;
  }
}

async function scrapeFaviconFromHTML(domain: string): Promise<Blob | null> {
  try {
    const baseUrl = buildSafeWordPressBase(domain);
    if (!baseUrl) return null;
    const response = await fetch(baseUrl, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const html = (await response.text()).slice(0, 512 * 1024);
    
    // Look for various favicon link tags
    const iconPatterns = [
      /<link[^>]*rel=["'](?:icon|shortcut icon)["'][^>]*href=["']([^"']+)["']/i,
      /<link[^>]*href=["']([^"']+)["'][^>]*rel=["'](?:icon|shortcut icon)["']/i,
    ];
    
    for (const pattern of iconPatterns) {
      const match = html.match(pattern);
      if (match && match[1]) {
        let iconUrl = match[1];
        
        // Handle relative URLs
        if (iconUrl.startsWith('/')) {
          iconUrl = `${baseUrl}${iconUrl}`;
        } else if (!iconUrl.startsWith('http')) {
          iconUrl = `${baseUrl}/${iconUrl}`;
        }
        
        const blob = await fetchImage(iconUrl);
        if (blob) return blob;
      }
    }
    
    return null;
  } catch {
    return null;
  }
}

async function extractFaviconWithFallback(domain: string): Promise<{ blob: Blob | null; method: string }> {
  const cleanDomain = domain.replace(/^https?:\/\//, '').replace(/\/$/, '').split('/')[0];
  
  // The external services receive the site's domain; installations can opt out.
  const externalMethods: FaviconMethod[] = Deno.env.get('SIEMWP_DISABLE_EXTERNAL_FAVICONS') === '1' ? [] : [
    { name: 'Google Favicon API', execute: fetchGoogleFavicon },
    { name: 'DuckDuckGo Favicon API', execute: fetchDuckDuckGoFavicon },
  ];
  const methods: FaviconMethod[] = [
    ...externalMethods,
    { name: 'Direct Favicon', execute: fetchDirectFavicon },
    { name: 'HTML Scraping', execute: scrapeFaviconFromHTML },
  ];

  for (const method of methods) {
    console.log(`Trying method: ${method.name} for domain: ${cleanDomain}`);
    try {
      const blob = await method.execute(cleanDomain);
      if (blob) {
        console.log(`✅ Success with ${method.name}`);
        return { blob, method: method.name };
      }
      console.log(`❌ Failed with ${method.name}`);
    } catch (error) {
      console.error(`Error with ${method.name}:`, error.message);
    }
  }

  return { blob: null, method: 'none' };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // Callers: a signed-in user who owns (or manages within their organization)
    // the site, or register-site / pair-plugin with the service role key.
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const isServiceCall = serviceRoleKey !== '' && constantTimeEqual(token, serviceRoleKey);
    let callerId = '';
    if (!isServiceCall) {
      const { data: { user }, error: authError } = await getUserEnforcingMfa(supabase, req, token);
      if (authError || !user) {
        return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401,
        });
      }
      callerId = user.id;
    }

    const { site_id, domain, manual_url } = await req.json();
    if (!site_id || !domain) {
      return new Response(JSON.stringify({ success: false, error: 'Missing required fields: site_id, domain' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400,
      });
    }
    const { data: site } = await supabase.from('sites').select('id, user_id').eq('id', site_id).maybeSingle();
    const access = !site
      ? { authorized: false, status: 404, error: 'Site not found' }
      : isServiceCall
        ? { authorized: true, status: 200, error: '' }
        : await authorizeUserForSite(supabase, callerId, site);
    if (!site || !access.authorized) {
      return new Response(JSON.stringify({ success: false, error: access.error }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: access.status,
      });
    }
    // Storage path keyed by the site owner.
    const user_id = site.user_id;

    console.log('🔍 Starting favicon extraction for:', { site_id, domain, manual_url });

    let blob: Blob | null = null;
    let method = 'Manual URL';

    // Si se proporciona una URL manual, usarla directamente
    if (manual_url) {
      let manualUrlError: string | null = null;
      if (!safePublicHttpUrl(manual_url)) {
        manualUrlError = 'The URL must be public and start with http:// or https://';
      } else {
        try {
          console.log('📥 Fetching from manual URL:', manual_url);
          blob = await fetchImage(String(manual_url));
        } catch (error) {
          console.error('Error fetching manual URL:', error.message);
        }
        if (!blob) manualUrlError = 'Could not load a valid image from that URL';
      }
      if (manualUrlError) {
        return new Response(
          JSON.stringify({
            success: false,
            message: manualUrlError
          }),
          {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 400
          }
        );
      }
    } else {
      // Extract favicon with fallback methods
      const result = await extractFaviconWithFallback(domain);
      blob = result.blob;
      method = result.method;
    }

    if (!blob) {
      console.log('❌ All favicon extraction methods failed');
      return new Response(
        JSON.stringify({
          success: false,
          message: 'Could not extract the site favicon'
        }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200
        }
      );
    }

    // Upload to Storage
    const sanitizedName = `${site_id}-favicon-${Date.now()}.png`;
    const filePath = `sites/${user_id}/${sanitizedName}`;

    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(filePath, blob, { 
        upsert: true,
        contentType: blob.type 
      });

    if (uploadError) {
      console.error('Upload error:', uploadError);
      throw new Error('Failed to upload favicon to storage');
    }

    // Get public URL
    const { data: { publicUrl } } = supabase.storage
      .from('avatars')
      .getPublicUrl(filePath);

    // Update site with avatar URL
    const { error: updateError } = await supabase
      .from('sites')
      .update({ avatar_url: publicUrl })
      .eq('id', site_id);

    if (updateError) {
      console.error('Update error:', updateError);
      throw new Error('Failed to update site with favicon URL');
    }

    console.log('✅ Favicon extracted and uploaded successfully:', { method, publicUrl });

    return new Response(
      JSON.stringify({
        success: true,
        avatar_url: publicUrl,
        method,
        message: `Favicon extracted using ${method}`
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200
      }
    );
  } catch (error) {
    console.error('Error in extract-favicon:', error.message);
    return new Response(
      JSON.stringify({
        success: false,
        error: 'Could not extract the favicon'
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500
      }
    );
  }
});
