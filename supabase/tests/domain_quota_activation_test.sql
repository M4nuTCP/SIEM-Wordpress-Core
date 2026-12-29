-- Tests de la cuota de dominios en la activación: tiene que aguantar a
-- escritores que NO cooperan — los que no pasan por redeem_pairing, no envían
-- _member_ids/_max_domains y no toman ningún advisory lock.
--
-- Ninguna comprobación de este fichero toma locks en nombre del escritor: cada
-- escenario ejecuta exactamente el UPDATE/INSERT que ejecutaría el caller real
-- (panel con la anon key vía RLS, edge function con service_role, SQL manual).
--
-- Se ejecuta contra un PostgreSQL LOCAL y desechable creado por
-- supabase/tests/run-redeem-pairing-tests.sh — NUNCA contra una base real.
-- Los escenarios de concurrencia viven en el runner (necesitan 2 sesiones).

\set ON_ERROR_STOP on
\pset pager off
SET client_min_messages TO NOTICE;

CREATE TABLE pg_temp.results (name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(_name text, _cond boolean, _detail text DEFAULT '') RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
    INSERT INTO pg_temp.results VALUES (_name, COALESCE(_cond, false), _detail);
    IF COALESCE(_cond, false) THEN
        RAISE NOTICE 'PASS  %', _name;
    ELSE
        RAISE NOTICE 'FAIL  % — %', _name, _detail;
    END IF;
END
$fn$;

CREATE FUNCTION pg_temp.seed_org(_max_domains integer) RETURNS uuid
LANGUAGE plpgsql AS $fn$
DECLARE v_org uuid; v_user uuid; v_tier uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_user, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('Test') RETURNING id INTO v_tier;
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id)
        VALUES (v_user, _max_domains, v_tier);
    RETURN v_user;
END
$fn$;

CREATE FUNCTION pg_temp.seed_site(_user uuid, _domain text, _status text DEFAULT 'pending') RETURNS uuid
LANGUAGE plpgsql AS $fn$
DECLARE v_id uuid;
BEGIN
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
    VALUES (_user, _domain, _domain, 'api-key-' || _domain, _status)
    RETURNING id INTO v_id;
    RETURN v_id;
END
$fn$;

CREATE FUNCTION pg_temp.seed_token(
    _site uuid, _issuer uuid, _hash text,
    _status text DEFAULT 'issued', _issued_at timestamptz DEFAULT now()
) RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
    INSERT INTO public.linking_tokens(site_id, organization_id, issued_by, token_hash, status, issued_at, expires_at)
    VALUES (
        _site,
        (SELECT organization_id FROM public.profiles WHERE user_id = _issuer),
        _issuer, _hash, _status, _issued_at, _issued_at + interval '15 minutes'
    );
END
$fn$;

CREATE FUNCTION pg_temp.redeem(_site uuid, _hash text, _mode text DEFAULT 'linking') RETURNS jsonb
LANGUAGE sql AS $fn$
    SELECT public.redeem_pairing(
        _site, _mode, _hash, '1.4.0', '6.5', '8.3', '203.0.113.9', 'phpunit', 600
    );
$fn$;

CREATE FUNCTION pg_temp.active_count(_user uuid) RETURNS integer
LANGUAGE sql AS $fn$
    SELECT COALESCE((public.get_domain_quota(_user)->>'active_domains')::integer, -1);
$fn$;

-- ═══════════════ R1 · escritor directo (SQL manual / job, sin cooperar) ═══════════════

DO $t$
DECLARE v_user uuid; v_s2 uuid; v_blocked boolean := false; v_state text;
BEGIN
    RAISE NOTICE '--- R1: UPDATE directo sobre cuota ---';
    v_user := pg_temp.seed_org(1);
    PERFORM pg_temp.seed_site(v_user, 'r1a.test', 'active');
    v_s2 := pg_temp.seed_site(v_user, 'r1b.test', 'pending');

    BEGIN
        UPDATE public.sites SET status = 'active' WHERE id = v_s2;
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;

    SELECT status INTO v_state FROM public.sites WHERE id = v_s2;
    PERFORM pg_temp.chk('R1a el UPDATE directo por encima de cuota es rechazado', v_blocked);
    PERFORM pg_temp.chk('R1b el site no queda activo', v_state = 'pending', 'status=' || v_state);
    PERFORM pg_temp.chk('R1c la organización sigue con 1 dominio activo',
        pg_temp.active_count(v_user) = 1, 'activos=' || pg_temp.active_count(v_user));
