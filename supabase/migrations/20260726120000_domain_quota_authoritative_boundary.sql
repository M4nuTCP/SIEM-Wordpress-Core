-- El límite de dominios se comprueba en la propia base de datos.
--
-- ── Diseño ──────────────────────────────────────────────────────────────────
--
--   Un TRIGGER en public.sites se dispara en TODA transición efectiva a 'active'
--   (INSERT o UPDATE, cualquier caller, cualquier rol, con o sin RLS) y comprueba
--   la cuota REAL en la MISMA transacción. Si la transición dejaría a la
--   organización por encima de su límite, la transacción se aborta con SQLSTATE
--   SQ001. Ningún escritor (RPC, panel, edge functions, jobs, SQL manual) tiene
--   que cooperar.
--
--   El protocolo completo vive en domain_quota_authoritative(), que (1) toma el
--   advisory lock de la organización y (2) bloquea con FOR SHARE las filas que
--   DETERMINAN la cuota (profiles de los miembros -> membresía;
--   user_subscriptions de los miembros -> límite). Con eso, un UPDATE de
--   max_domains o un cambio de organización concurrentes se serializan contra la
--   activación por bloqueo de FILA, sin que ese escritor tome el advisory lock.
--
--   ORDEN DE LOCKS ÚNICO (todas las rutas lo respetan; saltarse un escalón está
--   permitido, invertirlo no):
--     1) fila de public.sites                        (FOR UPDATE / la escritura)
--     2) fila de public.linking_tokens               (FOR UPDATE, sólo la RPC)
--     3) fila de profiles del PROPIETARIO            (FOR SHARE)
--     4) advisory de la organización                 (xact, re-entrante)
--     5) profiles + user_subscriptions de los miembros (FOR SHARE)
--   Los escalones 3-5 son exactamente el cuerpo de domain_quota_authoritative(),
--   así que la RPC y el trigger no pueden divergir: hay una sola implementación.
--   redeem_pairing toma la fila del site ANTES del advisory: así coincide con el
--   trigger, que sólo puede tomar el advisory con la fila ya bloqueada por la
--   propia escritura. Con el orden contrario, RPC (advisory->fila) y escritor
--   directo (fila->advisory) formarían un ciclo sobre el mismo site.
--   Límite conocido: una transacción que bloquee en exclusiva la fila de profiles
--   o de user_subscriptions de una organización y DESPUÉS active un site de esa
--   misma organización invertiría 3/5 y 4, y podría provocar un deadlock
--   (detectado y abortado por PostgreSQL, sin corrupción). Las edge functions
--   escriben vía PostgREST, donde cada petición es su propia transacción de una
--   sola sentencia, así que ese camino no se da.
--
--   Aislamiento: el recuento se hace dentro de una función plpgsql VOLATILE, así
--   que cada sentencia interna toma un snapshot NUEVO en READ COMMITTED (el modo
--   en que PostgREST ejecuta RPC y escrituras). Por eso el recuento posterior a
--   la espera del lock ve lo commiteado por el ganador.
--
-- ── Consecuencias para quien activa sites ───────────────────────────────────
--
--   * Un UPDATE de varias filas es una sola sentencia: un solo site por encima de
--     la cuota aborta TODO el lote. check-heartbeat-timeouts reactiva fila a fila
--     por ese motivo.
--   * El UPDATE puede fallar por cuota, así que el caller debe comprobar el error
--     (push-mitigation lo hace y responde con un mensaje accionable).
--   * Los sites demo no están exentos A PROPÓSITO: `is_demo` es una columna que el
--     propio usuario puede escribir.

-- ─────────────────────── clave de organización y advisory lock ───────────────────────

