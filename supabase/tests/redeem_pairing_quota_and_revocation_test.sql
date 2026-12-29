-- Tests de public.redeem_pairing: un token pendiente no puede reactivar un site
-- desconectado y la cuota es autoritativa dentro de la transacción. Se ejecuta
-- contra un PostgreSQL LOCAL y desechable creado por
-- supabase/tests/run-redeem-pairing-tests.sh — NUNCA contra una base real.
--
-- Los escenarios de concurrencia (dos sesiones) viven en el runner, porque
-- necesitan transacciones simultáneas.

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

-- Alta de una organización con un admin propietario y un límite de dominios.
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

-- Canje con la firma completa; los dos últimos parámetros están obsoletos.
CREATE FUNCTION pg_temp.redeem(_site uuid, _hash text, _mode text DEFAULT 'linking') RETURNS jsonb
LANGUAGE sql AS $fn$
    SELECT public.redeem_pairing(
        _site, _mode, _hash, '1.4.0', '6.5', '8.3', '203.0.113.9', 'phpunit', 600
    );
$fn$;

-- ═══════════════════ El token pendiente no reactiva el site ═══════════════════

DO $t$
DECLARE
    v_owner uuid; v_site uuid; v_res jsonb; v_status text;
BEGIN
    RAISE NOTICE '--- T1: issued -> unpair -> primer canje ---';
    v_owner := pg_temp.seed_org(10);
    v_site  := pg_temp.seed_site(v_owner, 't1.test', 'active');
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t1', 'issued', now() - interval '1 minute');

    -- Desconexión tal y como la escribe la edge unpair-plugin.
    UPDATE public.sites
       SET status = 'inactive', unpaired_at = now(), unpair_reason = 'manual', updated_at = now()
     WHERE id = v_site;

    PERFORM pg_temp.chk('T1a el trigger revoca el token issued al desconectar',
        (SELECT status FROM public.linking_tokens WHERE token_hash = 'hash-t1') = 'revoked',
        COALESCE((SELECT status FROM public.linking_tokens WHERE token_hash = 'hash-t1'), 'sin fila'));

    v_res := pg_temp.redeem(v_site, 'hash-t1');
    PERFORM pg_temp.chk('T1b el primer canje tras la desconexión se rechaza',
        v_res->>'status' IN ('invalid', 'disconnected'), v_res::text);

    SELECT status INTO v_status FROM public.sites WHERE id = v_site;
    PERFORM pg_temp.chk('T1c el site NO se reactiva', v_status = 'inactive', v_status);
    PERFORM pg_temp.chk('T1d no se emitió credencial',
        NOT EXISTS (SELECT 1 FROM public.site_tokens WHERE site_id = v_site));
    PERFORM pg_temp.chk('T1e no se registró heartbeat',
        NOT EXISTS (SELECT 1 FROM public.heartbeats WHERE site_id = v_site));
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_site uuid; v_res jsonb;
BEGIN
    RAISE NOTICE '--- T2: guardia de la RPC sin ayuda del trigger ---';
    -- Simula un caller que desconecta SIN revocar (el trigger se desactiva a
    -- propósito): la segunda capa de defensa debe rechazar igualmente.
    v_owner := pg_temp.seed_org(10);
    v_site  := pg_temp.seed_site(v_owner, 't2.test', 'active');
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t2', 'issued', now() - interval '1 minute');

    ALTER TABLE public.sites DISABLE TRIGGER trg_revoke_linking_tokens_on_unpair;
    UPDATE public.sites
       SET status = 'inactive', unpaired_at = now(), unpair_reason = 'manual', updated_at = now()
     WHERE id = v_site;
    ALTER TABLE public.sites ENABLE TRIGGER trg_revoke_linking_tokens_on_unpair;

    PERFORM pg_temp.chk('T2a el token sigue issued (caller que no revocó)',
        (SELECT status FROM public.linking_tokens WHERE token_hash = 'hash-t2') = 'issued');

    v_res := pg_temp.redeem(v_site, 'hash-t2');
    PERFORM pg_temp.chk('T2b la RPC rechaza el primer canje por sí sola',
        v_res->>'status' = 'disconnected', v_res::text);
    PERFORM pg_temp.chk('T2c el site sigue inactivo',
        (SELECT status FROM public.sites WHERE id = v_site) = 'inactive');
    PERFORM pg_temp.chk('T2d no se emitió credencial',
        NOT EXISTS (SELECT 1 FROM public.site_tokens WHERE site_id = v_site));
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_site uuid; v_res jsonb;
BEGIN
    RAISE NOTICE '--- T3: token revocado ---';
    v_owner := pg_temp.seed_org(10);
    v_site  := pg_temp.seed_site(v_owner, 't3.test', 'pending');
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t3', 'revoked');

    v_res := pg_temp.redeem(v_site, 'hash-t3');
    PERFORM pg_temp.chk('T3a el canje de un token revocado se rechaza',
        v_res->>'status' = 'invalid', v_res::text);
    PERFORM pg_temp.chk('T3b el site no se activa',
        (SELECT status FROM public.sites WHERE id = v_site) = 'pending');
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_site uuid; v_first jsonb; v_retry jsonb; v_other jsonb; v_unknown jsonb;
BEGIN
    RAISE NOTICE '--- T4: idempotencia y credenciales por token ---';
    v_owner := pg_temp.seed_org(10);
    v_site  := pg_temp.seed_site(v_owner, 't4.test', 'pending');
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t4a');

    v_first := pg_temp.redeem(v_site, 'hash-t4a');
    PERFORM pg_temp.chk('T4a el primer canje funciona', v_first->>'status' = 'ok', v_first::text);
    PERFORM pg_temp.chk('T4b el token queda consumido',
        (SELECT status FROM public.linking_tokens WHERE token_hash = 'hash-t4a') = 'redeemed');

    v_retry := pg_temp.redeem(v_site, 'hash-t4a');
    PERFORM pg_temp.chk('T4c el reintento devuelve la MISMA credencial',
        v_retry->>'status' = 'ok' AND v_retry->>'token' = v_first->>'token', v_retry::text);
    PERFORM pg_temp.chk('T4d el reintento se marca como is_retry',
        (v_retry->>'is_retry')::boolean IS TRUE);
    PERFORM pg_temp.chk('T4e el reintento NO duplica credencial',
        (SELECT count(*) FROM public.site_tokens WHERE site_id = v_site) = 1,
        (SELECT count(*)::text FROM public.site_tokens WHERE site_id = v_site));

    -- Un hash desconocido nunca recupera la credencial del site.
    v_unknown := pg_temp.redeem(v_site, 'hash-inexistente');
    PERFORM pg_temp.chk('T4f un token desconocido se rechaza',
        v_unknown->>'status' = 'invalid', v_unknown::text);
    PERFORM pg_temp.chk('T4g un token desconocido no crea credencial',
        (SELECT count(*) FROM public.site_tokens WHERE site_id = v_site) = 1);

    -- Otro token válido del mismo site produce OTRA credencial (nunca la de A).
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t4b');
    v_other := pg_temp.redeem(v_site, 'hash-t4b');
    PERFORM pg_temp.chk('T4h otro token emite una credencial DISTINTA',
        v_other->>'status' = 'ok' AND v_other->>'token' <> v_first->>'token', v_other::text);
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_site uuid;
BEGIN
    RAISE NOTICE '--- T5: la desconexión revoca TODOS los tokens pendientes ---';
    v_owner := pg_temp.seed_org(10);
    v_site  := pg_temp.seed_site(v_owner, 't5.test', 'active');
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t5a', 'issued');
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t5b', 'issued');
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t5c', 'issued');
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t5d', 'redeemed');

    UPDATE public.sites
       SET status = 'inactive', unpaired_at = now(), unpair_reason = 'security_breach', updated_at = now()
     WHERE id = v_site;

    PERFORM pg_temp.chk('T5a no queda ningún token issued',
        (SELECT count(*) FROM public.linking_tokens WHERE site_id = v_site AND status = 'issued') = 0,
        (SELECT count(*)::text FROM public.linking_tokens WHERE site_id = v_site AND status = 'issued'));
    PERFORM pg_temp.chk('T5b los tres pendientes quedan revocados',
        (SELECT count(*) FROM public.linking_tokens WHERE site_id = v_site AND status = 'revoked') = 3);
    PERFORM pg_temp.chk('T5c el token ya canjeado no se altera',
        (SELECT status FROM public.linking_tokens WHERE token_hash = 'hash-t5d') = 'redeemed');
    PERFORM pg_temp.chk('T5d se anota el motivo de la revocación',
        (SELECT metadata->>'revoked_reason' FROM public.linking_tokens WHERE token_hash = 'hash-t5a') = 'site_unpaired');
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_site uuid; v_res jsonb;
BEGIN
    RAISE NOTICE '--- T6: re-emparejamiento legítimo tras desconectar ---';
    v_owner := pg_temp.seed_org(10);
    v_site  := pg_temp.seed_site(v_owner, 't6.test', 'active');
    UPDATE public.sites
       SET status = 'inactive', unpaired_at = now() - interval '1 hour', unpair_reason = 'manual'
     WHERE id = v_site;
    -- Token emitido DESPUÉS de la desconexión: es el caso legítimo.
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t6', 'issued', now());

    v_res := pg_temp.redeem(v_site, 'hash-t6');
    PERFORM pg_temp.chk('T6a el re-emparejamiento posterior al unpair funciona',
        v_res->>'status' = 'ok', v_res::text);
    PERFORM pg_temp.chk('T6b el site vuelve a activo y se limpia unpaired_at',
        (SELECT status = 'active' AND unpaired_at IS NULL AND unpair_reason IS NULL
           FROM public.sites WHERE id = v_site));
