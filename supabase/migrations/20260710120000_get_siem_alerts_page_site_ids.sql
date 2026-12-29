-- Añade p_site_ids al RPC de paginación del SIEM: la vista global pasaba de
-- filtrar por site_id IN (...) (query PostgREST anterior) a depender solo de la
-- RLS, lo que impedía al planner usar los índices por site_id en una tabla
-- multi-tenant. Con p_site_ids el filtro explícito vuelve (la RLS sigue siendo
-- la barrera de seguridad; esto es rendimiento).
--
-- DROP + CREATE porque añadir un parámetro con CREATE OR REPLACE crearía una
-- sobrecarga ambigua para las llamadas RPC con argumentos con nombre.

DROP FUNCTION IF EXISTS public.get_siem_alerts_page(
  uuid, text[], text[], text[], text[], text[], text,
  timestamp with time zone, timestamp with time zone, text[],
  timestamp with time zone, boolean, boolean, boolean, integer, integer
);

CREATE FUNCTION public.get_siem_alerts_page(
  p_site_id uuid DEFAULT NULL,
  p_site_ids uuid[] DEFAULT NULL,
  p_excluded_event_types text[] DEFAULT NULL,
  p_severity text[] DEFAULT NULL,
  p_event_type text[] DEFAULT NULL,
  p_status text[] DEFAULT NULL,
  p_domain text[] DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_date_from timestamp with time zone DEFAULT NULL,
  p_date_to timestamp with time zone DEFAULT NULL,
  p_country text[] DEFAULT NULL,
  p_retention_cutoff timestamp with time zone DEFAULT NULL,
  p_info_separation boolean DEFAULT true,
  p_exclude_grouped boolean DEFAULT true,
  p_read boolean DEFAULT NULL,
  p_limit integer DEFAULT 500,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  alert jsonb,
  read_at timestamp with time zone,
  total_count bigint
)
LANGUAGE sql STABLE
SET search_path TO 'public'
AS $$
  WITH filtered AS (
    SELECT a.*, r.read_at AS user_read_at
    FROM public.alerts a
    LEFT JOIN public.alert_read_state r
      ON r.alert_event_uuid = a.event_uuid
     AND r.user_id = auth.uid()
    WHERE (p_site_id IS NULL OR a.site_id = p_site_id)
      AND (p_site_ids IS NULL OR a.site_id = ANY (p_site_ids))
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
$$;
