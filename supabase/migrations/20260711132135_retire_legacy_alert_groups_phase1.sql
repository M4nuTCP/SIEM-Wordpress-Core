-- Retirada de la tabla public.alert_groups (sin lectores), primera parte.
-- 1) Quitar las referencias en las dos funciones de limpieza para que un futuro DROP no las rompa.
-- 2) Sacar la tabla de la publicación realtime (nadie se suscribe a ella).
-- La tabla NO se borra aquí: lo hace 20260712200000.

CREATE OR REPLACE FUNCTION public.delete_organization_cascade(p_org_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_member_ids uuid[];
  v_site_ids uuid[];
  v_group_ids uuid[];
  v_alert_count bigint := 0;
BEGIN
  SELECT COALESCE(array_agg(user_id), '{}') INTO v_member_ids
  FROM profiles WHERE organization_id = p_org_id;

  SELECT COALESCE(array_agg(id), '{}') INTO v_site_ids
  FROM sites WHERE user_id = ANY(v_member_ids);

  -- Grupos manuales (por site y por user, como hacía la edge function)
  SELECT COALESCE(array_agg(id), '{}') INTO v_group_ids
  FROM manual_alert_groups
  WHERE site_id = ANY(v_site_ids) OR user_id = ANY(v_member_ids);
  DELETE FROM manual_alert_group_members WHERE group_id = ANY(v_group_ids);
  DELETE FROM manual_alert_groups WHERE id = ANY(v_group_ids);

  DELETE FROM alert_dedup_cache WHERE site_id = ANY(v_site_ids);
  DELETE FROM alert_silences WHERE site_id = ANY(v_site_ids) OR user_id = ANY(v_member_ids);

  SELECT count(*) INTO v_alert_count FROM alerts WHERE site_id = ANY(v_site_ids);
  DELETE FROM alert_correlations
    WHERE parent_alert_id IN (SELECT event_uuid FROM alerts WHERE site_id = ANY(v_site_ids));
  DELETE FROM alert_correlations
    WHERE child_alert_id IN (SELECT event_uuid FROM alerts WHERE site_id = ANY(v_site_ids));
  DELETE FROM alerts WHERE site_id = ANY(v_site_ids);

  DELETE FROM blocked_ips WHERE site_id = ANY(v_site_ids);
  DELETE FROM heartbeats WHERE site_id = ANY(v_site_ids);
  DELETE FROM mitigation_logs WHERE site_id = ANY(v_site_ids);
  DELETE FROM sites WHERE id = ANY(v_site_ids);

  DELETE FROM backup_jobs WHERE user_id = ANY(v_member_ids);
  DELETE FROM report_history WHERE user_id = ANY(v_member_ids);
  DELETE FROM user_notifications WHERE user_id = ANY(v_member_ids);
  DELETE FROM scheduled_plan_changes WHERE user_id = ANY(v_member_ids);

  DELETE FROM report_delivery_log WHERE organization_id = p_org_id;
  DELETE FROM report_automations WHERE organization_id = p_org_id;
  DELETE FROM notification_rules WHERE organization_id = p_org_id;
  DELETE FROM smtp_accounts WHERE organization_id = p_org_id;
  DELETE FROM organization_settings WHERE organization_id = p_org_id;
  DELETE FROM domain_templates WHERE organization_id = p_org_id;
  DELETE FROM ip_reputation WHERE organization_id = p_org_id;

  UPDATE profiles SET organization_id = NULL WHERE organization_id = p_org_id;
  DELETE FROM user_roles WHERE user_id = ANY(v_member_ids);
  DELETE FROM join_requests WHERE organization_id = p_org_id;
  DELETE FROM siem_credentials WHERE organization_id = p_org_id;
  DELETE FROM organizations WHERE id = p_org_id;

  RETURN jsonb_build_object(
    'members', COALESCE(array_length(v_member_ids, 1), 0),
    'sites', COALESCE(array_length(v_site_ids, 1), 0),
    'alerts', v_alert_count,
    'manual_alert_groups', COALESCE(array_length(v_group_ids, 1), 0),
    'user_roles', COALESCE(array_length(v_member_ids, 1), 0)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reset_demo_data(target_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_is_demo boolean;
  v_site_ids uuid[];
  v_alert_event_uuids uuid[];
  v_template_ids uuid[];
  v_manual_group_ids uuid[];
  v_counts jsonb := '{}'::jsonb;
  v_deleted integer;
BEGIN
  SELECT p.is_demo
  INTO v_is_demo
  FROM public.profiles p
  WHERE p.user_id = target_user_id;

  IF v_is_demo IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'user is not flagged as demo';
  END IF;

  SELECT COALESCE(array_agg(s.id), ARRAY[]::uuid[])
  INTO v_site_ids
  FROM public.sites s
  WHERE s.user_id = target_user_id
    AND s.is_demo = true;

  SELECT COALESCE(array_agg(a.event_uuid), ARRAY[]::uuid[])
  INTO v_alert_event_uuids
  FROM public.alerts a
  WHERE a.site_id = ANY(v_site_ids);

  SELECT COALESCE(array_agg(rt.id), ARRAY[]::uuid[])
  INTO v_template_ids
  FROM public.report_templates rt
  WHERE rt.user_id = target_user_id;

  SELECT COALESCE(array_agg(mag.id), ARRAY[]::uuid[])
  INTO v_manual_group_ids
  FROM public.manual_alert_groups mag
  WHERE mag.site_id = ANY(v_site_ids)
     OR mag.user_id = target_user_id
     OR mag.assigned_to = target_user_id;

  IF COALESCE(array_length(v_manual_group_ids, 1), 0) > 0 THEN
    DELETE FROM public.manual_alert_group_members
    WHERE group_id = ANY(v_manual_group_ids)
       OR alert_id = ANY(v_alert_event_uuids);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('manual_alert_group_members', v_deleted);

    DELETE FROM public.manual_alert_groups
    WHERE id = ANY(v_manual_group_ids);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('manual_alert_groups', v_deleted);
  ELSE
    DELETE FROM public.manual_alert_group_members
    WHERE alert_id = ANY(v_alert_event_uuids);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('manual_alert_group_members', v_deleted);
    v_counts := v_counts || jsonb_build_object('manual_alert_groups', 0);
  END IF;

  DELETE FROM public.alert_dedup_cache
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('alert_dedup_cache', v_deleted);

  -- alert_groups retirada: clave mantenida por compatibilidad de respuesta
  v_counts := v_counts || jsonb_build_object('alert_groups', 0);

  DELETE FROM public.alerts
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('alerts', v_deleted);

  DELETE FROM public.heartbeats
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('heartbeats', v_deleted);

  DELETE FROM public.site_info
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('site_info', v_deleted);

  DELETE FROM public.site_configurations
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('site_configurations', v_deleted);

  DELETE FROM public.site_tokens
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('site_tokens', v_deleted);

  DELETE FROM public.blocked_ips
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('blocked_ips', v_deleted);

  DELETE FROM public.mitigation_logs
  WHERE site_id = ANY(v_site_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('mitigation_logs', v_deleted);

  DELETE FROM public.report_history
  WHERE user_id = target_user_id
     OR template_id = ANY(v_template_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('report_history', v_deleted);

  DELETE FROM public.report_templates
  WHERE user_id = target_user_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('report_templates', v_deleted);

  RETURN jsonb_build_object(
    'success', true,
    'user_id', target_user_id,
    'site_count', COALESCE(array_length(v_site_ids, 1), 0),
    'deleted', v_counts
  );
END;
$function$;

ALTER PUBLICATION supabase_realtime DROP TABLE public.alert_groups;
