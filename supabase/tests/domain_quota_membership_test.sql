-- Tests de la cuota de dominios en los CAMBIOS DE MEMBRESÍA. Un usuario que ya
-- tiene dominios activos no puede incorporarse a una organización si con eso la
-- deja por encima de max_domains.
--
-- Ninguna comprobación de este fichero toma locks en nombre del escritor: cada
-- escenario ejecuta exactamente la sentencia que ejecutaría el caller real
-- (approve_join_request, create-team-member/create-organization con
-- service_role, o SQL manual).
--
-- Se ejecuta contra un PostgreSQL LOCAL y desechable creado por
-- supabase/tests/run-redeem-pairing-tests.sh — NUNCA contra una base real.
-- Los escenarios de concurrencia viven en el runner (necesitan 2 sesiones).

\set ON_ERROR_STOP on
\pset pager off
SET client_min_messages TO NOTICE;

CREATE TABLE pg_temp.m_results (name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(_name text, _cond boolean, _detail text DEFAULT '') RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
    INSERT INTO pg_temp.m_results VALUES (_name, COALESCE(_cond, false), _detail);
    IF COALESCE(_cond, false) THEN
        RAISE NOTICE 'PASS  %', _name;
    ELSE
        RAISE NOTICE 'FAIL  % — %', _name, _detail;
    END IF;
END
$fn$;

-- Organización con su admin (el admin es quien fija el límite del grupo).
CREATE FUNCTION pg_temp.seed_org_admin(_max_domains integer, OUT org uuid, OUT admin_id uuid)
LANGUAGE plpgsql AS $fn$
DECLARE v_tier uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO admin_id;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (admin_id, org);
    INSERT INTO public.user_roles(user_id, role) VALUES (admin_id, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('Test') RETURNING id INTO v_tier;
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id)
        VALUES (admin_id, _max_domains, v_tier);
END
$fn$;

-- Usuario SIN organización (su propia unidad de cuota).
CREATE FUNCTION pg_temp.seed_loose_user(_max_domains integer) RETURNS uuid
LANGUAGE plpgsql AS $fn$
DECLARE v_user uuid; v_tier uuid;
BEGIN
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, NULL);
    INSERT INTO public.membership_tiers(tier_name) VALUES ('TestLoose') RETURNING id INTO v_tier;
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

CREATE FUNCTION pg_temp.org_actives(_org uuid) RETURNS integer
LANGUAGE sql AS $fn$
    SELECT count(*)::integer FROM public.sites s
    JOIN public.profiles p ON p.user_id = s.user_id
    WHERE p.organization_id = _org AND s.status = 'active';
$fn$;

CREATE FUNCTION pg_temp.org_of(_user uuid) RETURNS uuid
LANGUAGE sql AS $fn$
    SELECT organization_id FROM public.profiles WHERE user_id = _user;
$fn$;

-- ═══════════════ M1 · un usuario con 1 activo entra en una org 1/1 ═══════════════
-- Mover un usuario con 1 site activo a una organización con cuota 1 y otro site
-- activo debe rechazarse: nunca puede terminar con 2/1.

DO $t$
DECLARE v_org uuid; v_admin uuid; v_x uuid;
        v_blocked boolean := false; v_after integer; v_max integer; v_org_x uuid;
BEGIN
    RAISE NOTICE '--- M1: incorporación que desbordaría la organización ---';
    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(1);
    PERFORM pg_temp.seed_site(v_admin, 'm1org.test', 'active');   -- la org ya está 1/1

    v_x := pg_temp.seed_loose_user(5);                            -- su límite personal da igual
    PERFORM pg_temp.seed_site(v_x, 'm1x.test', 'active');         -- y trae 1 activo

    BEGIN
        UPDATE public.profiles SET organization_id = v_org WHERE user_id = v_x;
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;

    v_after := pg_temp.org_actives(v_org);
    v_org_x := pg_temp.org_of(v_x);
    v_max   := (public.get_domain_quota(v_admin)->>'max_domains')::integer;

    PERFORM pg_temp.chk('M1a la incorporación por encima de cuota es rechazada', v_blocked);
    PERFORM pg_temp.chk('M1b el usuario NO queda en la organización', v_org_x IS NULL,
        'organization_id=' || COALESCE(v_org_x::text, 'NULL'));
    PERFORM pg_temp.chk('M1c la organización no termina en 2/1',
        v_after <= v_max, 'activos=' || v_after || ' límite=' || v_max);
END
$t$;

-- ═══════════════ M2 · el MISMO caso por el camino real: approve_join_request ═══════════════

DO $t$
DECLARE v_org uuid; v_admin uuid; v_x uuid; v_req uuid;
        v_res jsonb; v_status text; v_org_x uuid; v_after integer;
