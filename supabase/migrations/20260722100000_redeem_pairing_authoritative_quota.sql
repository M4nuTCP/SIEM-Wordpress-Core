-- redeem_pairing: revocación en la desconexión y límite resuelto en la transacción.
--
-- Redefine la función y añade un trigger. No toca filas ni columnas.
--
-- ── Un linking token emitido antes de desconectar no reactiva el site ──
--
--   Doble defensa, independiente entre sí:
--     (a) TRIGGER en sites: al desconectar (unpaired_at pasa a NOT NULL o
--         cambia) se revocan atómicamente TODOS los linking_tokens 'issued' del
--         site, en la MISMA transacción que la desconexión y sea cual sea el
--         caller (edge unpair-plugin, panel, SQL manual, job).
--     (b) RPC: el PRIMER canje se rechaza si el token fue emitido en el momento
--         de la última desconexión o antes (issued_at <= unpaired_at). El
--         re-emparejamiento legítimo sigue funcionando porque su token se emite
--         DESPUÉS del unpair, y un canje correcto limpia unpaired_at.
--
-- ── El límite de dominios se decide dentro de la transacción ──
--
--   Se llama a public.get_domain_quota(owner) después de tomar el advisory lock,
--   así que ve el estado ya commiteado por cualquier operación que iba por
--   delante. _member_ids y _max_domains quedan OBSOLETOS y se IGNORAN: se
--   mantienen sólo para no cambiar la firma que llama la edge.
--
--   ORDEN DE LOCKS (siempre el mismo, para descartar deadlocks):
--     1) pg_advisory_xact_lock(organización)   2) fila de sites (FOR UPDATE)
--     3) fila de linking_tokens (FOR UPDATE)
--   El trigger de (a) escribe linking_tokens teniendo ya la fila de sites, es
--   decir en el mismo orden 2) -> 3); ningún camino toma sites después de
--   linking_tokens, así que no hay ciclo posible.
--
--   Aislamiento: el recuento vale porque PostgREST ejecuta las RPC en READ
--   COMMITTED, donde cada sentencia toma un snapshot nuevo — el recuento posterior
--   al lock ve lo commiteado por el ganador. Bajo REPEATABLE READ/SERIALIZABLE el
--   snapshot sería el del inicio de la transacción; no es el modo en que se invoca.

-- ─────────────────────────── (a): revocación en la desconexión ───────────────────────────

CREATE OR REPLACE FUNCTION "public"."revoke_linking_tokens_on_unpair"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    -- Todo token aún emitible muere con la desconexión. Se anota el motivo en
    -- metadata (linking_tokens no tiene columna revoked_at y no hace falta
    -- añadirla: status='revoked' ya es terminal para el canje).
    UPDATE public.linking_tokens SET
        status   = 'revoked',
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
            'revoked_at',     to_jsonb(now()),
            'revoked_reason', 'site_unpaired'
        )
    WHERE site_id = NEW.id
      AND status = 'issued';
    RETURN NULL; -- AFTER trigger: el valor de retorno se ignora.
END;
$$;

COMMENT ON FUNCTION "public"."revoke_linking_tokens_on_unpair"() IS
'Revoca todos los linking_tokens ''issued'' de un site cuando este se desconecta (unpaired_at pasa a NOT NULL o cambia), en la misma transacción que la desconexión: ningún caller puede olvidarse de revocar.';

DROP TRIGGER IF EXISTS "trg_revoke_linking_tokens_on_unpair" ON "public"."sites";
CREATE TRIGGER "trg_revoke_linking_tokens_on_unpair"
    AFTER UPDATE OF "unpaired_at" ON "public"."sites"
    FOR EACH ROW
    WHEN (NEW."unpaired_at" IS NOT NULL AND NEW."unpaired_at" IS DISTINCT FROM OLD."unpaired_at")
    EXECUTE FUNCTION "public"."revoke_linking_tokens_on_unpair"();

-- ─────────────────────────── (b): la RPC de canje ───────────────────────────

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
    -- OBSOLETOS: se IGNORAN. Permanecen en la firma sólo por compatibilidad (la
    -- cuota se resuelve dentro de esta transacción). No los uses en llamadas nuevas.
    "_member_ids"           uuid[]  DEFAULT NULL,
    "_max_domains"          integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_site        public.sites%ROWTYPE;
    v_token       public.linking_tokens%ROWTYPE;
    v_owner       uuid;
    v_org_key     uuid;
    v_quota       jsonb;
    v_max_domains integer;
    v_active_cnt  integer;
    v_site_token  text;
    v_is_first    boolean := true;
    v_is_retry    boolean := false;
    v_expires     timestamptz := now() + interval '365 days';
    v_tags        text[];
    v_redeem_ip   inet := NULL;
    v_rowcount    integer;
