-- Privilegios y propiedad en las RPC del ciclo de vida de las alertas.
--
--   (1) `reactivate_domains_on_upgrade`, `schedule_alerts_deletion_for_site` y
--       `restore_scheduled_alerts_for_domain` son SECURITY DEFINER: se revoca
--       EXECUTE a PUBLIC/anon/authenticated. Las edge functions las llaman con
--       service_role, que conserva EXECUTE.
--
--   (2) `schedule_alerts_deletion_for_site` se llama también desde el navegador
--       (src/hooks/useSites.ts, deleteSite, justo antes de borrar el site): se
--       concede a `authenticated` y valida dentro la propiedad con el MISMO
--       criterio que la policy DELETE de sites. Si puedes borrar el dominio,
--       puedes programar el borrado de sus alertas.
--
--   (3) `restore_scheduled_alerts_for_domain` exige `site_id IS NULL`: sólo
--       restaura alertas huérfanas de un site ya borrado (alerts_site_id_fkey es
--       ON DELETE SET NULL). Una alerta de un site vivo NO puede reasignarse.
--
--   (4) Las tres pasan a `search_path = 'public, pg_temp'`.
--
--   No borra datos ni altera tablas; sólo redefine cuerpos de función y ajusta
--   privilegios.

-- ---------------------------------------------------------------------------
-- Helper: ¿puede el llamante gestionar este site?
-- Espejo exacto de la policy "Users and SIEM managers can delete sites in their
-- org", más la rama service_role que ya usa alerts_select.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.caller_can_manage_site(_site_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public, pg_temp'
AS $function$
DECLARE
  v_role  text;
  v_uid   uuid := auth.uid();
  v_owner uuid;
BEGIN
  v_role := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');

  -- Edge functions (service_role) y contextos sin JWT (pg_cron, SQL directo).
  IF v_role = 'service_role' OR (v_role = '' AND v_uid IS NULL) THEN
    RETURN true;
  END IF;

  -- anon, o cualquier JWT sin sujeto.
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT user_id INTO v_owner FROM public.sites WHERE id = _site_id;
  IF v_owner IS NULL THEN
    RETURN false;
  END IF;

  IF v_owner = v_uid THEN
    RETURN true;
  END IF;

  RETURN public.can_manage_siem(v_uid) AND EXISTS (
    SELECT 1
    FROM public.profiles p1, public.profiles p2
    WHERE p1.user_id = v_uid
      AND p2.user_id = v_owner
      AND p1.organization_id = p2.organization_id
      AND p1.organization_id IS NOT NULL
  );
END;
$function$;

ALTER FUNCTION public.caller_can_manage_site(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.caller_can_manage_site(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caller_can_manage_site(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1. schedule_alerts_deletion_for_site — validación de propiedad
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.schedule_alerts_deletion_for_site(p_site_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public, pg_temp'
AS $function$
DECLARE
  affected_count INTEGER;
BEGIN
  IF p_site_id IS NULL THEN
    RAISE EXCEPTION 'site_id is required' USING ERRCODE = '22023';
  END IF;

  IF NOT public.caller_can_manage_site(p_site_id) THEN
    RAISE EXCEPTION 'Not authorized for this site' USING ERRCODE = '42501';
  END IF;

  UPDATE public.alerts
  SET scheduled_deletion_at = NOW() + INTERVAL '2 days'
  WHERE site_id = p_site_id
    AND scheduled_deletion_at IS NULL;

  GET DIAGNOSTICS affected_count = ROW_COUNT;

  INSERT INTO public.system_activity_log (activity_type, description, metadata)
  VALUES (
    'alerts_scheduled_deletion',
    format('Programada eliminación de %s alertas del sitio %s en 2 días', affected_count, p_site_id),
    jsonb_build_object(
      'site_id', p_site_id,
      'alerts_scheduled', affected_count,
      'deletion_date', (NOW() + INTERVAL '2 days')::text,
      'requested_by', auth.uid(),
      'executed_at', NOW()
    )
  );

  RETURN affected_count;
END;
$function$;

ALTER FUNCTION public.schedule_alerts_deletion_for_site(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.schedule_alerts_deletion_for_site(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_alerts_deletion_for_site(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. restore_scheduled_alerts_for_domain — sólo alertas huérfanas
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restore_scheduled_alerts_for_domain(p_domain text, p_new_site_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public, pg_temp'
AS $function$
DECLARE
  restored_count INTEGER;
BEGIN
  IF p_domain IS NULL OR p_new_site_id IS NULL THEN
    RETURN 0;
  END IF;

  UPDATE public.alerts
  SET scheduled_deletion_at = NULL,
      site_id = p_new_site_id
  WHERE domain = p_domain
    -- Sólo alertas huérfanas: su site fue borrado y el FK las dejó a NULL
    -- (alerts_site_id_fkey ON DELETE SET NULL). Una alerta que sigue colgando
    -- de un site vivo NO puede reasignarse.
    AND site_id IS NULL
    AND scheduled_deletion_at IS NOT NULL
    AND scheduled_deletion_at > NOW();

  GET DIAGNOSTICS restored_count = ROW_COUNT;

  IF restored_count > 0 THEN
    INSERT INTO public.system_activity_log (activity_type, description, metadata)
    VALUES (
      'alerts_restored',
      format('Restauradas %s alertas para dominio %s re-registrado', restored_count, p_domain),
      jsonb_build_object(
        'domain', p_domain,
        'new_site_id', p_new_site_id,
        'alerts_restored', restored_count,
        'executed_at', NOW()
      )
    );
  END IF;

  RETURN restored_count;
END;
$function$;

ALTER FUNCTION public.restore_scheduled_alerts_for_domain(text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.restore_scheduled_alerts_for_domain(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_scheduled_alerts_for_domain(text, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. reactivate_domains_on_upgrade — sólo service_role
-- ---------------------------------------------------------------------------
-- El cuerpo no cambia: la validación del límite corresponde a quien la llama con
-- service_role tras leer user_subscriptions.max_domains. No es invocable desde el
-- navegador.
REVOKE ALL ON FUNCTION public.reactivate_domains_on_upgrade(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reactivate_domains_on_upgrade(uuid, integer) TO service_role;

ALTER FUNCTION public.reactivate_domains_on_upgrade(uuid, integer) SET search_path TO 'public, pg_temp';
