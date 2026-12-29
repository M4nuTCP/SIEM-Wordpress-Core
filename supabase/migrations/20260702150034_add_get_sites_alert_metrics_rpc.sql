-- Sustituye el patrón N+1 del frontend (una query de alerts por sitio en /app/domains)
-- por un único agregado. SECURITY DEFINER con filtro que replica exactamente la
-- semántica de la policy sites_select ("míos OR misma organización"): con INVOKER,
-- la policy de alerts se evaluaría por cada fila; aquí el filtro es un semi-join.
CREATE OR REPLACE FUNCTION public.get_sites_alert_metrics()
RETURNS TABLE (site_id uuid, total_alerts bigint, open_alerts bigint, critical_open_alerts bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.site_id,
         count(*)::bigint AS total_alerts,
         count(*) FILTER (WHERE a.status = 'open')::bigint AS open_alerts,
         count(*) FILTER (WHERE a.status = 'open' AND a.severity = 'critical')::bigint AS critical_open_alerts
  FROM public.alerts a
  WHERE a.site_id IN (
    SELECT s.id FROM public.sites s
    WHERE s.user_id = (SELECT auth.uid())
       OR (s.organization_id IS NOT NULL
           AND s.organization_id = (SELECT public.current_user_org_id()))
  )
  GROUP BY a.site_id
$$;
REVOKE ALL ON FUNCTION public.get_sites_alert_metrics() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_sites_alert_metrics() TO authenticated, service_role;;