END
$t$;

-- ═══════════════ R2 · el MISMO caso por el camino que permite RLS ═══════════════
-- El usuario autenticado puede actualizar sus sites por la API REST: la frontera
-- tiene que aplicarse igual a ese UPDATE.

DO $t$
DECLARE v_user uuid; v_s2 uuid; v_blocked boolean := false; v_state text; v_rls_ok boolean;
BEGIN
    RAISE NOTICE '--- R2: UPDATE del propio usuario vía RLS ---';
    v_user := pg_temp.seed_org(1);
    PERFORM pg_temp.seed_site(v_user, 'r2a.test', 'active');
    v_s2 := pg_temp.seed_site(v_user, 'r2b.test', 'pending');

    BEGIN
        PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
        EXECUTE 'SET LOCAL ROLE authenticated';
        -- Comprobación previa: la policy DEJA ver y tocar esta fila (si no, el
        -- test estaría pasando por el motivo equivocado).
        SELECT EXISTS (SELECT 1 FROM public.sites WHERE id = v_s2) INTO v_rls_ok;
        UPDATE public.sites SET status = 'active' WHERE id = v_s2;
        EXECUTE 'RESET ROLE';
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;
    EXECUTE 'RESET ROLE';

    SELECT status INTO v_state FROM public.sites WHERE id = v_s2;
    PERFORM pg_temp.chk('R2a la policy de RLS sí permite al usuario tocar su site', v_rls_ok);
    PERFORM pg_temp.chk('R2b el UPDATE vía RLS por encima de cuota es rechazado', v_blocked);
    PERFORM pg_temp.chk('R2c el site no queda activo', v_state = 'pending', 'status=' || v_state);
END
$t$;

-- ═══════════════ R3 · escritor service_role (edge function / job) ═══════════════

DO $t$
DECLARE v_user uuid; v_s2 uuid; v_blocked boolean := false; v_state text;
BEGIN
    RAISE NOTICE '--- R3: UPDATE con service_role ---';
    v_user := pg_temp.seed_org(1);
    PERFORM pg_temp.seed_site(v_user, 'r3a.test', 'active');
    v_s2 := pg_temp.seed_site(v_user, 'r3b.test', 'inactive');

    BEGIN
        EXECUTE 'SET LOCAL ROLE service_role';
        UPDATE public.sites SET status = 'active', inactive_reason = NULL WHERE id = v_s2;
        EXECUTE 'RESET ROLE';
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;
    EXECUTE 'RESET ROLE';

    SELECT status INTO v_state FROM public.sites WHERE id = v_s2;
    PERFORM pg_temp.chk('R3a service_role tampoco puede superar la cuota', v_blocked);
    PERFORM pg_temp.chk('R3b el site sigue inactivo', v_state = 'inactive', 'status=' || v_state);
END
$t$;

-- ═══════════════ R4 · INSERT directo de un site ya activo ═══════════════

DO $t$
DECLARE v_user uuid; v_blocked boolean := false; v_cnt integer;
BEGIN
    RAISE NOTICE '--- R4: INSERT de un site active por encima de cuota ---';
    v_user := pg_temp.seed_org(1);
    PERFORM pg_temp.seed_site(v_user, 'r4a.test', 'active');

    BEGIN
        PERFORM pg_temp.seed_site(v_user, 'r4b.test', 'active');
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;

    SELECT count(*) INTO v_cnt FROM public.sites WHERE user_id = v_user AND status = 'active';
    PERFORM pg_temp.chk('R4a el INSERT de un site activo de más es rechazado', v_blocked);
    PERFORM pg_temp.chk('R4b sigue habiendo 1 dominio activo', v_cnt = 1, 'activos=' || v_cnt);
END
$t$;

-- ═══════════════ R5 · traspaso de propiedad a una cuota llena ═══════════════

DO $t$
DECLARE v_a uuid; v_b uuid; v_site uuid; v_blocked boolean := false; v_owner uuid;
BEGIN
    RAISE NOTICE '--- R5: mover un site activo a una organización sin hueco ---';
    v_a := pg_temp.seed_org(5);            -- origen holgado
    v_b := pg_temp.seed_org(1);            -- destino lleno
    PERFORM pg_temp.seed_site(v_b, 'r5b.test', 'active');
    v_site := pg_temp.seed_site(v_a, 'r5a.test', 'active');

    BEGIN
        UPDATE public.sites SET user_id = v_b WHERE id = v_site;
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;

    SELECT user_id INTO v_owner FROM public.sites WHERE id = v_site;
    PERFORM pg_temp.chk('R5a el traspaso a una cuota llena es rechazado', v_blocked);
    PERFORM pg_temp.chk('R5b el site conserva su propietario', v_owner = v_a);