BEGIN
    RAISE NOTICE '--- M2: aprobación de solicitud de unión con cuota llena ---';
    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(1);
    PERFORM pg_temp.seed_site(v_admin, 'm2org.test', 'active');

    v_x := pg_temp.seed_loose_user(5);
    PERFORM pg_temp.seed_site(v_x, 'm2x.test', 'active');

    INSERT INTO public.join_requests(user_id, organization_id, status)
    VALUES (v_x, v_org, 'pending') RETURNING id INTO v_req;

    -- La RPC sólo la ejecuta el backend; se replica ese contexto.
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    v_res := public.approve_join_request(v_req, v_admin);
    PERFORM set_config('request.jwt.claim.role', '', true);

    SELECT status INTO v_status FROM public.join_requests WHERE id = v_req;
    v_org_x := pg_temp.org_of(v_x);
    v_after := pg_temp.org_actives(v_org);

    PERFORM pg_temp.chk('M2a la RPC responde con un código de negocio, no con una excepción',
        (v_res->>'ok') = 'false' AND (v_res->>'code') = 'quota_exceeded', v_res::text);
    PERFORM pg_temp.chk('M2b la solicitud sigue pendiente y se puede reintentar',
        v_status = 'pending', 'status=' || COALESCE(v_status, 'NULL'));
    PERFORM pg_temp.chk('M2c el usuario no ha entrado en la organización', v_org_x IS NULL);
    PERFORM pg_temp.chk('M2d la organización sigue con 1 dominio activo',
        v_after = 1, 'activos=' || v_after);
END
$t$;

-- ═══════════════ M3 · escritor service_role (create-team-member / edge / job) ═══════════════

DO $t$
DECLARE v_org uuid; v_admin uuid; v_x uuid; v_blocked boolean := false; v_org_x uuid;
BEGIN
    RAISE NOTICE '--- M3: UPDATE de membresía con service_role ---';
    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(2);
    PERFORM pg_temp.seed_site(v_admin, 'm3a.test', 'active');
    PERFORM pg_temp.seed_site(v_admin, 'm3b.test', 'active');      -- org llena 2/2

    v_x := pg_temp.seed_loose_user(9);
    PERFORM pg_temp.seed_site(v_x, 'm3x.test', 'active');

    BEGIN
        EXECUTE 'SET LOCAL ROLE service_role';
        UPDATE public.profiles SET organization_id = v_org WHERE user_id = v_x;
        EXECUTE 'RESET ROLE';
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;
    EXECUTE 'RESET ROLE';

    v_org_x := pg_temp.org_of(v_x);
    PERFORM pg_temp.chk('M3a service_role tampoco puede desbordar la organización', v_blocked);
    PERFORM pg_temp.chk('M3b el usuario sigue fuera', v_org_x IS NULL);
END
$t$;

-- ═══════════════ M4 · INSERT de un perfil ya dentro de la organización ═══════════════

DO $t$
DECLARE v_org uuid; v_admin uuid; v_x uuid; v_blocked boolean := false; v_after integer;
BEGIN
    RAISE NOTICE '--- M4: INSERT de profiles con organización y dominios activos ---';
    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(1);
    PERFORM pg_temp.seed_site(v_admin, 'm4org.test', 'active');

    -- Usuario cuyo perfil aún no existe pero que ya tiene un site activo (el
    -- caso de un alta que crea perfil y traspasa dominios en la misma operación).
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_x;
    PERFORM pg_temp.seed_site(v_x, 'm4x.test', 'active');

    BEGIN
        INSERT INTO public.profiles(user_id, organization_id) VALUES (v_x, v_org);
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;

    v_after := pg_temp.org_actives(v_org);
    PERFORM pg_temp.chk('M4a el INSERT con organización de destino llena es rechazado', v_blocked);
    PERFORM pg_temp.chk('M4b la organización sigue con 1 dominio activo',
        v_after = 1, 'activos=' || v_after);
END
$t$;

-- ═══════════════ M5 · sin falsos positivos: incorporación con hueco ═══════════════

