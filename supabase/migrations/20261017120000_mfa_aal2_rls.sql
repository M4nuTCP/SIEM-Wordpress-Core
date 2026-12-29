-- El 2FA de cuenta también se exige en la API REST.
--
-- Patrón oficial de Supabase MFA: política RESTRICTIVE que exige aal2 SOLO a
-- quien tiene un factor verificado. Un usuario sin 2FA sigue en aal1 y no se ve
-- afectado. service_role (Edge Functions, cron) se salta RLS como siempre.
--
-- Las funciones SECURITY DEFINER que el cliente llama por RPC se saltan RLS
-- (el owner tiene BYPASSRLS), así que las que devuelven o modifican datos del
-- panel llevan además una comprobación explícita al principio.
--
-- Excepción deliberada: en AAL1 el usuario puede leer SU fila de profiles y de
-- user_roles. AuthProvider las carga antes de mostrar la pantalla del código y
-- el idioma del perfil se aplica ya en esa pantalla. Escribir sigue exigiendo aal2.

-- ---------------------------------------------------------------------------
-- 1. Helpers
-- ---------------------------------------------------------------------------

-- true si la petición cumple el 2FA: sesión aal2, o el usuario no tiene ningún
-- factor verificado, o no hay usuario (anon / service_role: RLS decide aparte).
-- SECURITY DEFINER porque authenticated no puede leer auth.mfa_factors.
CREATE OR REPLACE FUNCTION public.session_mfa_satisfied()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      OR auth.uid() IS NULL
      OR NOT EXISTS (
        SELECT 1
        FROM auth.mfa_factors f
        WHERE f.user_id = auth.uid()
          AND f.status = 'verified'
      );
$$;

REVOKE ALL ON FUNCTION public.session_mfa_satisfied() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.session_mfa_satisfied() TO authenticated, service_role;

COMMENT ON FUNCTION public.session_mfa_satisfied() IS
  'false solo si el usuario tiene un factor MFA verificado y el JWT no es aal2.';

-- Para las RPC plpgsql: corta con 42501 y un mensaje que el panel puede reconocer.
CREATE OR REPLACE FUNCTION public.assert_session_mfa_satisfied()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.session_mfa_satisfied() THEN
    RAISE EXCEPTION 'mfa_required' USING ERRCODE = '42501',
      HINT = 'This account has two-factor authentication: verify the TOTP code (aal2) first.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_session_mfa_satisfied() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assert_session_mfa_satisfied() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Políticas restrictivas por tabla
-- ---------------------------------------------------------------------------
-- Lista explícita (no un bucle sobre el catálogo) para que la revisión vea qué
-- se protege. Fuera de la lista quedan: tablas sin acceso de authenticated
-- (audit_*, billing_operations, admin_panel_mfa, site_request_rules, …), las de
-- solo service_role (site_tokens, email_verifications, encrypted_data, …) y los
-- catálogos públicos del producto (system_configurations, pricing_tiers,
-- tier_domain_pricing, membership_tiers, tutorial_videos, update_announcements,
-- roadmap_items, terms_acceptances, support_settings).
-- Una tabla nueva con datos de cliente debe añadirse aquí.
DO $$
DECLARE
  t text;
  protected_tables text[] := ARRAY[
    'alert_correlations', 'alert_dedup_cache', 'alert_read_state', 'alert_silences',
    'alerts', 'announcement_dismissals', 'api_keys', 'api_usage_logs', 'backup_jobs',
    'blocked_ips', 'bulk_pairing_attempts', 'bulk_pairing_batches',
    'capacity_alert_state', 'delegated_login_tokens', 'domain_templates', 'heartbeats',
    'ip_reputation', 'join_requests', 'linking_tokens', 'manual_alert_group_members',
    'manual_alert_groups', 'mitigation_logs', 'notification_rules',
    'organization_settings', 'organization_whitelist_policies', 'organizations',
    'pilot_companies', 'platform_admins', 'polar_webhook_logs', 'report_automations',
    'report_delivery_log', 'report_history', 'report_templates',
    'scheduled_plan_changes', 'scheduled_reports', 'security_audit_log',
    'security_events', 'siem_credentials', 'site_auto_update_config',
    'site_configurations', 'site_connection_checks', 'site_disconnections', 'site_info',
    'site_update_exclusions', 'sites', 'smtp_accounts', 'stripe_webhook_logs',
    'support_close_requests', 'support_conversations', 'support_messages',
    'system_activity_log', 'token_audit', 'tutorial_video_views', 'user_feedback',
    'user_notifications', 'user_sessions', 'user_subscriptions', 'siemwp_blacklist',
    'wordpress_alerts'
  ];
