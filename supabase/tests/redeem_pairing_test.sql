-- Tests de la RPC transaccional public.redeem_pairing.
--
-- Todo va dentro de una única transacción que TERMINA EN ROLLBACK, así que no
-- persiste ninguna fila ni deja la función instalada. Recrea la función con
-- CREATE OR REPLACE dentro de la misma transacción para probar EXACTAMENTE el
-- cuerpo de la migración 20260721100000_redeem_pairing_hardening.sql. Toma
-- prestado el propietario de un site existente: ejecútalo en una base de pruebas.
--
-- Cada aserción que falla lanza RAISE EXCEPTION (aborta y reporta cuál falló).
-- Si todo pasa, el SELECT final devuelve 'ALL PASSED' antes del ROLLBACK.
--
-- Cobertura: primer canje, retry idempotente (misma credencial, sin duplicar
-- site_token), sitio desconectado que no se reactiva, replay fuera de ventana,
-- token issued caducado, modo manual, IP de auditoría mal formada que no aborta
-- el emparejamiento, cuota atómica (rechaza al límite / activa con margen, sin
-- escribir en el rechazo) y linking token revocado (invalid, sin activar). La
-- carrera revocación/consumo exige dos sesiones concurrentes: la cubre
-- run-redeem-pairing-tests.sh.

BEGIN;

-- === Función bajo test (idéntica a la migración 20260721100000) =============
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
AS $fn$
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

    SELECT * INTO v_site FROM public.sites WHERE id = _site_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'site_not_found');
    END IF;

    IF _mode = 'linking' THEN
        IF _token_hash IS NULL THEN
            RETURN jsonb_build_object('status', 'invalid');
        END IF;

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
            RETURN jsonb_build_object('status', 'invalid');
        END IF;

        IF v_is_retry AND v_site.status <> 'active' THEN
            RETURN jsonb_build_object('status', 'disconnected');
        END IF;

        v_site_token := left(
            encode(extensions.digest(_token_hash || '|' || v_site.api_key, 'sha256'), 'base64'),
            64
        );
    ELSE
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

    IF _max_domains IS NOT NULL AND _member_ids IS NOT NULL AND v_site.status <> 'active' THEN
        v_org_key := COALESCE(
            (SELECT organization_id FROM public.profiles WHERE user_id = v_site.user_id),
            v_site.user_id
        );
        PERFORM pg_advisory_xact_lock(hashtextextended('siemwp:domain_quota:' || v_org_key::text, 0));
        SELECT count(*) INTO v_active_cnt
        FROM public.sites
        WHERE user_id = ANY(_member_ids) AND status = 'active';
        IF v_active_cnt >= _max_domains THEN
            RETURN jsonb_build_object('status', 'quota_exceeded');
        END IF;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.site_tokens
        WHERE site_id = _site_id AND token_hash = v_site_token
    ) THEN
        INSERT INTO public.site_tokens (site_id, token_hash, expires_at)
        VALUES (_site_id, v_site_token, v_expires);
    END IF;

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

    BEGIN
        v_redeem_ip := nullif(_redeem_ip, '')::inet;
    EXCEPTION WHEN others THEN
        v_redeem_ip := NULL;
    END;

    INSERT INTO public.heartbeats (site_id, status, plugin_version, wordpress_version, php_version)
    VALUES (_site_id, 'online', _plugin_version, _wordpress_version, _php_version);

    IF _mode = 'linking' AND v_is_first THEN
        UPDATE public.linking_tokens SET
            status            = 'redeemed',
            redeemed_at       = now(),
            redeem_ip         = v_redeem_ip,
            redeem_user_agent = _redeem_user_agent
        WHERE token_hash = _token_hash AND status = 'issued';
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
$fn$;

REVOKE ALL ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) TO "service_role";

-- === Escenarios ============================================================
DO $test$
DECLARE
    v_user  uuid;
    v_site  uuid;
    v_site2 uuid;
    v_site3 uuid;
    v_site4 uuid;
    v_th    text;
    v_th2   text;
    v_th4   text;
    v_th5   text;
    v_res   jsonb;
    v_t1    text;
    v_site5 uuid;
    v_cur   integer;