END
$t$;

-- ═══════════════ R6 · sin falsos positivos: activación con hueco ═══════════════

DO $t$
DECLARE v_user uuid; v_s2 uuid; v_state text; v_err text := '';
BEGIN
    RAISE NOTICE '--- R6: activación directa DENTRO de la cuota ---';
    v_user := pg_temp.seed_org(3);
    PERFORM pg_temp.seed_site(v_user, 'r6a.test', 'active');
    v_s2 := pg_temp.seed_site(v_user, 'r6b.test', 'pending');

    BEGIN
        UPDATE public.sites SET status = 'active' WHERE id = v_s2;
    EXCEPTION WHEN others THEN
        v_err := SQLERRM;
    END;

    SELECT status INTO v_state FROM public.sites WHERE id = v_s2;
    PERFORM pg_temp.chk('R6a la activación con hueco no se bloquea', v_err = '', v_err);
    PERFORM pg_temp.chk('R6b el site queda activo', v_state = 'active', 'status=' || v_state);
END
$t$;

-- ═══════════════ R7 · reactivación tipo cron (heartbeat recuperado) ═══════════════

DO $t$
DECLARE v_user uuid; v_site uuid; v_state text; v_err text := '';
BEGIN
    RAISE NOTICE '--- R7: reactivación de un site recuperado, con hueco ---';
    v_user := pg_temp.seed_org(2);
    PERFORM pg_temp.seed_site(v_user, 'r7a.test', 'active');
    v_site := pg_temp.seed_site(v_user, 'r7b.test', 'inactive');
    UPDATE public.sites SET inactive_reason = 'heartbeat_timeout' WHERE id = v_site;

    BEGIN
        UPDATE public.sites SET status = 'active', inactive_reason = NULL WHERE id = v_site;
    EXCEPTION WHEN others THEN
        v_err := SQLERRM;
    END;

    SELECT status INTO v_state FROM public.sites WHERE id = v_site;
    PERFORM pg_temp.chk('R7a la recuperación por heartbeat sigue funcionando con hueco', v_err = '', v_err);
    PERFORM pg_temp.chk('R7b el site vuelve a estar activo', v_state = 'active', 'status=' || v_state);
END
$t$;

-- ═══════════════ R8 · el estado heredado por encima de cuota no bloquea la operación ═══════════════
-- Una organización que YA estaba por encima del límite (porque el límite ha
-- bajado) tiene que poder seguir operando con sus sites activos: el trigger sólo
-- mira las TRANSICIONES a activo.

DO $t$
DECLARE v_user uuid; v_site uuid; v_err text := ''; v_hb timestamptz;
BEGIN
    RAISE NOTICE '--- R8: heartbeat sobre un site activo en una org por encima del límite ---';
    v_user := pg_temp.seed_org(3);
    v_site := pg_temp.seed_site(v_user, 'r8a.test', 'active');
    PERFORM pg_temp.seed_site(v_user, 'r8b.test', 'active');
    PERFORM pg_temp.seed_site(v_user, 'r8c.test', 'active');
    -- El límite baja: 3 activos con límite 1.
    UPDATE public.user_subscriptions SET max_domains = 1 WHERE user_id = v_user;

    BEGIN
        UPDATE public.sites SET last_heartbeat = now(), status = 'active' WHERE id = v_site;
    EXCEPTION WHEN others THEN
        v_err := SQLERRM;
    END;

    SELECT last_heartbeat INTO v_hb FROM public.sites WHERE id = v_site;
    PERFORM pg_temp.chk('R8a un site ya activo sigue pudiendo escribir heartbeat', v_err = '', v_err);
    PERFORM pg_temp.chk('R8b el heartbeat se persistió', v_hb IS NOT NULL);
END
$t$;

-- ═══════════════ R9 · la RPC devuelve quota_exceeded, no SQ001 ═══════════════

