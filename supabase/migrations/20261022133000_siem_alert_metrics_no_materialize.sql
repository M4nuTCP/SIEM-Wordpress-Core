-- Disk IO: a MATERIALIZED CTE stores every visible alert in a tuplestore that can
-- spill to temp files. It is read once, so inlining it gives the same counts with a
-- single streaming aggregate.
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
  WITH visible_alerts AS (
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
