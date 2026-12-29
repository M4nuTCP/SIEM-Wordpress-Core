-- Visibilidad de organización en los RPCs del SIEM.
--
-- La visibilidad sigue la RLS de sites/manual_alert_groups, que es org-wide: un
-- miembro ve los grupos automáticos y las métricas de los sitios de su
-- organización aunque no sea el dueño del sitio.
--
-- Cambios:
--  * get_manual_groups_with_alerts: grupos de sitios visibles para el usuario
--    (RLS de sites, SECURITY INVOKER) además de los propios; nueva columna
--    open_count al final (clave extra en el JSON, ignorada por clientes viejos).
--  * get_siem_alert_metrics: selección de sitios org-wide replicando la policy
--    sites_select (es SECURITY DEFINER, la RLS no aplica dentro); total_groups
--    pasa a contar los grupos de esos sitios, no solo los propios.

DROP FUNCTION IF EXISTS public.get_manual_groups_with_alerts(uuid);

CREATE FUNCTION public.get_manual_groups_with_alerts(p_site_id uuid DEFAULT NULL)
RETURNS TABLE(
  id uuid,
  name text,
  description text,
  color text,
  status text,
  alert_count integer,
  created_at timestamp with time zone,
  updated_at timestamp with time zone,
  acknowledged_at timestamp with time zone,
  resolved_at timestamp with time zone,
  site_id uuid,
  alerts jsonb,
  open_count integer
)
LANGUAGE sql STABLE
SET search_path TO 'public'
AS $$
  SELECT
    mag.id,
    mag.name,
    mag.description,
    coalesce(mag.color, '#3b82f6') AS color,
    mag.status,
    coalesce(mag.alert_count, count(a.event_uuid)::integer) AS alert_count,
    mag.created_at,
    mag.updated_at,
    mag.acknowledged_at,
    mag.resolved_at,
    mag.site_id,
    coalesce(
      jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC) FILTER (WHERE a.event_uuid IS NOT NULL),
      '[]'::jsonb
    ) AS alerts,
    count(a.event_uuid) FILTER (WHERE a.status IN ('open', 'acknowledged'))::integer AS open_count
  FROM public.manual_alert_groups mag
  LEFT JOIN public.manual_alert_group_members magm ON magm.group_id = mag.id
  LEFT JOIN public.alerts a ON a.event_uuid = magm.alert_id
  WHERE (
      mag.user_id = auth.uid()
      -- SECURITY INVOKER: public.sites llega filtrada por su RLS org-wide.
      OR mag.site_id IN (SELECT s.id FROM public.sites s)
    )
    AND (p_site_id IS NULL OR mag.site_id = p_site_id)
  GROUP BY
    mag.id,
    mag.name,
    mag.description,
    mag.color,
    mag.status,
    mag.alert_count,
    mag.created_at,
    mag.updated_at,
    mag.acknowledged_at,
    mag.resolved_at,
    mag.site_id
  ORDER BY mag.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.get_siem_alert_metrics(
  p_site_id uuid DEFAULT NULL,
  p_site_ids uuid[] DEFAULT NULL,
  p_excluded_event_types text[] DEFAULT ARRAY[]::text[]
)
RETURNS TABLE(
  total_alerts integer,
  critical_alerts integer,
  high_alerts integer,
  medium_alerts integer,
  low_alerts integer,
  info_alerts integer,
  open_alerts integer,
  resolved_alerts integer,
  alerts_last_24h integer,
  total_groups integer
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_site_ids uuid[];
BEGIN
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
$$;
