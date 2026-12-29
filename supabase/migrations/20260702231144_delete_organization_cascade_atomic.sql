-- Limpieza transaccional al eliminar una organización. Un único statement = una
-- transacción: o se borra todo o no se borra nada.
-- Solo service_role; los checks de admin/confirmación siguen en la edge function.
CREATE OR REPLACE FUNCTION public.delete_organization_cascade(p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
  DELETE FROM alert_groups WHERE site_id = ANY(v_site_ids);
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
$$;

REVOKE ALL ON FUNCTION public.delete_organization_cascade(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_organization_cascade(uuid) TO service_role;