BEGIN
    IF _site_id IS NULL THEN
        RETURN jsonb_build_object('status', 'invalid');
    END IF;

    -- LOCK 1/3: advisory de la organización. Se toma SIEMPRE y ANTES que la fila
    -- del site para que el orden de adquisición sea invariable. La clave sale de
    -- una lectura sin lock; justo después se re-lee el propietario bajo el lock
    -- de fila y, si hubiera cambiado (traspaso de propiedad concurrente), se
    -- aborta en vez de seguir serializando por la organización equivocada.
    SELECT user_id INTO v_owner FROM public.sites WHERE id = _site_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'site_not_found');
    END IF;
    v_org_key := COALESCE(
        (SELECT organization_id FROM public.profiles WHERE user_id = v_owner),
        v_owner
    );
    -- 64 bits: la colisión entre organizaciones distintas es despreciable y sólo
    -- serializaría de más (el recuento filtra por la membresía real).
    PERFORM pg_advisory_xact_lock(hashtextextended('siemwp:domain_quota:' || v_org_key::text, 0));

    -- LOCK 2/3: serializa TODAS las escrituras de emparejamiento de este sitio.
    SELECT * INTO v_site FROM public.sites WHERE id = _site_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'site_not_found');
    END IF;
    IF v_site.user_id IS DISTINCT FROM v_owner THEN
        RETURN jsonb_build_object('status', 'invalid');
    END IF;

    IF _mode = 'linking' THEN
        IF _token_hash IS NULL THEN
            RETURN jsonb_build_object('status', 'invalid');
        END IF;

        -- LOCK 3/3: la fila del token. Re-lectura fresca bajo lock: una
        -- revocación concurrente ya no puede colarse entre esta lectura y el
        -- consumo de más abajo.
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

        -- Tampoco el PRIMER canje de un token anterior a la desconexión. El
        -- token del re-emparejamiento legítimo se emite después del unpair, y un
        -- canje correcto deja unpaired_at a NULL.
        IF v_is_first
           AND v_site.unpaired_at IS NOT NULL
           AND v_token.issued_at <= v_site.unpaired_at THEN
            RETURN jsonb_build_object('status', 'disconnected');
        END IF;

        -- Credencial determinista por operación (idempotencia real): el mismo
        -- token sobre el mismo site devuelve SIEMPRE la misma credencial, y una
        -- credencial distinta es imposible de obtener sin otro token.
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

    -- Cuota AUTORITATIVA. Sólo cuando esta operación activaría un dominio
    -- nuevo (el sitio no está ya activo). Los límites y la membresía se leen
    -- AQUÍ, bajo el advisory lock ya adquirido, con la misma función que usa el
    -- resto del producto (get_domain_quota) y a partir del propietario leído bajo
    -- lock de fila: nada de esto viene del cuerpo de la petición.
    IF v_site.status <> 'active' THEN
        v_quota       := public.get_domain_quota(v_site.user_id);
        v_max_domains := COALESCE((v_quota->>'max_domains')::integer, 1);
        v_active_cnt  := COALESCE((v_quota->>'active_domains')::integer, 0);
        IF v_active_cnt >= v_max_domains THEN
            -- Antes de cualquier escritura: RETURN => la transacción no persiste nada.
            RETURN jsonb_build_object(
                'status',         'quota_exceeded',
                'max_domains',    v_max_domains,
                'active_domains', v_active_cnt
            );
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
-- CREATE OR REPLACE conserva los grants previos, pero se repiten aquí para que la
-- migración sea correcta también si se aplica sobre una base sin la anterior.
REVOKE ALL ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) TO "service_role";

COMMENT ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) IS
'Canje de emparejamiento atómico e idempotente para pair-plugin (linking/manual/bulk). Crea o recupera de forma determinista la credencial del sitio, activa el sitio, registra heartbeat y consume el linking token en una sola transacción. Orden de locks: advisory(organización) -> sites -> linking_tokens. El token se bloquea con FOR UPDATE, su consumo debe afectar 1 fila (si no, RAISE + rollback) y ni el reintento ni el PRIMER canje pueden reactivar un site desconectado (issued_at <= unpaired_at -> disconnected); además un trigger revoca los tokens ''issued'' al desconectar. La cuota se resuelve DENTRO de la transacción con get_domain_quota sobre el propietario leído bajo lock -> status quota_exceeded; los parámetros _member_ids/_max_domains están OBSOLETOS y se ignoran. Sólo service_role.';
