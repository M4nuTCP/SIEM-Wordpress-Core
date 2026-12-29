-- Advisor 0011 function_search_path_mutable
-- Fija un search_path no mutable en las 3 funciones public que quedaban sin él.
-- Todas son INVOKER (ninguna SECURITY DEFINER). Se fija a (public, pg_temp),
-- que es no-rompedor:
--   * update_manual_group_alert_count referencia manual_alert_groups SIN cualificar
--     -> necesita public en el path.
--   * get_visible_sites ya cualifica public.sites.
--   * update_popular_components_updated_at solo usa now() (pg_catalog).
-- Idempotente y reversible (ALTER FUNCTION ... RESET search_path para revertir).

ALTER FUNCTION public.get_visible_sites() SET search_path = public, pg_temp;
ALTER FUNCTION public.update_manual_group_alert_count() SET search_path = public, pg_temp;
ALTER FUNCTION public.update_popular_components_updated_at() SET search_path = public, pg_temp;