DO $t$
DECLARE v_org uuid; v_admin uuid; v_x uuid; v_err text := ''; v_org_x uuid; v_site_org uuid;
BEGIN
    RAISE NOTICE '--- M5: incorporación DENTRO de la cuota ---';
    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(5);
    PERFORM pg_temp.seed_site(v_admin, 'm5org.test', 'active');

    v_x := pg_temp.seed_loose_user(1);
    PERFORM pg_temp.seed_site(v_x, 'm5x.test', 'active');

    BEGIN
        UPDATE public.profiles SET organization_id = v_org WHERE user_id = v_x;
    EXCEPTION WHEN others THEN
        v_err := SQLERRM;
    END;

    v_org_x   := pg_temp.org_of(v_x);
    SELECT organization_id INTO v_site_org FROM public.sites WHERE domain = 'm5x.test';

    PERFORM pg_temp.chk('M5a la incorporación con hueco no se bloquea', v_err = '', v_err);
    PERFORM pg_temp.chk('M5b el usuario entra en la organización', v_org_x = v_org);
    PERFORM pg_temp.chk('M5c sus dominios se sincronizan con la organización',
        v_site_org = v_org, 'sites.organization_id=' || COALESCE(v_site_org::text, 'NULL'));
END
$t$;

-- ═══════════════ M6 · organización YA por encima de su límite ═══════════════
-- Regla deliberada: se rechaza a quien APORTA carga, no a quien no aporta
-- ninguna. Si no, bajar el límite dejaría a la organización sin poder dar de alta
-- a nadie más, ni siquiera a alguien sin dominios.

DO $t$
DECLARE v_org uuid; v_admin uuid; v_sin uuid; v_con uuid;
        v_err_sin text := ''; v_blocked_con boolean := false;
BEGIN
    RAISE NOTICE '--- M6: alta en una organización ya desbordada ---';
    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(2);
    PERFORM pg_temp.seed_site(v_admin, 'm6a.test', 'active');
    PERFORM pg_temp.seed_site(v_admin, 'm6b.test', 'active');
    -- El límite baja: la organización queda 2 activos / 1 de límite sin haber
    -- activado nada nuevo.
    UPDATE public.user_subscriptions SET max_domains = 1 WHERE user_id = v_admin;

    v_sin := pg_temp.seed_loose_user(1);                 -- no aporta dominios
    v_con := pg_temp.seed_loose_user(1);
    PERFORM pg_temp.seed_site(v_con, 'm6x.test', 'active');

    BEGIN
        UPDATE public.profiles SET organization_id = v_org WHERE user_id = v_sin;
    EXCEPTION WHEN others THEN
        v_err_sin := SQLERRM;
    END;

    BEGIN
        UPDATE public.profiles SET organization_id = v_org WHERE user_id = v_con;
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked_con := true;
    END;

    PERFORM pg_temp.chk('M6a un miembro sin dominios entra aunque la org esté desbordada',
        v_err_sin = '' AND pg_temp.org_of(v_sin) = v_org, v_err_sin);
    PERFORM pg_temp.chk('M6b un miembro CON dominios sigue rechazado', v_blocked_con);
    PERFORM pg_temp.chk('M6c el que aporta carga se queda fuera', pg_temp.org_of(v_con) IS NULL);
END
$t$;

-- ═══════════════ M7 · salir de la organización nunca se bloquea ═══════════════
-- leave-organization y delete-user ponen organization_id = NULL. Si eso se
-- bloqueara, una organización no podría expulsar a un miembro con dominios.

DO $t$
DECLARE v_org uuid; v_admin uuid; v_x uuid; v_err text := ''; v_org_x uuid;
BEGIN
    RAISE NOTICE '--- M7: salida de la organización ---';
    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(5);
    v_x := pg_temp.seed_loose_user(1);
    UPDATE public.profiles SET organization_id = v_org WHERE user_id = v_x;
    -- Con la org holgada el usuario activa 3 dominios legítimamente…
    PERFORM pg_temp.seed_site(v_x, 'm7a.test', 'active');
    PERFORM pg_temp.seed_site(v_x, 'm7b.test', 'active');
    PERFORM pg_temp.seed_site(v_x, 'm7c.test', 'active');

    BEGIN
        -- …y al salir se queda por encima de su límite personal: se permite.
        UPDATE public.profiles SET organization_id = NULL WHERE user_id = v_x;
    EXCEPTION WHEN others THEN
        v_err := SQLERRM;
    END;

    v_org_x := pg_temp.org_of(v_x);
    PERFORM pg_temp.chk('M7a la salida no se bloquea', v_err = '', v_err);
    PERFORM pg_temp.chk('M7b el usuario queda fuera de la organización', v_org_x IS NULL);
END
$t$;

-- ═══════════════ M8 · tras salir, no se puede volver a entrar desbordando ═══════════════
-- Complementa a M7: el estado "por encima del límite personal" es inerte, no una
-- vía para superar el límite de una organización.

DO $t$
DECLARE v_org uuid; v_admin uuid; v_x uuid; v_site uuid;
        v_blocked boolean := false; v_activated boolean := true;
