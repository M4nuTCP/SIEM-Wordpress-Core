-- El límite de dominios también se comprueba en los CAMBIOS DE MEMBRESÍA.
--
-- ── Diseño ──────────────────────────────────────────────────────────────────
--
--   Mover a una organización a un usuario que YA tiene dominios activos también
--   aumenta los dominios de esa organización. Por eso un trigger en
--   public.profiles se dispara en toda entrada efectiva a una organización
--   (INSERT o UPDATE de organization_id, cualquier caller, cualquier rol, con o
--   sin RLS) y comprueba la cuota REAL de la organización de DESTINO en la misma
--   transacción, con el mismo protocolo de locks que la activación. Si el
--   movimiento la dejaría por encima de su límite, la transacción se aborta con
--   el mismo SQLSTATE SQ001.
--
--   Regla exacta: se rechaza cuando el usuario APORTA carga y el destino se
--   desborda (aporta = tiene al menos un dominio activo). El matiz "aporta
--   carga" es deliberado: una organización puede estar ya por encima de su
--   límite porque el límite ha bajado (eso no desactiva dominios), y en ese
--   estado el administrador tiene que seguir pudiendo dar de alta compañeros sin
--   dominios. Lo que no puede es meter MÁS dominios activos.
--
--   Salida hacia organization_id = NULL (leave-organization, delete-user): NO se
--   vigila a propósito. El usuario pasa a ser su propia unidad de cuota. Bloquear
--   la salida dejaría a las organizaciones sin poder expulsar a nadie, y para
--   volver a entrar en una organización se vuelve a evaluar la cuota.
--
-- ── ORDEN DE LOCKS ÚNICO ────────────────────────────────────────────────────
--
--     1) filas que escribe la propia sentencia (el motor, en exclusiva):
--        public.sites / public.profiles / public.user_subscriptions
--     2) fila de public.linking_tokens                    (FOR UPDATE, sólo la RPC)
--     3) filas de public.profiles de la unidad de cuota   (FOR SHARE)
--     4) advisory de la organización                      (xact, re-entrante)
--     5) filas de public.user_subscriptions de los miembros (FOR SHARE)
--     6) recuento definitivo (sin locks)
--
--   El FOR SHARE sobre los profiles de los MIEMBROS va en el escalón 3, ANTES del
--   advisory. Si fuera después, un escritor de membresía —que sostiene su propia
--   fila de profiles en exclusiva y necesita el advisory— cerraría un ciclo:
--     activación: advisory -> espera profiles(X)   |  membresía: profiles(X) -> espera advisory
--   En el escalón 3 no hay ciclo: quien espera por una fila de profiles todavía no
--   tiene el advisory, así que el escritor de membresía siempre puede avanzar.
--
--   El camino de MEMBRESÍA se salta el escalón 3 (`_lock_member_profiles` =
--   false). Saltarse un escalón está permitido, invertirlo no. Motivo: ya
--   sostiene en exclusiva su propia fila de profiles, y si además pidiera FOR
--   SHARE sobre las filas de los demás miembros, dos altas simultáneas en la
--   misma organización se bloquearían mutuamente (cada una sostiene su fila y
--   pide la del otro). No pierde garantías: TODO escritor de membresía pasa por
--   el trigger y, por tanto, por el advisory.
--
--   Los escritores del LÍMITE no toman el advisory, y por eso el escalón 5 es un
--   FOR SHARE de fila: es lo que serializa un `UPDATE user_subscriptions SET
--   max_domains` concurrente. Ese bloqueo va DESPUÉS del advisory y quien cambia
--   el límite no pide advisory alguno, así que no hay ciclo.
--
--   El trigger de membresía se llama tg_profiles_zz_* a propósito: PostgreSQL
--   dispara los triggers de una misma tabla y evento en orden alfabético, y así
--   corre DESPUÉS de tg_profiles_sync_sites_org (20260702145934), que actualiza
--   filas de public.sites. De ese modo esas filas quedan bloqueadas en el
--   escalón 1, antes del advisory, y no al revés.
--
-- ── Consecuencias para quien cambia la membresía ────────────────────────────
--
--   * approve_join_request: su UPDATE de profiles puede abortar. Se traduce SQ001
--     en un código de negocio ('quota_exceeded') en vez de propagar una excepción
--     que la edge manage-join-request convertiría en un 500 opaco.
--   * create-team-member mueve a un usuario RECIÉN creado, que no tiene dominios:
--     la regla "aporta carga" lo deja pasar siempre.
--   * create-organization mueve al fundador a su organización nueva; el límite
--     sale de su propia fila de user_subscriptions (get_domain_quota cae a ese
--     fallback cuando aún no hay ningún admin en la org).

