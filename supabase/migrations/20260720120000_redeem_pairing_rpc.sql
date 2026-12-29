-- Canje de emparejamiento ATÓMICO e IDEMPOTENTE.
--
-- Una única función transaccional: todo el bloque crítico (crear/recuperar
-- credencial + activar sitio + heartbeat + consumir token) vive dentro de una sola
-- función PL/pgSQL. Si CUALQUIER paso falla, el bloque entero hace rollback y la
-- edge nunca entrega credenciales. La concurrencia se serializa con un FOR UPDATE
-- sobre la fila del sitio.
--
-- Idempotencia (linking): el site_token se DERIVA de forma determinista de
--   (token_hash de la operación + api_key del sitio), así que un reintento del
--   mismo linking token recomputa EXACTAMENTE la misma credencial en vez de
--   acuñar otra. No se guarda ningún secreto en claro: el material de
--   recuperación es el propio linking token (ventana de 15 min) y sólo se puede
--   recomputar con el api_key del servidor. Un insert "si no existe" garantiza
--   una sola fila por operación.
--
-- Un reintento (token ya 'redeemed') NUNCA reactiva un sitio que fue
--   desconectado/revocado después del primer canje; devuelve 'disconnected' y no
--   toca nada.

CREATE OR REPLACE FUNCTION "public"."redeem_pairing"(
    "_site_id"              uuid,
    "_mode"                 text,
    "_token_hash"           text,
    "_plugin_version"       text,
    "_wordpress_version"    text,
    "_php_version"          text,
    "_redeem_ip"            text,
    "_redeem_user_agent"    text,
    "_retry_window_seconds" integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_site       public.sites%ROWTYPE;
    v_token      public.linking_tokens%ROWTYPE;
    v_site_token text;
    v_is_first   boolean := true;
    v_is_retry   boolean := false;
    v_expires    timestamptz := now() + interval '365 days';
    v_tags       text[];
    v_redeem_ip  inet := NULL;
BEGIN
    IF _site_id IS NULL THEN
        RETURN jsonb_build_object('status', 'invalid');
    END IF;

    -- Serializa TODAS las escrituras de emparejamiento de este sitio: dos canjes
    -- o reintentos simultáneos se ejecutan uno tras otro, produciendo una única
    -- credencial efectiva.
    SELECT * INTO v_site FROM public.sites WHERE id = _site_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'site_not_found');
    END IF;

    IF _mode = 'linking' THEN
        IF _token_hash IS NULL THEN
            RETURN jsonb_build_object('status', 'invalid');
        END IF;

        -- Re-lectura del estado del token bajo el lock del sitio (el token mapea
        -- 1:1 a este sitio). Evita canjear sobre un estado obsoleto.
        SELECT * INTO v_token
        FROM public.linking_tokens
        WHERE token_hash = _token_hash AND site_id = _site_id;
        IF NOT FOUND THEN
            RETURN jsonb_build_object('status', 'invalid');
        END IF;

        IF v_token.status = 'issued' AND v_token.expires_at > now() THEN
            v_is_first := true;
        ELSIF v_token.status = 'redeemed'
              AND v_token.redeemed_at IS NOT NULL
              AND v_token.redeemed_at > now() - make_interval(secs => _retry_window_seconds) THEN
            v_is_first := false;
            v_is_retry := true;
        ELSE
            -- Caducado, revocado o fuera de la ventana de reintento.
            RETURN jsonb_build_object('status', 'invalid');
        END IF;

        -- Un reintento NO puede resucitar un sitio desconectado tras el primer
        -- canje: sólo re-entrega credenciales de un sitio que sigue activo.
        IF v_is_retry AND v_site.status <> 'active' THEN
            RETURN jsonb_build_object('status', 'disconnected');
        END IF;

        -- Credencial determinista por operación: mismo token + mismo sitio =>
        -- misma credencial. Un reintento re-entrega el primer resultado en vez
        -- de acuñar otro. No se persiste en claro: recomputable sólo con api_key.
        v_site_token := left(
            encode(extensions.digest(_token_hash || '|' || v_site.api_key, 'sha256'), 'base64'),
            64
        );
    ELSE
        -- Manual / bulk: credencial fresca (no hay contrato de idempotencia por
        -- respuesta perdida en estos modos). Las escrituras siguen siendo
        -- atómicas y comprobadas.
        v_site_token := left(
            encode(
                extensions.digest(
                    _site_id::text || '|' || v_site.api_key || '|' || gen_random_uuid()::text,
                    'sha256'
                ),
                'base64'
            ),
            64
        );
    END IF;

    -- Una sola credencial por operación (insert idempotente). Bajo el lock del
    -- sitio, un reintento del mismo token encuentra la fila ya existente y no
    -- inserta otra: no se crean site_tokens duplicados.
    IF NOT EXISTS (
        SELECT 1 FROM public.site_tokens
        WHERE site_id = _site_id AND token_hash = v_site_token
    ) THEN
        INSERT INTO public.site_tokens (site_id, token_hash, expires_at)
        VALUES (_site_id, v_site_token, v_expires);
    END IF;

    -- Activación idempotente del sitio + limpieza de marcadores de desconexión.
    v_tags := (
        SELECT array_agg(t)
        FROM unnest(coalesce(v_site.tags, ARRAY[]::text[])) AS t
        WHERE t <> 'bulk-pairing'
    );
    UPDATE public.sites SET
        status          = 'active',
        plugin_version  = coalesce(_plugin_version, plugin_version),
        last_heartbeat  = now(),
        tags            = v_tags,
        unpaired_at     = NULL,
        unpair_reason   = NULL,
        inactive_reason = NULL,
        updated_at      = now()
    WHERE id = _site_id;

    -- Heartbeat inicial. La IP de auditoría es best-effort: un valor mal formado
    -- NUNCA debe abortar el emparejamiento, así que su casteo va en un subbloque
    -- con captura de excepción.
    BEGIN
        v_redeem_ip := nullif(_redeem_ip, '')::inet;
    EXCEPTION WHEN others THEN
        v_redeem_ip := NULL;
    END;

    INSERT INTO public.heartbeats (site_id, status, plugin_version, wordpress_version, php_version)
    VALUES (_site_id, 'online', _plugin_version, _wordpress_version, _php_version);

    -- Consumir el linking token SÓLO en el primer canje, con guard atómico: si un
    -- request concurrente ya lo marcó 'redeemed', este UPDATE no afecta filas y
    -- el resultado sigue siendo correcto (misma credencial determinista).
    IF _mode = 'linking' AND v_is_first THEN
        UPDATE public.linking_tokens SET
            status            = 'redeemed',
            redeemed_at       = now(),
            redeem_ip         = v_redeem_ip,
            redeem_user_agent = _redeem_user_agent
        WHERE token_hash = _token_hash AND status = 'issued';
    END IF;

    RETURN jsonb_build_object(
        'status',         'ok',
        'site_id',        _site_id,
        'token',          v_site_token,
        'signing_secret', v_site.api_key,
        'domain',         v_site.domain,
        'user_id',        v_site.user_id,
        'avatar_url',     v_site.avatar_url,
        'is_retry',       v_is_retry
    );
END;
$$;

-- Primitivo de emparejamiento interno: sólo la service_role (edge functions)
-- puede ejecutarlo. Nunca expuesto a anon/authenticated vía PostgREST. OJO:
-- Supabase concede EXECUTE a anon/authenticated por DEFAULT PRIVILEGES, así que
-- hay que revocárselo EXPLÍCITAMENTE (un REVOKE FROM PUBLIC no basta); si no,
-- cualquiera podría invocar la RPC (p. ej. en modo 'manual' activar un sitio y
-- recuperar su api_key).
REVOKE ALL ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer
) TO "service_role";

COMMENT ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer
) IS
'Canje de emparejamiento atómico e idempotente para pair-plugin (linking/manual/bulk). Crea o recupera de forma determinista la credencial del sitio, activa el sitio, registra heartbeat y consume el linking token en una sola transacción. Un reintento de un linking token recupera la misma credencial; nunca reactiva un sitio desconectado. Sólo service_role.';