DO $t$
DECLARE v_user uuid; v_site uuid; v_res jsonb; v_err text := '';
BEGIN
    RAISE NOTICE '--- R9: precedencia del pre-chequeo de la RPC ---';
    v_user := pg_temp.seed_org(1);
    PERFORM pg_temp.seed_site(v_user, 'r9a.test', 'active');
    v_site := pg_temp.seed_site(v_user, 'r9b.test', 'pending');
    PERFORM pg_temp.seed_token(v_site, v_user, 'hash-r9');

    BEGIN
        v_res := pg_temp.redeem(v_site, 'hash-r9');
    EXCEPTION WHEN others THEN
        v_err := SQLSTATE || ' ' || SQLERRM;
    END;

    PERFORM pg_temp.chk('R9a la RPC no aborta con SQ001', v_err = '', v_err);
    PERFORM pg_temp.chk('R9b la RPC devuelve quota_exceeded', v_res->>'status' = 'quota_exceeded', v_res::text);
    PERFORM pg_temp.chk('R9c informa del límite real', (v_res->>'max_domains') = '1', v_res::text);
END
$t$;

-- ═══════════════ R10 · los parámetros obsoletos siguen sin decidir nada ═══════════════

DO $t$
DECLARE v_user uuid; v_otro uuid; v_site uuid; v_res jsonb;
BEGIN
    RAISE NOTICE '--- R10: _max_domains inflado y _member_ids ajenos ---';
    v_user := pg_temp.seed_org(1);
    v_otro := pg_temp.seed_org(99);
    PERFORM pg_temp.seed_site(v_user, 'r10a.test', 'active');
    v_site := pg_temp.seed_site(v_user, 'r10b.test', 'pending');
    PERFORM pg_temp.seed_token(v_site, v_user, 'hash-r10');

    v_res := public.redeem_pairing(
        v_site, 'linking', 'hash-r10', '1.4.0', '6.5', '8.3', NULL, NULL, 600,
        ARRAY[v_otro]::uuid[],   -- membresía ajena
        9999                     -- límite inflado
    );
    PERFORM pg_temp.chk('R10a un límite inflado por parámetro no activa nada',
        v_res->>'status' = 'quota_exceeded', v_res::text);
    PERFORM pg_temp.chk('R10b el límite aplicado es el real de la organización',
        (v_res->>'max_domains') = '1', v_res::text);
END
$t$;

-- ═══════════════ R11 · usuario SIN organización ═══════════════

DO $t$
DECLARE v_user uuid; v_tier uuid; v_s2 uuid; v_blocked boolean := false;
BEGIN
    RAISE NOTICE '--- R11: propietario sin organización ---';
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, NULL);
    INSERT INTO public.membership_tiers(tier_name) VALUES ('R11') RETURNING id INTO v_tier;
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id)
        VALUES (v_user, 1, v_tier);

    PERFORM pg_temp.seed_site(v_user, 'r11a.test', 'active');
    v_s2 := pg_temp.seed_site(v_user, 'r11b.test', 'pending');

    BEGIN
        UPDATE public.sites SET status = 'active' WHERE id = v_s2;
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;

    PERFORM pg_temp.chk('R11a sin organización la unidad de cuota es el propio usuario', v_blocked);
END
$t$;

-- ═══════════════ R12 · el camino feliz completo sigue intacto ═══════════════

DO $t$
DECLARE v_user uuid; v_site uuid; v_res jsonb; v_retry jsonb; v_state text; v_creds integer;
BEGIN
    RAISE NOTICE '--- R12: canje legítimo + reintento idempotente ---';
    v_user := pg_temp.seed_org(2);
    v_site := pg_temp.seed_site(v_user, 'r12.test', 'pending');
    PERFORM pg_temp.seed_token(v_site, v_user, 'hash-r12');

    v_res   := pg_temp.redeem(v_site, 'hash-r12');
    v_retry := pg_temp.redeem(v_site, 'hash-r12');
    SELECT status INTO v_state FROM public.sites WHERE id = v_site;
    SELECT count(*) INTO v_creds FROM public.site_tokens WHERE site_id = v_site;

    PERFORM pg_temp.chk('R12a el canje legítimo funciona', v_res->>'status' = 'ok', v_res::text);
    PERFORM pg_temp.chk('R12b el site queda activo', v_state = 'active', 'status=' || v_state);
    PERFORM pg_temp.chk('R12c el reintento devuelve la MISMA credencial',
        v_retry->>'token' = v_res->>'token', v_retry::text);
    PERFORM pg_temp.chk('R12d no se duplican credenciales', v_creds = 1, 'creds=' || v_creds);
END
$t$;

-- ═══════════════ R13 · un token anterior al unpair no canjea ═══════════════