-- ─────────────── lectura autoritativa: el bloqueo de profiles sube al escalón 3 ───────────────

-- Un parámetro más que la versión anterior. DROP + CREATE en vez de dos
-- sobrecargas para que siga existiendo UNA sola implementación del protocolo: la
-- RPC, el trigger de sites y el trigger de profiles no pueden divergir.
DROP FUNCTION IF EXISTS "public"."domain_quota_authoritative"(uuid);

CREATE OR REPLACE FUNCTION "public"."domain_quota_authoritative"(
    "_owner" uuid,
    "_lock_member_profiles" boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE                       -- VOLATILE a propósito: cada sentencia interna
                               -- toma un snapshot nuevo en READ COMMITTED, así
                               -- que el recuento posterior al lock ve lo que
                               -- commiteó quien iba por delante.
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_members uuid[];
    v_quota   jsonb;
BEGIN
    IF _owner IS NULL THEN
        RETURN NULL;
    END IF;

    IF _lock_member_profiles THEN
        -- Escalón 3a: se congela la MEMBRESÍA DEL PROPIETARIO antes de derivar
        -- la clave del advisory. Sin esto, un cambio de organización concurrente
        -- podría dejarnos serializando sobre la organización equivocada.
        PERFORM 1 FROM public.profiles p WHERE p.user_id = _owner FOR SHARE;

        -- Escalón 3b: y la del resto de la unidad de cuota. Va ANTES del
        -- advisory: quien espera aquí todavía no tiene el advisory, y por eso un
        -- escritor de membresía —que sostiene su fila y espera el advisory—
        -- nunca queda en un ciclo.
        SELECT ARRAY(
            SELECT m.value::uuid
            FROM jsonb_array_elements_text(public.get_domain_quota(_owner)->'member_ids') AS m(value)
        ) INTO v_members;

        IF v_members IS NULL OR array_length(v_members, 1) IS NULL THEN
            v_members := ARRAY[_owner];
        END IF;

        PERFORM 1 FROM public.profiles p
            WHERE p.user_id = ANY(v_members)
            ORDER BY p.user_id
            FOR SHARE;
    END IF;

    -- Escalón 4: advisory de la organización.
    PERFORM public.lock_domain_quota(_owner);

    -- Escalón 5: se congelan las filas que fijan el LÍMITE mientras dure esta
    -- transacción. Es lo único que serializa a quien cambia el límite, que no
    -- toma el advisory. Se releen los miembros ya con el advisory tomado, por si
    -- otra unidad de cuota commiteó un cambio de membresía mientras esperábamos.
    SELECT ARRAY(
        SELECT m.value::uuid
        FROM jsonb_array_elements_text(public.get_domain_quota(_owner)->'member_ids') AS m(value)
    ) INTO v_members;

    IF v_members IS NULL OR array_length(v_members, 1) IS NULL THEN
        v_members := ARRAY[_owner];
    END IF;

    PERFORM 1 FROM public.user_subscriptions us
        WHERE us.user_id = ANY(v_members)
        ORDER BY us.user_id
        FOR SHARE;

    -- Escalón 6: recuento definitivo, ya con el advisory tomado y el límite
    -- congelado.
    v_quota := public.get_domain_quota(_owner);
    RETURN v_quota;
END;
$$;

COMMENT ON FUNCTION "public"."domain_quota_authoritative"(uuid, boolean) IS
'Devuelve la cuota de dominios de la unidad de cuota del usuario respetando el orden de locks único: profiles de los miembros FOR SHARE (escalón 3) -> advisory de la organización (escalón 4) -> user_subscriptions de los miembros FOR SHARE (escalón 5) -> recuento (escalón 6). Es el único protocolo de cuota: lo usan por igual redeem_pairing, el trigger de activación de sites y el trigger de membresía de profiles, de modo que ningún escritor tiene que cooperar. _lock_member_profiles=false lo usa el trigger de membresía, que ya sostiene su propia fila de profiles en exclusiva y provocaría un ciclo si pidiera FOR SHARE sobre las de los demás miembros.';

REVOKE ALL ON FUNCTION "public"."domain_quota_authoritative"(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION "public"."domain_quota_authoritative"(uuid, boolean) TO "service_role";

-- ─────────────────────── frontera de membresía: el trigger ───────────────────────

CREATE OR REPLACE FUNCTION "public"."enforce_domain_quota_on_membership"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_quota    jsonb;
    v_max      integer;
    v_after    integer;
    v_incoming integer;
BEGIN
    IF NEW.user_id IS NULL OR NEW.organization_id IS NULL THEN
        RETURN NULL;
    END IF;

    -- ¿Aporta carga? Un usuario sin dominios activos no puede desbordar nada, y
    -- dejarlo pasar sin más evita bloquear el alta de compañeros en una
    -- organización que ya estuviera por encima de su límite porque el límite ha
    -- bajado. De paso, el caso común —alta de un miembro nuevo— no llega ni a
    -- pedir el advisory.
    SELECT count(*) INTO v_incoming
    FROM public.sites s
    WHERE s.user_id = NEW.user_id AND s.status = 'active';

    IF v_incoming = 0 THEN
        RETURN NULL;
    END IF;

    -- Trigger AFTER: la fila de profiles ya tiene la organización de destino, así
    -- que el recuento es el de DESPUÉS del movimiento.
    v_quota := public.domain_quota_authoritative(NEW.user_id, false);
    v_max   := COALESCE((v_quota->>'max_domains')::integer, 1);
    v_after := COALESCE((v_quota->>'active_domains')::integer, 0);

    IF v_after > v_max THEN
        RAISE EXCEPTION
            'domain_quota_exceeded: incorporar al usuario % dejaría % dominios activos en la organización con un límite de %',
            NEW.user_id, v_after, v_max
            USING ERRCODE = 'SQ001',
                  HINT = 'Se ha alcanzado el límite de dominios configurado para la organización. Libera dominios activos antes de incorporar a este usuario.';
    END IF;

    RETURN NULL; -- AFTER trigger: el valor de retorno se ignora.
END;
$$;

COMMENT ON FUNCTION "public"."enforce_domain_quota_on_membership"() IS
'Frontera autoritativa de la cuota de dominios en los CAMBIOS DE MEMBRESÍA. Se dispara al entrar en una organización -- venga de approve_join_request, de create-team-member, de create-organization, de un UPDATE directo o de SQL manual -- y aborta la transacción con SQLSTATE SQ001 si el usuario aporta dominios activos y el destino quedaría por encima de su límite. Comparte protocolo de locks con la RPC y con el trigger de sites vía domain_quota_authoritative().';

-- Dos triggers porque la cláusula WHEN de un trigger de INSERT no puede
-- referenciar OLD. `UPDATE OF organization_id` evita que cualquier otra
-- escritura sobre profiles (nombre, posición, avatar…) pague ni la evaluación
-- del WHEN.
--
-- El prefijo tg_profiles_zz_ es funcional, no estético: los triggers de una
-- tabla y evento se disparan en orden alfabético y éste TIENE que ir después de
-- tg_profiles_sync_sites_org, que bloquea filas de public.sites (escalón 1).
DROP TRIGGER IF EXISTS "tg_profiles_zz_domain_quota_insert" ON "public"."profiles";
CREATE TRIGGER "tg_profiles_zz_domain_quota_insert"
    AFTER INSERT ON "public"."profiles"
    FOR EACH ROW
    WHEN (NEW."organization_id" IS NOT NULL)
    EXECUTE FUNCTION "public"."enforce_domain_quota_on_membership"();

DROP TRIGGER IF EXISTS "tg_profiles_zz_domain_quota_update" ON "public"."profiles";
CREATE TRIGGER "tg_profiles_zz_domain_quota_update"
    AFTER UPDATE OF "organization_id" ON "public"."profiles"
    FOR EACH ROW
    WHEN (
        NEW."organization_id" IS NOT NULL
        AND NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
    )
    EXECUTE FUNCTION "public"."enforce_domain_quota_on_membership"();

-- ─────────────────────── la aprobación de solicitudes, con código de negocio ───────────────────────

-- Mismo cuerpo que 20260703001305, con un único cambio: el UPDATE de profiles
-- puede abortar por cuota, así que se traduce SQ001 a un código que la edge
-- manage-join-request sabe mapear.
CREATE OR REPLACE FUNCTION public.approve_join_request(p_request_id uuid, p_reviewer uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_request      public.join_requests%ROWTYPE;
  v_reviewer_org uuid;
  v_target_org   uuid;
  jwt_role    text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  active_role text := COALESCE(auth.role()::text, '');
BEGIN
  -- Solo el backend (service_role) puede ejecutar el alta efectiva.
  IF jwt_role <> 'service_role' AND active_role <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  -- El reviewer debe ser admin y tener organización.
  SELECT organization_id INTO v_reviewer_org FROM public.profiles WHERE user_id = p_reviewer;
  IF v_reviewer_org IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'reviewer_no_org');
  END IF;
  IF NOT public.is_admin(p_reviewer) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_admin');
  END IF;

  -- Bloquear la solicitud y validarla.
  SELECT * INTO v_request FROM public.join_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;
  IF v_request.organization_id <> v_reviewer_org THEN
    RETURN jsonb_build_object('ok', false, 'code', 'wrong_org');
  END IF;
  IF v_request.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_pending');
  END IF;

  -- Re-validar que el usuario objetivo SIGUE sin organización (evita pisar una membresía nueva).
  SELECT organization_id INTO v_target_org FROM public.profiles WHERE user_id = v_request.user_id FOR UPDATE;
  IF v_target_org IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_member');
  END IF;

  -- Aplicar: organización + rol de miembro. El alta puede rebotar contra la
  -- frontera de cuota; se devuelve como código de negocio para que el
  -- administrador vea el motivo real y no un error genérico. El bloque EXCEPTION
  -- deshace únicamente lo intentado aquí dentro: la solicitud sigue 'pending' y
  -- se puede reintentar tras liberar dominios.
  BEGIN
    UPDATE public.profiles SET organization_id = v_request.organization_id WHERE user_id = v_request.user_id;
  EXCEPTION WHEN sqlstate 'SQ001' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'quota_exceeded');
  END;
  PERFORM public.set_user_role(v_request.user_id, 'siem_manager'::app_role);

  -- Marcar aprobada.
  UPDATE public.join_requests
     SET status='approved', reviewed_at=now(), reviewed_by=p_reviewer
   WHERE id = p_request_id;

  -- Cancelar las demás solicitudes pendientes del usuario (a cualquier org).
  UPDATE public.join_requests
     SET status='cancelled', reviewed_at=now(), reviewed_by=p_reviewer
   WHERE user_id = v_request.user_id AND status='pending' AND id <> p_request_id;

  RETURN jsonb_build_object('ok', true,
                            'organization_id', v_request.organization_id,
                            'user_id', v_request.user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_join_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_join_request(uuid, uuid) TO service_role;
