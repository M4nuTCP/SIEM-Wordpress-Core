-- Garantías de public.redeem_pairing ante operaciones concurrentes.
--
-- Token: la fila de linking_tokens se bloquea con FOR UPDATE, lo que serializa el
--   canje contra cualquier escritor del token (si una revocación ganó, la lectura
--   ve 'revoked' y devuelve 'invalid' sin escribir; si ganamos nosotros, la
--   revocación espera y luego ve 'redeemed'). Tras el consumo se comprueba GET
--   DIAGNOSTICS ROW_COUNT: si no afectó EXACTAMENTE 1 fila se hace RAISE ->
--   rollback total, y no se entregan credenciales.
--
-- Límite de dominios: cuando la operación activaría un dominio nuevo se toma un
--   advisory lock por organización (pg_advisory_xact_lock), se recuenta
--   active_domains sobre los miembros de la org BAJO ese lock y, si se superaría
--   el límite, se devuelve 'quota_exceeded' antes de escribir nada. Los parámetros
--   _member_ids/_max_domains los pasa la edge (los calcula con get_domain_quota);
--   si vienen NULL se omite la comprobación. El pre-check de la edge es un fallo
--   rápido de UX; la fuente de verdad es esta transacción.
--
-- Reemplaza la función (drop de la firma de 9 args + create de la nueva con 2 args
-- opcionales por defecto NULL). No toca tablas ni datos.

DROP FUNCTION IF EXISTS "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer
);

CREATE OR REPLACE FUNCTION "public"."redeem_pairing"(
    "_site_id"              uuid,
    "_mode"                 text,
    "_token_hash"           text,
    "_plugin_version"       text,
    "_wordpress_version"    text,
    "_php_version"          text,
    "_redeem_ip"            text,
    "_redeem_user_agent"    text,
    "_retry_window_seconds" integer,
    "_member_ids"           uuid[]  DEFAULT NULL,
    "_max_domains"          integer DEFAULT NULL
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
    v_org_key    uuid;
    v_active_cnt integer;
    v_rowcount   integer;
BEGIN
    IF _site_id IS NULL THEN
        RETURN jsonb_build_object('status', 'invalid');
    END IF;

    -- Serializa TODAS las escrituras de emparejamiento de este sitio.
    SELECT * INTO v_site FROM public.sites WHERE id = _site_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'site_not_found');
    END IF;

    IF _mode = 'linking' THEN
        IF _token_hash IS NULL THEN
            RETURN jsonb_build_object('status', 'invalid');
        END IF;

        -- Bloquea la fila del token (FOR UPDATE): una revocación concurrente no
        -- puede colarse entre esta lectura y el consumo de más abajo.
        SELECT * INTO v_token
        FROM public.linking_tokens
        WHERE token_hash = _token_hash AND site_id = _site_id
        FOR UPDATE;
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

        -- Un reintento NO puede resucitar un sitio desconectado tras el primer canje.
        IF v_is_retry AND v_site.status <> 'active' THEN
            RETURN jsonb_build_object('status', 'disconnected');
        END IF;

        -- Credencial determinista por operación (idempotencia real).
        v_site_token := left(
            encode(extensions.digest(_token_hash || '|' || v_site.api_key, 'sha256'), 'base64'),
            64
        );
    ELSE
        -- Manual / bulk: credencial fresca.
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

    -- Límite de dominios dentro de la transacción. Sólo cuando esta
    -- operación activaría un dominio nuevo (el sitio no está ya activo) y la edge
    -- pasó los límites. Un advisory lock por organización serializa las
    -- activaciones concurrentes de la misma org; el recuento va bajo ese lock, así
    -- que dos activaciones simultáneas no pueden ambas superar el límite.
    IF _max_domains IS NOT NULL AND _member_ids IS NOT NULL AND v_site.status <> 'active' THEN
        v_org_key := COALESCE(
            (SELECT organization_id FROM public.profiles WHERE user_id = v_site.user_id),
            v_site.user_id
        );
        -- Clave de 64 bits (hashtextextended) para que la colisión entre orgs
        -- distintas sea despreciable; una colisión sólo serializaría de más (nunca
        -- afecta a la correctitud: el recount filtra por _member_ids reales).
        PERFORM pg_advisory_xact_lock(hashtextextended('siemwp:domain_quota:' || v_org_key::text, 0));
        SELECT count(*) INTO v_active_cnt
        FROM public.sites
        WHERE user_id = ANY(_member_ids) AND status = 'active';
        IF v_active_cnt >= _max_domains THEN
            -- Antes de cualquier escritura: RETURN => la transacción no persiste nada.
            RETURN jsonb_build_object('status', 'quota_exceeded');
        END IF;
    END IF;

    -- Una sola credencial por operación (insert idempotente).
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

    -- Heartbeat inicial. IP de auditoría best-effort: un valor mal formado NUNCA
    -- debe abortar el emparejamiento.
    BEGIN
        v_redeem_ip := nullif(_redeem_ip, '')::inet;
    EXCEPTION WHEN others THEN
        v_redeem_ip := NULL;
    END;

    INSERT INTO public.heartbeats (site_id, status, plugin_version, wordpress_version, php_version)
    VALUES (_site_id, 'online', _plugin_version, _wordpress_version, _php_version);

    -- Consumir el linking token SÓLO en el primer canje.
    IF _mode = 'linking' AND v_is_first THEN
        UPDATE public.linking_tokens SET
            status            = 'redeemed',
            redeemed_at       = now(),
            redeem_ip         = v_redeem_ip,
            redeem_user_agent = _redeem_user_agent
        WHERE token_hash = _token_hash AND status = 'issued';
        -- El consumo DEBE afectar exactamente 1 fila. Si afecta 0 (alguien
        -- revocó/consumió en paralelo pese al FOR UPDATE), abortamos TODA la
        -- transacción: rollback de la activación, el site_token y el heartbeat.
        GET DIAGNOSTICS v_rowcount = ROW_COUNT;
        IF v_rowcount <> 1 THEN
            RAISE EXCEPTION 'redeem_pairing: el consumo del linking token afectó % filas (esperaba 1); abortando', v_rowcount;
        END IF;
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

-- Primitivo de emparejamiento interno: sólo la service_role (edge functions) puede
-- ejecutarlo. Supabase concede EXECUTE a anon/authenticated por DEFAULT PRIVILEGES,
-- así que hay que revocárselo EXPLÍCITAMENTE (un REVOKE FROM PUBLIC no basta).
REVOKE ALL ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) TO "service_role";

COMMENT ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) IS
'Canje de emparejamiento atómico e idempotente para pair-plugin (linking/manual/bulk). Crea o recupera de forma determinista la credencial del sitio, activa el sitio, registra heartbeat y consume el linking token en una sola transacción. Bloquea el linking token (FOR UPDATE) y exige que el consumo afecte 1 fila (si no, RAISE + rollback). Comprueba el límite de dominios por organización dentro de la tx bajo advisory lock (_member_ids/_max_domains opcionales; NULL = omitir) -> status quota_exceeded si se superaría. Un reintento recupera la misma credencial; nunca reactiva un sitio desconectado. Sólo service_role.';
