// Activos estáticos públicos para contextos que no pueden usar una ruta
// relativa a la aplicación (emails transaccionales, p. ej. create-team-member).
//
//   GET /functions/v1/serve-assets?file=logo.png
//   GET /functions/v1/serve-assets/logo.png
//
// El logo va embebido en base64 para no depender de red ni de Storage
// (misma imagen que src/assets/logo-mark.png).
// Función pública (verify_jwt = false en supabase/config.toml): los clientes de
// correo la cargan sin cabeceras.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, if-none-match',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
};

const LOGO_BASE64 = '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';

const ASSETS: Record<string, { base64: string; contentType: string }> = {
  'logo.png': { base64: LOGO_BASE64, contentType: 'image/png' },
};

function decodeBase64(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ETag estable por contenido: cambia si cambia la imagen embebida.
function etagFor(name: string, base64: string): string {
  let hash = 0;
  for (let i = 0; i < base64.length; i++) hash = (hash * 31 + base64.charCodeAt(i)) | 0;
  return `"${name}-${(hash >>> 0).toString(16)}-${base64.length.toString(16)}"`;
}

Deno.serve((req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  }

  const url = new URL(req.url);
  const requested = url.searchParams.get('file') ?? url.pathname.split('/').pop() ?? '';
  const filename = requested.replace(/[^A-Za-z0-9._-]/g, '');
  const asset = ASSETS[filename];
  if (!asset) {
    return new Response('Asset not found', {
      status: 404,
      headers: { ...corsHeaders, 'Content-Type': 'text/plain' },
    });
  }

  const etag = etagFor(filename, asset.base64);
  const cacheHeaders = {
    ...corsHeaders,
    'ETag': etag,
    'Cache-Control': 'public, max-age=31536000, immutable',
  };
  if (req.headers.get('If-None-Match') === etag) {
    return new Response(null, { status: 304, headers: cacheHeaders });
  }

  const body = decodeBase64(asset.base64);
  return new Response(req.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      ...cacheHeaders,
      'Content-Type': asset.contentType,
      'Content-Length': body.length.toString(),
      'Content-Disposition': `inline; filename="${filename}"`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
});
