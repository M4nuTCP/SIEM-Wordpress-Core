import { organizationWhitelistForSite } from '../_shared/organization-whitelist.ts';
import { trustedClientIp } from '../_shared/client-ip.ts';
import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import { canonicalizeIPAddressList, normalizeIPAddress } from "../../../src/utils/ipAddress.ts";
import { targetOverlapsCloudflare } from "../../../src/utils/cloudflareRanges.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

// Ventana durante la que un token ya canjeado puede volver a canjearse por el
// MISMO dominio para recuperar credenciales tras una respuesta perdida
// (idempotencia). Fuera de esta ventana el token queda muerto.
const REDEEM_RETRY_WINDOW_SECONDS = 15 * 60;

function json(data: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Identidad normalizada de una URL de WordPress: host en punycode+minúsculas
// sin www ni puerto por defecto, más el path (subdirectorio) sin slash final.
// Fallback al recorte por strings si el parseo URL falla (entradas legacy).
function normalizeUrl(url: unknown): string {
  // Nunca coercionar: un valor que no sea string no es una URL.
  if (typeof url !== "string") return "";
  const raw = url.trim();
  if (!raw) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)
    ? raw
    : `https://${raw}`;
  try {
    const u = new URL(withScheme);
    const host = u.hostname.replace(/^www\./, "");
    const port = u.port ? `:${u.port}` : "";
    const path = u.pathname.replace(/\/+$/, "");
    return (host + port + (path === "/" ? "" : path)).toLowerCase();
  } catch {
    return raw
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/\/+$/, "")
      .toLowerCase();
  }
}

