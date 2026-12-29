import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.106.1';
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const WORDPRESS_PLUGIN_API = 'https://api.wordpress.org/plugins/info/1.2/';
const WORDPRESS_THEME_API = 'https://api.wordpress.org/themes/info/1.2/';
const WORDPRESS_API_TIMEOUT_MS = 8000;
// Slugs del directorio de WordPress.org: minúsculas, números, guion, punto y
// guion bajo. Cualquier otra cosa se rechaza antes de construir la URL.
const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,99}$/i;
const VERSION_PATTERN = /^[0-9A-Za-z.+_-]{1,40}$/;
// Este plugin se distribuye desde GitHub, no desde el directorio de WordPress.org.
const OWN_PLUGIN_SLUG = 'siem-wordpress';

const badRequest = (error: string) =>
  new Response(
    JSON.stringify({ success: false, error }),
    { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
  );

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Solo usuarios del panel (con 2FA si lo tienen): la clave anónima pública
    // también pasa verify_jwt y esta función consulta api.wordpress.org con los
    // parámetros recibidos.
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    );
    const { data: { user } } = await getUserEnforcingMfa(supabase, req);
    if (!user) {
      return new Response(
        JSON.stringify({ success: false, error: 'Unauthorized' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    const { slug, current_version, component_type, site_id, component_name } = await req.json();

    if (!slug || !current_version || !component_type || !site_id) {
      return badRequest('Missing required parameters');
    }
    if (component_type !== 'plugin' && component_type !== 'theme') {
      return badRequest('Invalid component_type');
    }
    // Un slug que no es del directorio de WordPress.org (p. ej. "carpeta/plugin")
    // es un componente propio: misma respuesta que cuando WordPress.org no lo
    // encuentra, sin consultar nada fuera.
    if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug) || slug.toLowerCase() === OWN_PLUGIN_SLUG
      || typeof current_version !== 'string' || !VERSION_PATTERN.test(current_version)) {
      return new Response(
        JSON.stringify({
          success: true,
          is_outdated: false,
          current_version: typeof current_version === 'string' ? current_version.slice(0, 40) : null,
          latest_version: null,
          skipped: true,
          message: `${String(component_name || slug).slice(0, 120)} was not found in the WordPress.org directory (custom or private component)`
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      );
    }

    console.log(`Checking update for ${component_type}: ${slug} (current: ${current_version})`);

    // Fetch latest version from WordPress API
    const apiUrl = component_type === 'plugin'
      ? `${WORDPRESS_PLUGIN_API}?action=plugin_information&slug=${encodeURIComponent(slug)}`
      : `${WORDPRESS_THEME_API}?action=theme_information&slug=${encodeURIComponent(slug)}`;

    const response = await fetch(apiUrl, { signal: AbortSignal.timeout(WORDPRESS_API_TIMEOUT_MS) });
    
    if (!response.ok) {
      console.log(`WordPress API returned ${response.status} for ${slug} - likely a custom/private component, skipping`);
      return new Response(
        JSON.stringify({
          success: true,
          is_outdated: false,
          current_version,
          latest_version: null,
          skipped: true,
          message: `${component_name || slug} was not found in the WordPress.org directory (custom or private component)`
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      );
    }

    const data = await response.json();
    const latest_version = data.version;

    if (!latest_version) {
      console.log(`No version info returned for ${slug}, skipping`);
      return new Response(
        JSON.stringify({
          success: true,
          is_outdated: false,
          current_version,
          latest_version: null,
          skipped: true,
          message: `No version information available for ${component_name || slug}`
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      );
    }

    console.log(`Latest version for ${slug}: ${latest_version}`);

    const isOutdated = compareVersions(current_version, latest_version) < 0;
    const versionDelta = getVersionDelta(current_version, latest_version);

    // No alerts are created — outdated status is only shown in the Sistema tab
    return new Response(
      JSON.stringify({
        success: true,
        is_outdated: isOutdated,
        current_version,
        latest_version,
        version_delta: isOutdated ? versionDelta : undefined,
        message: isOutdated
          ? `Outdated ${component_type} detected`
          : `The ${component_type} is up to date`
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );

  } catch (error) {
    console.error('Error checking component update:', error);
    return new Response(
      JSON.stringify({ success: false, error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});

function compareVersions(version1: string, version2: string): number {
  const v1parts = version1.split('.').map(Number);
  const v2parts = version2.split('.').map(Number);
  const maxLength = Math.max(v1parts.length, v2parts.length);

  for (let i = 0; i < maxLength; i++) {
    const v1part = v1parts[i] || 0;
    const v2part = v2parts[i] || 0;
    if (v1part > v2part) return 1;
    if (v1part < v2part) return -1;
  }
  return 0;
}

function getVersionDelta(currentVersion: string, latestVersion: string): 'major' | 'minor' | 'patch' | 'unknown' {
  try {
    const current = currentVersion.split('.').map(Number);
    const latest = latestVersion.split('.').map(Number);
    if (current[0] !== latest[0]) return 'major';
    if (current[1] !== latest[1]) return 'minor';
    if (current[2] !== latest[2]) return 'patch';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}