END
$t$;

-- ═══════════════════ Cuota autoritativa dentro de la transacción ═══════════════════

DO $t$
DECLARE
    v_owner uuid; v_site1 uuid; v_site2 uuid; v_res jsonb;
BEGIN
    RAISE NOTICE '--- T7: NULL no desactiva la cuota ---';
    v_owner := pg_temp.seed_org(1);
    v_site1 := pg_temp.seed_site(v_owner, 't7a.test', 'active');   -- ocupa el único slot
    v_site2 := pg_temp.seed_site(v_owner, 't7b.test', 'pending');
    PERFORM pg_temp.seed_token(v_site2, v_owner, 'hash-t7');

    -- Llamada con la firma de 9 argumentos: _member_ids/_max_domains = NULL.
    v_res := public.redeem_pairing(
        v_site2, 'linking', 'hash-t7', '1.4.0', '6.5', '8.3', NULL, NULL, 600
    );
    PERFORM pg_temp.chk('T7a con parámetros NULL la cuota SIGUE aplicándose',
        v_res->>'status' = 'quota_exceeded', v_res::text);
    PERFORM pg_temp.chk('T7b el site no se activa',
        (SELECT status FROM public.sites WHERE id = v_site2) = 'pending');
    PERFORM pg_temp.chk('T7c no se emitió credencial',
        NOT EXISTS (SELECT 1 FROM public.site_tokens WHERE site_id = v_site2));
    PERFORM pg_temp.chk('T7d el token NO se consume al rechazar por cuota',
        (SELECT status FROM public.linking_tokens WHERE token_hash = 'hash-t7') = 'issued');
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_site1 uuid; v_site2 uuid; v_res jsonb; v_intruder uuid;
BEGIN
    RAISE NOTICE '--- T8: parámetros manipulados no elevan el límite ---';
    v_owner   := pg_temp.seed_org(1);
    v_intruder := pg_temp.seed_org(999);
    v_site1   := pg_temp.seed_site(v_owner, 't8a.test', 'active');
    v_site2   := pg_temp.seed_site(v_owner, 't8b.test', 'pending');
    PERFORM pg_temp.seed_token(v_site2, v_owner, 'hash-t8');

    -- El caller pide límite 9999 y una membresía vacía.
    v_res := public.redeem_pairing(
        v_site2, 'linking', 'hash-t8', '1.4.0', '6.5', '8.3', NULL, NULL, 600,
        ARRAY[]::uuid[], 9999
    );
    PERFORM pg_temp.chk('T8a _max_domains inflado se ignora',
        v_res->>'status' = 'quota_exceeded', v_res::text);
    PERFORM pg_temp.chk('T8b el límite reportado es el REAL de la organización',
        (v_res->>'max_domains')::integer = 1, v_res::text);

    -- Y una membresía ajena tampoco cuela.
    v_res := public.redeem_pairing(
        v_site2, 'linking', 'hash-t8', '1.4.0', '6.5', '8.3', NULL, NULL, 600,
        ARRAY[v_intruder]::uuid[], 999
    );
    PERFORM pg_temp.chk('T8c _member_ids ajeno se ignora',
        v_res->>'status' = 'quota_exceeded', v_res::text);
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_site1 uuid; v_site2 uuid; v_res jsonb;
BEGIN
    RAISE NOTICE '--- T9: por debajo del límite se activa ---';
    v_owner := pg_temp.seed_org(2);
    v_site1 := pg_temp.seed_site(v_owner, 't9a.test', 'active');
    v_site2 := pg_temp.seed_site(v_owner, 't9b.test', 'pending');
    PERFORM pg_temp.seed_token(v_site2, v_owner, 'hash-t9');

    v_res := pg_temp.redeem(v_site2, 'hash-t9');
    PERFORM pg_temp.chk('T9a con hueco disponible el canje activa el site',
        v_res->>'status' = 'ok', v_res::text);
    PERFORM pg_temp.chk('T9b quedan 2 dominios activos',
        (SELECT count(*) FROM public.sites WHERE user_id = v_owner AND status = 'active') = 2);
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_site uuid; v_extra uuid; v_res jsonb;
BEGIN
    RAISE NOTICE '--- T10: sólo los ACTIVOS consumen cuota ---';
    v_owner := pg_temp.seed_org(1);
    -- Un site desconectado y otro pendiente NO deben consumir el slot.
    v_extra := pg_temp.seed_site(v_owner, 't10x.test', 'inactive');
    PERFORM pg_temp.seed_site(v_owner, 't10y.test', 'pending');
    v_site  := pg_temp.seed_site(v_owner, 't10z.test', 'pending');
    PERFORM pg_temp.seed_token(v_site, v_owner, 'hash-t10');

    v_res := pg_temp.redeem(v_site, 'hash-t10');
    PERFORM pg_temp.chk('T10a inactivos y pendientes no consumen cuota',
        v_res->>'status' = 'ok', v_res::text);
    PERFORM pg_temp.chk('T10b ahora hay exactamente 1 activo',
        (SELECT count(*) FROM public.sites WHERE user_id = v_owner AND status = 'active') = 1);
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_site1 uuid; v_site2 uuid; v_res jsonb;
BEGIN
    RAISE NOTICE '--- T11: el modo manual también respeta la cuota ---';
    v_owner := pg_temp.seed_org(1);
    v_site1 := pg_temp.seed_site(v_owner, 't11a.test', 'active');
    v_site2 := pg_temp.seed_site(v_owner, 't11b.test', 'pending');

    v_res := pg_temp.redeem(v_site2, NULL, 'manual');
    PERFORM pg_temp.chk('T11a el emparejamiento manual al límite se rechaza',
        v_res->>'status' = 'quota_exceeded', v_res::text);
    PERFORM pg_temp.chk('T11b el site no se activa',
        (SELECT status FROM public.sites WHERE id = v_site2) = 'pending');
END
$t$;

DO $t$
DECLARE
    v_owner uuid; v_member uuid; v_org uuid; v_site uuid; v_res jsonb;
BEGIN
    RAISE NOTICE '--- T12: la cuota se cuenta por ORGANIZACIÓN, no por usuario ---';
    v_owner  := pg_temp.seed_org(1);
    SELECT organization_id INTO v_org FROM public.profiles WHERE user_id = v_owner;
    -- Segundo miembro de la MISMA organización, sin suscripción propia.
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_member;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_member, v_org);

    PERFORM pg_temp.seed_site(v_owner, 't12a.test', 'active');   -- ocupa el slot de la org
    v_site := pg_temp.seed_site(v_member, 't12b.test', 'pending');
    PERFORM pg_temp.seed_token(v_site, v_member, 'hash-t12');

    v_res := pg_temp.redeem(v_site, 'hash-t12');
    PERFORM pg_temp.chk('T12a el site de otro miembro no puede saltarse el cupo de la org',
        v_res->>'status' = 'quota_exceeded', v_res::text);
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
