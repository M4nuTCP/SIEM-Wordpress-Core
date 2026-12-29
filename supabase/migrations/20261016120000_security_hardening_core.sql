-- Privilegios mínimos para los clientes (anon/authenticated) de la API REST.
--
--   1. public.sites: un trigger BEFORE UPDATE que, salvo service_role / conexión
--      sin JWT, solo deja tocar las columnas que el panel escribe de verdad
--      (DomainSettings, onboarding y re-emparejamiento manual: name, client,
--      contact_email, avatar_url, description, heartbeat_timeout_hours, tags,
--      environment, domain mientras el site no está activo, y status -> 'pending'
--      junto con pair_code / last_heartbeat).
--   2. schedule_alerts_deletion_for_site guarda la organización dueña en
--      alerts.orphan_organization_id y restore_scheduled_alerts_for_domain exige
--      que la organización del site nuevo coincida. Las alertas sin esa marca no
--      se restauran.
--   3. Funciones SECURITY DEFINER sin uso desde el navegador: REVOKE a
--      anon/authenticated (batch_upsert_ip_reputation,
--      mark_inactive_domains_by_heartbeat, cleanup_*, get_capacity_metrics).
--      mark_all_notifications_read usa auth.uid() en lugar del parámetro.
--      get_capacity_metrics se sirve desde admin-data (service_role).
--   4. email_verifications: tabla sin uso; queda solo para service_role.
--   5. site_tokens: sin política de SELECT para authenticated.
--   6. Storage: subir al bucket public-assets exige is_platform_admin y el listado
--      del bucket avatars se limita a la carpeta propia (las URLs públicas de los
--      objetos no cambian).
--
-- Todas las Edge Functions escriben con service_role y no se ven afectadas. Los
-- crons de pg_cron corren como postgres (owner), tampoco.

-- ---------------------------------------------------------------------------
-- 0. Helper: ¿la escritura viene de un cliente (anon/authenticated vía
--    PostgREST) o de service_role / conexión directa?
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.request_is_privileged()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_claims text := nullif(current_setting('request.jwt.claims', true), '');
  v_role   text := '';
BEGIN
  IF v_claims IS NOT NULL THEN
    BEGIN
      v_role := coalesce(v_claims::jsonb ->> 'role', '');
    EXCEPTION WHEN others THEN
      v_role := '';
    END;
  END IF;
  IF v_role = '' THEN
    v_role := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), '');
  END IF;
  -- service_role, o ninguna petición PostgREST (SQL directo, pg_cron, triggers
  -- lanzados por el propio servidor).
  RETURN v_role = 'service_role' OR (v_role = '' AND auth.uid() IS NULL);
END;
$function$;

REVOKE ALL ON FUNCTION public.request_is_privileged() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_is_privileged() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1. Columnas de public.sites que un cliente no puede tocar
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_sites_client_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF public.request_is_privileged() THEN
    RETURN NEW;
  END IF;

  -- Identidad, tenancy y credenciales: nunca desde el cliente.
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.api_key IS DISTINCT FROM OLD.api_key
    OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
    OR NEW.signing_secret_revoked_at IS DISTINCT FROM OLD.signing_secret_revoked_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'Direct updates to protected site fields are not allowed'
      USING ERRCODE = '42501';
  END IF;

  -- Telemetría que solo escriben heartbeat / pairing / cron con service_role.
  IF NEW.plugin_version IS DISTINCT FROM OLD.plugin_version
    OR NEW.consecutive_failures IS DISTINCT FROM OLD.consecutive_failures
    OR NEW.mock_heartbeat_status IS DISTINCT FROM OLD.mock_heartbeat_status
    OR NEW.health_warnings IS DISTINCT FROM OLD.health_warnings
    OR NEW.health_warnings_updated_at IS DISTINCT FROM OLD.health_warnings_updated_at
    OR NEW.last_sync_at IS DISTINCT FROM OLD.last_sync_at
    OR NEW.last_sync_error IS DISTINCT FROM OLD.last_sync_error
    OR NEW.unpair_reason IS DISTINCT FROM OLD.unpair_reason
    OR NEW.unpaired_at IS DISTINCT FROM OLD.unpaired_at
    OR NEW.inactive_reason IS DISTINCT FROM OLD.inactive_reason
  THEN
    RAISE EXCEPTION 'Direct updates to site telemetry fields are not allowed'
      USING ERRCODE = '42501';
  END IF;

  -- Estado: el cliente solo puede volver a 'pending' (re-emparejamiento manual,
  -- useSites.reactivateDomain). Activar o desactivar es cosa de redeem_pairing,
  -- heartbeat, disconnect-site y los crons.
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'Site status can only be reset to pending from the client'
      USING ERRCODE = '42501';
  END IF;

  -- pair_code y last_heartbeat solo cambian junto con la vuelta a 'pending'.
  IF (NEW.pair_code IS DISTINCT FROM OLD.pair_code
      OR NEW.last_heartbeat IS DISTINCT FROM OLD.last_heartbeat)
    AND NEW.status <> 'pending'
  THEN
    RAISE EXCEPTION 'pair_code and last_heartbeat can only change while re-pairing'
      USING ERRCODE = '42501';
  END IF;

  -- Dominio: editable mientras el site no está emparejado (onboarding). Una vez
  -- activo, cambiarlo haría que Core enviase el token del canal a otro host.
  IF NEW.domain IS DISTINCT FROM OLD.domain AND OLD.status = 'active' THEN
    RAISE EXCEPTION 'The domain of an active site cannot be changed from the client'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.guard_sites_client_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_sites_client_update ON public.sites;
