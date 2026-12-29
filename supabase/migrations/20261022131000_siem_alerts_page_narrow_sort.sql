-- Disk IO: building to_jsonb() of every matching alert and sorting those wide rows
-- before LIMIT spills to temp files. This version filters and sorts only
-- (event_uuid, occurred_at, read_at), counts with the same window, and builds JSON
-- for the page rows. Same filters, same result columns. Ties on occurred_at are
-- broken by event_uuid so paging is deterministic (no repeated or skipped rows).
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
    SELECT a.event_uuid, a.occurred_at, r.read_at AS user_read_at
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
  ), page AS (
    -- The window counts every filtered row before LIMIT, as before.
    SELECT f.event_uuid, f.occurred_at, f.user_read_at, count(*) OVER () AS total
    FROM filtered f
    ORDER BY f.occurred_at DESC, f.event_uuid
    LIMIT least(greatest(coalesce(p_limit, 500), 0), 1000)
    OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT
    to_jsonb(a.*) AS alert,
    p.user_read_at AS read_at,
    p.total AS total_count
  FROM page p
  JOIN public.alerts a ON a.event_uuid = p.event_uuid
  ORDER BY p.occurred_at DESC, p.event_uuid;
END;
$function$;