BEGIN
  FOREACH t IN ARRAY protected_tables LOOP
    -- Una tabla que no exista (entorno a medio migrar) no debe tumbar la migración.
    IF to_regclass(format('public.%I', t)) IS NULL THEN
      RAISE NOTICE 'mfa_aal2: table public.% not found, skipped', t;
      CONTINUE;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'mfa_aal2_if_enrolled', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING ((SELECT public.session_mfa_satisfied())) '
      'WITH CHECK ((SELECT public.session_mfa_satisfied()))',
      'mfa_aal2_if_enrolled', t
    );
  END LOOP;
END $$;

-- profiles y user_roles: lectura de la propia fila permitida en aal1; el resto
-- (filas de compañeros, escrituras) exige aal2 si hay factor.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles', 'user_roles'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'mfa_aal2_if_enrolled_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'mfa_aal2_if_enrolled_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'mfa_aal2_if_enrolled_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'mfa_aal2_if_enrolled_delete', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated '
      'USING ((SELECT public.session_mfa_satisfied()) OR user_id = (SELECT auth.uid()))',
      'mfa_aal2_if_enrolled_select', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated '
      'WITH CHECK ((SELECT public.session_mfa_satisfied()))',
      'mfa_aal2_if_enrolled_insert', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated '
      'USING ((SELECT public.session_mfa_satisfied())) '
      'WITH CHECK ((SELECT public.session_mfa_satisfied()))',
      'mfa_aal2_if_enrolled_update', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated '
      'USING ((SELECT public.session_mfa_satisfied()))',
      'mfa_aal2_if_enrolled_delete', t
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. RPC SECURITY DEFINER que devuelven o cambian datos del panel
-- ---------------------------------------------------------------------------
-- Los cuerpos no cambian salvo la comprobación de MFA añadida al principio.
-- Las funciones-predicado que usan
-- las propias políticas (current_user_org_id, is_admin, current_user_can_*, …)
-- no se tocan: solo devuelven booleanos/ids y las tablas ya están protegidas.