BEGIN
    SELECT user_id INTO v_user FROM public.sites LIMIT 1;
    IF v_user IS NULL THEN RAISE EXCEPTION 'FIXTURE: no existe ningún user_id para la prueba'; END IF;

    ---------------------------------------------------------------------------
    -- 1) Primer canje (linking)
    ---------------------------------------------------------------------------
    INSERT INTO public.sites (user_id, domain, name, environment, status)
    VALUES (v_user, 'rpctest1.example', 'rpctest1', 'production', 'pending')
    RETURNING id INTO v_site;
    v_th := encode(extensions.digest('tok-'||v_site::text, 'sha256'), 'hex');
    INSERT INTO public.linking_tokens (site_id, token_hash, status, expires_at)
    VALUES (v_site, v_th, 'issued', now() + interval '15 min');

    v_res := public.redeem_pairing(v_site, 'linking', v_th, '1.4.0','6.5','8.3','203.0.113.9','UA', 900);
    IF v_res->>'status' <> 'ok' THEN RAISE EXCEPTION 'T1 esperaba ok, obtuvo %', v_res; END IF;
    IF (v_res->>'is_retry')::bool THEN RAISE EXCEPTION 'T1 esperaba is_retry=false'; END IF;
    v_t1 := v_res->>'token';
    IF (SELECT status FROM public.sites WHERE id=v_site) <> 'active' THEN RAISE EXCEPTION 'T1 sitio no activo'; END IF;
    IF (SELECT status FROM public.linking_tokens WHERE token_hash=v_th) <> 'redeemed' THEN RAISE EXCEPTION 'T1 token no redeemed'; END IF;
    IF (SELECT count(*) FROM public.site_tokens WHERE site_id=v_site) <> 1 THEN RAISE EXCEPTION 'T1 esperaba 1 site_token'; END IF;
    IF (SELECT count(*) FROM public.heartbeats WHERE site_id=v_site) <> 1 THEN RAISE EXCEPTION 'T1 esperaba 1 heartbeat'; END IF;
    RAISE NOTICE 'T1 primer canje OK (token=%...)', left(v_t1, 6);

    ---------------------------------------------------------------------------
    -- 2) Retry idempotente dentro de ventana => MISMA credencial, sin duplicar
    ---------------------------------------------------------------------------
    v_res := public.redeem_pairing(v_site, 'linking', v_th, '1.4.0','6.5','8.3','203.0.113.9','UA', 900);
    IF v_res->>'status' <> 'ok' THEN RAISE EXCEPTION 'T2 esperaba ok, obtuvo %', v_res; END IF;
    IF NOT (v_res->>'is_retry')::bool THEN RAISE EXCEPTION 'T2 esperaba is_retry=true'; END IF;
    IF v_res->>'token' <> v_t1 THEN RAISE EXCEPTION 'T2 el token CAMBIÓ en el retry (no idempotente)'; END IF;
    IF (SELECT count(*) FROM public.site_tokens WHERE site_id=v_site) <> 1 THEN RAISE EXCEPTION 'T2 se creó un site_token DUPLICADO'; END IF;
    RAISE NOTICE 'T2 retry idempotente OK (misma credencial, 1 site_token)';

    ---------------------------------------------------------------------------
    -- 3) Sitio desconectado tras el primer canje => retry NO lo reactiva
    ---------------------------------------------------------------------------
    UPDATE public.sites SET status='inactive' WHERE id=v_site;
    v_res := public.redeem_pairing(v_site, 'linking', v_th, '1.4.0','6.5','8.3','203.0.113.9','UA', 900);
    IF v_res->>'status' <> 'disconnected' THEN RAISE EXCEPTION 'T3 esperaba disconnected, obtuvo %', v_res; END IF;
    IF (SELECT status FROM public.sites WHERE id=v_site) <> 'inactive' THEN RAISE EXCEPTION 'T3 el sitio fue REACTIVADO'; END IF;
    IF (SELECT count(*) FROM public.site_tokens WHERE site_id=v_site) <> 1 THEN RAISE EXCEPTION 'T3 nuevo token sobre sitio desconectado'; END IF;
    RAISE NOTICE 'T3 anti-resurrección OK (no reactiva sitio desconectado)';

    ---------------------------------------------------------------------------
    -- 4) Replay fuera de la ventana de reintento => invalid
    ---------------------------------------------------------------------------
    UPDATE public.sites SET status='active' WHERE id=v_site;
    UPDATE public.linking_tokens SET redeemed_at = now() - interval '30 min' WHERE token_hash=v_th;
    v_res := public.redeem_pairing(v_site, 'linking', v_th, '1.4.0','6.5','8.3',NULL,NULL, 900);
    IF v_res->>'status' <> 'invalid' THEN RAISE EXCEPTION 'T4 esperaba invalid, obtuvo %', v_res; END IF;
    RAISE NOTICE 'T4 replay fuera de ventana OK (invalid)';

    ---------------------------------------------------------------------------
    -- 5) Token issued pero CADUCADO => invalid
    ---------------------------------------------------------------------------
    INSERT INTO public.sites (user_id, domain, name, environment, status)
    VALUES (v_user, 'rpctest2.example', 'rpctest2', 'production', 'pending')
    RETURNING id INTO v_site2;
    v_th2 := encode(extensions.digest('tok2-'||v_site2::text, 'sha256'), 'hex');
    INSERT INTO public.linking_tokens (site_id, token_hash, status, expires_at)
    VALUES (v_site2, v_th2, 'issued', now() - interval '1 min');
    v_res := public.redeem_pairing(v_site2, 'linking', v_th2, '1.4.0','6.5','8.3',NULL,NULL, 900);
    IF v_res->>'status' <> 'invalid' THEN RAISE EXCEPTION 'T5 esperaba invalid (caducado), obtuvo %', v_res; END IF;
    IF (SELECT status FROM public.sites WHERE id=v_site2) <> 'pending' THEN RAISE EXCEPTION 'T5 activó un sitio con token caducado'; END IF;
    RAISE NOTICE 'T5 token caducado OK (invalid, sin activar)';

    ---------------------------------------------------------------------------
    -- 6) Modo manual => ok, activo, con credencial
    ---------------------------------------------------------------------------
    INSERT INTO public.sites (user_id, domain, name, environment, status)
    VALUES (v_user, 'rpctest3.example', 'rpctest3', 'production', 'pending')
    RETURNING id INTO v_site3;
    v_res := public.redeem_pairing(v_site3, 'manual', NULL, '1.4.0','6.5','8.3','203.0.113.9','UA', 900);
    IF v_res->>'status' <> 'ok' THEN RAISE EXCEPTION 'T6 esperaba ok (manual), obtuvo %', v_res; END IF;
    IF (SELECT status FROM public.sites WHERE id=v_site3) <> 'active' THEN RAISE EXCEPTION 'T6 sitio manual no activo'; END IF;
    IF length(v_res->>'token') = 0 THEN RAISE EXCEPTION 'T6 sin token'; END IF;
    RAISE NOTICE 'T6 modo manual OK';

    ---------------------------------------------------------------------------
    -- 7) IP de auditoría mal formada => NO aborta el emparejamiento
    ---------------------------------------------------------------------------
    INSERT INTO public.sites (user_id, domain, name, environment, status)
    VALUES (v_user, 'rpctest4.example', 'rpctest4', 'production', 'pending')
    RETURNING id INTO v_site4;
    v_th4 := encode(extensions.digest('tok4-'||v_site4::text, 'sha256'), 'hex');
    INSERT INTO public.linking_tokens (site_id, token_hash, status, expires_at)
    VALUES (v_site4, v_th4, 'issued', now() + interval '15 min');
    v_res := public.redeem_pairing(v_site4, 'linking', v_th4, '1.4.0','6.5','8.3','no-es-una-ip','UA', 900);
    IF v_res->>'status' <> 'ok' THEN RAISE EXCEPTION 'T7 una IP mal formada abortó el pairing, obtuvo %', v_res; END IF;
    IF (SELECT redeem_ip FROM public.linking_tokens WHERE token_hash=v_th4) IS NOT NULL THEN RAISE EXCEPTION 'T7 esperaba redeem_ip NULL'; END IF;
    RAISE NOTICE 'T7 IP mal formada OK (audit best-effort, no aborta)';

    ---------------------------------------------------------------------------
    -- 8) Cuota DENTRO de la tx. Al límite => quota_exceeded (sin activar); con una
    --    unidad más de margen => activa. Medimos el activo real de la org para que
    --    la aserción sea determinista (independiente de los sitios que ya tenga el
    --    usuario de la base de pruebas).
    ---------------------------------------------------------------------------
    SELECT count(*) INTO v_cur FROM public.sites WHERE user_id = v_user AND status = 'active';
    INSERT INTO public.sites (user_id, domain, name, environment, status)
    VALUES (v_user, 'rpctest5.example', 'rpctest5', 'production', 'pending')
    RETURNING id INTO v_site5;
    -- Al límite: active_domains (v_cur) >= max (v_cur) => rechazo, sin escribir.
    v_res := public.redeem_pairing(v_site5, 'manual', NULL, '1.4.0','6.5','8.3','203.0.113.9','UA', 900, ARRAY[v_user], v_cur);
    IF v_res->>'status' <> 'quota_exceeded' THEN RAISE EXCEPTION 'T8 esperaba quota_exceeded, obtuvo %', v_res; END IF;
    IF (SELECT status FROM public.sites WHERE id=v_site5) <> 'pending' THEN RAISE EXCEPTION 'T8 activó un sitio superando la cuota'; END IF;
    IF (SELECT count(*) FROM public.site_tokens WHERE site_id=v_site5) <> 0 THEN RAISE EXCEPTION 'T8 creó credencial superando la cuota'; END IF;
    -- Con margen: active_domains (v_cur) < max (v_cur+1) => activa.
    v_res := public.redeem_pairing(v_site5, 'manual', NULL, '1.4.0','6.5','8.3','203.0.113.9','UA', 900, ARRAY[v_user], v_cur + 1);
    IF v_res->>'status' <> 'ok' THEN RAISE EXCEPTION 'T8b esperaba ok bajo el límite, obtuvo %', v_res; END IF;
    IF (SELECT status FROM public.sites WHERE id=v_site5) <> 'active' THEN RAISE EXCEPTION 'T8b no activó bajo el límite'; END IF;
    RAISE NOTICE 'T8 cuota atómica OK (rechaza al límite, activa con margen)';

    ---------------------------------------------------------------------------
    -- 9) Un linking token REVOCADO no canjea (invalid) y no activa nada.
    ---------------------------------------------------------------------------
    INSERT INTO public.sites (user_id, domain, name, environment, status)
    VALUES (v_user, 'rpctest6.example', 'rpctest6', 'production', 'pending')
    RETURNING id INTO v_site;
    v_th5 := encode(extensions.digest('tok5-'||v_site::text, 'sha256'), 'hex');
    INSERT INTO public.linking_tokens (site_id, token_hash, status, expires_at)
    VALUES (v_site, v_th5, 'revoked', now() + interval '15 min');
    v_res := public.redeem_pairing(v_site, 'linking', v_th5, '1.4.0','6.5','8.3','203.0.113.9','UA', 900);
    IF v_res->>'status' <> 'invalid' THEN RAISE EXCEPTION 'T9 esperaba invalid (token revocado), obtuvo %', v_res; END IF;
    IF (SELECT status FROM public.sites WHERE id=v_site) <> 'pending' THEN RAISE EXCEPTION 'T9 activó un sitio con token revocado'; END IF;
    IF (SELECT count(*) FROM public.site_tokens WHERE site_id=v_site) <> 0 THEN RAISE EXCEPTION 'T9 creó credencial con token revocado'; END IF;
    RAISE NOTICE 'T9 token revocado OK (invalid, sin activar)';

    RAISE NOTICE 'TODOS LOS ESCENARIOS PASARON';
END;
$test$;

SELECT 'ALL PASSED' AS result;

ROLLBACK;