DO $t$
DECLARE v_user uuid; v_site uuid; v_res jsonb; v_tok text; v_state text;
BEGIN
    RAISE NOTICE '--- R13: token anterior a la desconexión ---';
    v_user := pg_temp.seed_org(2);
    v_site := pg_temp.seed_site(v_user, 'r13.test', 'active');
    PERFORM pg_temp.seed_token(v_site, v_user, 'hash-r13');
    -- Desconexión: el trigger revoca los tokens 'issued'.
    UPDATE public.sites SET status = 'inactive', unpaired_at = now(), unpair_reason = 'manual'
     WHERE id = v_site;

    SELECT status INTO v_tok FROM public.linking_tokens WHERE token_hash = 'hash-r13';
    v_res := pg_temp.redeem(v_site, 'hash-r13');
    SELECT status INTO v_state FROM public.sites WHERE id = v_site;

    PERFORM pg_temp.chk('R13a la desconexión revoca el token emitido', v_tok = 'revoked', 'token=' || v_tok);
    PERFORM pg_temp.chk('R13b el canje posterior no reactiva el site',
        v_res->>'status' IN ('invalid', 'disconnected'), v_res::text);
    PERFORM pg_temp.chk('R13c el site sigue inactivo', v_state = 'inactive', 'status=' || v_state);
END
$t$;

-- ═══════════════ R14 · re-emparejamiento legítimo después de desconectar ═══════════════

DO $t$
DECLARE v_user uuid; v_site uuid; v_res jsonb; v_state text;
BEGIN
    RAISE NOTICE '--- R14: re-emparejar tras un unpair sigue funcionando ---';
    v_user := pg_temp.seed_org(2);
    v_site := pg_temp.seed_site(v_user, 'r14.test', 'active');
    UPDATE public.sites SET status = 'inactive', unpaired_at = now(), unpair_reason = 'manual'
     WHERE id = v_site;
    -- Token NUEVO, emitido DESPUÉS de la desconexión.
    PERFORM pg_temp.seed_token(v_site, v_user, 'hash-r14', 'issued', now() + interval '1 second');

    v_res := pg_temp.redeem(v_site, 'hash-r14');
    SELECT status INTO v_state FROM public.sites WHERE id = v_site;

    PERFORM pg_temp.chk('R14a el re-emparejamiento legítimo funciona', v_res->>'status' = 'ok', v_res::text);
    PERFORM pg_temp.chk('R14b el site vuelve a estar activo', v_state = 'active', 'status=' || v_state);
END
$t$;

-- ═══════════════ R15 · la frontera no depende de los GRANT de las primitivas ═══════════════
-- Al usuario autenticado se le REVOCA el EXECUTE de domain_quota_authoritative y
-- lock_domain_quota; aun así su UPDATE dispara el trigger (PostgreSQL no
-- comprueba EXECUTE de funciones de trigger en tiempo de ejecución).

DO $t$
DECLARE v_user uuid; v_s2 uuid; v_can_exec boolean; v_blocked boolean := false;
BEGIN
    RAISE NOTICE '--- R15: sin EXECUTE sobre las primitivas, la frontera sigue en pie ---';
    v_user := pg_temp.seed_org(1);
    PERFORM pg_temp.seed_site(v_user, 'r15a.test', 'active');
    v_s2 := pg_temp.seed_site(v_user, 'r15b.test', 'pending');

    -- Se resuelve por catálogo y no por firma literal: lo que se comprueba aquí es
    -- el privilegio, no la aridad.
    SELECT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      INTO v_can_exec
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'domain_quota_authoritative'
     ORDER BY p.oid
     LIMIT 1;

    BEGIN
        PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
        EXECUTE 'SET LOCAL ROLE authenticated';
        UPDATE public.sites SET status = 'active' WHERE id = v_s2;
        EXECUTE 'RESET ROLE';
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;
    EXECUTE 'RESET ROLE';

    PERFORM pg_temp.chk('R15a authenticated NO puede ejecutar la primitiva de cuota',
        NOT COALESCE(v_can_exec, false));
    PERFORM pg_temp.chk('R15b y aun así su UPDATE queda bloqueado por el trigger', v_blocked);
END
$t$;

-- ═══════════════════ Resumen ═══════════════════

DO $t$
DECLARE v_total integer; v_fail integer;
BEGIN
    SELECT count(*), count(*) FILTER (WHERE NOT ok) INTO v_total, v_fail FROM pg_temp.results;
    RAISE NOTICE '';
    IF v_fail = 0 THEN
        RAISE NOTICE 'OK — % comprobaciones, 0 fallos', v_total;
    ELSE
        RAISE EXCEPTION 'FALLOS: % de %', v_fail, v_total;
    END IF;
END
$t$;