BEGIN
    RAISE NOTICE '--- M8: reingreso y activación tras la salida ---';
    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(1);
    PERFORM pg_temp.seed_site(v_admin, 'm8org.test', 'active');

    v_x := pg_temp.seed_loose_user(1);
    PERFORM pg_temp.seed_site(v_x, 'm8a.test', 'active');   -- ya en su límite personal
    v_site := pg_temp.seed_site(v_x, 'm8b.test', 'pending');

    BEGIN
        UPDATE public.profiles SET organization_id = v_org WHERE user_id = v_x;
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;

    BEGIN
        UPDATE public.sites SET status = 'active' WHERE id = v_site;
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_activated := false;
    END;

    PERFORM pg_temp.chk('M8a el reingreso desbordando sigue rechazado', v_blocked);
    PERFORM pg_temp.chk('M8b tampoco puede activar otro dominio por su cuenta', NOT v_activated);
    PERFORM pg_temp.chk('M8c la organización conserva su recuento',
        pg_temp.org_actives(v_org) = 1, 'activos=' || pg_temp.org_actives(v_org));
END
$t$;

-- ═══════════════ M9 · el trigger no depende de EXECUTE sobre las primitivas ═══════════════
-- Espejo de R15 (domain_quota_activation_test.sql) para el camino de membresía:
-- aunque authenticated no pueda invocar domain_quota_authoritative, la frontera
-- sigue aplicándose.

DO $t$
DECLARE v_priv boolean; v_org uuid; v_admin uuid; v_x uuid; v_blocked boolean := false;
BEGIN
    RAISE NOTICE '--- M9: la frontera no se apoya en privilegios de ejecución ---';
    -- Por catálogo, no por firma literal: lo que se comprueba es el privilegio.
    SELECT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      INTO v_priv
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'domain_quota_authoritative'
     ORDER BY p.oid
     LIMIT 1;

    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(1);
    PERFORM pg_temp.seed_site(v_admin, 'm9org.test', 'active');
    v_x := pg_temp.seed_loose_user(1);
    PERFORM pg_temp.seed_site(v_x, 'm9x.test', 'active');

    BEGIN
        UPDATE public.profiles SET organization_id = v_org WHERE user_id = v_x;
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;

    PERFORM pg_temp.chk('M9a authenticated NO puede invocar la primitiva de cuota',
        NOT COALESCE(v_priv, false), 'has_execute=' || COALESCE(v_priv::text, 'sin función'));
    PERFORM pg_temp.chk('M9b y aun así la frontera de membresía se aplica', v_blocked);
END
$t$;

-- ═══════════════ M10 · la activación sigue vigilada después de un movimiento ═══════════════

DO $t$
DECLARE v_org uuid; v_admin uuid; v_x uuid; v_site uuid; v_blocked boolean := false;
BEGIN
    RAISE NOTICE '--- M10: no hay regresión del trigger de sites ---';
    SELECT org, admin_id INTO v_org, v_admin FROM pg_temp.seed_org_admin(2);
    PERFORM pg_temp.seed_site(v_admin, 'm10org.test', 'active');

    v_x := pg_temp.seed_loose_user(1);
    PERFORM pg_temp.seed_site(v_x, 'm10x.test', 'active');
    -- Entra con hueco (1 + 1 = 2 ≤ 2).
    UPDATE public.profiles SET organization_id = v_org WHERE user_id = v_x;
    v_site := pg_temp.seed_site(v_x, 'm10y.test', 'pending');

    BEGIN
        UPDATE public.sites SET status = 'active' WHERE id = v_site;
    EXCEPTION WHEN sqlstate 'SQ001' THEN
        v_blocked := true;
    END;

    PERFORM pg_temp.chk('M10a el tercer dominio de la organización es rechazado', v_blocked);
    PERFORM pg_temp.chk('M10b la organización se queda en 2 activos',
        pg_temp.org_actives(v_org) = 2, 'activos=' || pg_temp.org_actives(v_org));
END
$t$;

-- ─────────────────────────── resumen ───────────────────────────

DO $t$
DECLARE v_total integer; v_bad integer; r record;
BEGIN
    SELECT count(*), count(*) FILTER (WHERE NOT ok) INTO v_total, v_bad FROM pg_temp.m_results;
    RAISE NOTICE '';
    IF v_bad = 0 THEN
        RAISE NOTICE 'OK — % comprobaciones de membresía, 0 fallos', v_total;
    ELSE
        FOR r IN SELECT name, detail FROM pg_temp.m_results WHERE NOT ok LOOP
            RAISE NOTICE 'FALLO: % — %', r.name, r.detail;
        END LOOP;
        RAISE EXCEPTION 'FALLOS: % de %', v_bad, v_total;
    END IF;
END
$t$;