CREATE TRIGGER guard_sites_client_update
  BEFORE UPDATE ON public.sites
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_sites_client_update();

COMMENT ON TRIGGER guard_sites_client_update ON public.sites IS
  'Desde el cliente solo se pueden editar los campos descriptivos del site; tenancy, credenciales, telemetría y estado los escriben las Edge Functions con service_role.';

-- ---------------------------------------------------------------------------
-- 2. Restauración de alertas huérfanas acotada a la organización dueña
-- ---------------------------------------------------------------------------
ALTER TABLE public.alerts
  ADD COLUMN IF NOT EXISTS orphan_organization_id uuid;

COMMENT ON COLUMN public.alerts.orphan_organization_id IS
  'Organización dueña del site en el momento de programar el borrado (schedule_alerts_deletion_for_site). restore_scheduled_alerts_for_domain solo devuelve las alertas a un site de esa misma organización.';

CREATE OR REPLACE FUNCTION public.schedule_alerts_deletion_for_site(p_site_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  affected_count INTEGER;
  v_org uuid;
BEGIN
  IF p_site_id IS NULL THEN
    RAISE EXCEPTION 'site_id is required' USING ERRCODE = '22023';
  END IF;

  IF NOT public.caller_can_manage_site(p_site_id) THEN
    RAISE EXCEPTION 'Not authorized for this site' USING ERRCODE = '42501';
  END IF;

  -- Organización dueña: la columna desnormalizada del site o, si falta, la del
  -- perfil del propietario.
  SELECT coalesce(s.organization_id, p.organization_id)
    INTO v_org
  FROM public.sites s
  LEFT JOIN public.profiles p ON p.user_id = s.user_id
  WHERE s.id = p_site_id;

  UPDATE public.alerts
  SET scheduled_deletion_at = NOW() + INTERVAL '2 days',
      orphan_organization_id = v_org
  WHERE site_id = p_site_id
    AND scheduled_deletion_at IS NULL;

  GET DIAGNOSTICS affected_count = ROW_COUNT;

  INSERT INTO public.system_activity_log (activity_type, description, metadata)
  VALUES (
    'alerts_scheduled_deletion',
    format('Programada eliminación de %s alertas del sitio %s en 2 días', affected_count, p_site_id),
    jsonb_build_object(
      'site_id', p_site_id,
      'organization_id', v_org,
      'alerts_scheduled', affected_count,
      'deletion_date', (NOW() + INTERVAL '2 days')::text,
      'requested_by', auth.uid(),
      'executed_at', NOW()
    )
  );

  RETURN affected_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.restore_scheduled_alerts_for_domain(p_domain text, p_new_site_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  restored_count INTEGER;
  v_new_org uuid;
BEGIN
  IF p_domain IS NULL OR p_new_site_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT coalesce(s.organization_id, p.organization_id)
    INTO v_new_org
  FROM public.sites s
  LEFT JOIN public.profiles p ON p.user_id = s.user_id
  WHERE s.id = p_new_site_id;

  IF v_new_org IS NULL THEN
    RETURN 0;
  END IF;

  UPDATE public.alerts
  SET scheduled_deletion_at = NULL,
      site_id = p_new_site_id,
      orphan_organization_id = NULL
  WHERE domain = p_domain
    -- Sólo alertas huérfanas (su site fue borrado; el FK las dejó a NULL)…
    AND site_id IS NULL
    AND scheduled_deletion_at IS NOT NULL
    AND scheduled_deletion_at > NOW()
    -- …y sólo si vuelven a la misma organización que las perdió. Las alertas
    -- programadas antes de esta migración no llevan la marca y no se restauran.
    AND orphan_organization_id IS NOT NULL
    AND orphan_organization_id = v_new_org;

  GET DIAGNOSTICS restored_count = ROW_COUNT;

  IF restored_count > 0 THEN
    INSERT INTO public.system_activity_log (activity_type, description, metadata)
    VALUES (
      'alerts_restored',
      format('Restauradas %s alertas para dominio %s re-registrado', restored_count, p_domain),
      jsonb_build_object(
        'domain', p_domain,
        'new_site_id', p_new_site_id,
        'organization_id', v_new_org,
        'alerts_restored', restored_count,
        'executed_at', NOW()
      )
    );
  END IF;

  RETURN restored_count;
END;
$function$;

-- Los grants de ambas funciones no cambian (schedule: authenticated+service_role;
-- restore: solo service_role, ver 20260806161451).

-- ---------------------------------------------------------------------------
-- 3. SECURITY DEFINER sin uso desde el navegador
-- ---------------------------------------------------------------------------
-- Solo las llama batch-ip-reputation / los crons (postgres) / admin-data.
REVOKE ALL ON FUNCTION public.batch_upsert_ip_reputation(uuid, text, integer, uuid[], text[], text[], integer, integer, integer, integer, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.batch_upsert_ip_reputation(uuid, text, integer, uuid[], text[], text[], integer, integer, integer, integer, timestamptz, timestamptz) TO service_role;

REVOKE ALL ON FUNCTION public.mark_inactive_domains_by_heartbeat() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_inactive_domains_by_heartbeat() TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_old_heartbeats() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_old_audit_logs() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_scheduled_alert_deletions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_expired_pilot_sessions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_ip_reputation_stale() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_old_system_activity_log() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_expired_dedup_cache() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_heartbeats() TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_old_audit_logs() TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_scheduled_alert_deletions() TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_pilot_sessions() TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_ip_reputation_stale() TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_old_system_activity_log() TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_dedup_cache() TO service_role;

-- Métricas globales de la plataforma: el panel admin las pide a través de
-- admin-data (service_role) y capacity-alert-monitor también usa service_role.
REVOKE ALL ON FUNCTION public.get_capacity_metrics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_capacity_metrics() TO service_role;

-- mark_all_notifications_read: la firma se mantiene (useNotifications.ts la
-- llama con _user_id) pero solo actúa sobre el usuario autenticado. service_role
-- puede seguir pasando un _user_id explícito.
CREATE OR REPLACE FUNCTION public.mark_all_notifications_read(_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  updated_count INTEGER;
  v_target uuid;
BEGIN
  IF public.request_is_privileged() THEN
    v_target := _user_id;
  ELSE
    v_target := auth.uid();
  END IF;

  IF v_target IS NULL THEN
    RETURN 0;
  END IF;

  UPDATE public.user_notifications
  SET is_read = true
  WHERE user_id = v_target
    AND is_read = false;

  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_all_notifications_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_all_notifications_read(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. email_verifications (sin uso) solo para service_role
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Anyone can create verification codes" ON public.email_verifications;
DROP POLICY IF EXISTS "Anyone can update verification status" ON public.email_verifications;
DROP POLICY IF EXISTS "Anyone can verify email codes" ON public.email_verifications;
DROP POLICY IF EXISTS "email_verifications_service_role_only" ON public.email_verifications;
CREATE POLICY "email_verifications_service_role_only" ON public.email_verifications
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- 5. El token del canal plugin no se lee desde el navegador
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can view tokens for their sites" ON public.site_tokens;
-- Queda únicamente "Service role can manage tokens" (ALL TO service_role).

-- ---------------------------------------------------------------------------
-- 6. Storage
-- ---------------------------------------------------------------------------
-- Subidas al bucket público: solo administradores de la plataforma.
DROP POLICY IF EXISTS "Admins can upload to public assets" ON storage.objects;
CREATE POLICY "Admins can upload to public assets" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'public-assets'
    AND public.is_platform_admin((SELECT auth.uid()))
  );

-- Listado de avatars: cada usuario ve su carpeta (<uid>/…) y las de sus sites
-- (sites/<uid>/…). Las URLs públicas de los objetos no dependen de esta política.
DROP POLICY IF EXISTS "Avatar images are publicly accessible" ON storage.objects;
DROP POLICY IF EXISTS "Site avatars are publicly accessible" ON storage.objects;
DROP POLICY IF EXISTS "Users can read their own avatars" ON storage.objects;
CREATE POLICY "Users can read their own avatars" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR (
        (storage.foldername(name))[1] = 'sites'
        AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
      )
    )
  );
