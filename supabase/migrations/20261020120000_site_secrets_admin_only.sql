-- =============================================================================
-- api_key y pair_code de public.sites: solo los admins de la organización.
--
-- Con el api_key se firman las peticiones Core <-> plugin y con el pair_code se
-- empareja un WordPress con el dominio.
--
-- 1. Privilegios por columna: anon y authenticated pueden leer y escribir todas
--    las columnas de sites MENOS api_key y pair_code. Postgres no permite quitar
--    una columna a un privilegio de tabla, así que se revoca el de tabla y se
--    concede columna a columna (grant_sites_client_columns()).
--    OJO: una columna nueva en sites NO queda visible para el panel hasta que la
--    migración que la añade ejecute `SELECT public.grant_sites_client_columns();`
--    (tests/siteSecretsColumns.test.mjs lo comprueba).
-- 2. get_site_secrets(site_id): devuelve api_key y pair_code solo al fundador o a
--    un usuario con rol admin de la organización del sitio (con 2FA si la tiene).
-- 3. reset_site_pairing(site_id): sustituye al update directo del panel en la
--    reactivación manual; genera el pair_code en el servidor (antes lo elegía el
--    navegador) y lo devuelve, también solo a admins.
-- service_role (Edge Functions de emparejamiento, latido, firmas) no cambia.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.grant_sites_client_columns()
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum)
    INTO v_cols
    FROM pg_attribute
   WHERE attrelid = 'public.sites'::regclass
     AND attnum > 0
     AND NOT attisdropped
     AND attname NOT IN ('api_key', 'pair_code');

  EXECUTE 'REVOKE SELECT, INSERT, UPDATE, REFERENCES ON public.sites FROM anon, authenticated';
  EXECUTE 'REVOKE SELECT (api_key, pair_code), INSERT (api_key, pair_code), UPDATE (api_key, pair_code), REFERENCES (api_key, pair_code) ON public.sites FROM anon, authenticated';
  EXECUTE format('GRANT SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s), REFERENCES (%1$s) ON public.sites TO anon, authenticated', v_cols);
END;
$function$;

REVOKE ALL ON FUNCTION public.grant_sites_client_columns() FROM PUBLIC, anon, authenticated;

SELECT public.grant_sites_client_columns();

-- ---------------------------------------------------------------------------
-- ¿Puede el usuario actual ver los secretos de este sitio?
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_read_site_secrets(p_site_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT auth.uid() IS NOT NULL
     AND public.session_mfa_satisfied()
     AND EXISTS (
       SELECT 1
         FROM public.sites s
         JOIN public.profiles me ON me.user_id = auth.uid()
         JOIN public.organizations o ON o.id = me.organization_id
        WHERE s.id = p_site_id
          AND s.organization_id = me.organization_id
          AND (
            o.founder_user_id = auth.uid()
            OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = auth.uid() AND r.role = 'admin')
          )
     );
$function$;

REVOKE ALL ON FUNCTION public.can_read_site_secrets(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_site_secrets(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Lectura bajo demanda (copiar el pair_code en el panel).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_site_secrets(p_site_id uuid)
RETURNS TABLE (api_key text, pair_code text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT public.can_read_site_secrets(p_site_id) THEN
    RAISE EXCEPTION 'Only organization admins can read the site credentials'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT s.api_key::text, s.pair_code::text FROM public.sites s WHERE s.id = p_site_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_site_secrets(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_site_secrets(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Reactivación manual: nuevo pair_code, estado 'pending' y sin último latido.
-- guard_sites_client_update sigue aplicando (solo permite pair_code con pending).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reset_site_pairing(p_site_id uuid)
RETURNS TABLE (id uuid, pair_code text, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT public.can_read_site_secrets(p_site_id) THEN
    RAISE EXCEPTION 'Only organization admins can reset the pairing of a site'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    UPDATE public.sites s
       SET pair_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
           status = 'pending',
           last_heartbeat = NULL
     WHERE s.id = p_site_id
    RETURNING s.id, s.pair_code::text, s.status::text;
END;
$function$;

REVOKE ALL ON FUNCTION public.reset_site_pairing(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_site_pairing(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- get_visible_sites(): listado de dominios del panel. SECURITY DEFINER con el
-- mismo filtro que las políticas de sites (sites_select + mfa_aal2_if_enrolled);
-- devuelve el tipo de la tabla con api_key y pair_code vacíos.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_visible_sites()
RETURNS SETOF public.sites
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_populate_record(s, jsonb_build_object('api_key', '', 'pair_code', ''))
    FROM public.sites s
   WHERE auth.uid() IS NOT NULL
     AND public.session_mfa_satisfied()
     AND (
       s.user_id = auth.uid()
       OR (s.organization_id IS NOT NULL AND s.organization_id = public.current_user_org_id())
     )
   ORDER BY s.created_at DESC;
$function$;

REVOKE ALL ON FUNCTION public.get_visible_sites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_visible_sites() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