// Origen canónico (esquema://host[:puerto], sin www) de una URL de WordPress,
// o null si no es http/https o trae credenciales embebidas (user:pass@). Se usa
// para exigir coherencia entre home_url y site_url: ambas deben pertenecer al
// mismo origen válido; el path puede diferir (subdirectorio).
function parseHttpOrigin(raw: unknown): string | null {
  // Nunca coercionar: un array/objeto no es un origen válido.
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    const host = u.hostname.replace(/^www\./, "");
    const port = u.port ? `:${u.port}` : "";
    return `${u.protocol}//${host}${port}`.toLowerCase();
  } catch {
    return null;
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function recordBulkAttempt(
  supabase: any,
  batchId: string,
  domain: string,
  status: "connected" | "skipped" | "error",
  message: string,
  siteId?: string | null,
  errorCode?: string,
  metadata: Record<string, unknown> = {},
) {
  await supabase.from("bulk_pairing_attempts").upsert(
    {
      batch_id: batchId,
      site_id: siteId || null,
      domain,
      status,
      error_code: errorCode || null,
      message,
      metadata,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "batch_id,domain" },
  );
}

async function applyDomainTemplate(
  supabase: any,
  site: any,
  templateId?: string | null,
  organizationId?: string | null,
) {
  if (!templateId || !site?.id) return;

  const { data: template, error: tplError } = await supabase
    .from("domain_templates")
    .select("*")
    .eq("id", templateId)
    .maybeSingle();

  if (tplError || !template) {
    console.warn("Template not found for bulk pairing:", tplError?.message);
    return;
  }

  if (
    template.user_id !== site.user_id &&
    template.organization_id !== organizationId
  ) {
    console.warn("Template does not belong to the paired site context");
    return;
  }

  if (
    Array.isArray(template.mitigation_rules) &&
    template.mitigation_rules.length > 0
  ) {
    await supabase.from("site_configurations").upsert(
      {
        site_id: site.id,
        config_key: "mitigation_rules",
        config_value: template.mitigation_rules,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "site_id,config_key" },
    );
  }

  if (
    template.hardening_config &&
    Object.keys(template.hardening_config).length > 0
  ) {
    await supabase.from("site_configurations").upsert(
      {
        site_id: site.id,
        config_key: "hardening_state",
        config_value: template.hardening_config,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "site_id,config_key" },
    );
  }

  // A Cloudflare edge copied into a template would cut every visitor of a new
  // site behind Cloudflare: those entries are dropped.
  const templateBlocks = Array.isArray(template.blocked_ips_snapshot)
    ? template.blocked_ips_snapshot.filter((ip: any) => !targetOverlapsCloudflare(ip?.ip_address))
    : [];
  if (
    template.include_blocked_ips &&
    templateBlocks.length > 0
  ) {
    const rows = templateBlocks.map((ip: any) => ({
      site_id: site.id,
      ip_address: ip.ip_address,
      reason: ip.reason || "Applied from bulk pairing template",
      block_duration: ip.block_duration || "permanent",
      blocked_by_user_id: site.user_id,
      is_active: true,
    }));
    await supabase.from("blocked_ips").insert(rows);
  }

  if (
    template.include_whitelist &&
    Array.isArray(template.whitelist_snapshot) &&
    template.whitelist_snapshot.length > 0
  ) {
    await supabase.from("site_configurations").upsert(
      {
        site_id: site.id,
        config_key: "ip_whitelist",
        config_value: canonicalizeIPAddressList(template.whitelist_snapshot),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "site_id,config_key" },
    );
  }
}

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    let body: any = null;
    try {
      body = await req.json();
    } catch {
      return json(
        {
          success: false,
          error: "invalid_request",
          message: "The request body must be valid JSON.",
        },
        400,
      );
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(
        {
          success: false,
          error: "invalid_request",
          message: "The request body must be a JSON object.",
        },
        400,
      );
    }

    const {
      site_id,
      pair_code,
      bulk_pairing_key,
      linking_token,
      preview,
      plugin_version,
      wordpress_version,
      php_version,
      whitelist_ips,
      organization_whitelist_version,
      site_url,
      home_url,
    } = body;

    // Tipado ESTRICTO antes de cualquier normalización: un array o un objeto
    // JSON convertido con String(...) puede parecer una URL o una credencial
    // válida, así que cualquier valor presente que no sea string se rechaza con
    // 400 antes de tocar nada. null/undefined se tratan como AUSENTE, no como
    // error: donde la URL es obligatoria (el canje por linking token), la
    // ausencia se rechaza con missing_home_url más abajo.
    const stringFields: Array<[string, unknown]> = [
      ["home_url", home_url],
      ["site_url", site_url],
      ["linking_token", linking_token],
      ["bulk_pairing_key", bulk_pairing_key],
      ["site_id", site_id],
      ["pair_code", pair_code],
    ];
    for (const [fieldName, value] of stringFields) {
      if (value !== undefined && value !== null && typeof value !== "string") {
        return json(
          {
            success: false,
            error: "invalid_request",
            message: `The field '${fieldName}' must be a string.`,
          },
          400,
        );
      }
    }

    // Identidad del WordPress: home_url es la URL pública (la que se registra
    // en el panel); site_url cubre instalaciones en subdirectorio y sitios que
    // se registraron con esa variante. El match acepta CUALQUIERA de las dos:
    // en un WordPress en subcarpeta get_site_url() y home_url() no coinciden.
    const normalizedHome = home_url ? normalizeUrl(home_url) : "";
    const normalizedSite = site_url ? normalizeUrl(site_url) : "";
    const pluginUrls = Array.from(
      new Set([normalizedHome, normalizedSite].filter(Boolean)),
    );
    const pluginUrlDisplay: string = home_url || site_url || "";
    const domainMatches = (registered: unknown): boolean =>
      pluginUrls.includes(normalizeUrl(String(registered ?? "")));
    // Identidad canónica al CREAR sites (bulk): preferimos la home (pública).
    const canonicalPluginUrl = normalizedHome || normalizedSite;

    // Detección de modo con rechazo explícito de cuerpos ambiguos (varios
    // modos a la vez) y de cuerpos sin modo: error estable 400, nunca 500.
    const modeFlags = [
      bulk_pairing_key ? "bulk" : null,
      linking_token ? "linking" : null,
      pair_code || site_id ? "manual" : null,
    ].filter(Boolean) as string[];

    if (modeFlags.length === 0) {
      return json(
        {
          success: false,
          error: "invalid_request",
          message:
            "Missing pairing mode: site_id+pair_code, bulk_pairing_key or linking_token.",
        },
        400,
      );
    }
    if (modeFlags.length > 1) {
      return json(
        {
          success: false,
          error: "invalid_request",
          message:
            "Ambiguous body: more than one pairing mode was received.",
        },
        400,
      );
    }
    const mode = modeFlags[0];

    // Validación estricta del flag preview: si viene, debe ser un booleano; y
    // preview:true SÓLO es válido con un linking token. Cualquier combinación
    // incompatible se rechaza sin tocar datos (400 con código estable
    // invalid_request).
    if (preview !== undefined && typeof preview !== "boolean") {
      return json(
        {
          success: false,
          error: "invalid_request",
          message: "The parameter 'preview' must be a boolean.",
        },
        400,
      );
    }
    if (preview === true && mode !== "linking") {
      return json(
        {
          success: false,
          error: "invalid_request",
          message:
            "The preview mode is only valid with a connection link (linking token).",
        },
        400,
      );
    }

    // Coherencia de home_url/site_url: cada URL que llegue debe ser http/https y
    // sin credenciales embebidas; si llegan las dos, deben ser del mismo origen
    // (host/puerto), aceptando que el path difiera para WordPress instalado en
    // subdirectorio. Valores contradictorios (dos hosts distintos) o esquemas
    // raros se rechazan antes de tocar el token. Tras la comprobación de tipos
    // de arriba, ambos son string | null | undefined: no hace falta (ni
    // conviene) coercionar con String().
    const homeOriginProvided = home_url != null && home_url !== "";
    const siteOriginProvided = site_url != null && site_url !== "";
    const homeOrigin = homeOriginProvided ? parseHttpOrigin(home_url) : null;
    const siteOrigin = siteOriginProvided ? parseHttpOrigin(site_url) : null;
    if ((homeOriginProvided && !homeOrigin) || (siteOriginProvided && !siteOrigin)) {
      return json(
        {
          success: false,
          error: "invalid_request",
          message:
            "The WordPress URL is not valid: it must be http(s) and contain no credentials.",
        },
        400,
      );
    }
    if (homeOrigin && siteOrigin && homeOrigin !== siteOrigin) {
      return json(
        {
          success: false,
          error: "invalid_request",
          message: "home_url and site_url must belong to the same origin.",
        },
        400,
      );
    }

    console.log("Pair request received:", {
      mode,
      preview: preview === true,
      plugin_version,
      wordpress_version,
      php_version,
    });

    // ------------------------------------------------------------------
    // PREVIEW del canje asistido: devuelve la identidad de la solicitud
    // (organización, dominio registrado, caducidad) SIN consumir el token,
    // para que la card de confirmación de wp-admin muestre quién pide
    // conectar qué. Requiere que la URL del WordPress que pregunta COINCIDA
    // con el dominio registrado: así el preview no es un oráculo abierto y un
    // enlace enviado por engaño a otro admin (confused deputy) no revela nada
    // ni se puede canjear desde un dominio distinto. Los datos salen de la BD
    // (ligados al token), nunca de parámetros del navegador.
    // ------------------------------------------------------------------
    if (mode === "linking" && preview === true) {
      // Exigir la URL del WordPress igual que el canje: sin ella no se puede
      // hacer el binding de dominio, así que el preview NUNCA revela identidad
      // sin él (mismo contrato que la redención; el plugin siempre las manda).
      if (pluginUrls.length === 0) {
        return json(
          {
            success: false,
            error: "missing_home_url",
            message:
              "Could not detect the WordPress URL for the assisted connection.",
          },
          400,
        );
      }
      const tokenHash = await sha256Hex(String(linking_token));
      const now = Date.now();
      // Acepta un token emitido no caducado, o uno ya canjeado dentro de la
      // ventana de reintento (así una recarga/reapertura muestra la card
      // "conexión en curso" en vez de degradar a manual).
      const { data: tokenRow } = await supabase
        .from("linking_tokens")
        .select("id, site_id, expires_at, status, redeemed_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      const previewValid =
        tokenRow &&
        ((tokenRow.status === "issued" &&
          new Date(tokenRow.expires_at).getTime() > now) ||
          (tokenRow.status === "redeemed" &&
            tokenRow.redeemed_at &&
            now - new Date(tokenRow.redeemed_at).getTime() <
              REDEEM_RETRY_WINDOW_SECONDS * 1000));
      if (!previewValid) {
        return json(
          {
            success: false,
            error: "linking_token_invalid",
            message:
              "The connection link has expired or was already used. Generate a new one from the panel or use manual pairing.",
          },
          401,
        );
      }

      const { data: previewSite } = await supabase
        .from("sites")
        .select("id, domain, name, user_id")
        .eq("id", tokenRow.site_id)
        .maybeSingle();
      if (!previewSite) {
        return json(
          {
            success: false,
            error: "site_not_found",
            message: "The site of this connection link no longer exists.",
          },
          404,
        );
      }

      // Binding de dominio SIEMPRE en preview (anti-oráculo / anti-phishing):
      // la identidad solo se revela a quien demuestra ser el propio WordPress
      // registrado. pluginUrls ya no puede estar vacío (guard de arriba).
      // Respuesta GENÉRICA en el mismatch: no se revela la organización, ni el
      // dominio registrado, ni nada más que lo necesario, y NO se consume el
      // token.
      if (!domainMatches(previewSite.domain)) {
        return json(
          {
            success: false,
            error: "domain_mismatch",
            message:
              "This connection link does not belong to this WordPress site.",
          },
          409,
        );
      }

      let orgName: string | null = null;
      try {
        const { data: ownerProfile } = await supabase
          .from("profiles")
          .select("organization_id")
          .eq("user_id", previewSite.user_id)
          .maybeSingle();
        if (ownerProfile?.organization_id) {
          const { data: org } = await supabase
            .from("organizations")
            .select("name")
            .eq("id", ownerProfile.organization_id)
            .maybeSingle();
          orgName = org?.name ?? null;
        }
      } catch (_e) {
        /* la identidad de org es best-effort; hay fallback abajo */
      }

      // Identidad SIEMPRE no vacía y real. El frontend falla cerrado si org o
      // dominio vienen vacíos, y una organización puede no tener nombre; para
      // que un preview con binding de dominio válido no deje al operador sin
      // poder conectar, degradamos a un identificador REAL y específico (nombre
      // del sitio, o el dominio registrado), nunca a un genérico. El dominio
      // (control anti-phishing) se envía aparte y el binding ya se validó arriba.
      const identityName =
        orgName && orgName.trim()
          ? orgName.trim()
          : previewSite.name && String(previewSite.name).trim()
          ? String(previewSite.name).trim()
          : previewSite.domain;

      return json({
        success: true,
        preview: true,
        org_name: identityName,
        registered_domain: previewSite.domain,
        site_name: previewSite.name,
        in_progress: tokenRow.status === "redeemed",
        expires_at: tokenRow.expires_at,
      });
    }

    let site: any = null;
    // El enforce AUTORITATIVO de la cuota vive DENTRO de redeem_pairing, que lee
    // límite y membresía con get_domain_quota bajo su propio advisory lock. Estos
    // dos valores NO deciden nada: la RPC los ignora y solo los conserva en su
    // firma. Aquí sirven para el pre-check de más abajo, que da un fallo rápido y
    // un mensaje con el límite real.
    let quotaMemberIds: string[] | null = null;
    let quotaMaxDomains: number | null = null;
    let bulkBatch: any = null;
    let bulkAlreadyLinked = false;

    if (mode === "bulk") {
      if (pluginUrls.length === 0) {
        return json(
          {
            success: false,
            error: "missing_home_url",
            message:
              "Could not detect the WordPress URL for bulk pairing.",
          },
          400,
        );
      }

      const keyHash = await sha256Hex(String(bulk_pairing_key));
      const { data: batch } = await supabase
        .from("bulk_pairing_batches")
        .select("*")
        .eq("key_hash", keyHash)
        .eq("status", "active")
        .maybeSingle();

      if (!batch || new Date(batch.expires_at).getTime() < Date.now()) {
        return json(
          {
            success: false,
            error: "bulk_key_invalid",
            message:
              "The bulk pairing key does not exist, has expired or was revoked.",
          },
          401,
        );
      }
      bulkBatch = batch;

      const allowedDomains = Array.isArray(batch.allowed_domains)
        ? batch.allowed_domains
        : [];
      if (
        allowedDomains.length > 0 &&
        !allowedDomains.some((d: unknown) =>
          pluginUrls.includes(normalizeUrl(String(d ?? ""))),
        )
      ) {
        await recordBulkAttempt(
          supabase,
          batch.id,
          canonicalPluginUrl,
          "error",
          "Domain not allowed by this key.",
          null,
          "domain_not_allowed",
        );
        return json(
          {
            success: false,
            error: "domain_not_allowed",
            message:
              "This domain is not allowed by the bulk pairing key.",
          },
          403,
        );
      }

      const { count: connectedInBatch } = await supabase
        .from("bulk_pairing_attempts")
        .select("id", { count: "exact", head: true })
        .eq("batch_id", batch.id)
        .eq("status", "connected");
      if ((connectedInBatch || 0) >= batch.max_sites) {
        await recordBulkAttempt(
          supabase,
          batch.id,
          canonicalPluginUrl,
          "error",
          "Site limit reached for this key.",
          null,
          "bulk_limit_reached",
        );
        return json(
          {
            success: false,
            error: "bulk_limit_reached",
            message:
              "The bulk pairing key has reached its site limit.",
          },
          403,
        );
      }

      // Cuota y dedupe por ORGANIZACIÓN (get_domain_quota).
      const { data: batchQuota, error: batchQuotaError } = await supabase
        .rpc("get_domain_quota", { _user_id: batch.user_id });
      if (batchQuotaError || !batchQuota)
        throw new Error("Could not check the domain limit");
      const batchMemberIds: string[] =
        Array.isArray(batchQuota.member_ids) && batchQuota.member_ids.length > 0
          ? batchQuota.member_ids
          : [batch.user_id];

      const { data: candidateSites, error: candidateError } = await supabase
        .from("sites")
        .select("*")
        .in("user_id", batchMemberIds)
        .in("status", ["pending", "active", "inactive"]);

      if (candidateError) throw candidateError;

      const existingSite = (candidateSites || []).find((candidate: any) => {
        return domainMatches(candidate.domain || "");
      });

      if (existingSite) {
        site = existingSite;
        bulkAlreadyLinked = existingSite.status === "active";
        // Un sitio ya activo no vuelve a recibir credenciales por la clave de
        // emparejamiento masivo: el dominio solo se contrasta con el home_url
        // que declara el propio cliente, y tener la clave no basta para pedir el
        // token de un sitio en marcha. Para re-emparejar un sitio ya enlazado se
        // usa el pair_code que se regenera desde el panel (o la conexión
        // asistida), igual que en el flujo manual.
        if (bulkAlreadyLinked) {
          await recordBulkAttempt(
            supabase,
            batch.id,
            canonicalPluginUrl,
            "skipped",
            "This site was already linked in SIEM WordPress.",
            existingSite.id,
            "already_linked",
            { plugin_version, wordpress_version, php_version, already_linked: true },
          );
          return json(
            {
              success: false,
              error: "already_linked",
              message:
                "This site is already connected to SIEM WordPress. To pair it again, use the pairing code from the panel.",
            },
            409,
          );
        }
      } else {
        const totalDomains = Number(batchQuota.total_domains) || 0;
        const maxDomains = Number(batchQuota.max_domains) || 1;
        if (totalDomains >= maxDomains) {
          await recordBulkAttempt(
            supabase,
            batch.id,
            canonicalPluginUrl,
            "error",
            "The domain limit configured for this installation has been reached.",
            null,
            "subscription_limit_reached",
          );
          return json(
            {
              success: false,
              error: "subscription_limit_reached",
              message:
                "You have reached the domain limit configured for this installation (" +
                maxDomains +
                ").",
            },
            403,
          );
        }

        const { data: newSite, error: insertError } = await supabase
          .from("sites")
          .insert({
            user_id: batch.user_id,
            domain: canonicalPluginUrl,
            name: canonicalPluginUrl,
            environment: "production",
            description: "Connected with a bulk pairing key",
          })
          .select()
          .single();
        if (insertError) throw insertError;
        site = newSite;
      }
    } else if (mode === "linking") {
      // Conexión asistida ("Conectar automáticamente"): token opaco emitido por
      // issue-linking-token. Canje IDEMPOTENTE: el primer canje activa el site;
      // un reintento con el MISMO token y el MISMO dominio dentro de la ventana
      // (respuesta perdida por timeout) vuelve a entregar credenciales válidas
      // en vez de fallar con linking_token_invalid. El match de dominio va
      // SIEMPRE antes de consumir, así un mismatch no quema el enlace de 15 min
      // del usuario legítimo.
      if (pluginUrls.length === 0) {
        return json(
          {
            success: false,
            error: "missing_home_url",
            message:
              "Could not detect the WordPress URL for the assisted connection.",
          },
          400,
        );
      }

      const tokenHash = await sha256Hex(String(linking_token));
      const now = Date.now();

      const { data: tokenRow, error: lookupError } = await supabase
        .from("linking_tokens")
        .select("id, site_id, status, expires_at, redeemed_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();

      if (lookupError) {
        console.error("[PAIR-PLUGIN] linking_token lookup failed:", lookupError);
        return json(
          {
            success: false,
            error: "internal_error",
            message: "Temporary error while checking the link. Try again.",
          },
          502,
        );
      }

      // Validez del token: emitido no caducado (primer canje) o canjeado dentro
      // de la ventana de reintento (canje idempotente tras respuesta perdida).
      const isFreshIssued =
        tokenRow &&
        tokenRow.status === "issued" &&
        new Date(tokenRow.expires_at).getTime() > now;
      const isRetryable =
        tokenRow &&
        tokenRow.status === "redeemed" &&
        tokenRow.redeemed_at &&
        now - new Date(tokenRow.redeemed_at).getTime() <
          REDEEM_RETRY_WINDOW_SECONDS * 1000;

      if (!tokenRow || (!isFreshIssued && !isRetryable)) {
        return json(
          {
            success: false,
            error: "linking_token_invalid",
            message:
              "The connection link has expired or was already used. Generate a new one from the panel or use manual pairing.",
          },
          401,
        );
      }

      const { data: linkedSite } = await supabase
        .from("sites")
        .select("*")
        .eq("id", tokenRow.site_id)
        .maybeSingle();
      if (!linkedSite) {
        return json(
          {
            success: false,
            error: "site_not_found",
            message: "The site of this connection link no longer exists.",
          },
          404,
        );
      }

      // Match de dominio ANTES de consumir (home_url O site_url). No quema el
      // token en un mismatch. Respuesta GENÉRICA: no se revela el dominio
      // registrado ni la organización a un portador cuyo WordPress no coincide.
      if (!domainMatches(linkedSite.domain)) {
        console.warn(
          `[PAIR-PLUGIN] ❌ linking_token domain mismatch: registered="${linkedSite.domain}" plugin="${pluginUrlDisplay}"`,
        );
        return json(
          {
            success: false,
            error: "domain_mismatch",
            message:
              "This connection link does not belong to this WordPress site.",
          },
          409,
        );
      }

      // Cuota ANTES de consumir (solo si activaría un dominio nuevo). Alcanzar
      // el límite de dominios no debe quemar el token: el usuario puede liberar
      // un dominio y reintentar el mismo enlace.
      if (linkedSite.status !== "active") {
        const { data: linkQuota, error: linkQuotaError } = await supabase
          .rpc("get_domain_quota", { _user_id: linkedSite.user_id });
        if (linkQuotaError || !linkQuota) {
          throw new Error("Could not check the domain limit");
        }
        const activeDomains = Number(linkQuota.active_domains) || 0;
        const maxDomains = Number(linkQuota.max_domains) || 1;
        quotaMemberIds = Array.isArray(linkQuota.member_ids)
          ? (linkQuota.member_ids as string[])
          : null;
        quotaMaxDomains = maxDomains;
        if (activeDomains >= maxDomains) {
          return json(
            {
              success: false,
              error: "subscription_limit_reached",
              message: `You have reached the active domain limit configured for this installation (${maxDomains}). Deactivate a domain or ask the administrator of the installation to raise the limit.`,
            },
            403,
          );
        }
      }

      // El consumo del token, la creación/recuperación determinista de la
      // credencial y la activación del sitio ocurren de forma ATÓMICA en la RPC
      // redeem_pairing más abajo (una sola transacción). Aquí sólo dejamos
      // resuelto el sitio; isFreshIssued/isRetryable ya sirvieron para el 401 y
      // el chequeo de cuota previos.
      site = linkedSite;
    } else {
      if (!site_id || !pair_code) {
        return json(
          {
            success: false,
            error: "invalid_request",
            message:
              "Missing required fields for manual pairing: site_id and pair_code.",
          },
          400,
        );
      }

      const { data: matchedSite, error: siteError } = await supabase
        .from("sites")
        .select("*")
        .eq("id", site_id)
        .eq("pair_code", pair_code)
        .maybeSingle();

      if (siteError || !matchedSite) {
        console.error("Site lookup failed:", {
          siteError,
          site: !!matchedSite,
        });
        return json(
          {
            success: false,
            error: "invalid_pair_credentials",
            message: "The Site ID and the Pair Code do not match.",
          },
          401,
        );
      }
      site = matchedSite;
    }

    console.log("Site found:", {
      id: site.id,
      domain: site.domain,
      status: site.status,
    });

    console.log("Plugin pairing authenticated successfully");

    // Validar que la URL del plugin coincide con el dominio registrado
    // (home_url O site_url). En 'linking' ya se validó arriba; esto cubre
    // manual/bulk.
    if (pluginUrls.length > 0) {
      if (!domainMatches(site.domain)) {
        console.warn(
          `[PAIR-PLUGIN] ❌ Domain mismatch: registered="${site.domain}" plugin="${pluginUrlDisplay}"`,
        );
        return json(
          {
            success: false,
            error: "missing_home_url",
            message: `The WordPress URL (${pluginUrlDisplay}) does not match the registered domain (${site.domain}). Check that the domain entered in the panel is correct.`,
            registered_domain: site.domain,
            plugin_home_url: pluginUrlDisplay,
          },
          409,
        );
      }
      console.log("✅ Domain validation passed:", normalizeUrl(site.domain));
    } else {
      console.warn(
        "[PAIR-PLUGIN] ⚠️ No site_url/home_url provided - allowing pairing (plugin v" +
          (plugin_version || "?") +
          ")",
      );
    }

    // Comprobar el límite de dominios antes de activar (manual/bulk; el modo asistido
    // ya lo comprobó antes de consumir). Cuota por ORGANIZACIÓN.
    if (mode !== "linking") {
      const { data: activationQuota, error: activationQuotaError } =
        await supabase.rpc("get_domain_quota", { _user_id: site.user_id });

      if (activationQuotaError || !activationQuota) {
        console.error("Failed to fetch domain quota:", activationQuotaError);
        throw new Error("Could not check the domain limit");
      }

      const activeDomains = Number(activationQuota.active_domains) || 0;
      const maxDomains = Number(activationQuota.max_domains) || 1;
      quotaMemberIds = Array.isArray(activationQuota.member_ids)
        ? (activationQuota.member_ids as string[])
        : null;
      quotaMaxDomains = maxDomains;

      console.log("Domain quota check:", { activeDomains, maxDomains });

      const activatesNewDomain = site.status !== "active";
      if (activatesNewDomain && activeDomains >= maxDomains) {
        console.warn("Domain limit reached:", { activeDomains, maxDomains });
        if (bulkBatch) {
          await recordBulkAttempt(
            supabase,
            bulkBatch.id,
            normalizeUrl(site.domain),
            "error",
            "The domain limit configured for this installation has been reached.",
            site.id,
            "subscription_limit_reached",
          );
        }
        return json(
          {
            success: false,
            error: "subscription_limit_reached",
            message: `You have reached the active domain limit configured for this installation (${maxDomains}). Deactivate a domain or ask the administrator of the installation to raise the limit.`,
          },
          403,
        );
      }
    }

    // ------------------------------------------------------------------
    // ESCRITURA CRÍTICA ATÓMICA.
    // Toda la mutación —crear/recuperar la credencial de forma determinista,
    // activar el sitio, registrar el heartbeat y consumir el linking token—
    // ocurre dentro de una única transacción PL/pgSQL (redeem_pairing). Si
    // cualquier paso falla, la transacción hace rollback y NO devolvemos
    // credenciales: nunca dejamos Core activo con el plugin sin credencial ni
    // el token consumido sin pairing. El canje es idempotente (un reintento del
    // mismo linking token recupera la MISMA credencial, no acuña otra) y jamás
    // reactiva un sitio que fue desconectado tras el primer canje.
    // ------------------------------------------------------------------
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      "redeem_pairing",
      {
        _site_id: site.id,
        _mode: mode,
        _token_hash:
          mode === "linking" ? await sha256Hex(String(linking_token)) : null,
        _plugin_version: plugin_version ?? null,
        _wordpress_version: wordpress_version ?? null,
        _php_version: php_version ?? null,
        _redeem_ip: trustedClientIp(req),
        _redeem_user_agent: req.headers.get("user-agent") ?? null,
        _retry_window_seconds: REDEEM_RETRY_WINDOW_SECONDS,
        // La RPC los ignora y resuelve la cuota por su cuenta (ver el comentario
        // de quotaMemberIds).
        _member_ids: quotaMemberIds,
        _max_domains: quotaMaxDomains,
      },
    );

    if (rpcError) {
      console.error("[PAIR-PLUGIN] redeem_pairing RPC failed:", rpcError);
      return json(
        {
          success: false,
          error: "internal_error",
          message:
            "Temporary error while completing the pairing. Try again.",
        },
        502,
      );
    }

    const outcome = (rpcData ?? {}) as Record<string, unknown>;
    const outcomeStatus = String(outcome.status ?? "");
    if (outcomeStatus === "disconnected") {
      // Reintento de un linking token cuyo sitio fue desconectado tras el primer
      // canje: no se reactiva. El usuario debe generar un enlace nuevo.
      return json(
        {
          success: false,
          error: "site_disconnected",
          message:
            "This site was disconnected in the panel. Generate a new connection link to pair it again.",
        },
        409,
      );
    }
    if (outcomeStatus === "invalid") {
      return json(
        {
          success: false,
          error: "linking_token_invalid",
          message:
            "The connection link has expired or was already used. Generate a new one from the panel or use manual pairing.",
        },
        401,
      );
    }
    if (outcomeStatus === "site_not_found") {
      return json(
        {
          success: false,
          error: "site_not_found",
          message: "The site of this pairing no longer exists.",
        },
        404,
      );
    }
    if (outcomeStatus === "quota_exceeded") {
      // El enforce atómico de la RPC rechazó la activación por el límite de
      // dominios (ganó otra activación concurrente de la misma organización). El
      // token de linking NO se consume, así que se puede reintentar con él.
      if (bulkBatch) {
        await recordBulkAttempt(
          supabase,
          bulkBatch.id,
          normalizeUrl(site.domain),
          "error",
          "The domain limit configured for this installation has been reached.",
          site.id,
          "subscription_limit_reached",
        );
      }
      return json(
        {
          success: false,
          error: "subscription_limit_reached",
          message: `You have reached the active domain limit configured for this installation${
            quotaMaxDomains ? ` (${quotaMaxDomains})` : ""
          }. Deactivate a domain or ask the administrator of the installation to raise the limit.`,
        },
        403,
      );
    }
    if (
      outcomeStatus !== "ok" ||
      typeof outcome.token !== "string" ||
      typeof outcome.signing_secret !== "string"
    ) {
      console.error(
        "[PAIR-PLUGIN] redeem_pairing returned an unexpected outcome:",
        outcomeStatus,
      );
      return json(
        {
          success: false,
          error: "internal_error",
          message:
            "The pairing could not be completed. Try again in a moment.",
        },
        502,
      );
    }

    const token = String(outcome.token);
    const signingSecret = String(outcome.signing_secret);

    console.log("Plugin paired successfully for site:", site.id);

    // Si no tiene avatar_url, intentar extraer favicon (segunda oportunidad)
    if (!site.avatar_url) {
      try {
        console.log("🔄 No avatar found, attempting favicon extraction...");
        const faviconResponse = await fetch(
          `${Deno.env.get("SUPABASE_URL")}/functions/v1/extract-favicon`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
            },
            body: JSON.stringify({
              site_id: site.id,
              domain: site.domain,
              user_id: site.user_id,
            }),
          },
        );

        if (faviconResponse.ok) {
          const faviconData = await faviconResponse.json();
          console.log("✅ Favicon extracted on pairing:", faviconData.method);
        }
      } catch (error) {
        console.warn(
          "⚠️ Favicon extraction failed on pairing (non-critical):",
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    // Process whitelist IPs if provided
    let whitelistApplied = 0;
    if (Array.isArray(whitelist_ips) && whitelist_ips.length > 0) {
      try {
        const validIps = whitelist_ips
          .slice(0, 10) // Max 10 IPs
          .filter((ip: unknown): ip is string => typeof ip === "string")
          .map((ip: string) => normalizeIPAddress(ip))
          .filter((ip: string) => ip !== "");

        if (validIps.length > 0) {
          // Remove duplicates
          const uniqueIps = [...new Set(validIps)];

          // Upsert into site_configurations
          const { error: configError } = await supabase
            .from("site_configurations")
            .upsert(
              {
                site_id: site.id,
                config_key: "ip_whitelist",
                config_value: uniqueIps,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "site_id,config_key" },
            );

          if (configError) {
            console.warn(
              "⚠️ Failed to save whitelist IPs (non-critical):",
              configError.message,
            );
          } else {
            whitelistApplied = uniqueIps.length;
            console.log(
              `✅ Whitelist applied: ${whitelistApplied} IPs for site ${site.id}`,
            );
          }
        } else {
          console.warn("⚠️ No valid IPs found in whitelist_ips");
        }
      } catch (whitelistError) {
        console.warn(
          "⚠️ Whitelist processing failed (non-critical):",
          whitelistError instanceof Error ? whitelistError.message : String(whitelistError),
        );
      }
    }

    // Inherited entries travel separately; never turn them into permanent local copies.
    const organizationWhitelist = await organizationWhitelistForSite(supabase, site.id);

    // Collect all final whitelist IPs to send back to the plugin
    let finalWhitelistIPs: string[] = [];
    try {
      const { data: finalConfig } = await supabase
        .from("site_configurations")
        .select("config_value")
        .eq("site_id", site.id)
        .eq("config_key", "ip_whitelist")
        .maybeSingle();
      if (Array.isArray(finalConfig?.config_value)) {
        finalWhitelistIPs = canonicalizeIPAddressList(finalConfig.config_value);
      }
    } catch (_e) {
      /* non-critical */
    }

    // Older agents retain their previous pairing behavior until they are updated.
    // Their historical domain copies are never silently removed by this migration.
    if (organization_whitelist_version !== 1 && organizationWhitelist?.ips.length) {
      finalWhitelistIPs = canonicalizeIPAddressList([...finalWhitelistIPs, ...organizationWhitelist.ips]);
      const legacySaved = await supabase.from('site_configurations').upsert({site_id:site.id,config_key:'ip_whitelist',config_value:finalWhitelistIPs,updated_at:new Date().toISOString()},{onConflict:'site_id,config_key'});
      if (legacySaved.error) throw legacySaved.error;
    }

    // Whitelist sync to WordPress is handled by heartbeat once plugin token is fully active

    if (bulkBatch?.template_id && !bulkAlreadyLinked) {
      try {
        await applyDomainTemplate(
          supabase,
          site,
          bulkBatch.template_id,
          bulkBatch.organization_id,
        );
      } catch (templateError) {
        console.warn(
          "Bulk pairing template application failed (non-critical):",
          templateError instanceof Error ? templateError.message : String(templateError),
        );
      }
    }

    // Auto-push hardening settings if a template was applied before pairing
    try {
      const { data: hardeningConfig } = await supabase
        .from("site_configurations")
        .select("config_value")
        .eq("site_id", site.id)
        .eq("config_key", "hardening_state")
        .maybeSingle();

      if (hardeningConfig?.config_value) {
        const settings = hardeningConfig.config_value as Record<
          string,
          unknown
        >;
        const hasActiveToggles = Object.values(settings).some(
          (v) => v === true,
        );

        if (hasActiveToggles) {
          console.log(
            "🔧 Auto-pushing template hardening settings to plugin for site:",
            site.id,
          );
          const pushResp = await fetch(
            `${Deno.env.get("SUPABASE_URL")}/functions/v1/push-mitigation`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
                "x-internal-mitigation-secret":
                  Deno.env.get("PUSH_MITIGATION_INTERNAL_SECRET") ?? "",
              },
              body: JSON.stringify({
                site_id: site.id,
                action: "push_hardening",
                payload: { settings },
              }),
            },
          );
          const pushBody = await pushResp.text().catch(() => "");
          if (pushResp.ok) {
            console.log(
              "✅ Template hardening auto-push completed for site:",
              site.id,
              pushBody,
            );
            // Mark hardening sync as done so heartbeat won't retry
            await supabase.from("site_configurations").upsert(
              {
                site_id: site.id,
                config_key: "pairing_hardening_sync_done",
                config_value: true,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "site_id,config_key" },
            );
          } else {
            console.warn(
              "⚠️ Template hardening push failed:",
              pushResp.status,
              pushBody,
              "- heartbeat will retry",
            );
          }
        }
      }
    } catch (hardeningPushError) {
      console.warn(
        "⚠️ Auto-push hardening failed (non-critical):",
        hardeningPushError instanceof Error ? hardeningPushError.message : String(hardeningPushError),
      );
    }

    if (bulkBatch) {
      await recordBulkAttempt(
        supabase,
        bulkBatch.id,
        normalizeUrl(site.domain),
        bulkAlreadyLinked ? "skipped" : "connected",
        bulkAlreadyLinked
          ? "This site was already linked in SIEM WordPress."
          : "WordPress connected.",
        site.id,
        bulkAlreadyLinked ? "already_linked" : undefined,
        { plugin_version, wordpress_version, php_version, already_linked: bulkAlreadyLinked },
      );
    }

    return json({
      success: true,
      site_id: site.id,
      token,
      signing_secret: signingSecret,
      anon_key: Deno.env.get("SUPABASE_ANON_KEY"),
      whitelist_applied: whitelistApplied,
      whitelist_ips: finalWhitelistIPs,
      organization_whitelist: organizationWhitelist,
      config: {
        ingest_url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/real-time-alerts`,
        scan_site_info_url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/scan-site-info`,
        rate_limit_per_min: 20,
        critical_rate_limit_per_min: 5,
        alert_buffer_size: 50,
        max_retry_attempts: 3,
        burst_limit: 200,
        backoff_intervals: [2, 5, 15, 60],
        dedup_window_seconds: 60,
        heartbeat_interval: 60,
        brute_force_threshold: 3,
        features: {
          realtime_alerts: true,
          version_sync: true,
          vulnerability_scanning: true,
          brute_force_detection: true,
          file_monitoring: true,
          network_monitoring: true,
        },
      },
    });
  } catch (error) {
    console.error(
      "Error in pair-plugin:",
      error instanceof Error ? error.message : error,
    );
    return json(
      {
        success: false,
        error: "internal_error",
        request_id: crypto.randomUUID(),
      },
      500,
    );
  }
});