CREATE OR REPLACE FUNCTION "public"."domain_quota_org_key"("_owner" uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    -- Sin organización, el propietario ES su propia unidad de cuota (mismo
    -- criterio que get_domain_quota, que en ese caso sólo cuenta sus sites).
    SELECT COALESCE((SELECT p.organization_id FROM public.profiles p WHERE p.user_id = _owner), _owner);
$$;

COMMENT ON FUNCTION "public"."domain_quota_org_key"(uuid) IS
'Unidad de serialización de la cuota de dominios: la organización del propietario, o el propio propietario si no tiene. Espejo exacto del criterio de get_domain_quota.';

CREATE OR REPLACE FUNCTION "public"."lock_domain_quota"("_owner" uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_key uuid;
BEGIN
    v_key := public.domain_quota_org_key(_owner);
    IF v_key IS NULL THEN
        RETURN NULL;
    END IF;
    -- 64 bits: una colisión entre organizaciones distintas sólo serializaría de
    -- más (el recuento sigue filtrando por la membresía real). Re-entrante: si
    -- la transacción ya lo tiene, esto no espera.
    PERFORM pg_advisory_xact_lock(hashtextextended('siemwp:domain_quota:' || v_key::text, 0));
    RETURN v_key;
END;
$$;

COMMENT ON FUNCTION "public"."lock_domain_quota"(uuid) IS
'Toma el advisory lock transaccional de la cuota de dominios de la organización del propietario (escalón 4 del orden de locks). Re-entrante dentro de la misma transacción.';

-- ─────────────────────── lectura AUTORITATIVA de la cuota ───────────────────────

CREATE OR REPLACE FUNCTION "public"."domain_quota_authoritative"("_owner" uuid)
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

    -- Escalón 3: se congela la MEMBRESÍA DEL PROPIETARIO antes de derivar la
    -- clave del advisory. Sin esto, un cambio de organización concurrente podría
    -- dejarnos serializando sobre la organización equivocada (la clave se
    -- calcula de una lectura que otro puede invalidar justo después).
    PERFORM 1 FROM public.profiles p WHERE p.user_id = _owner FOR SHARE;

    -- Escalón 4: advisory de la organización, que ya no puede cambiar.
    PERFORM public.lock_domain_quota(_owner);

    -- Escalón 5: se congelan el resto de filas que DEFINEN la cuota mientras
    -- dure esta transacción. FOR SHARE (no exclusivo) permite que varias
    -- lecturas coexistan y sólo hace esperar a quien quiera ESCRIBIRLAS (un
    -- cambio de max_domains o de membresía). Así la serialización no depende de
    -- que el escritor coopere.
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

    PERFORM 1 FROM public.user_subscriptions us
        WHERE us.user_id = ANY(v_members)
        ORDER BY us.user_id
        FOR SHARE;

    -- Recuento definitivo: ya con el advisory tomado y las fuentes congeladas.
    v_quota := public.get_domain_quota(_owner);
    RETURN v_quota;
END;
$$;

COMMENT ON FUNCTION "public"."domain_quota_authoritative"(uuid) IS
'Devuelve la cuota de dominios de la organización del propietario tomando ANTES el advisory lock (escalón 4) y bloqueando FOR SHARE las filas de profiles y user_subscriptions que la determinan (escalones 3 y 5). Es el único protocolo de cuota: lo usan por igual redeem_pairing y el trigger de activación, de modo que ningún escritor tiene que cooperar.';

-- ─────────────────────── frontera autoritativa: el trigger ───────────────────────

CREATE OR REPLACE FUNCTION "public"."enforce_domain_quota_on_activation"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_quota  jsonb;
    v_max    integer;
    v_active integer;
BEGIN
    IF NEW.user_id IS NULL THEN
        RETURN NULL;
    END IF;

    v_quota  := public.domain_quota_authoritative(NEW.user_id);
    v_max    := COALESCE((v_quota->>'max_domains')::integer, 1);
    -- AFTER trigger: el recuento YA incluye la fila que acaba de activarse, por
    -- eso la comparación es estricta (> y no >=).
    v_active := COALESCE((v_quota->>'active_domains')::integer, 0);

    IF v_active > v_max THEN
        RAISE EXCEPTION
            'domain_quota_exceeded: la activación del dominio % dejaría % dominios activos con un límite de %',
            NEW.id, v_active, v_max
            USING ERRCODE = 'SQ001',
                  HINT = 'Se ha alcanzado el límite de dominios configurado en esta instalación. Libera un dominio activo antes de activar este.';
    END IF;

    RETURN NULL; -- AFTER trigger: el valor de retorno se ignora.
END;
$$;

COMMENT ON FUNCTION "public"."enforce_domain_quota_on_activation"() IS
'Frontera autoritativa de la cuota de dominios. Se dispara en toda transición efectiva a status=''active'' de public.sites -- venga de redeem_pairing, de un UPDATE directo permitido por RLS, de service_role, de una edge function o de SQL manual -- y aborta la transacción con SQLSTATE SQ001 si la organización quedaría por encima de su límite. Comparte protocolo de locks con la RPC vía domain_quota_authoritative().';

-- Dos triggers en vez de uno: la cláusula WHEN de un trigger de INSERT no puede
-- referenciar OLD, así que la transición "no activo -> activo" se expresa por
-- separado. `UPDATE OF status, user_id` evita que el heartbeat (que sólo escribe
-- last_heartbeat) pague ni la evaluación del WHEN.
DROP TRIGGER IF EXISTS "trg_enforce_domain_quota_insert" ON "public"."sites";
CREATE TRIGGER "trg_enforce_domain_quota_insert"
    AFTER INSERT ON "public"."sites"
    FOR EACH ROW
    WHEN (NEW."status" = 'active')
    EXECUTE FUNCTION "public"."enforce_domain_quota_on_activation"();

DROP TRIGGER IF EXISTS "trg_enforce_domain_quota_update" ON "public"."sites";
CREATE TRIGGER "trg_enforce_domain_quota_update"
    AFTER UPDATE OF "status", "user_id" ON "public"."sites"
    FOR EACH ROW
    WHEN (
        NEW."status" = 'active'
        AND (
            OLD."status" IS DISTINCT FROM 'active'          -- activación
            OR OLD."user_id" IS DISTINCT FROM NEW."user_id" -- traspaso a otra cuota
        )
    )
    EXECUTE FUNCTION "public"."enforce_domain_quota_on_activation"();

-- ─────────────────────── la RPC, alineada con el nuevo orden de locks ───────────────────────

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
    -- OBSOLETOS: se IGNORAN. Permanecen en la firma sólo por compatibilidad con
    -- la llamada de la edge.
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

    -- ESCALÓN 1: la fila del site. Va PRIMERO: el trigger de cuota sólo puede
    -- tomar el advisory con la fila ya bloqueada por la escritura, así que la RPC
    -- debe seguir ese mismo orden o habría ciclo. Además, el propietario queda
    -- leído bajo lock.
    SELECT * INTO v_site FROM public.sites WHERE id = _site_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'site_not_found');
    END IF;

    IF _mode = 'linking' THEN
        IF _token_hash IS NULL THEN
            RETURN jsonb_build_object('status', 'invalid');
        END IF;

        -- ESCALÓN 2: la fila del token, bajo lock: una revocación concurrente no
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

        -- Tampoco el PRIMER canje de un token anterior a la desconexión.
        IF v_is_first
           AND v_site.unpaired_at IS NOT NULL
           AND v_token.issued_at <= v_site.unpaired_at THEN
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

    -- Cuota AUTORITATIVA. Sólo cuando esta operación activaría un dominio
    -- nuevo. Se usa el MISMO protocolo que el trigger (escalones 3-5) para que
    -- este pre-chequeo y la frontera no puedan discrepar: aquí el recuento es
    -- ANTERIOR a la activación, por eso compara con >=, y devuelve un estado
    -- entendible por la edge en vez de abortar con SQ001.
    IF v_site.status <> 'active' THEN
        v_quota       := public.domain_quota_authoritative(v_site.user_id);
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
        -- El consumo DEBE afectar exactamente 1 fila.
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

-- Primitivas internas: sólo service_role puede invocarlas directamente. Supabase
-- concede EXECUTE a anon/authenticated por DEFAULT PRIVILEGES, así que hay que
-- revocárselo EXPLÍCITAMENTE. Los triggers NO comprueban EXECUTE en tiempo de
-- ejecución, así que revocar aquí no desactiva la frontera para un usuario
-- normal: su UPDATE sigue disparando el trigger.
REVOKE ALL ON FUNCTION "public"."domain_quota_org_key"(uuid)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."lock_domain_quota"(uuid)           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."domain_quota_authoritative"(uuid)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION "public"."enforce_domain_quota_on_activation"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION "public"."domain_quota_org_key"(uuid)       TO "service_role";
GRANT EXECUTE ON FUNCTION "public"."lock_domain_quota"(uuid)          TO "service_role";
GRANT EXECUTE ON FUNCTION "public"."domain_quota_authoritative"(uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) TO "service_role";

COMMENT ON FUNCTION "public"."redeem_pairing"(
    uuid, text, text, text, text, text, text, text, integer, uuid[], integer
) IS
'Canje de emparejamiento atómico e idempotente para pair-plugin (linking/manual/bulk). Crea o recupera de forma determinista la credencial del sitio, activa el sitio, registra heartbeat y consume el linking token en una sola transacción. Orden de locks: fila de sites -> fila de linking_tokens -> profiles del propietario FOR SHARE -> advisory(organización) -> profiles/user_subscriptions de los miembros FOR SHARE. El token se bloquea con FOR UPDATE, su consumo debe afectar 1 fila y ni el reintento ni el PRIMER canje pueden reactivar un site desconectado. El pre-chequeo de cuota usa domain_quota_authoritative() -> status quota_exceeded, y la frontera real es el trigger trg_enforce_domain_quota_* sobre public.sites, que cubre también a los escritores que no pasan por aquí. _member_ids/_max_domains están OBSOLETOS y se ignoran. Sólo service_role.';