CREATE OR REPLACE FUNCTION public.get_siem_alert_metrics(p_site_id uuid DEFAULT NULL::uuid, p_site_ids uuid[] DEFAULT NULL::uuid[], p_excluded_event_types text[] DEFAULT ARRAY[]::text[])
 RETURNS TABLE(total_alerts integer, critical_alerts integer, high_alerts integer, medium_alerts integer, low_alerts integer, info_alerts integer, open_alerts integer, resolved_alerts integer, alerts_last_24h integer, total_groups integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_site_ids uuid[];
BEGIN
  PERFORM public.assert_session_mfa_satisfied();
  -- Misma visibilidad que la policy sites_select (míos OR misma organización);
  -- al ser SECURITY DEFINER hay que replicarla explícitamente.
  SELECT array_agg(s.id)
  INTO v_site_ids
  FROM public.sites s
  WHERE (
      s.user_id = auth.uid()
      OR (s.organization_id IS NOT NULL AND s.organization_id = public.current_user_org_id())
    )
    AND (p_site_id IS NULL OR s.id = p_site_id)
    AND (p_site_ids IS NULL OR s.id = ANY(p_site_ids));

  IF coalesce(array_length(v_site_ids, 1), 0) = 0 THEN
    RETURN QUERY SELECT 0, 0, 0, 0, 0, 0, 0, 0, 0, 0;
    RETURN;
  END IF;

  RETURN QUERY
  WITH visible_alerts AS MATERIALIZED (
    SELECT a.severity, a.status, a.occurred_at
    FROM public.alerts a
    WHERE a.site_id = ANY(v_site_ids)
      AND (
        coalesce(array_length(p_excluded_event_types, 1), 0) = 0
        OR a.event_type <> ALL(p_excluded_event_types)
      )
      AND (a.severity <> 'info' OR a.event_type = 'auto_ip_block')
  )
  SELECT
    count(*)::integer AS total_alerts,
    count(*) FILTER (WHERE severity = 'critical')::integer AS critical_alerts,
    count(*) FILTER (WHERE severity = 'high')::integer AS high_alerts,
    count(*) FILTER (WHERE severity = 'medium')::integer AS medium_alerts,
    count(*) FILTER (WHERE severity = 'low')::integer AS low_alerts,
    count(*) FILTER (WHERE severity = 'info')::integer AS info_alerts,
    count(*) FILTER (WHERE status IN ('open', 'acknowledged'))::integer AS open_alerts,
    count(*) FILTER (WHERE status = 'resolved')::integer AS resolved_alerts,
    count(*) FILTER (WHERE occurred_at >= now() - interval '24 hours')::integer AS alerts_last_24h,
    (
      SELECT count(*)::integer
      FROM public.manual_alert_groups mag
      WHERE mag.site_id = ANY(v_site_ids)
    ) AS total_groups
  FROM visible_alerts;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_siem_alerts_page(p_site_id uuid DEFAULT NULL::uuid, p_site_ids uuid[] DEFAULT NULL::uuid[], p_excluded_event_types text[] DEFAULT NULL::text[], p_severity text[] DEFAULT NULL::text[], p_event_type text[] DEFAULT NULL::text[], p_status text[] DEFAULT NULL::text[], p_domain text[] DEFAULT NULL::text[], p_search text DEFAULT NULL::text, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_country text[] DEFAULT NULL::text[], p_retention_cutoff timestamp with time zone DEFAULT NULL::timestamp with time zone, p_info_separation boolean DEFAULT true, p_exclude_grouped boolean DEFAULT true, p_read boolean DEFAULT NULL::boolean, p_limit integer DEFAULT 500, p_offset integer DEFAULT 0)
 RETURNS TABLE(alert jsonb, read_at timestamp with time zone, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_site_ids uuid[];
BEGIN
  PERFORM public.assert_session_mfa_satisfied();
  -- Misma visibilidad que la policy sites_select (míos OR misma organización);
  -- al ser SECURITY DEFINER hay que replicarla explícitamente.
  SELECT array_agg(s.id)
  INTO v_site_ids
  FROM public.sites s
  WHERE (
      s.user_id = auth.uid()
      OR (s.organization_id IS NOT NULL AND s.organization_id = public.current_user_org_id())
    )
    AND (p_site_id IS NULL OR s.id = p_site_id)
    AND (p_site_ids IS NULL OR s.id = ANY(p_site_ids));

  IF coalesce(array_length(v_site_ids, 1), 0) = 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH filtered AS (
    SELECT a.*, r.read_at AS user_read_at
    FROM public.alerts a
    LEFT JOIN public.alert_read_state r
      ON r.alert_event_uuid = a.event_uuid
     AND r.user_id = auth.uid()
    WHERE a.site_id = ANY (v_site_ids)
      AND (p_retention_cutoff IS NULL OR a.occurred_at >= p_retention_cutoff)
      AND (
        coalesce(array_length(p_excluded_event_types, 1), 0) = 0
        OR a.event_type <> ALL (p_excluded_event_types)
      )
      AND (NOT p_info_separation OR a.severity <> 'info' OR a.event_type = 'auto_ip_block')
      AND (p_severity IS NULL OR a.severity = ANY (p_severity))
      AND (p_event_type IS NULL OR a.event_type = ANY (p_event_type))
      AND (p_status IS NULL OR a.status = ANY (p_status))
      AND (p_domain IS NULL OR a.domain = ANY (p_domain))
      AND (
        p_search IS NULL OR p_search = ''
        OR a.summary ILIKE '%' || p_search || '%'
        OR a.description ILIKE '%' || p_search || '%'
      )
      AND (p_date_from IS NULL OR a.occurred_at >= p_date_from)
      AND (p_date_to IS NULL OR a.occurred_at <= p_date_to)
      AND (
        p_country IS NULL
        OR lower(a.source ->> 'country') IN (SELECT lower(c) FROM unnest(p_country) AS c)
      )
      AND (
        NOT p_exclude_grouped
        OR NOT EXISTS (
          SELECT 1 FROM public.manual_alert_group_members m
          WHERE m.alert_id = a.event_uuid
        )
      )
      AND (p_read IS NULL OR p_read = (r.read_at IS NOT NULL))
  )
  SELECT
    to_jsonb(f.*) - 'user_read_at' AS alert,
    f.user_read_at AS read_at,
    count(*) OVER () AS total_count
  FROM filtered f
  ORDER BY f.occurred_at DESC
  LIMIT least(greatest(coalesce(p_limit, 500), 0), 1000)
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$function$;

-- Funciones SQL de solo lectura: sin sesión válida devuelven vacío.
CREATE OR REPLACE FUNCTION public.get_sites_alert_metrics()
 RETURNS TABLE(site_id uuid, total_alerts bigint, open_alerts bigint, critical_open_alerts bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT a.site_id,
         count(*)::bigint AS total_alerts,
         count(*) FILTER (WHERE a.status = 'open')::bigint AS open_alerts,
         count(*) FILTER (WHERE a.status = 'open' AND a.severity = 'critical')::bigint AS critical_open_alerts
  FROM public.alerts a
  WHERE (SELECT public.session_mfa_satisfied())
    AND a.site_id IN (
    SELECT s.id FROM public.sites s
    WHERE s.user_id = (SELECT auth.uid())
       OR (s.organization_id IS NOT NULL
           AND s.organization_id = (SELECT public.current_user_org_id()))
  )
  GROUP BY a.site_id
$function$;

CREATE OR REPLACE FUNCTION public.get_smtp_account_options()
 RETURNS TABLE(id uuid, organization_id uuid, label text, host text, port integer, encryption text, username text, from_email text, from_name text, last_test_at timestamp with time zone, last_test_success boolean, created_at timestamp with time zone, updated_at timestamp with time zone, has_password boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    sa.id,
    sa.organization_id,
    sa.label,
    sa.host,
    sa.port,
    sa.encryption,
    sa.username,
    sa.from_email,
    sa.from_name,
    sa.last_test_at,
    sa.last_test_success,
    sa.created_at,
    sa.updated_at,
    (sa.password IS NOT NULL AND sa.password <> '') AS has_password
  FROM public.smtp_accounts sa
  WHERE sa.organization_id = public.current_user_org_id()
    AND (SELECT public.session_mfa_satisfied())
  ORDER BY sa.created_at DESC;
$function$;

CREATE OR REPLACE FUNCTION public.get_support_conversation_members(p_conversation_id uuid)
 RETURNS TABLE(user_id uuid, full_name text, email text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_org_id uuid;
BEGIN
  PERFORM public.assert_session_mfa_satisfied();
  SELECT c.organization_id INTO v_org_id
  FROM public.support_conversations c
  WHERE c.id = p_conversation_id;
  IF v_org_id IS NULL THEN RETURN; END IF;
  IF NOT public.is_member_of_org(v_org_id) THEN RETURN; END IF;
  RETURN QUERY
    SELECT p.user_id, p.full_name, p.email
    FROM public.profiles p
    WHERE p.organization_id = v_org_id;
END;
$function$;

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
    PERFORM public.assert_session_mfa_satisfied();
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

CREATE OR REPLACE FUNCTION public.save_organization_whitelist(p_entries jsonb, p_expected_revision bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE org uuid := public.current_user_org_id(); current_revision bigint; result jsonb;
BEGIN
  PERFORM public.assert_session_mfa_satisfied();
  IF org IS NULL OR NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('org-whitelist:' || org::text,0));
  SELECT revision INTO current_revision FROM public.organization_whitelist_policies WHERE organization_id = org;
  IF p_expected_revision IS DISTINCT FROM coalesce(current_revision,0) THEN RAISE EXCEPTION 'Reload configuration' USING ERRCODE = 'PT409'; END IF;
  INSERT INTO public.organization_settings(organization_id,setting_key,setting_value)
    VALUES (org,'global_whitelist_ips',public.validate_org_whitelist(p_entries))
    ON CONFLICT (organization_id,setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = now();
  SELECT to_jsonb(p) INTO result FROM public.organization_whitelist_policies p WHERE organization_id = org;
  RETURN result;
END $function$;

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
  PERFORM public.assert_session_mfa_satisfied();
  IF p_site_id IS NULL THEN
    RAISE EXCEPTION 'site_id is required' USING ERRCODE = '22023';
  END IF;
  IF NOT public.caller_can_manage_site(p_site_id) THEN
    RAISE EXCEPTION 'Not authorized for this site' USING ERRCODE = '42501';
  END IF;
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

CREATE OR REPLACE FUNCTION public.set_manual_alert_group_status(p_group_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_group public.manual_alert_groups%ROWTYPE;
  v_uid uuid := auth.uid();
  v_members uuid[];
  v_now timestamptz := now();
  v_updated integer := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501'; END IF;
  PERFORM public.assert_session_mfa_satisfied();
  IF p_status IS NULL OR p_status NOT IN ('open', 'acknowledged', 'resolved') THEN
    RAISE EXCEPTION 'invalid status' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_group FROM public.manual_alert_groups WHERE id = p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'group not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT coalesce(v_group.user_id = v_uid OR EXISTS (
    SELECT 1 FROM public.profiles p1 JOIN public.profiles p2
      ON p1.organization_id = p2.organization_id
    WHERE p1.user_id = v_uid AND p2.user_id = v_group.user_id
      AND p1.organization_id IS NOT NULL
  ), false) THEN RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501'; END IF;

  SELECT array_agg(alert_id ORDER BY alert_id) INTO v_members
  FROM public.manual_alert_group_members WHERE group_id = p_group_id;
  -- A malformed historical membership must not extend this definer's privileges
  -- to alerts belonging to another tenant (same access rule as alerts_update).
  IF EXISTS (
    SELECT 1 FROM public.alerts a LEFT JOIN public.sites s ON s.id = a.site_id
    WHERE a.event_uuid = ANY(v_members) AND NOT coalesce(s.user_id = v_uid OR EXISTS (
      SELECT 1 FROM public.profiles p1 JOIN public.profiles p2
        ON p1.organization_id = p2.organization_id
      WHERE p1.user_id = s.user_id AND p2.user_id = v_uid
        AND p1.organization_id IS NOT NULL
    ), false)
  ) THEN RAISE EXCEPTION 'not authorized for group members' USING ERRCODE = '42501'; END IF;

  -- Match the direct-write order: alerts first, then every affected group sorted.
  -- The action applies to this snapshot of members; later additions are aggregated.
  PERFORM 1 FROM public.alerts WHERE event_uuid = ANY(v_members)
    ORDER BY event_uuid FOR NO KEY UPDATE;
  PERFORM 1 FROM public.manual_alert_groups g WHERE g.id = p_group_id OR g.id IN (
    SELECT m.group_id FROM public.manual_alert_group_members m WHERE m.alert_id = ANY(v_members)
  ) ORDER BY g.id FOR NO KEY UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.manual_alert_groups WHERE id = p_group_id) THEN
    RAISE EXCEPTION 'group not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_status = 'resolved' THEN
    UPDATE public.alerts a SET status = 'resolved', resolved_at = v_now,
      resolved_by = v_uid, resolution_type = 'group_cascade'
    WHERE a.event_uuid = ANY(v_members) AND a.status IN ('open', 'acknowledged')
      AND EXISTS (SELECT 1 FROM public.manual_alert_group_members m WHERE m.group_id = p_group_id AND m.alert_id = a.event_uuid);
  ELSIF p_status = 'acknowledged' THEN
    UPDATE public.alerts a SET status = 'acknowledged', acknowledged_at = v_now
    WHERE a.event_uuid = ANY(v_members) AND a.status = 'open'
      AND EXISTS (SELECT 1 FROM public.manual_alert_group_members m WHERE m.group_id = p_group_id AND m.alert_id = a.event_uuid);
  ELSE
    UPDATE public.alerts a SET status = 'open', resolved_at = NULL,
      acknowledged_at = NULL, resolved_by = NULL, resolution_type = NULL
    WHERE a.event_uuid = ANY(v_members) AND a.status = 'resolved' AND a.resolution_type = 'group_cascade'
      AND EXISTS (SELECT 1 FROM public.manual_alert_group_members m WHERE m.group_id = p_group_id AND m.alert_id = a.event_uuid);
  END IF;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- Automatic groups are guarded from overriding the aggregate. Manual groups
  -- still accept the explicit request even if no member changed.
  UPDATE public.manual_alert_groups SET status = p_status,
    acknowledged_at = CASE WHEN p_status = 'acknowledged' THEN v_now WHEN p_status = 'open' THEN NULL ELSE acknowledged_at END,
    resolved_at = CASE WHEN p_status = 'resolved' THEN v_now ELSE NULL END,
    updated_at = v_now
  WHERE id = p_group_id RETURNING * INTO v_group;
  RETURN jsonb_build_object('group_id', p_group_id, 'status', v_group.status, 'alerts_updated', v_updated);
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_member_role(p_target_user_id uuid, p_role app_role)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unauthenticated');
  END IF;
  PERFORM public.assert_session_mfa_satisfied();
  IF v_caller = p_target_user_id THEN
    RETURN jsonb_build_object('ok', false, 'code', 'self');
  END IF;
  IF p_role NOT IN ('admin', 'siem_manager') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_role');
  END IF;
  IF NOT (public.is_admin(v_caller) AND public.user_in_current_org(p_target_user_id)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  PERFORM public.set_user_role(p_target_user_id, p_role);
  RETURN jsonb_build_object('ok', true);
END;
$function$;
